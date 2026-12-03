import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, PayloadTooLargeException } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { MailAttachmentKind, MailChannel, MailDirection, MailStatus, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { StorageService } from '../../common/storage/storage.service';
import { QuotaService } from '../../common/tenancy/quota.service';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { paged, Pagination, skipTake } from '../../common/validation/zod';
import { loadEnv } from '../../config/env';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { UploadedFile } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { AWAITING_REPLY, canMoveMail, DAY_MS, isMailOverdue, MAIL_STATUS_LABELS, mailNumber, mailReminderAction, nextMailStatuses } from './registry-rules';

export interface MailInput {
  direction: MailDirection;
  date?: Date | null;
  correspondent: string;
  correspondentOrg?: string | null;
  subject: string;
  channel?: MailChannel;
  externalRef?: string | null;
  dossierId?: string | null;
  assigneeId?: string | null;
  responseRequired?: boolean;
  responseDueAt?: Date | null;
  replyToId?: string | null;
  transmittalId?: string | null;
  proofRef?: string | null;
  proofAt?: Date | null;
  notes?: string | null;
  confidential?: boolean;
  /** Départ déjà parti (statut Envoyé) ; sinon il reste « à traiter » jusqu'à l'envoi. */
  sent?: boolean;
}

export interface MailQuery extends Pagination {
  direction?: MailDirection;
  status?: MailStatus;
  q?: string;
  dossierId?: string;
  mine?: boolean;
  overdue?: boolean;
  from?: Date;
  to?: Date;
}

const include = {
  dossier: { select: { id: true, reference: true, title: true } },
  assignee: { select: userPublicSelect },
  createdBy: { select: userPublicSelect },
  replyTo: { select: { id: true, number: true, subject: true, correspondent: true } },
  replies: { select: { id: true, number: true, date: true, status: true }, orderBy: { date: 'asc' } },
  transmittal: { select: { id: true, number: true, status: true } },
  attachments: { orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, fileName: true, mimeType: true, size: true, sha256: true, createdAt: true, uploadedBy: { select: userPublicSelect } } },
} satisfies Prisma.MailItemInclude;

type MailRow = Prisma.MailItemGetPayload<{ include: typeof include }>;

