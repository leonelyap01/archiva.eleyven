import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { hash as argonHash } from '@node-rs/argon2';
import { PlatformPrisma, PlatformPrismaService, type BusinessSector, type Plan, type Tenant, type TenantStatus } from '../../common/platform/platform-prisma.service';
import { TenantDatabases } from '../../common/tenancy/tenant-databases.service';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { TenantRegistry, toTenantContext } from '../../common/tenancy/tenant-registry.service';
import { appUrl, loadEnv } from '../../config/env';
import { assertPasswordPolicy, AuthService, hashPassword } from '../auth/auth.service';
import { temporaryPassword } from '../users/users.service';
import { PlatformEventsService, PlatformEventTypes } from './platform-events.service';
import { PlatformMailer } from './platform-mailer.service';
import { COUNTRY } from './country-profile';
import { ProvisioningService, SignupData } from './provisioning.service';
import { sectorProfile } from './sector-profiles';
import { daysLeft, PLANS, slugError, suggestSlug } from './tenant-rules';

const DAY = 86_400_000;

export interface SignupInput {
  slug: string;
  sector?: BusinessSector;
  cabinet: { name: string; legalName?: string | null; orderNumber?: string | null; taxNumber?: string | null; tradeRegister?: string | null; city: string; address?: string | null; phone: string; email: string };
  plan: Plan;
  admin: { firstName: string; lastName: string; email: string; phone?: string | null; password: string };
}

export interface TenantPatch {
  name?: string;
  legalName?: string | null;
  sector?: BusinessSector;
  orderNumber?: string | null;
  taxNumber?: string | null;
  tradeRegister?: string | null;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  contactEmail?: string;
  plan?: Plan;
  maxUsers?: number | null;
  storageQuotaMb?: number | null;
  trialEndsAt?: Date | null;
  paidUntil?: Date | null;
  notes?: string | null;
}

/** Console plateforme : inscriptions, décisions, formules, consommation des cabinets. */
@Injectable()
export class TenantsService {
  private readonly env = loadEnv();

  constructor(
    private readonly platform: PlatformPrismaService,
    private readonly events: PlatformEventsService,
    private readonly provisioning: ProvisioningService,
    private readonly registry: TenantRegistry,
    private readonly databases: TenantDatabases,
    private readonly mailer: PlatformMailer,
    private readonly tenantEvents: EventLogService,
    private readonly auth: AuthService,
  ) {}

  // --- Inscription publique ------------------------------------------------------

  async checkSlug(slug: string, name?: string) {
    const normalized = slug.trim().toLowerCase();
    const error = slugError(normalized);
    const taken = !error && !!(await this.platform.tenant.findUnique({ where: { slug: normalized }, select: { id: true } }));
    let suggestion: string | null = null;
    if (error || taken) {
      const base = suggestSlug(name || normalized || 'cabinet');
      for (let i = 0; i < 20 && !suggestion; i++) {
        const candidate = i === 0 ? base : `${base.slice(0, 36)}-${i + 1}`;
        if (!slugError(candidate) && !(await this.platform.tenant.findUnique({ where: { slug: candidate }, select: { id: true } }))) suggestion = candidate;
      }
    }
    return { slug: normalized, available: !error && !taken, reason: error ?? (taken ? 'Ce code est déjà utilisé' : null), suggestion };
  }

