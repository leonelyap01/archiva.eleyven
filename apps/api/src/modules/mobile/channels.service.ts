import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { appUrl, loadEnv } from '../../config/env';
import { sendPush, VapidKeys } from './web-push';

const MAX_ATTEMPTS = 5;

/** Numéro ivoirien au format international (+225 + 10 chiffres), ou null. */
export function normalizeCiPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  const local = digits.startsWith('225') && digits.length === 13 ? digits.slice(3) : digits;
  return /^0\d{9}$/.test(local) ? `+225${local}` : null;
}

/**
 * Canaux mobiles des notifications (CDC §17 « push et autres canaux intégrables ») : file
 * `channel_outbox` alimentée dans la transaction de la notification, vidée par un job par cabinet.
 * Push : Web Push chiffré (VAPID). SMS : passerelle HTTP configurable, réservée aux priorités hautes.
 */
@Injectable()
export class ChannelsService implements OnModuleInit {
  private readonly logger = new Logger('Canaux');
  private readonly env = loadEnv();
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  get pushConfigured(): boolean {
    return !!this.env.WEB_PUSH_PUBLIC_KEY && !!this.env.WEB_PUSH_PRIVATE_KEY;
  }

  get smsConfigured(): boolean {
    return this.env.SMS_PROVIDER === 'http' && !!this.env.SMS_API_URL;
  }

  get vapid(): VapidKeys | null {
    return this.pushConfigured ? { publicKey: this.env.WEB_PUSH_PUBLIC_KEY!, privateKey: this.env.WEB_PUSH_PRIVATE_KEY!, subject: this.env.WEB_PUSH_SUBJECT } : null;
  }

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test' || (!this.pushConfigured && !this.smsConfigured)) return;
    const job = new CronJob(this.env.INTEGRATIONS_CRON, () => void this.flushAll());
    this.scheduler.addCronJob('channels', job);
    job.start();
  }

  async flushAll(): Promise<void> {
    await this.tenants
      .forEachServed('channels', async () => void (await this.flush()), (t, err) => this.logger.error(`Canaux mobiles du cabinet ${t.slug} en échec : ${(err as Error).message}`))
      .catch((err) => this.logger.error((err as Error).message));
  }

  /** Envoie les messages en attente du cabinet courant (optionnellement d'un seul destinataire). */
  async flush(opts: { userId?: string; limit?: number } = {}): Promise<{ sent: number; failed: number }> {
    const tenant = currentTenant().slug;
    if (this.running.has(tenant)) return { sent: 0, failed: 0 };
    this.running.add(tenant);
    let sent = 0;
    let failed = 0;
    try {
      const pending = await this.prisma.channelOutbox.findMany({ where: { status: 'PENDING', attempts: { lt: MAX_ATTEMPTS }, ...(opts.userId ? { userId: opts.userId } : {}) }, orderBy: { createdAt: 'asc' }, take: opts.limit ?? 100 });
      if (!pending.length) return { sent, failed };
      const notifications = await this.prisma.notification.findMany({ where: { id: { in: pending.map((p) => p.notificationId) } }, select: { id: true, title: true, body: true, link: true, priority: true, category: true } });
      for (const item of pending) {
        const n = notifications.find((x) => x.id === item.notificationId);
        let error: string | null = n ? null : 'Notification introuvable';
        if (n && item.channel === 'push') error = await this.push(item.userId, n);
        if (n && item.channel === 'sms') error = await this.sms(item.userId, n);
        const attempts = item.attempts + 1;
        await this.prisma.channelOutbox.update({
          where: { id: item.id },
          data: error ? { attempts, lastError: error.slice(0, 500), status: attempts >= MAX_ATTEMPTS || error.startsWith('SKIP:') ? (error.startsWith('SKIP:') ? 'SKIPPED' : 'FAILED') : 'PENDING' } : { attempts, status: 'SENT', sentAt: new Date(), lastError: null },
        });
        if (error) failed++;
        else sent++;
      }
    } finally {
      this.running.delete(tenant);
    }
    return { sent, failed };
  }

  private async push(userId: string, n: { id: string; title: string; body: string | null; link: string | null; priority: string; category: string }): Promise<string | null> {
    const keys = this.vapid;
    if (!keys) return 'SKIP: push non configuré';
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId, revokedAt: null } });
    if (!subs.length) return 'SKIP: aucun appareil abonné';
    const payload = {
      title: n.title,
      body: (n.body ?? '').split('\n')[0].slice(0, 180),
      url: appUrl(this.env, n.link ?? '/', currentTenant().slug),
      tag: n.id,
      priority: n.priority,
    };
    let delivered = 0;
    const errors: string[] = [];
    for (const s of subs) {
      const r = await sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload, keys, { urgency: n.priority === 'CRITIQUE' || n.priority === 'HAUTE' ? 'high' : 'normal' });
      if (r.ok) {
        delivered++;
        await this.prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSuccessAt: new Date(), failures: 0 } });
      } else {
        errors.push(`${r.status} ${r.error ?? ''}`.trim());
        await this.prisma.pushSubscription.update({ where: { id: s.id }, data: { failures: { increment: 1 }, ...(r.gone ? { revokedAt: new Date() } : {}) } });
      }
    }
    return delivered ? null : errors.join(' ; ') || 'échec';
  }

  /** Envoi direct d'un SMS (utilisé notamment pour les codes OTP de signature de bornage, EF-FO-12). */
  async sendSms(rawPhone: string | null | undefined, text: string): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
    if (!this.smsConfigured) return { ok: false, error: 'SMS_NOT_CONFIGURED' };
    const clean = (rawPhone ?? '').replace(/[\s.-]/g, '');
    const to = normalizeCiPhone(rawPhone) ?? (/^\+\d{8,15}$/.test(clean) ? clean : null);
    if (!to) return { ok: false, error: 'INVALID_PHONE' };
    try {
      const res = await fetch(this.env.SMS_API_URL!, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.env.SMS_API_TOKEN ? { authorization: `Bearer ${this.env.SMS_API_TOKEN}` } : {}) },
        body: JSON.stringify({ from: this.env.SMS_SENDER, to, text }),
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok ? { ok: true, to } : { ok: false, error: `HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}` };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  private async sms(userId: string, n: { title: string; link: string | null }): Promise<string | null> {
    if (!this.smsConfigured) return 'SKIP: SMS non configuré';
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    const text = `${n.title}`.slice(0, 150) + (n.link ? ` ${appUrl(this.env, n.link, currentTenant().slug)}` : '');
    const r = await this.sendSms(user?.phone, text);
    if (r.ok) return null;
    if (r.error === 'INVALID_PHONE') return 'SKIP: numéro de téléphone absent ou invalide';
    return r.error;
  }
}
