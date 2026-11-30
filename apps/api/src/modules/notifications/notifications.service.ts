import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationCategory, Prisma, Priority } from '@prisma/client';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { Pagination, paged, skipTake } from '../../common/validation/zod';
import { maybeTenant } from '../../common/tenancy/tenant-context';
import { appUrl, loadEnv } from '../../config/env';
import { EmailService } from './email.service';

export interface NotifyInput {
  userIds: (string | null | undefined)[];
  category: NotificationCategory;
  type: string;
  title: string;
  body?: string | null;
  /** Chemin relatif dans le web (ex. /dossiers/{id}?tab=workflow). */
  link?: string | null;
  priority?: Priority;
  dossierId?: string | null;
  assignmentId?: string | null;
  escalationId?: string | null;
  /** Clé d'unicité par destinataire (évite les doublons de relance). */
  dedupKey?: string | null;
  /** Acteur de l'action : jamais notifié de sa propre action. */
  excludeUserId?: string | null;
}

export const CATEGORIES: NotificationCategory[] = ['DOSSIER', 'WORKFLOW', 'CONTROLE', 'VALIDATION', 'ESCALADE', 'ATTENTION', 'FINANCE', 'SYSTEME', 'SYNTHESE'];

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  DOSSIER: 'Dossiers (création, qualification, clôture)',
  WORKFLOW: 'Affectations et avancement',
  CONTROLE: 'Contrôles à effectuer / corrections',
  VALIDATION: 'Validations à effectuer',
  ESCALADE: 'Alertes SLA, relances et escalades',
  ATTENTION: 'Demandes d’attention de la hiérarchie',
  FINANCE: 'Budget, factures et encaissements',
  SYSTEME: 'Messages système',
  SYNTHESE: 'Synthèse quotidienne et alertes préventives de l’assistant IA',
};

/**
 * Notifications multi-canal (CDC §17) : interne (toujours créée) et e-mail selon les
 * préférences de l'utilisateur. Appelé dans la transaction de l'action métier.
 */
@Injectable()
export class NotificationsService {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async notify(tx: Tx, input: NotifyInput): Promise<number> {
    const ids = [...new Set(input.userIds.filter((id): id is string => !!id && id !== input.excludeUserId))];
    if (ids.length === 0) return 0;
    const users = await tx.user.findMany({
      where: { id: { in: ids }, deactivatedAt: null },
      select: { id: true, email: true, phone: true, firstName: true, lastName: true, notificationPrefs: { where: { category: input.category } } },
    });
    // Canaux mobiles : push si l'appareil est abonné, SMS réservé aux priorités hautes (coût, sobriété).
    const pushOn = !!this.env.WEB_PUSH_PUBLIC_KEY && !!this.env.WEB_PUSH_PRIVATE_KEY;
    const smsOn = this.env.SMS_PROVIDER === 'http' && !!this.env.SMS_API_URL && (input.priority === 'HAUTE' || input.priority === 'CRITIQUE');
    const subscribed = pushOn ? new Set((await tx.pushSubscription.findMany({ where: { userId: { in: users.map((u) => u.id) }, revokedAt: null }, select: { userId: true } })).map((x) => x.userId)) : new Set<string>();
    let created = 0;
    for (const u of users) {
      const pref = u.notificationPrefs[0];
      const wantsEmail = pref ? pref.email : true;
      // ON CONFLICT DO NOTHING : un doublon de dedupKey (notification déjà émise) est ignoré sans
      // interrompre la transaction appelante (une erreur d'unicité l'annulerait côté PostgreSQL).
      const [n] = await tx.notification.createManyAndReturn({
        data: [
          {
            userId: u.id,
            category: input.category,
            type: input.type,
            title: input.title,
            body: input.body ?? null,
            link: input.link ?? null,
            priority: input.priority ?? 'NORMALE',
            dossierId: input.dossierId ?? null,
            assignmentId: input.assignmentId ?? null,
            escalationId: input.escalationId ?? null,
            dedupKey: input.dedupKey ?? null,
            emailStatus: wantsEmail && this.email.configured ? 'PENDING' : 'SKIPPED',
          },
        ],
        skipDuplicates: true,
        select: { id: true },
      });
      if (!n) continue;
      created++;
      if ((pref ? pref.push : true) && subscribed.has(u.id)) await tx.channelOutbox.create({ data: { channel: 'push', notificationId: n.id, userId: u.id } });
      if (smsOn && (pref ? pref.sms : false) && u.phone) await tx.channelOutbox.create({ data: { channel: 'sms', notificationId: n.id, userId: u.id } });
      if (wantsEmail && u.email) {
        const url = appUrl(this.env, input.link ?? '/', maybeTenant()?.slug);
        await this.email.enqueue(tx, {
          toEmail: u.email,
          toUserId: u.id,
          notificationId: n.id,
          subject: `[ARCHIVA] ${input.title}`,
          text: `Bonjour ${u.firstName},\n\n${input.title}\n${input.body ? `\n${input.body}\n` : ''}\nOuvrir dans ARCHIVA : ${url}\n\n— Notification automatique, ne pas répondre.`,
          html: renderHtml(u.firstName, input.title, input.body ?? null, url, input.priority ?? 'NORMALE'),
        });
      }
    }
    return created;
  }