  async signup(input: SignupInput) {
    const slug = input.slug.trim().toLowerCase();
    const error = slugError(slug);
    if (error) throw new BadRequestException({ error: 'INVALID_SLUG', message: error });
    assertPasswordPolicy(input.admin.password);
    const sector: BusinessSector = input.sector ?? 'FONCIER';
    const profile = sectorProfile(sector);
    const orderNumber = input.cabinet.orderNumber?.trim() || null;
    if (profile.orderRequired && !orderNumber) {
      throw new BadRequestException({ error: 'ORDER_NUMBER_REQUIRED', message: `Le ${profile.orderLabel.toLowerCase()} est obligatoire pour le secteur ${profile.label}` });
    }
    if (orderNumber) {
      const duplicate = await this.platform.tenant.findFirst({ where: { orderNumber: { equals: orderNumber, mode: 'insensitive' }, status: { notIn: ['REJECTED', 'ARCHIVED'] } }, select: { id: true } });
      if (duplicate) throw new ConflictException({ error: 'ORDER_NUMBER_TAKEN', message: 'Une organisation est déjà inscrite (ou en cours d’inscription) avec ce numéro d’ordre ou d’agrément' });
    }

    const signup: SignupData = {
      requestedPlan: input.plan,
      acceptedTermsAt: new Date().toISOString(),
      admin: {
        email: input.admin.email.toLowerCase().trim(),
        firstName: input.admin.firstName.trim(),
        lastName: input.admin.lastName.trim(),
        phone: input.admin.phone ?? null,
        passwordHash: await argonHash(input.admin.password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 }),
      },
    };
    let tenant: Tenant;
    try {
      tenant = await this.platform.$transaction(async (tx) => {
        const created = await tx.tenant.create({
          data: {
            slug,
            name: input.cabinet.name.trim(),
            legalName: input.cabinet.legalName ?? null,
            sector,
            orderNumber,
            taxNumber: input.cabinet.taxNumber ?? null,
            tradeRegister: input.cabinet.tradeRegister ?? null,
            country: COUNTRY.code,
            city: input.cabinet.city.trim(),
            address: input.cabinet.address ?? null,
            phone: input.cabinet.phone.trim(),
            contactEmail: input.cabinet.email.toLowerCase().trim(),
            plan: input.plan,
            status: 'PENDING',
            signup: signup as unknown as PlatformPrisma.InputJsonValue,
          },
        });
        await this.events.append(tx, {
          eventType: PlatformEventTypes.TENANT_SIGNUP,
          entityType: 'TENANT',
          entityId: created.id,
          actorId: null,
          newState: { slug, name: created.name, sector, orderNumber, city: created.city, plan: input.plan, admin: signup.admin.email },
        });
        return created;
      });
    } catch (err) {
      if (err instanceof PlatformPrisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({ error: 'SLUG_TAKEN', message: 'Ce code d’espace est déjà utilisé' });
      }
      throw err;
    }

