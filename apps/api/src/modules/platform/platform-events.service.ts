import { Injectable } from '@nestjs/common';
import { RequestContextStore } from '../../common/context/request-context';
import { PlatformPrisma, PlatformPrismaService } from '../../common/platform/platform-prisma.service';

export const PlatformEventTypes = {
  OPERATOR_LOGIN_SUCCESS: 'PLATFORM.LOGIN_SUCCESS',
  OPERATOR_LOGIN_FAILED: 'PLATFORM.LOGIN_FAILED',
  OPERATOR_LOCKED: 'PLATFORM.ACCOUNT_LOCKED',
  OPERATOR_CREATED: 'PLATFORM.OPERATOR_CREATED',
  OPERATOR_UPDATED: 'PLATFORM.OPERATOR_UPDATED',
  TENANT_SIGNUP: 'TENANT.SIGNUP',
  TENANT_APPROVED: 'TENANT.APPROVED',
  TENANT_REJECTED: 'TENANT.REJECTED',
  TENANT_PROVISIONED: 'TENANT.PROVISIONED',
  TENANT_PROVISIONING_FAILED: 'TENANT.PROVISIONING_FAILED',
  TENANT_SUSPENDED: 'TENANT.SUSPENDED',
  TENANT_REACTIVATED: 'TENANT.REACTIVATED',
  TENANT_ARCHIVED: 'TENANT.ARCHIVED',
  TENANT_UPDATED: 'TENANT.UPDATED',
  TENANT_ADMIN_ACCESS_RESET: 'TENANT.ADMIN_ACCESS_RESET',
} as const;

export type PlatformEventType = (typeof PlatformEventTypes)[keyof typeof PlatformEventTypes];

export interface PlatformEventInput {
  eventType: PlatformEventType;
  entityType: 'TENANT' | 'OPERATOR';
  entityId: string;
  tenantId?: string | null;
  actorId?: string | null;
  oldState?: unknown;
  newState?: unknown;
  reason?: string | null;
}

type Db = Pick<PlatformPrismaService, 'platformEvent'> | PlatformPrisma.TransactionClient;

function json(value: unknown): PlatformPrisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value)) as PlatformPrisma.InputJsonValue;
}

/** Journal d'audit de la plateforme (décisions sur les cabinets, connexions des opérateurs). */
@Injectable()
export class PlatformEventsService {
  constructor(private readonly platform: PlatformPrismaService) {}

  async append(db: Db, input: PlatformEventInput): Promise<void> {
    const ctx = RequestContextStore.get();
    await db.platformEvent.create({
      data: {
        eventType: input.eventType,
        entityType: input.entityType,
        entityId: input.entityId,
        tenantId: input.tenantId ?? (input.entityType === 'TENANT' ? input.entityId : null),
        actorId: input.actorId === undefined ? (ctx?.platformUserId ?? null) : input.actorId,
        oldState: json(input.oldState),
        newState: json(input.newState),
        reason: input.reason ?? null,
        requestId: ctx?.requestId ?? null,
        ip: ctx?.ip?.slice(0, 64) ?? null,
      },
    });
  }

  appendNow(input: PlatformEventInput): Promise<void> {
    return this.append(this.platform, input);
  }

  async list(q: { tenantId?: string; page: number; pageSize: number }) {
    const where = q.tenantId ? { tenantId: q.tenantId } : {};
    const [rows, total] = await Promise.all([
      this.platform.platformEvent.findMany({ where, orderBy: { seq: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.platform.platformEvent.count({ where }),
    ]);
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
    const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((x): x is string => !!x))];
    const [actors, tenants] = await Promise.all([
      this.platform.platformUser.findMany({ where: { id: { in: actorIds } }, select: { id: true, firstName: true, lastName: true, email: true } }),
      this.platform.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, slug: true, name: true } }),
    ]);
    const actorById = new Map(actors.map((a) => [a.id, a]));
    const tenantById = new Map(tenants.map((t) => [t.id, t]));
    return {
      items: rows.map((r) => ({ ...r, seq: r.seq.toString(), actor: r.actorId ? (actorById.get(r.actorId) ?? null) : null, tenant: r.tenantId ? (tenantById.get(r.tenantId) ?? null) : null })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  /** Recalcule la chaîne d'empreintes (même formule que le trigger) et signale la première rupture. */
  async verify() {
    const rows = await this.platform.$queryRaw<{ seq: bigint; ok: boolean; linked: boolean }[]>`
      SELECT seq,
             hash = encode(digest(
               coalesce("prevHash", '') || '|' || "eventType" || '|' || "entityType" || '|' || "entityId"::text
               || '|' || coalesce("tenantId"::text, '') || '|' || coalesce("actorId"::text, '')
               || '|' || to_char("occurredAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
               || '|' || coalesce("oldState"::text, '') || '|' || coalesce("newState"::text, '')
               || '|' || coalesce(reason, ''), 'sha256'), 'hex') AS ok,
             "prevHash" IS NOT DISTINCT FROM lag(hash) OVER (ORDER BY seq) AS linked
      FROM platform_events ORDER BY seq`;
    const broken = rows.find((r) => !r.ok || !r.linked);
    return { valid: !broken, checked: rows.length, firstBrokenSeq: broken ? broken.seq.toString() : null, checkedAt: new Date() };
  }
}