/**
 * Registre du courrier (CDC ARCHIVA v2.2 §15.3) : arrivée et départ numérotés, numérisation, rattachement
 * à un dossier, imputation, délai de réponse avec rappels, bordereau d'envoi et preuve de dépôt.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger('Courrier');
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly quotas: QuotaService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    const job = new CronJob('0 45 7 * * *', () => void this.remindAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('mail-reminders', job);
    job.start();
  }

  async list(user: AuthUser, q: MailQuery) {
    const now = new Date();
    const where: Prisma.MailItemWhereInput = {
      AND: [
        await this.visibleWhere(user),
        q.direction ? { direction: q.direction } : {},
        q.status ? { status: q.status } : {},
        q.dossierId ? { dossierId: q.dossierId } : {},
        q.mine ? { assigneeId: user.id } : {},
        q.overdue ? { direction: 'ARRIVEE', responseRequired: true, status: { in: AWAITING_REPLY }, responseDueAt: { lt: now } } : {},
        q.from || q.to ? { date: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {},
        q.q
          ? { OR: [{ number: { contains: q.q, mode: 'insensitive' } }, { subject: { contains: q.q, mode: 'insensitive' } }, { correspondent: { contains: q.q, mode: 'insensitive' } }, { correspondentOrg: { contains: q.q, mode: 'insensitive' } }, { externalRef: { contains: q.q, mode: 'insensitive' } }, { dossier: { reference: { contains: q.q, mode: 'insensitive' } } }] }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.mailItem.findMany({ where, include, orderBy: [{ date: 'desc' }, { number: 'desc' }], ...skipTake(q) }),
      this.prisma.mailItem.count({ where }),
    ]);
    return paged(rows.map((r) => this.serialize(r, now)), total, q);
  }

  /** Compteurs du tableau de bord administratif : à traiter, réponses bientôt dues et en retard. */
  async summary(user: AuthUser) {
    const now = new Date();
    const soon = (await this.settings.getNumber('mail.reminder_soon_days')) || 2;
    const visible = await this.visibleWhere(user);
    const awaiting: Prisma.MailItemWhereInput = { direction: 'ARRIVEE', responseRequired: true, status: { in: AWAITING_REPLY } };
    const [toProcess, mine, dueSoon, overdue] = await Promise.all([
      this.prisma.mailItem.count({ where: { AND: [visible, { status: 'A_TRAITER' }] } }),
      this.prisma.mailItem.count({ where: { assigneeId: user.id, status: { in: AWAITING_REPLY } } }),
      this.prisma.mailItem.count({ where: { AND: [visible, awaiting, { responseDueAt: { gte: now, lte: new Date(now.getTime() + soon * DAY_MS) } }] } }),
      this.prisma.mailItem.count({ where: { AND: [visible, awaiting, { responseDueAt: { lt: now } }] } }),
    ]);
    return { toProcess, mine, dueSoon, overdue };
  }

  async get(user: AuthUser, id: string) {
    return this.serialize(await this.load(user, id));
  }

  async create(user: AuthUser, input: MailInput) {
    if (input.dossierId) await this.scope.assertDossierAccess(user, input.dossierId);
    await this.assertLinks(input.direction, input.dossierId ?? null, input.replyToId ?? null, input.transmittalId ?? null);
    if (input.assigneeId) await this.assertActiveUser(input.assigneeId);
    const date = input.date ?? new Date();
    const responseRequired = input.direction === 'ARRIVEE' && !!input.responseRequired;
    const responseDueAt = responseRequired ? (input.responseDueAt ?? new Date(date.getTime() + ((await this.settings.getNumber('mail.response_days')) || 15) * DAY_MS)) : null;
    const status: MailStatus = input.direction === 'DEPART' && input.sent !== false ? 'ENVOYE' : 'A_TRAITER';
    const id = await this.prisma.$transaction(async (tx) => {
      const year = date.getUTCFullYear();
      const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
        INSERT INTO reference_sequences ("key", "lastValue") VALUES (${`MAIL_${input.direction}:${year}`}, 1)
        ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
        RETURNING "lastValue"`;
      const m = await tx.mailItem.create({
        data: {
          number: mailNumber(input.direction, year, seq.lastValue),
          direction: input.direction,
          date,
          correspondent: input.correspondent.trim(),
          correspondentOrg: input.correspondentOrg ?? null,
          subject: input.subject.trim(),
          channel: input.channel ?? 'POSTE',
          externalRef: input.externalRef ?? null,
          dossierId: input.dossierId ?? null,
          assigneeId: input.assigneeId ?? null,
          responseRequired,
          responseDueAt,
          status,
          replyToId: input.direction === 'DEPART' ? (input.replyToId ?? null) : null,
          transmittalId: input.transmittalId ?? null,
          proofRef: input.proofRef ?? null,
          proofAt: input.proofAt ?? (input.proofRef ? date : null),
          notes: input.notes ?? null,
          confidential: !!input.confidential,
          createdById: user.id,
        },
      });
      await this.events.append(tx, { eventType: EventTypes.MAIL_REGISTERED, entityType: 'MAIL', entityId: m.id, dossierId: m.dossierId, newState: { number: m.number, direction: m.direction, correspondent: m.correspondentOrg ?? m.correspondent, subject: m.confidential ? '(confidentiel)' : m.subject, status, responseDueAt } });
      if (m.assigneeId) await this.notifyAssignee(tx, user, m);
      if (status === 'ENVOYE' && m.replyToId) await this.markReplied(tx, m.replyToId, m.number);
      return m.id;
    });
    return this.get(user, id);
  }

  async update(user: AuthUser, id: string, input: Partial<Omit<MailInput, 'direction' | 'sent'>>) {
    const m = await this.load(user, id);
    this.assertManage(user);
    const dossierId = input.dossierId !== undefined ? input.dossierId : m.dossierId;
    if (input.dossierId && input.dossierId !== m.dossierId) await this.scope.assertDossierAccess(user, input.dossierId);
    await this.assertLinks(m.direction, dossierId, input.replyToId !== undefined ? input.replyToId : m.replyToId, input.transmittalId !== undefined ? input.transmittalId : m.transmittalId);
    if (input.assigneeId && input.assigneeId !== m.assigneeId) await this.assertActiveUser(input.assigneeId);
    const responseRequired = m.direction === 'ARRIVEE' && (input.responseRequired ?? m.responseRequired);
    let responseDueAt = input.responseDueAt !== undefined ? input.responseDueAt : m.responseDueAt;
    if (responseRequired && !responseDueAt) responseDueAt = new Date((input.date ?? m.date).getTime() + ((await this.settings.getNumber('mail.response_days')) || 15) * DAY_MS);
    await this.prisma.$transaction(async (tx) => {
      const u = await tx.mailItem.update({
        where: { id },
        data: {
          date: input.date ?? undefined,
          correspondent: input.correspondent?.trim() || undefined,
          correspondentOrg: input.correspondentOrg,
          subject: input.subject?.trim() || undefined,
          channel: input.channel,
          externalRef: input.externalRef,
          dossierId,
          assigneeId: input.assigneeId,
          responseRequired,
          responseDueAt: responseRequired ? responseDueAt : null,
          replyToId: m.direction === 'DEPART' ? input.replyToId : undefined,
          transmittalId: input.transmittalId,
          proofRef: input.proofRef,
          proofAt: input.proofAt ?? (input.proofRef && !m.proofAt ? new Date() : undefined),
          notes: input.notes,
          confidential: input.confidential,
          // Une nouvelle échéance relance le cycle de rappels.
          ...(input.responseDueAt !== undefined ? { lastReminderAt: null, reminderCount: 0 } : {}),
        },
      });
      await this.events.append(tx, { eventType: EventTypes.MAIL_UPDATED, entityType: 'MAIL', entityId: id, dossierId: u.dossierId ?? m.dossierId, newState: { number: m.number, ...input, subject: u.confidential ? undefined : input.subject } });
      if (input.assigneeId && input.assigneeId !== m.assigneeId) await this.notifyAssignee(tx, user, u);
    });
    return this.get(user, id);
  }

  /** Avancement : pris en charge, répondu, envoyé, classé. L'agent imputé peut faire avancer son courrier. */
  async move(user: AuthUser, id: string, status: MailStatus, comment?: string | null) {
    const m = await this.load(user, id);
    if (m.assigneeId !== user.id) this.assertManage(user);
    if (!canMoveMail(m.direction, m.status, status)) throw new ConflictException({ error: 'INVALID_MAIL_TRANSITION', message: `Passage impossible : ${MAIL_STATUS_LABELS[m.status]} → ${MAIL_STATUS_LABELS[status]}` });
    await this.prisma.$transaction(async (tx) => {
      await tx.mailItem.update({ where: { id }, data: { status, ...(status === 'CLASSE' ? { closedAt: new Date() } : {}), ...(status === 'ENVOYE' && !m.date ? { date: new Date() } : {}) } });
      await this.events.append(tx, { eventType: EventTypes.MAIL_STATUS_CHANGED, entityType: 'MAIL', entityId: id, dossierId: m.dossierId, oldState: { status: m.status }, newState: { number: m.number, status }, reason: comment ?? null });
      if (status === 'ENVOYE' && m.replyToId) await this.markReplied(tx, m.replyToId, m.number);
    });
    return this.get(user, id);
  }

  /** Numérisation du courrier ou preuve de dépôt (EF §15.3). Le fichier est immuable et horodaté. */
  async attach(user: AuthUser, id: string, kind: MailAttachmentKind, file: UploadedFile | undefined) {
    const m = await this.load(user, id);
    if (m.assigneeId !== user.id) this.assertManage(user);
    if (!file || !file.buffer?.length) throw new BadRequestException({ error: 'FILE_REQUIRED', message: 'Fichier manquant (champ « file »)' });
    const max = await this.settings.getNumber('documents.max_size_mb');
    if (file.size > max * 1024 * 1024) throw new PayloadTooLargeException({ error: 'FILE_TOO_LARGE', message: `Fichier trop volumineux (max ${max} Mo)` });
    await this.quotas.assertStorageFor(file.size);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const ext = path.extname(file.originalname).slice(0, 12).replace(/[^.a-zA-Z0-9]/g, '');
    const storageKey = `courrier/${id}/${randomUUID()}${ext}`;
    await this.prisma.$transaction(async (tx) => {
      const a = await tx.mailAttachment.create({ data: { mailId: id, kind, fileName: file.originalname.replace(/[\\/:*?"<>|]/g, '_').slice(0, 200) || 'fichier', mimeType: file.mimetype.slice(0, 120), size: file.size, sha256, storageKey, uploadedById: user.id } });
      if (kind === 'PREUVE' && !m.proofAt) await tx.mailItem.update({ where: { id }, data: { proofAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.MAIL_ATTACHED, entityType: 'MAIL', entityId: id, dossierId: m.dossierId, newState: { number: m.number, attachmentId: a.id, kind, fileName: a.fileName, sha256 } });
      await this.storage.put(storageKey, file.buffer);
    });
    return this.get(user, id);
  }

  async download(user: AuthUser, id: string, attachmentId: string) {
    await this.load(user, id);
    const a = await this.prisma.mailAttachment.findFirst({ where: { id: attachmentId, mailId: id } });
    if (!a) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Pièce introuvable' });
    return { stream: this.storage.stream(a.storageKey), fileName: a.fileName, mimeType: a.mimeType, size: a.size };
  }

  async remindAll(): Promise<number> {
    return this.tenants.forEachServed('mail-reminders', async () => { await this.remindDue(); }, (t, err) => this.logger.error(`Rappels du courrier du cabinet ${t.slug} en échec : ${(err as Error).message}`));
  }

  /** Rappels des réponses au courrier : bientôt dues, puis en retard (à l'agent imputé, sinon à l'enregistreur). */
  async remindDue(now = new Date()): Promise<{ soon: number; overdue: number }> {
    const [soonDays, every] = await Promise.all([this.settings.getNumber('mail.reminder_soon_days'), this.settings.getNumber('mail.reminder_every_days')]);
    const rows = await this.prisma.mailItem.findMany({ where: { direction: 'ARRIVEE', responseRequired: true, status: { in: AWAITING_REPLY }, responseDueAt: { lte: new Date(now.getTime() + (soonDays || 2) * DAY_MS) } } });
    let soon = 0;
    let overdue = 0;
    for (const m of rows) {
      const action = mailReminderAction(m, now, soonDays || 2, every || 3);
      if (!action) continue;
      const late = Math.floor((now.getTime() - m.responseDueAt!.getTime()) / DAY_MS);
      await this.prisma.$transaction(async (tx) => {
        await tx.mailItem.update({ where: { id: m.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: now } });
        await this.events.append(tx, { eventType: EventTypes.MAIL_REMINDED, entityType: 'MAIL', entityId: m.id, dossierId: m.dossierId, actorId: null, newState: { number: m.number, action, responseDueAt: m.responseDueAt } });
        await this.notifications.notify(tx, {
          userIds: [m.assigneeId ?? m.createdById],
          category: 'ATTENTION',
          type: action === 'SOON' ? 'MAIL.RESPONSE_SOON' : 'MAIL.RESPONSE_OVERDUE',
          title: action === 'SOON' ? `Courrier ${m.number} : réponse attendue le ${m.responseDueAt!.toLocaleDateString('fr-FR')}` : `Courrier ${m.number} sans réponse depuis ${Math.max(1, late)} jour(s)`,
          body: `${m.correspondentOrg ?? m.correspondent}${m.confidential ? '' : ` — ${m.subject}`}`,
          link: `/courrier?mail=${m.id}`,
          priority: action === 'OVERDUE' ? 'HAUTE' : undefined,
          dossierId: m.dossierId,
          dedupKey: `mail-reminder:${m.id}:${m.reminderCount + 1}`,
        });
      });
      if (action === 'SOON') soon++;
      else overdue++;
    }
    return { soon, overdue };
  }

  // --- Internes ----------------------------------------------------------------------------------

  /** Visibilité : tout pour le gestionnaire du courrier ; sinon le courrier imputé ou enregistré par soi,
   *  le courrier non confidentiel sans dossier et celui des dossiers du périmètre. */
  private async visibleWhere(user: AuthUser): Promise<Prisma.MailItemWhereInput> {
    if (hasPermission(user, 'mail.manage')) return {};
    const scope = await this.scope.forUser(user);
    return { OR: [{ assigneeId: user.id }, { createdById: user.id }, { confidential: false, dossierId: null }, { confidential: false, dossier: this.scope.dossierWhere(scope, user) }] };
  }

  private async load(user: AuthUser, id: string): Promise<MailRow> {
    const m = await this.prisma.mailItem.findFirst({ where: { AND: [{ id }, await this.visibleWhere(user)] }, include });
    if (!m) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Courrier introuvable' });
    return m;
  }

  private assertManage(user: AuthUser) {
    if (!hasPermission(user, 'mail.manage')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Action réservée à la gestion du courrier ou à l’agent imputé' });
  }

  private async assertActiveUser(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: { deactivatedAt: true } });
    if (!u || u.deactivatedAt) throw new BadRequestException({ error: 'ASSIGNEE_NOT_FOUND', message: 'Agent imputé introuvable ou inactif' });
  }

  private async assertLinks(direction: MailDirection, dossierId: string | null, replyToId: string | null, transmittalId: string | null) {
    if (replyToId) {
      if (direction !== 'DEPART') throw new BadRequestException({ error: 'REPLY_ON_DEPARTURE_ONLY', message: 'Seul un courrier départ peut répondre à un courrier arrivé' });
      const r = await this.prisma.mailItem.findUnique({ where: { id: replyToId }, select: { direction: true } });
      if (!r || r.direction !== 'ARRIVEE') throw new BadRequestException({ error: 'INVALID_REPLY_TO', message: 'Le courrier auquel il est répondu doit être un courrier arrivé' });
    }
    if (transmittalId) {
      const t = await this.prisma.transmittal.findUnique({ where: { id: transmittalId }, select: { dossierId: true } });
      if (!t || t.dossierId !== dossierId) throw new BadRequestException({ error: 'TRANSMITTAL_NOT_IN_DOSSIER', message: 'Le bordereau doit appartenir au dossier rattaché' });
    }
  }

  private async markReplied(tx: Tx, arrivalId: string, replyNumber: string) {
    const a = await tx.mailItem.findUnique({ where: { id: arrivalId }, select: { status: true, number: true, dossierId: true } });
    if (!a || !AWAITING_REPLY.includes(a.status)) return;
    await tx.mailItem.update({ where: { id: arrivalId }, data: { status: 'REPONDU' } });
    await this.events.append(tx, { eventType: EventTypes.MAIL_STATUS_CHANGED, entityType: 'MAIL', entityId: arrivalId, dossierId: a.dossierId, oldState: { status: a.status }, newState: { number: a.number, status: 'REPONDU', reply: replyNumber } });
  }

  private async notifyAssignee(tx: Tx, actor: AuthUser, m: { id: string; number: string; assigneeId: string | null; correspondent: string; correspondentOrg: string | null; subject: string; responseDueAt: Date | null; dossierId: string | null; confidential: boolean }) {
    await this.notifications.notify(tx, {
      userIds: [m.assigneeId],
      excludeUserId: actor.id,
      category: 'DOSSIER',
      type: 'MAIL.ASSIGNED',
      title: `Courrier ${m.number} imputé`,
      body: [`${m.correspondentOrg ?? m.correspondent}${m.confidential ? '' : ` — ${m.subject}`}`, m.responseDueAt ? `Réponse attendue le ${m.responseDueAt.toLocaleDateString('fr-FR')}.` : null].filter(Boolean).join('\n'),
      link: `/courrier?mail=${m.id}`,
      dossierId: m.dossierId,
    });
  }

  private serialize(m: MailRow, now = new Date()) {
    return { ...m, statusLabel: MAIL_STATUS_LABELS[m.status], next: nextMailStatuses(m.direction, m.status), overdue: isMailOverdue(m, now) };
  }
}