  // --- Lecture / préférences ---------------------------------------------------

  async list(userId: string, q: Pagination & { unread?: boolean; category?: NotificationCategory }) {
    const where: Prisma.NotificationWhereInput = { userId, ...(q.unread ? { readAt: null } : {}), ...(q.category ? { category: q.category } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { ...paged(items, total, q), unread };
  }

  async unreadCount(userId: string) {
    const [total, byPriority] = await Promise.all([
      this.prisma.notification.count({ where: { userId, readAt: null } }),
      this.prisma.notification.groupBy({ by: ['priority'], where: { userId, readAt: null }, _count: { _all: true } }),
    ]);
    return { unread: total, byPriority: Object.fromEntries(byPriority.map((p) => [p.priority, p._count._all])) };
  }

  async markRead(userId: string, id: string) {
    const res = await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    if (res.count === 0) {
      const exists = await this.prisma.notification.findFirst({ where: { id, userId } });
      if (!exists) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Notification introuvable' });
    }
    return { ok: true };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  async preferences(userId: string) {
    const rows = await this.prisma.notificationPreference.findMany({ where: { userId } });
    return CATEGORIES.map((category) => {
      const r = rows.find((x) => x.category === category);
      return { category, label: CATEGORY_LABELS[category], internal: r?.internal ?? true, email: r?.email ?? true, push: r?.push ?? true, sms: r?.sms ?? false };
    });
  }

  async setPreferences(userId: string, prefs: { category: NotificationCategory; internal: boolean; email: boolean; push?: boolean; sms?: boolean }[]) {
    await this.prisma.$transaction(
      prefs.map((p) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_category: { userId, category: p.category } },
          create: { userId, category: p.category, internal: p.internal, email: p.email, push: p.push ?? true, sms: p.sms ?? false },
          update: { internal: p.internal, email: p.email, ...(p.push === undefined ? {} : { push: p.push }), ...(p.sms === undefined ? {} : { sms: p.sms }) },
        }),
      ),
    );
    return this.preferences(userId);
  }

  /** N+1 d'un utilisateur (ou null). */
  async managerOf(tx: Tx | PrismaService, userId: string): Promise<string | null> {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { managerId: true } });
    return u?.managerId ?? null;
  }

  /** Chaîne hiérarchique [N+1, N+2, N+3] d'un utilisateur (utilisateurs actifs uniquement). */
  async managerChain(tx: Tx | PrismaService, userId: string, depth = 3): Promise<string[]> {
    const chain: string[] = [];
    let current: string | null = userId;
    for (let i = 0; i < depth && current; i++) {
      const u: { managerId: string | null; manager: { deactivatedAt: Date | null } | null } | null = await tx.user.findUnique({
        where: { id: current },
        select: { managerId: true, manager: { select: { deactivatedAt: true } } },
      });
      current = u?.managerId && !u.manager?.deactivatedAt ? u.managerId : null;
      if (current && !chain.includes(current) && current !== userId) chain.push(current);
    }
    return chain;
  }
}

function renderHtml(firstName: string, title: string, body: string | null, url: string, priority: Priority): string {
  const color = priority === 'CRITIQUE' ? '#b91c1c' : priority === 'HAUTE' ? '#c2410c' : '#0a2558';
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:${color};color:#fff;padding:14px 24px;font-weight:600;font-size:14px;letter-spacing:.04em">ARCHIVA</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px">Bonjour ${esc(firstName)},</p>
<h1 style="font-size:17px;margin:0 0 12px">${esc(title)}</h1>
${body ? `<p style="margin:0 0 16px;white-space:pre-line;color:#334155">${esc(body)}</p>` : ''}
<p style="margin:20px 0"><a href="${esc(url)}" style="background:${color};color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;display:inline-block">Ouvrir dans ARCHIVA</a></p>
<p style="margin:0;color:#94a3b8;font-size:12px">Notification automatique — merci de ne pas répondre à ce message.</p>
</td></tr></table></td></tr></table></body></html>`;
}