    const operators = await this.platform.platformUser.findMany({ where: { active: true }, select: { email: true } });
    void this.mailer.send(
      operators.map((o) => o.email),
      `Nouvelle inscription : ${tenant.name}`,
      `L’organisation « ${tenant.name} » (${tenant.city}) demande l’ouverture d’un espace ARCHIVA.\nSecteur : ${profile.label}${orderNumber ? `\nN° Ordre / agrément : ${orderNumber}` : ''}\nCode demandé : ${slug}\nFormule : ${PLANS[input.plan].label}\n\nÀ vérifier puis valider dans la console : ${appUrl(this.env, `/plateforme/cabinets/${tenant.id}`)}`,
    );
    const checkHint = orderNumber ? `Notre équipe vérifie les informations fournies (n° ${orderNumber})` : 'Notre équipe vérifie les informations de votre organisation';
    void this.mailer.send(
      [tenant.contactEmail, signup.admin.email],
      'Demande d’inscription reçue',
      `Bonjour ${signup.admin.firstName},\n\nNous avons bien reçu la demande d’ouverture de l’espace ARCHIVA pour « ${tenant.name} » (${profile.label}).\n${checkHint} ; vous recevrez un e-mail dès l’activation de votre espace.`,
    );
    return { id: tenant.id, slug: tenant.slug, sector, status: tenant.status, message: 'Inscription enregistrée : elle sera activée après validation par notre équipe.' };
  }

  // --- Console -------------------------------------------------------------------

  async list(q: { status?: TenantStatus; q?: string }) {
    const where: PlatformPrisma.TenantWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? { OR: ['name', 'slug', 'city', 'orderNumber', 'taxNumber', 'tradeRegister', 'contactEmail'].map((f) => ({ [f]: { contains: q.q, mode: 'insensitive' } })) }
        : {}),
    };
    const rows = await this.platform.tenant.findMany({ where, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 500 });
    return rows.map((t) => this.present(t));
  }

  async get(id: string) {
    const t = await this.find(id);
    const usage = t.provisionedAt && t.dbName ? await this.usage(t.dbName).catch((err: Error) => ({ error: err.message })) : null;
    const admin = (t.signup as SignupData | null)?.admin;
    return { ...this.present(t), signup: t.signup ? { ...(t.signup as object), admin: admin ? { ...admin, passwordHash: undefined } : undefined } : null, usage };
  }

  async stats() {
    const now = new Date();
    const [byStatus, byPlan, expiring] = await Promise.all([
      this.platform.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
      this.platform.tenant.groupBy({ by: ['plan'], where: { status: 'ACTIVE' }, _count: { _all: true } }),
      this.platform.tenant.count({
        where: {
          status: 'ACTIVE',
          OR: [
            { plan: 'ESSAI', trialEndsAt: { lte: new Date(now.getTime() + 7 * DAY) } },
            { plan: { not: 'ESSAI' }, paidUntil: { lte: new Date(now.getTime() + 15 * DAY) } },
          ],
        },
      }),
    ]);
    return {
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      activeByPlan: Object.fromEntries(byPlan.map((r) => [r.plan, r._count._all])),
      expiringSoon: expiring,
    };
  }

  /** Validation d'une inscription : formule, quotas, puis provisionnement (réessayable). */
  async approve(id: string, input: { plan?: Plan; paidUntil?: Date | null; notes?: string | null }, operatorId: string) {
    const before = await this.find(id);
    if (before.status !== 'PENDING' && !(before.status === 'ACTIVE' && !before.provisionedAt)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: `Ce cabinet n’est pas en attente de validation (${before.status})` });
    }
    const requested = (before.signup as SignupData | null)?.requestedPlan as Plan | undefined;
    const plan: Plan = input.plan ?? requested ?? before.plan;
    const def = PLANS[plan];
    const now = new Date();
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id },
        data: {
          plan,
          maxUsers: def.maxUsers,
          storageQuotaMb: def.storageQuotaMb,
          trialEndsAt: plan === 'ESSAI' ? (before.trialEndsAt ?? new Date(now.getTime() + (def.trialDays ?? 30) * DAY)) : null,
          paidUntil: plan === 'ESSAI' ? null : (input.paidUntil ?? before.paidUntil ?? null),
          approvedAt: before.approvedAt ?? now,
          approvedById: before.approvedById ?? operatorId,
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_APPROVED, entityType: 'TENANT', entityId: id, oldState: { status: before.status, plan: before.plan }, newState: { plan } });
    });

    try {
      await this.provisioning.provision(id);
    } catch (err) {
      await this.events.appendNow({ eventType: PlatformEventTypes.TENANT_PROVISIONING_FAILED, entityType: 'TENANT', entityId: id, reason: (err as Error).message.slice(0, 500) });
      throw err;
    }
    const tenant = await this.platform.$transaction(async (tx) => {
      const updated = await tx.tenant.update({ where: { id }, data: { status: 'ACTIVE' } });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_PROVISIONED, entityType: 'TENANT', entityId: id, newState: { status: 'ACTIVE', dbName: updated.dbName } });
      return updated;
    });
    this.registry.invalidate(tenant.slug);

    const admin = (tenant.signup as SignupData | null)?.admin;
    const loginUrl = appUrl(this.env, `/login?cabinet=${tenant.slug}`, tenant.slug);
    void this.mailer.send(
      [tenant.contactEmail, admin?.email ?? ''],
      'Votre espace ARCHIVA est ouvert',
      `Bonjour${admin ? ` ${admin.firstName}` : ''},\n\nL’espace ARCHIVA du cabinet « ${tenant.name} » est activé (formule ${PLANS[tenant.plan].label}${tenant.trialEndsAt ? `, essai jusqu’au ${tenant.trialEndsAt.toISOString().slice(0, 10)}` : ''}).\n\nCode cabinet : ${tenant.slug}\nIdentifiant : ${admin?.email ?? tenant.contactEmail}\nConnexion : ${loginUrl}\n\nDepuis l’Administration, créez les comptes de vos collaborateurs, vos agences et vos services.`,
    );
    return this.get(id);
  }

  /** Relance le provisionnement (reprise après erreur, ou resynchronisation après mise à jour). */
  async reprovision(id: string) {
    const t = await this.find(id);
    if (t.status !== 'ACTIVE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un cabinet actif peut être resynchronisé ; validez d’abord l’inscription' });
    await this.provisioning.provision(id);
    await this.events.appendNow({ eventType: PlatformEventTypes.TENANT_PROVISIONED, entityType: 'TENANT', entityId: id, newState: { resync: true } });
    return this.get(id);
  }

  async reject(id: string, reason: string) {
    const before = await this.find(id);
    if (before.status !== 'PENDING') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seule une inscription en attente peut être refusée' });
    const signup = before.signup as SignupData | null;
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id },
        data: { status: 'REJECTED', rejectedReason: reason, signup: signup ? (JSON.parse(JSON.stringify({ ...signup, admin: { ...signup.admin, passwordHash: undefined } })) as PlatformPrisma.InputJsonValue) : undefined },
      });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_REJECTED, entityType: 'TENANT', entityId: id, oldState: { status: before.status }, newState: { status: 'REJECTED' }, reason });
    });
    this.registry.invalidate(before.slug);
    void this.mailer.send([before.contactEmail, signup?.admin.email ?? ''], 'Demande d’inscription non retenue', `Bonjour,\n\nLa demande d’ouverture d’un espace ARCHIVA pour « ${before.name} » n’a pas pu être acceptée.\nMotif : ${reason}\n\nVous pouvez nous répondre pour compléter votre dossier.`);
    return this.get(id);
  }

  async suspend(id: string, reason: string) {
    const before = await this.find(id);
    if (before.status !== 'ACTIVE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un cabinet actif peut être suspendu' });
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendReason: reason } });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_SUSPENDED, entityType: 'TENANT', entityId: id, oldState: { status: before.status }, newState: { status: 'SUSPENDED' }, reason });
    });
    this.registry.invalidate(before.slug);
    void this.mailer.send(before.contactEmail, 'Accès suspendu', `Bonjour,\n\nL’accès à l’espace ARCHIVA du cabinet « ${before.name} » est suspendu.\nMotif : ${reason}\n\nVos données sont conservées. Contactez-nous pour rétablir l’accès.`);
    return this.get(id);
  }

  async reactivate(id: string, reason?: string) {
    const before = await this.find(id);
    if (before.status !== 'SUSPENDED') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un cabinet suspendu peut être réactivé' });
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id }, data: { status: 'ACTIVE', suspendedAt: null, suspendReason: null } });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_REACTIVATED, entityType: 'TENANT', entityId: id, oldState: { status: before.status, suspendReason: before.suspendReason }, newState: { status: 'ACTIVE' }, reason });
    });
    this.registry.invalidate(before.slug);
    void this.mailer.send(before.contactEmail, 'Accès rétabli', `Bonjour,\n\nL’accès à l’espace ARCHIVA du cabinet « ${before.name} » est rétabli.`);
    return this.get(id);
  }

  /** Résiliation : accès fermé définitivement ; la base est conservée (rétention, restitution des données). */
  async archive(id: string, reason: string) {
    const before = await this.find(id);
    if (!['ACTIVE', 'SUSPENDED'].includes(before.status)) throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un cabinet actif ou suspendu peut être résilié' });
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id }, data: { status: 'ARCHIVED' } });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_ARCHIVED, entityType: 'TENANT', entityId: id, oldState: { status: before.status }, newState: { status: 'ARCHIVED', dbName: before.dbName }, reason });
    });
    this.registry.invalidate(before.slug);
    return this.get(id);
  }

  /**
   * Support : le gérant a perdu l'accès (mot de passe oublié, compte verrouillé). Un mot de passe
   * provisoire est généré pour le compte gérant (ou, à défaut, le premier administrateur actif),
   * à changer à la connexion ; ses sessions sont fermées. Tracé dans les deux journaux.
   */
  async resetAdminAccess(id: string, reason: string) {
    const t = await this.find(id);
    if (t.status !== 'ACTIVE' || !t.dbName || !t.provisionedAt) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un cabinet actif peut être débloqué' });
    }
    const db = this.databases.client(t.dbName);
    const signup = t.signup as SignupData | null;
    const admin =
      (signup?.adminUserId ? await db.user.findFirst({ where: { id: signup.adminUserId, deactivatedAt: null } }) : null) ??
      (await db.user.findFirst({ where: { deactivatedAt: null, roles: { some: { role: { code: 'ADMIN' } } } }, orderBy: { createdAt: 'asc' } }));
    if (!admin) throw new NotFoundException({ error: 'NO_ADMIN', message: 'Aucun administrateur actif dans ce cabinet' });

    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    await this.registry.runAs(toTenantContext(t), () =>
      db.$transaction(async (tx) => {
        await tx.user.update({ where: { id: admin.id }, data: { passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
        await tx.session.updateMany({ where: { userId: admin.id, revokedAt: null }, data: { revokedAt: new Date() } });
        await this.tenantEvents.append(tx, { eventType: EventTypes.ADMIN_PASSWORD_RESET, entityType: 'USER', entityId: admin.id, actorId: null, newState: { by: 'SUPPORT_SIGTAF' }, reason });
      }).then(() => this.auth.invalidateUser(admin.id)),
    );
    await this.events.appendNow({ eventType: PlatformEventTypes.TENANT_ADMIN_ACCESS_RESET, entityType: 'TENANT', entityId: id, newState: { adminEmail: admin.email }, reason });
    void this.mailer.send(
      admin.email,
      'Réinitialisation de votre accès',
      `Bonjour ${admin.firstName},\n\nÀ votre demande, l’équipe ARCHIVA a réinitialisé l’accès de votre compte dans l’espace « ${t.name} ».\nUn mot de passe provisoire vous est communiqué par l’équipe ARCHIVA ; vous devrez le changer à la connexion.\n\nCode cabinet : ${t.slug}\nConnexion : ${appUrl(this.env, `/login?cabinet=${t.slug}`, t.slug)}\n\nSi vous n’êtes pas à l’origine de cette demande, contactez-nous immédiatement.`,
    );
    return { email: admin.email, name: `${admin.firstName} ${admin.lastName}`, temporaryPassword: password };
  }

  async update(id: string, patch: TenantPatch) {
    const before = await this.find(id);
    const data: PlatformPrisma.TenantUpdateInput = {};
    for (const key of ['name', 'legalName', 'sector', 'orderNumber', 'taxNumber', 'tradeRegister', 'city', 'address', 'phone', 'contactEmail', 'maxUsers', 'storageQuotaMb', 'trialEndsAt', 'paidUntil', 'notes'] as const) {
      if (patch[key] !== undefined) (data as Record<string, unknown>)[key] = patch[key];
    }
    if (patch.plan && patch.plan !== before.plan) {
      const def = PLANS[patch.plan];
      data.plan = patch.plan;
      if (patch.maxUsers === undefined) data.maxUsers = def.maxUsers;
      if (patch.storageQuotaMb === undefined) data.storageQuotaMb = def.storageQuotaMb;
      if (patch.plan === 'ESSAI' && patch.trialEndsAt === undefined && !before.trialEndsAt) data.trialEndsAt = new Date(Date.now() + (def.trialDays ?? 30) * DAY);
    }
    const changedKeys = Object.keys(data) as (keyof Tenant)[];
    if (changedKeys.length === 0) return this.get(id);
    const oldState = Object.fromEntries(changedKeys.map((k) => [k, before[k]]));
    await this.platform.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id }, data });
      await this.events.append(tx, { eventType: PlatformEventTypes.TENANT_UPDATED, entityType: 'TENANT', entityId: id, oldState, newState: data });
    });
    this.registry.invalidate(before.slug);
    return this.get(id);
  }

  // --- Internes ------------------------------------------------------------------

  private async find(id: string): Promise<Tenant> {
    const t = await this.platform.tenant.findUnique({ where: { id } });
    if (!t) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Cabinet introuvable' });
    return t;
  }

  private present(t: Tenant) {
    const now = new Date();
    const { signup: _signup, ...rest } = t;
    const admin = (t.signup as SignupData | null)?.admin;
    const profile = sectorProfile(t.sector);
    return {
      ...rest,
      sectorLabel: profile.label,
      modules: profile.modules,
      adminEmail: admin?.email ?? null,
      adminName: admin ? `${admin.firstName} ${admin.lastName}` : null,
      planLabel: PLANS[t.plan].label,
      access: this.registry.stateOf(t, now),
      trialDaysLeft: t.plan === 'ESSAI' ? daysLeft(t.trialEndsAt, now) : null,
      subscriptionDaysLeft: t.plan !== 'ESSAI' ? daysLeft(t.paidUntil, now) : null,
    };
  }

  /** Consommation lue directement dans la base du cabinet. */
  private async usage(dbName: string) {
    const db = this.databases.client(dbName);
    const [users, activeUsers, dossiers, openDossiers, storage, last] = await Promise.all([
      db.user.count(),
      db.user.count({ where: { deactivatedAt: null } }),
      db.dossier.count(),
      db.dossier.count({ where: { status: { in: ['EN_QUALIFICATION', 'EN_COURS'] } } }),
      db.documentVersion.aggregate({ _sum: { size: true }, _count: { _all: true } }),
      db.event.findFirst({ where: { actorId: { not: null } }, orderBy: { seq: 'desc' }, select: { occurredAt: true } }),
    ]);
    return {
      users,
      activeUsers,
      dossiers,
      openDossiers,
      documentVersions: storage._count._all,
      storageMb: Math.round(((storage._sum.size ?? 0) / 1024 / 1024) * 10) / 10,
      lastActivityAt: last?.occurredAt ?? null,
    };
  }
}
