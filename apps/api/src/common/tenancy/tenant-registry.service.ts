import { HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Tenant } from '.prisma/platform-client';
import { ACCESS_MESSAGES, accessState, AccessState } from '../../modules/platform/tenant-rules';
import { RequestContextStore } from '../context/request-context';
import { PlatformPrismaService } from '../platform/platform-prisma.service';
import { TenantContext } from './tenant-context';

const TTL_MS = 30_000;

export function toTenantContext(t: Tenant): TenantContext {
  if (!t.dbName) throw new Error(`Cabinet ${t.slug} sans base de données`);
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    sector: t.sector,
    dbName: t.dbName,
    status: t.status,
    plan: t.plan,
    maxUsers: t.maxUsers,
    storageQuotaMb: t.storageQuotaMb,
    trialEndsAt: t.trialEndsAt,
    paidUntil: t.paidUntil,
    city: t.city,
  };
}

export class TenantAccessException extends HttpException {
  constructor(
    readonly state: Exclude<AccessState, 'OK'>,
    slug?: string,
  ) {
    const def = ACCESS_MESSAGES[state];
    super({ error: `TENANT_${state}`, message: def.message, tenant: slug }, def.status);
  }
}

/**
 * Registre des cabinets (lecture de la base plateforme avec cache court) et exécution
 * d'un traitement « dans » un cabinet (contexte dédié → base du cabinet).
 */
@Injectable()
export class TenantRegistry {
  private readonly bySlug = new Map<string, { tenant: Tenant | null; expires: number }>();

  constructor(private readonly platform: PlatformPrismaService) {}

  async findBySlug(slug: string): Promise<Tenant | null> {
    const key = slug.trim().toLowerCase();
    const hit = this.bySlug.get(key);
    if (hit && hit.expires > Date.now()) return hit.tenant;
    const tenant = await this.platform.tenant.findUnique({ where: { slug: key } });
    this.bySlug.set(key, { tenant, expires: Date.now() + TTL_MS });
    return tenant;
  }

  /** Invalide le cache (après une décision de la console plateforme). */
  invalidate(slug?: string): void {
    if (slug) this.bySlug.delete(slug);
    else this.bySlug.clear();
  }

  stateOf(t: Tenant, now = new Date()): AccessState {
    return accessState(t, now);
  }

  /**
   * Résout un cabinet pour un accès utilisateur. Un cabinet expiré (essai / abonnement) reste
   * consultable en lecture seule si `allowExpired` ; les autres états bloquent.
   */
  async resolve(slug: string | undefined, opts: { allowExpired: boolean }): Promise<{ tenant: TenantContext; state: AccessState }> {
    if (!slug) throw new NotFoundException({ error: 'TENANT_REQUIRED', message: 'Indiquez le code de votre cabinet' });
    const t = await this.findBySlug(slug);
    if (!t) throw new NotFoundException({ error: 'TENANT_UNKNOWN', message: 'Cabinet inconnu : vérifiez le code cabinet' });
    const state = this.stateOf(t);
    if (state !== 'OK') {
      const expired = state === 'TRIAL_EXPIRED' || state === 'SUBSCRIPTION_EXPIRED';
      if (!expired || !opts.allowExpired) throw new TenantAccessException(state, t.slug);
    }
    return { tenant: toTenantContext(t), state };
  }

  /** Cabinets servis (actifs et provisionnés), y compris ceux en lecture seule. */
  async listServed(): Promise<TenantContext[]> {
    const rows = await this.platform.tenant.findMany({ where: { status: 'ACTIVE', dbName: { not: null }, provisionedAt: { not: null } }, orderBy: { createdAt: 'asc' } });
    return rows.map(toTenantContext);
  }

  /** Exécute `fn` dans le contexte du cabinet (toutes les lectures/écritures vont dans sa base). */
  runAs<T>(tenant: TenantContext, fn: () => Promise<T>, requestId?: string): Promise<T> {
    return RequestContextStore.run({ tenant, requestId, actorId: undefined, sessionId: undefined }, fn);
  }

  /** Exécute `fn` pour chaque cabinet servi, en isolant les erreurs d'un cabinet. */
  async forEachServed(label: string, fn: (tenant: TenantContext) => Promise<void>, onError: (tenant: TenantContext, err: unknown) => void): Promise<number> {
    const tenants = await this.listServed();
    for (const tenant of tenants) {
      try {
        await this.runAs(tenant, () => fn(tenant), `${label}-${tenant.slug}-${Date.now()}`);
      } catch (err) {
        onError(tenant, err);
      }
    }
    return tenants.length;
  }
}
