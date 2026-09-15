import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser, hasPermission, levelAtLeast } from '../auth/auth.types';

/**
 * Périmètre de visibilité d'un utilisateur (CDC §6 « moteur de visibilité », PN-08).
 *  - global : vision consolidée (DG/DGG/PDG ou permission dossier.read_all) ;
 *  - userIds : lui-même, ses subordonnés (chaîne N-1 récursive) et, via délégation active,
 *    les délégants et leurs subordonnés ;
 *  - orgUnitIds : unités qu'il manage (et leurs sous-unités) ;
 *  - branchIds : succursale(s) pilotée(s) à partir du niveau Direction.
 */
export interface Scope {
  global: boolean;
  userIds: string[];
  orgUnitIds: string[];
  branchIds: string[];
}

@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(user: AuthUser): Promise<Scope> {
    if (levelAtLeast(user.hierarchyLevel, 'DG') || hasPermission(user, 'dossier.read_all')) {
      return { global: true, userIds: [user.id], orgUnitIds: [], branchIds: [] };
    }

    const now = new Date();
    const delegations = await this.prisma.delegation.findMany({
      where: { toUserId: user.id, revokedAt: null, startsAt: { lte: now }, endsAt: { gte: now } },
      select: { fromUserId: true },
    });
    const roots = [user.id, ...delegations.map((d) => d.fromUserId)];

    const subordinates = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE sub AS (
        SELECT u.id FROM users u WHERE u."managerId" = ANY(${roots}::uuid[]) AND u."deactivatedAt" IS NULL
        UNION
        SELECT u.id FROM users u JOIN sub ON u."managerId" = sub.id WHERE u."deactivatedAt" IS NULL
      )
      SELECT id FROM sub`;

    const units = await this.prisma.$queryRaw<{ id: string; branchId: string | null }[]>`
      WITH RECURSIVE tree AS (
        SELECT o.id, o."branchId" FROM org_units o WHERE o."managerId" = ANY(${roots}::uuid[]) AND o.active
        UNION
        SELECT o.id, o."branchId" FROM org_units o JOIN tree ON o."parentId" = tree.id WHERE o.active
      )
      SELECT id, "branchId" FROM tree`;

    const branchIds = new Set<string>();
    if (levelAtLeast(user.hierarchyLevel, 'DIRECTION')) {
      if (user.branchId) branchIds.add(user.branchId);
      for (const u of units) if (u.branchId) branchIds.add(u.branchId);
    }

    return {
      global: false,
      userIds: [...new Set([...roots, ...subordinates.map((s) => s.id)])],
      orgUnitIds: units.map((u) => u.id),
      branchIds: [...branchIds],
    };
  }

  /** Clause Prisma restreignant les dossiers au périmètre (ou vide si vision globale). */
  dossierWhere(scope: Scope, user: AuthUser): Prisma.DossierWhereInput {
    if (scope.global) return {};
    const or: Prisma.DossierWhereInput[] = [
      { ownerId: { in: scope.userIds } },
      { createdById: user.id },
      { assignments: { some: { userId: { in: scope.userIds }, active: true } } },
      { steps: { some: { responsibleId: { in: scope.userIds } } } },
    ];
    if (scope.orgUnitIds.length) or.push({ orgUnitId: { in: scope.orgUnitIds } });
    if (scope.branchIds.length) or.push({ branchId: { in: scope.branchIds } });
    return { OR: or };
  }

  /** Renvoie le dossier s'il est visible par l'utilisateur, sinon 404 (aucune fuite d'existence). */
  async assertDossierAccess(user: AuthUser, dossierId: string): Promise<{ id: string }> {
    const scope = await this.forUser(user);
    const found = await this.prisma.dossier.findFirst({
      where: { AND: [{ id: dossierId }, this.dossierWhere(scope, user)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Dossier introuvable' });
    return found;
  }

  /** L'utilisateur cible est-il dans le périmètre de supervision de l'acteur ? */
  async supervises(actor: AuthUser, targetUserId: string): Promise<boolean> {
    if (actor.id === targetUserId) return true;
    const scope = await this.forUser(actor);
    return scope.global || scope.userIds.includes(targetUserId);
  }
}
