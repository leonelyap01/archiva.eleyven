import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ApiClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { ALL_PERMISSIONS, AuthUser } from '../auth/auth.types';
import { hashPassword } from '../auth/auth.service';
import { ApiScope, API_SCOPES, generateApiKey } from './integration-rules';

export interface CreateApiClientInput {
  name: string;
  scopes: ApiScope[];
  defaultOwnerId: string;
  defaultBranchId: string;
  partnerId?: string | null;
  expiresAt?: Date | null;
}

/** Clients d'intégration : création (clé affichée une seule fois), révocation, authentification. */
@Injectable()
export class ApiClientsService {
  private lastTouch = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
  ) {}

  async list() {
    const rows = await this.prisma.apiClient.findMany({ orderBy: { createdAt: 'desc' } });
    const ids = [...new Set(rows.flatMap((r) => [r.defaultOwnerId, r.createdById]))];
    const [users, partners, branches] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }),
      this.prisma.partner.findMany({ where: { id: { in: rows.map((r) => r.partnerId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      this.prisma.branch.findMany({ select: { id: true, code: true, name: true } }),
    ]);
    const u = (id: string) => users.find((x) => x.id === id) ?? null;
    return rows.map((r) => ({
      id: r.id, name: r.name, keyPrefix: r.keyPrefix, scopes: r.scopes, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, expiresAt: r.expiresAt, revokedAt: r.revokedAt,
      defaultOwner: u(r.defaultOwnerId), createdBy: u(r.createdById), partner: partners.find((p) => p.id === r.partnerId) ?? null, defaultBranch: branches.find((b) => b.id === r.defaultBranchId) ?? null,
    }));
  }

  async create(actor: AuthUser, input: CreateApiClientInput) {
    const scopes = [...new Set(input.scopes)];
    if (!scopes.length || scopes.some((s) => !(s in API_SCOPES))) throw new BadRequestException({ error: 'INVALID_SCOPES', message: 'Portées inconnues' });
    const [owner, branch, partner] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: input.defaultOwnerId, deactivatedAt: null, serviceAccount: false }, select: { id: true, orgUnitId: true } }),
      this.prisma.branch.findUnique({ where: { id: input.defaultBranchId }, select: { id: true } }),
      input.partnerId ? this.prisma.partner.findUnique({ where: { id: input.partnerId }, select: { id: true } }) : Promise.resolve(null),
    ]);
    if (!owner?.orgUnitId) throw new BadRequestException({ error: 'INVALID_OWNER', message: 'Le destinataire des demandes doit être un collaborateur actif rattaché à une unité' });
    if (!branch) throw new BadRequestException({ error: 'INVALID_BRANCH', message: 'Succursale inconnue' });
    if (input.partnerId && !partner) throw new BadRequestException({ error: 'INVALID_PARTNER', message: 'Partenaire inconnu' });

    const role = await this.prisma.role.findUnique({ where: { code: 'INTEGRATION' }, select: { id: true } });
    if (!role) throw new ConflictException({ error: 'ROLE_MISSING', message: 'Rôle INTEGRATION absent : lancer la mise à jour des référentiels' });
    const { key, prefix, hash } = generateApiKey(currentTenant().slug);
    const client = await this.prisma.$transaction(async (tx) => {
      // Compte de service : pas de mot de passe utilisable, pas de licence, droits limités par les portées.
      const user = await tx.user.create({
        data: { email: `api-${randomBytes(6).toString('hex')}@integrations.sigtaf`, passwordHash: await hashPassword(randomBytes(32).toString('base64url')), firstName: 'Intégration', lastName: input.name.slice(0, 80), jobTitle: 'Compte technique (API)', serviceAccount: true, mustChangePassword: false, orgUnitId: owner.orgUnitId, branchId: branch.id, roles: { create: { roleId: role.id } } },
      });
      const c = await tx.apiClient.create({ data: { name: input.name, keyPrefix: prefix, keyHash: hash, scopes, serviceUserId: user.id, partnerId: input.partnerId ?? null, defaultOwnerId: owner.id, defaultBranchId: branch.id, createdById: actor.id, expiresAt: input.expiresAt ?? null } });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_API_CLIENT_CREATED, entityType: 'API_CLIENT', entityId: c.id, newState: { name: c.name, keyPrefix: prefix, scopes, partnerId: c.partnerId, expiresAt: c.expiresAt } });
      return c;
    });
    return { id: client.id, name: client.name, keyPrefix: prefix, scopes, key };
  }

  async revoke(actor: AuthUser, id: string, reason: string) {
    const c = await this.prisma.apiClient.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Client d’intégration introuvable' });
    if (c.revokedAt) return { ok: true };
    await this.prisma.$transaction(async (tx) => {
      await tx.apiClient.update({ where: { id }, data: { revokedAt: new Date(), revokedById: actor.id } });
      await tx.user.update({ where: { id: c.serviceUserId }, data: { deactivatedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.INTEGRATION_API_CLIENT_REVOKED, entityType: 'API_CLIENT', entityId: id, newState: { name: c.name, keyPrefix: c.keyPrefix }, reason });
    });
    return { ok: true };
  }

  /** Clé valide → client et compte de service (droits du rôle INTEGRATION). */
  async authenticate(hash: string): Promise<{ client: ApiClient; user: AuthUser } | null> {
    const client = await this.prisma.apiClient.findUnique({ where: { keyHash: hash } });
    if (!client || client.revokedAt || (client.expiresAt && client.expiresAt < new Date())) return null;
    const u = await this.prisma.user.findUnique({ where: { id: client.serviceUserId }, include: { roles: { include: { role: { include: { permissions: true } } } } } });
    if (!u || u.deactivatedAt) return null;
    const permissions = new Set<string>();
    for (const ur of u.roles) {
      if (ur.role.code === 'ADMIN') permissions.add(ALL_PERMISSIONS);
      for (const p of ur.role.permissions) permissions.add(p.permissionCode);
    }
    // Horodatage d'utilisation, au plus une écriture par minute et par clé.
    const last = this.lastTouch.get(client.id) ?? 0;
    if (Date.now() - last > 60_000) {
      this.lastTouch.set(client.id, Date.now());
      await this.prisma.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } });
    }
    return {
      client,
      user: { id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName, hierarchyLevel: u.hierarchyLevel, orgUnitId: u.orgUnitId, branchId: u.branchId, managerId: u.managerId, roles: u.roles.map((r) => r.role.code), permissions: [...permissions], sessionId: `api:${client.id}`, mustChangePassword: false, tenant: currentTenant().slug },
    };
  }
}
