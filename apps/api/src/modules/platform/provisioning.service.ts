import { ConflictException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient as PlatformPrismaClient, Tenant } from '.prisma/platform-client';
import { mkdir } from 'node:fs/promises';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PlatformPrismaService } from '../../common/platform/platform-prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { TenantDatabases } from '../../common/tenancy/tenant-databases.service';
import { TenantRegistry, toTenantContext } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';
import { sectorProfile } from './sector-profiles';
import { bootstrapReferenceData, ensureCabinetAdmin, ensureCabinetStructure } from './tenant-bootstrap';
import { migrateTenantDatabase } from './tenant-migrator';
import { dbNameFor } from './tenant-rules';

/** Données d'inscription conservées sur le cabinet jusqu'au provisionnement. */
export interface SignupData {
  requestedPlan?: string;
  admin: { email: string; firstName: string; lastName: string; phone?: string | null; passwordHash?: string };
  adminUserId?: string;
  acceptedTermsAt?: string;
}

/**
 * Provisionnement d'un cabinet : base PostgreSQL dédiée, schéma à jour, référentiels,
 * structure minimale (siège, direction) et compte administrateur. Chaque étape est idempotente :
 * relancer le provisionnement reprend là où il s'est arrêté (et sert aussi de resynchronisation).
 */
@Injectable()
export class ProvisioningService implements OnModuleDestroy {
  private readonly logger = new Logger('Provisioning');
  private readonly env = loadEnv();
  private readonly inProgress = new Set<string>();
  private admin: PlatformPrismaClient | null = null;

  constructor(
    private readonly platform: PlatformPrismaService,
    private readonly databases: TenantDatabases,
    private readonly registry: TenantRegistry,
    private readonly storage: StorageService,
    private readonly events: EventLogService,
  ) {}

  /** Connexion disposant du droit CREATEDB (par défaut : celle de la base plateforme). */
  private adminClient(): Pick<PlatformPrismaClient, '$queryRaw' | '$executeRawUnsafe'> {
    if (!this.env.PROVISIONING_DATABASE_URL) return this.platform;
    this.admin ??= new PlatformPrismaClient({ datasourceUrl: this.env.PROVISIONING_DATABASE_URL });
    return this.admin;
  }

  async onModuleDestroy(): Promise<void> {
    await this.admin?.$disconnect();
  }

  async provision(tenantId: string): Promise<Tenant> {
    if (this.inProgress.has(tenantId)) throw new ConflictException({ error: 'PROVISIONING_IN_PROGRESS', message: 'Provisionnement déjà en cours pour ce cabinet' });
    this.inProgress.add(tenantId);
    const started = Date.now();
    try {
      let tenant = await this.platform.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const dbName = tenant.dbName ?? dbNameFor(tenant.slug);
      if (!tenant.dbName) tenant = await this.platform.tenant.update({ where: { id: tenantId }, data: { dbName } });

      await this.createDatabase(dbName);
      await migrateTenantDatabase(this.databases.urlFor(dbName), this.env.TENANT_SCHEMA_PATH);

      const client = this.databases.client(dbName);
      const signup = (tenant.signup ?? null) as SignupData | null;
      const profile = sectorProfile(tenant.sector);
      const ref = await bootstrapReferenceData(client, { city: tenant.city, sector: tenant.sector });
      const structure = await ensureCabinetStructure(client, { city: tenant.city, address: tenant.address, phone: tenant.phone });
      let adminUserId = signup?.adminUserId;
      if (signup?.admin && !adminUserId) {
        if (!signup.admin.passwordHash) throw new Error('Mot de passe administrateur absent des données d’inscription');
        adminUserId = await ensureCabinetAdmin(
          client,
          { email: signup.admin.email, firstName: signup.admin.firstName, lastName: signup.admin.lastName, phone: signup.admin.phone ?? null, jobTitle: profile.adminJobTitle, passwordHash: signup.admin.passwordHash, mustChangePassword: false },
          structure,
          ref.roleIds,
        );
      }
      await mkdir(this.storage.tenantRoot(tenant.slug), { recursive: true });

      const firstTime = !tenant.provisionedAt;
      // Le hash du mot de passe n'a plus lieu d'être conservé côté plateforme.
      const cleanedSignup = signup ? { ...signup, admin: { ...signup.admin, passwordHash: undefined }, adminUserId } : undefined;
      tenant = await this.platform.tenant.update({
        where: { id: tenantId },
        data: { provisionedAt: tenant.provisionedAt ?? new Date(), provisioningError: null, ...(cleanedSignup ? { signup: JSON.parse(JSON.stringify(cleanedSignup)) } : {}) },
      });
      if (firstTime && tenant.dbName) {
        const ctx = toTenantContext(tenant);
        await this.registry.runAs(ctx, () =>
          this.events.appendNow({ eventType: EventTypes.CABINET_PROVISIONED, entityType: 'CABINET', entityId: tenant.id, actorId: null, newState: { slug: tenant.slug, name: tenant.name, plan: tenant.plan, adminUserId } }),
        );
      }
      this.registry.invalidate(tenant.slug);
      this.logger.log(`Cabinet ${tenant.slug} provisionné (${dbName}) en ${Date.now() - started} ms`);
      return tenant;
    } catch (err) {
      const message = (err as Error).message.slice(0, 2000);
      await this.platform.tenant.update({ where: { id: tenantId }, data: { provisioningError: message } }).catch(() => undefined);
      this.logger.error(`Provisionnement du cabinet ${tenantId} en échec : ${message}`);
      throw err;
    } finally {
      this.inProgress.delete(tenantId);
    }
  }

  private async createDatabase(dbName: string): Promise<void> {
    const db = this.adminClient();
    const exists = await db.$queryRaw<{ n: number }[]>`SELECT 1 AS n FROM pg_database WHERE datname = ${dbName}`;
    if (exists.length > 0) return;
    // dbName est validé (^[a-z0-9_]+$) par TenantDatabases.urlFor → identifiant sûr.
    this.databases.urlFor(dbName);
    await db.$executeRawUnsafe(`CREATE DATABASE "${dbName}" ENCODING 'UTF8' TEMPLATE template0`);
  }
}
