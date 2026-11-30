import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { randomBytes, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';
import { AuthUser } from '../auth/auth.types';
import { isPrivateAddress, nextAttempt, openSecret, sealSecret, signWebhook, WEBHOOK_EVENTS, webhookPayload } from './integration-rules';

const AUTO_DISABLE_AFTER = 50;

/**
 * Webhooks (intégrations avancées) : les événements du journal d'audit choisis par le cabinet sont
 * transmis, signés (HMAC-SHA256 horodaté), aux systèmes tiers ; relances espacées puis abandon ;
 * destinations internes interdites (SSRF) ; aucune redirection suivie. Le même job purge les
 * enregistrements d'idempotence et l'historique ancien.
 */
@Injectable()
export class WebhooksService implements OnModuleInit {
  private readonly logger = new Logger('Webhooks');
  private readonly env = loadEnv();
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  private get masterKey(): string {
    return this.env.DATA_ENCRYPTION_KEY ?? this.env.JWT_ACCESS_SECRET;
  }

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    const job = new CronJob(this.env.INTEGRATIONS_CRON, () => void this.runAll());
    this.scheduler.addCronJob('webhooks', job);
    job.start();
  }

  async runAll(): Promise<void> {
    await this.tenants
      .forEachServed('webhooks', async () => void (await this.run()), (t, err) => this.logger.error(`Webhooks du cabinet ${t.slug} en échec : ${(err as Error).message}`))
      .catch((err) => this.logger.error((err as Error).message));
  }

  async run(): Promise<{ queued: number; delivered: number; failed: number }> {
    const tenant = currentTenant().slug;
    if (this.running.has(tenant)) return { queued: 0, delivered: 0, failed: 0 };
    this.running.add(tenant);
    try {
      const queued = await this.collect();
      const { delivered, failed } = await this.deliver();
      await this.cleanup();
      return { queued, delivered, failed };
    } finally {
      this.running.delete(tenant);
    }
  }

  // --- Administration ---

  async list() {
    const rows = await this.prisma.webhookEndpoint.findMany({ orderBy: { createdAt: 'desc' } });
    const stats = await this.prisma.webhookDelivery.groupBy({ by: ['endpointId', 'status'], _count: { _all: true } });
    return rows.map((r) => ({
      id: r.id, name: r.name, url: r.url, events: r.events, active: r.active, consecutiveFailures: r.consecutiveFailures, createdAt: r.createdAt, updatedAt: r.updatedAt,
      deliveries: Object.fromEntries(stats.filter((s) => s.endpointId === r.id).map((s) => [s.status, s._count._all])),
    }));
  }

  async create(actor: AuthUser, input: { name: string; url: string; events: string[] }) {
    await this.assertDestination(input.url);
    const events = this.validEvents(input.events);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const last = await this.prisma.event.aggregate({ _max: { seq: true } });
    const ep = await this.prisma.$transaction(async (tx) => {
      const e = await tx.webhookEndpoint.create({ data: { name: input.name, url: input.url, events, secretEnc: sealSecret(secret, this.masterKey), lastSeq: last._max.seq ?? 0n, createdById: actor.id } });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_WEBHOOK_CREATED, entityType: 'WEBHOOK', entityId: e.id, newState: { name: e.name, url: e.url, events } });
      return e;
    });
    return { id: ep.id, name: ep.name, url: ep.url, events, secret };
  }

  async update(id: string, patch: { name?: string; url?: string; events?: string[]; active?: boolean }) {
    const ep = await this.find(id);
    if (patch.url) await this.assertDestination(patch.url);
    const data: Prisma.WebhookEndpointUpdateInput = { ...(patch.name ? { name: patch.name } : {}), ...(patch.url ? { url: patch.url } : {}), ...(patch.events ? { events: this.validEvents(patch.events) } : {}), ...(patch.active !== undefined ? { active: patch.active, consecutiveFailures: 0 } : {}) };
    // Réactivation : on repart des événements récents plutôt que de rejouer tout l'arriéré.
    if (patch.active && !ep.active) data.lastSeq = (await this.prisma.event.aggregate({ _max: { seq: true } }))._max.seq ?? 0n;
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.webhookEndpoint.update({ where: { id }, data });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_WEBHOOK_UPDATED, entityType: 'WEBHOOK', entityId: id, oldState: { name: ep.name, url: ep.url, events: ep.events, active: ep.active }, newState: { name: e.name, url: e.url, events: e.events, active: e.active } });
      return { id: e.id, name: e.name, url: e.url, events: e.events, active: e.active };
    });
  }

  async rotateSecret(id: string) {
    await this.find(id);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.update({ where: { id }, data: { secretEnc: sealSecret(secret, this.masterKey) } });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_WEBHOOK_UPDATED, entityType: 'WEBHOOK', entityId: id, newState: { secretRotated: true } });
    });
    return { secret };
  }

  async remove(id: string) {
    const ep = await this.find(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.delete({ where: { id } });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_WEBHOOK_DELETED, entityType: 'WEBHOOK', entityId: id, oldState: { name: ep.name, url: ep.url, events: ep.events } });
    });
  }

  async deliveries(q: { endpointId?: string; status?: string; page: number; pageSize: number }) {
    const where: Prisma.WebhookDeliveryWhereInput = { ...(q.endpointId ? { endpointId: q.endpointId } : {}), ...(q.status ? { status: q.status } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.webhookDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { endpoint: { select: { name: true } } } }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize, pageCount: Math.max(1, Math.ceil(total / q.pageSize)) };
  }

  async retry(deliveryId: string) {
    const d = await this.prisma.webhookDelivery.findUnique({ where: { id: deliveryId } });
    if (!d) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Livraison introuvable' });
    await this.prisma.webhookDelivery.update({ where: { id: deliveryId }, data: { status: 'PENDING', nextAttemptAt: new Date(), attempts: 0 } });
    await this.deliver({ ids: [deliveryId] });
    return this.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
  }

  /** Envoie un événement de test (« PING ») immédiatement et renvoie le résultat. */
  async test(id: string) {
    const ep = await this.find(id);
    const eventId = randomUUID();
    const d = await this.prisma.webhookDelivery.create({ data: { endpointId: ep.id, eventId, eventType: 'PING', payload: { id: eventId, type: 'PING', occurredAt: new Date().toISOString(), cabinet: currentTenant().slug, dossier: null, data: { message: 'Test de réception ARCHIVA' } } } });
    await this.deliver({ ids: [d.id] });
    return this.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } });
  }

  // --- Traitement ---

  /** Crée les livraisons des nouveaux événements du journal pour chaque point actif. */
  private async collect(): Promise<number> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({ where: { active: true } });
    let queued = 0;
    for (const ep of endpoints) {
      const batch = await this.prisma.event.findMany({ where: { seq: { gt: ep.lastSeq } }, orderBy: { seq: 'asc' }, take: 500, select: { id: true, seq: true, eventType: true, occurredAt: true, dossierId: true, newState: true } });
      if (!batch.length) continue;
      const wanted = batch.filter((e) => ep.events.includes(e.eventType));
      if (wanted.length) {
        const dossiers = await this.prisma.dossier.findMany({ where: { id: { in: wanted.map((e) => e.dossierId).filter((x): x is string => !!x) } }, select: { id: true, reference: true, status: true } });
        const r = await this.prisma.webhookDelivery.createMany({
          data: wanted.map((e) => {
            const d = dossiers.find((x) => x.id === e.dossierId);
            return { endpointId: ep.id, eventId: e.id, eventType: e.eventType, payload: webhookPayload({ eventId: e.id, eventType: e.eventType, occurredAt: e.occurredAt, tenant: currentTenant().slug, dossier: d ? { reference: d.reference, status: d.status } : null, newState: e.newState }) as Prisma.InputJsonValue };
          }),
          skipDuplicates: true,
        });
        queued += r.count;
      }
      await this.prisma.webhookEndpoint.update({ where: { id: ep.id }, data: { lastSeq: batch[batch.length - 1].seq } });
    }
    return queued;
  }

  private async deliver(opts: { ids?: string[] } = {}): Promise<{ delivered: number; failed: number }> {
    const due = await this.prisma.webhookDelivery.findMany({
      where: opts.ids ? { id: { in: opts.ids } } : { status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: new Date() }, endpoint: { active: true } },
      include: { endpoint: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    let delivered = 0;
    let failed = 0;
    for (const d of due) {
      const body = JSON.stringify(d.payload);
      let status = 0;
      let error: string | null = null;
      try {
        await this.assertDestination(d.endpoint.url);
        const res = await fetch(d.endpoint.url, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
          headers: {
            'content-type': 'application/json',
            'user-agent': 'ARCHIVA-Webhooks/1.0',
            'x-sigtaf-event': d.eventType,
            'x-sigtaf-delivery': d.id,
            'x-sigtaf-signature': signWebhook(body, openSecret(d.endpoint.secretEnc, this.masterKey)),
          },
          body,
        });
        status = res.status;
        if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`.trim();
      } catch (err) {
        error = (err as Error).message.slice(0, 300);
      }
      const attempts = d.attempts + 1;
      if (!error) {
        delivered++;
        await this.prisma.webhookDelivery.update({ where: { id: d.id }, data: { status: 'SUCCESS', attempts, lastStatusCode: status, lastError: null, deliveredAt: new Date() } });
        await this.prisma.webhookEndpoint.update({ where: { id: d.endpointId }, data: { consecutiveFailures: 0 } });
      } else {
        failed++;
        const next = nextAttempt(attempts);
        await this.prisma.webhookDelivery.update({ where: { id: d.id }, data: { status: next ? 'FAILED' : 'ABANDONED', attempts, lastStatusCode: status || null, lastError: error, nextAttemptAt: next ?? d.nextAttemptAt } });
        const ep = await this.prisma.webhookEndpoint.update({ where: { id: d.endpointId }, data: { consecutiveFailures: { increment: 1 } } });
        if (ep.active && ep.consecutiveFailures >= AUTO_DISABLE_AFTER) {
          await this.prisma.webhookEndpoint.update({ where: { id: ep.id }, data: { active: false } });
          await this.events.appendNow({ eventType: EventTypes.INTEGRATION_WEBHOOK_UPDATED, entityType: 'WEBHOOK', entityId: ep.id, actorId: null, newState: { active: false }, reason: `Désactivé automatiquement après ${AUTO_DISABLE_AFTER} échecs consécutifs` });
        }
      }
    }
    return { delivered, failed };
  }

  private async cleanup(): Promise<void> {
    const now = Date.now();
    await this.prisma.idempotencyRecord.deleteMany({ where: { createdAt: { lt: new Date(now - 7 * 86_400_000) } } });
    await this.prisma.webhookDelivery.deleteMany({ where: { status: 'SUCCESS', createdAt: { lt: new Date(now - 30 * 86_400_000) } } });
  }

  private async find(id: string) {
    const ep = await this.prisma.webhookEndpoint.findUnique({ where: { id } });
    if (!ep) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Webhook introuvable' });
    return ep;
  }

  private validEvents(events: string[]): string[] {
    const list = [...new Set(events)];
    if (!list.length || list.some((e) => !(e in WEBHOOK_EVENTS))) throw new BadRequestException({ error: 'INVALID_EVENTS', message: 'Événements inconnus', allowed: Object.keys(WEBHOOK_EVENTS) });
    return list;
  }

  /** HTTPS obligatoire (sauf développement) et destination publique uniquement. */
  private async assertDestination(raw: string): Promise<void> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new BadRequestException({ error: 'INVALID_URL', message: 'URL invalide' });
    }
    const allowPrivate = this.env.WEBHOOKS_ALLOW_PRIVATE;
    if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) throw new BadRequestException({ error: 'INVALID_URL', message: 'Le webhook doit utiliser HTTPS' });
    if (url.username || url.password) throw new BadRequestException({ error: 'INVALID_URL', message: 'Identifiants interdits dans l’URL' });
    if (allowPrivate) return;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
    if (!addresses.length) throw new BadRequestException({ error: 'INVALID_URL', message: 'Nom de domaine introuvable' });
    if (addresses.some(isPrivateAddress)) throw new BadRequestException({ error: 'PRIVATE_DESTINATION', message: 'Destination interne interdite' });
  }
}
