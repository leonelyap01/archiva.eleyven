import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import nodemailer, { Transporter } from 'nodemailer';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';

/**
 * File d'envoi d'e-mails : les messages sont d'abord persistés (email_outbox) dans la
 * transaction métier, puis expédiés par un job chaque minute avec reprise sur erreur.
 */
@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger('Email');
  private readonly env = loadEnv();
  private transporter: Transporter | null = null;
  private readonly running = new Set<string>();
  static readonly MAX_ATTEMPTS = 5;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  get configured(): boolean {
    return !!this.env.SMTP_HOST;
  }

  onModuleInit(): void {
    if (!this.configured) {
      this.logger.warn('SMTP_HOST non défini : les e-mails ne seront pas envoyés (notifications internes uniquement).');
      return;
    }
    this.transporter = nodemailer.createTransport({
      host: this.env.SMTP_HOST,
      port: this.env.SMTP_PORT,
      secure: this.env.SMTP_SECURE,
      auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS ?? '' } : undefined,
    });
    if (this.env.NODE_ENV !== 'test') {
      const job = new CronJob('*/1 * * * *', () => void this.flushAll());
      this.scheduler.addCronJob('email-outbox', job);
      job.start();
    }
  }

  /** Met un e-mail en file (dans la transaction appelante). */
  async enqueue(tx: Tx, input: { toEmail: string; toUserId?: string; subject: string; text: string; html?: string; notificationId?: string }) {
    return tx.emailOutbox.create({ data: { ...input, status: this.configured ? 'PENDING' : 'SKIPPED' } });
  }

  /** Vide la file d'envoi de chaque cabinet servi. */
  async flushAll(): Promise<void> {
    if (!this.transporter) return;
    await this.tenants
      .forEachServed(
        'email',
        async () => {
          await this.flush();
        },
        (t, err) => this.logger.error(`File e-mail du cabinet ${t.slug} en échec : ${(err as Error).message}`),
      )
      .catch((err) => this.logger.error(`File e-mail : ${(err as Error).message}`));
  }

  /** Expédie les messages en attente du cabinet courant ; renvoie le nombre d'envois réussis. */
  async flush(limit = 50): Promise<{ sent: number; failed: number }> {
    const tenant = currentTenant().slug;
    if (this.running.has(tenant) || !this.transporter) return { sent: 0, failed: 0 };
    this.running.add(tenant);
    let sent = 0;
    let failed = 0;
    try {
      const pending = await this.prisma.emailOutbox.findMany({
        where: { status: 'PENDING', attempts: { lt: EmailService.MAX_ATTEMPTS } },
        orderBy: { createdAt: 'asc' },
        take: limit,
      });
      for (const mail of pending) {
        try {
          await this.transporter.sendMail({ from: this.env.SMTP_FROM, to: mail.toEmail, subject: mail.subject, text: mail.text, html: mail.html ?? undefined });
          await this.prisma.emailOutbox.update({ where: { id: mail.id }, data: { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
          if (mail.notificationId) await this.prisma.notification.updateMany({ where: { id: mail.notificationId }, data: { emailStatus: 'SENT' } });
          sent++;
        } catch (err) {
          const attempts = mail.attempts + 1;
          const final = attempts >= EmailService.MAX_ATTEMPTS;
          await this.prisma.emailOutbox.update({ where: { id: mail.id }, data: { attempts, lastError: String((err as Error).message).slice(0, 500), status: final ? 'FAILED' : 'PENDING' } });
          if (final && mail.notificationId) await this.prisma.notification.updateMany({ where: { id: mail.notificationId }, data: { emailStatus: 'FAILED' } });
          failed++;
          this.logger.warn(`Envoi e-mail échoué (${attempts}/${EmailService.MAX_ATTEMPTS}) → ${mail.toEmail}: ${(err as Error).message}`);
        }
      }
    } finally {
      this.running.delete(tenant);
    }
    return { sent, failed };
  }

  async stats() {
    const rows = await this.prisma.emailOutbox.groupBy({ by: ['status'], _count: { _all: true } });
    return { configured: this.configured, host: this.env.SMTP_HOST ?? null, byStatus: Object.fromEntries(rows.map((r) => [r.status, r._count._all])) };
  }
}
