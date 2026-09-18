import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { HierarchyLevel, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QuotaService } from '../../common/tenancy/quota.service';
import { userSummarySelect } from '../../common/selects';
import { Pagination, paged, skipTake } from '../../common/validation/zod';
import { assertPasswordPolicy, AuthService, hashPassword } from '../auth/auth.service';

export interface UserInput {
  email: string;
  password?: string;
  firstName: string;
  lastName: string;
  jobTitle?: string | null;
  phone?: string | null;
  matricule?: string | null;
  hierarchyLevel: HierarchyLevel;
  orgUnitId?: string | null;
  branchId?: string | null;
  managerId?: string | null;
  hourlyCost?: number | null;
  roleCodes: string[];
}

export interface UserListQuery extends Pagination {
  q?: string;
  orgUnitId?: string;
  branchId?: string;
  managerId?: string;
  active?: boolean;
}

/** Mot de passe temporaire conforme à la politique (lettres + chiffres, ≥ 10 caractères). */
export function temporaryPassword(): string {
  return `Sig-${randomBytes(8).toString('base64url')}7a`;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly auth: AuthService,
    private readonly quotas: QuotaService,
  ) {}

  async list(q: UserListQuery) {
    const where: Prisma.UserWhereInput = {
      // Les comptes techniques des intégrations sont gérés depuis l'onglet Intégrations.
      serviceAccount: false,
      ...(q.orgUnitId ? { orgUnitId: q.orgUnitId } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.managerId ? { managerId: q.managerId } : {}),
      ...(q.active === undefined ? {} : { deactivatedAt: q.active ? null : { not: null } }),
      ...(q.q
        ? {
            OR: [
              { firstName: { contains: q.q, mode: 'insensitive' } },
              { lastName: { contains: q.q, mode: 'insensitive' } },
              { email: { contains: q.q, mode: 'insensitive' } },
              { matricule: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: userSummarySelect, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], ...skipTake(q) }),
      this.prisma.user.count({ where }),
    ]);
    return paged(items, total, q);
  }

  async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: userSummarySelect });
    if (!user) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Utilisateur introuvable' });
    return user;
  }

  async create(input: UserInput) {
    const password = input.password ?? temporaryPassword();
    assertPasswordPolicy(password);
    await this.assertManagerNotSelf(null, input.managerId);
    await this.quotas.assertCanAddUser();
    const roleIds = await this.resolveRoles(input.roleCodes);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: input.email.toLowerCase().trim(),
          passwordHash: await hashPassword(password),
          firstName: input.firstName,
          lastName: input.lastName,
          jobTitle: input.jobTitle ?? null,
          phone: input.phone ?? null,
          matricule: input.matricule ?? null,
          hierarchyLevel: input.hierarchyLevel,
          orgUnitId: input.orgUnitId ?? null,
          branchId: input.branchId ?? null,
          managerId: input.managerId ?? null,
          hourlyCost: input.hourlyCost ?? null,
          mustChangePassword: true,
          roles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
        select: userSummarySelect,
      });
      await this.events.append(tx, {
        eventType: EventTypes.ADMIN_CREATED,
        entityType: 'USER',
        entityId: created.id,
        newState: { email: created.email, hierarchyLevel: created.hierarchyLevel, roles: input.roleCodes },
      });
      return created;
    });
    return { user, temporaryPassword: input.password ? undefined : password };
  }

  async update(id: string, patch: Partial<Omit<UserInput, 'email' | 'password' | 'roleCodes'>>) {
    const before = await this.prisma.user.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Utilisateur introuvable' });
    await this.assertManagerNotSelf(id, patch.managerId);
    const data: Prisma.UserUpdateInput = {};
    for (const key of ['firstName', 'lastName', 'jobTitle', 'phone', 'matricule', 'hierarchyLevel', 'hourlyCost'] as const) {
      if (patch[key] !== undefined) (data as Record<string, unknown>)[key] = patch[key];
    }
    if (patch.orgUnitId !== undefined) data.orgUnit = patch.orgUnitId ? { connect: { id: patch.orgUnitId } } : { disconnect: true };
    if (patch.branchId !== undefined) data.branch = patch.branchId ? { connect: { id: patch.branchId } } : { disconnect: true };
    if (patch.managerId !== undefined) data.manager = patch.managerId ? { connect: { id: patch.managerId } } : { disconnect: true };

    const diff = diffStates(before as unknown as Record<string, unknown>, patch as Record<string, unknown>);
    const user = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id }, data, select: userSummarySelect });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'USER', entityId: id, oldState: diff.old, newState: diff.new });
      return updated;
    });
    this.auth.invalidateUser(id);
    return user;
  }

  async setActive(id: string, active: boolean, reason?: string, actorId?: string) {
    if (!active && id === actorId) {
      throw new BadRequestException({ error: 'SELF_DEACTIVATION', message: 'Vous ne pouvez pas désactiver votre propre compte' });
    }
    const before = await this.get(id);
    if (active === !before.deactivatedAt) return before;
    if (active) await this.quotas.assertCanAddUser();
    const user = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id }, data: { deactivatedAt: active ? null : new Date() }, select: userSummarySelect });
      if (!active) await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.events.append(tx, {
        eventType: active ? EventTypes.ADMIN_UPDATED : EventTypes.ADMIN_DEACTIVATED,
        entityType: 'USER',
        entityId: id,
        oldState: { active: !before.deactivatedAt },
        newState: { active },
        reason,
      });
      return updated;
    });
    this.auth.invalidateUser(id);
    return user;
  }

  async setRoles(id: string, roleCodes: string[]) {
    const before = await this.get(id);
    const roleIds = await this.resolveRoles(roleCodes);
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: id, roleId })) });
      await this.events.append(tx, {
        eventType: EventTypes.ADMIN_ROLES_CHANGED,
        entityType: 'USER',
        entityId: id,
        oldState: { roles: before.roles.map((r) => r.role.code) },
        newState: { roles: roleCodes },
      });
      return tx.user.findUniqueOrThrow({ where: { id }, select: userSummarySelect });
    });
    this.auth.invalidateUser(id);
    return user;
  }

  async resetPassword(id: string, actorId?: string) {
    // Réinitialiser son propre mot de passe fermerait sa session sans que personne ne connaisse le nouveau.
    if (id === actorId) {
      throw new BadRequestException({ error: 'SELF_RESET', message: 'Pour votre propre compte, utilisez « Changer le mot de passe » dans votre menu' });
    }
    await this.get(id);
    const password = temporaryPassword();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_PASSWORD_RESET, entityType: 'USER', entityId: id });
    });
    this.auth.invalidateUser(id);
    return { temporaryPassword: password };
  }

  // --- Rôles & permissions ---------------------------------------------------

  listRoles() {
    return this.prisma.role.findMany({ include: { permissions: { select: { permissionCode: true } }, _count: { select: { users: true } } }, orderBy: { code: 'asc' } });
  }

  listPermissions() {
    return this.prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] });
  }

  async createRole(input: { code: string; name: string; description?: string | null; permissionCodes: string[] }) {
    await this.assertPermissionsExist(input.permissionCodes);
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: { code: input.code.toUpperCase(), name: input.name, description: input.description ?? null, permissions: { create: input.permissionCodes.map((permissionCode) => ({ permissionCode })) } },
        include: { permissions: true },
      });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'ROLE', entityId: role.id, newState: { code: role.code, permissions: input.permissionCodes } });
      return role;
    });
  }

  async updateRole(id: string, input: { name?: string; description?: string | null; permissionCodes?: string[] }) {
    const before = await this.prisma.role.findUnique({ where: { id }, include: { permissions: true } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Rôle introuvable' });
    if (input.permissionCodes) await this.assertPermissionsExist(input.permissionCodes);
    const role = await this.prisma.$transaction(async (tx) => {
      if (input.permissionCodes) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({ data: input.permissionCodes.map((permissionCode) => ({ roleId: id, permissionCode })) });
      }
      const updated = await tx.role.update({
        where: { id },
        data: { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}) },
        include: { permissions: true },
      });
      await this.events.append(tx, {
        eventType: EventTypes.ADMIN_UPDATED,
        entityType: 'ROLE',
        entityId: id,
        oldState: { name: before.name, permissions: before.permissions.map((p) => p.permissionCode) },
        newState: { name: updated.name, permissions: updated.permissions.map((p) => p.permissionCode) },
      });
      return updated;
    });
    this.auth.invalidateAll();
    return role;
  }

  private async resolveRoles(codes: string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const roles = await this.prisma.role.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
    const missing = codes.filter((c) => !roles.some((r) => r.code === c));
    if (missing.length) throw new BadRequestException({ error: 'UNKNOWN_ROLE', message: `Rôle(s) inconnu(s) : ${missing.join(', ')}` });
    return roles.map((r) => r.id);
  }

  private async assertPermissionsExist(codes: string[]): Promise<void> {
    const known = await this.prisma.permission.findMany({ where: { code: { in: codes } }, select: { code: true } });
    const missing = codes.filter((c) => !known.some((k) => k.code === c));
    if (missing.length) throw new BadRequestException({ error: 'UNKNOWN_PERMISSION', message: `Permission(s) inconnue(s) : ${missing.join(', ')}` });
  }

  private async assertManagerNotSelf(userId: string | null, managerId?: string | null): Promise<void> {
    if (!managerId) return;
    if (userId && managerId === userId) throw new ConflictException({ error: 'INVALID_MANAGER', message: 'Un utilisateur ne peut pas être son propre N+1' });
    if (userId) {
      // Empêche les cycles : le manager ne doit pas être un subordonné (direct ou indirect).
      const cycle = await this.prisma.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE sub AS (
          SELECT id FROM users WHERE "managerId" = ${userId}::uuid
          UNION SELECT u.id FROM users u JOIN sub ON u."managerId" = sub.id
        ) SELECT id FROM sub WHERE id = ${managerId}::uuid LIMIT 1`;
      if (cycle.length) throw new ConflictException({ error: 'MANAGER_CYCLE', message: 'Ce rattachement créerait un cycle hiérarchique' });
    }
  }
}
