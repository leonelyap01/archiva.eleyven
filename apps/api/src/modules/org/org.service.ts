import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrgUnitType, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';

interface BranchInput { code: string; name: string; city?: string | null; address?: string | null; phone?: string | null; isHeadOffice?: boolean; active?: boolean }
/** Unité organisationnelle créée avec l'agence : responsable et unité parente (par défaut, la racine du siège). */
interface BranchUnitInput { managerId?: string | null; parentId?: string | null }
interface UnitInput { code: string; name: string; type: OrgUnitType; parentId?: string | null; branchId?: string | null; managerId?: string | null; active?: boolean }

const unitInclude = {
  parent: { select: { id: true, code: true, name: true } },
  branch: { select: { id: true, code: true, name: true } },
  manager: { select: userPublicSelect },
  _count: { select: { members: true, children: true } },
} satisfies Prisma.OrgUnitInclude;

@Injectable()
export class OrgService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
  ) {}

  listBranches() {
    return this.prisma.branch.findMany({
      orderBy: [{ isHeadOffice: 'desc' }, { code: 'asc' }],
      include: {
        _count: { select: { users: true, dossiers: true } },
        orgUnits: { where: { active: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true, manager: { select: userPublicSelect } } },
      },
    });
  }

  /**
   * Agence (branche de traitement) : identifiée par un code court qui préfixe les références de ses dossiers
   * (SIG-<CODE>-AAAA-NNNNN). Son unité organisationnelle est créée en même temps, rattachée au siège, pour
   * y affecter collaborateurs et responsable (qui pilote alors l'agence à partir du niveau Direction).
   */
  async createBranch(input: BranchInput & { unit?: BranchUnitInput | null }) {
    const { unit, ...data } = input;
    const exists = await this.prisma.branch.findUnique({ where: { code: data.code } });
    if (exists) throw new ConflictException({ error: 'CODE_TAKEN', message: `Le code d’agence ${data.code} est déjà utilisé` });
    if (unit) {
      if (await this.prisma.orgUnit.findUnique({ where: { code: `AG-${data.code}` } })) throw new ConflictException({ error: 'CODE_TAKEN', message: `L’unité AG-${data.code} existe déjà` });
      if (unit.managerId && !(await this.prisma.user.findFirst({ where: { id: unit.managerId, deactivatedAt: null, serviceAccount: false } }))) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Responsable introuvable ou inactif' });
    }
    return this.prisma.$transaction(async (tx) => {
      if (data.isHeadOffice) await tx.branch.updateMany({ where: { isHeadOffice: true }, data: { isHeadOffice: false } });
      const branch = await tx.branch.create({ data });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'BRANCH', entityId: branch.id, newState: branch });
      if (unit) {
        const parentId = unit.parentId ?? (await tx.orgUnit.findFirst({ where: { parentId: null, active: true, branch: { isHeadOffice: true } }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id ?? null;
        const created = await tx.orgUnit.create({ data: { code: `AG-${branch.code}`, name: branch.name, type: 'SUCCURSALE', parentId, branchId: branch.id, managerId: unit.managerId ?? null } });
        await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'ORG_UNIT', entityId: created.id, newState: { code: created.code, name: created.name, type: created.type, parentId, branchId: branch.id, managerId: created.managerId } });
        // Le responsable est rattaché à son agence (unité, agence, niveau Direction au minimum pour la piloter).
        if (unit.managerId) {
          const manager = await tx.user.findUniqueOrThrow({ where: { id: unit.managerId }, select: { hierarchyLevel: true } });
          const level = ['EMPLOYE', 'N1', 'N2'].includes(manager.hierarchyLevel) ? 'DIRECTION' : manager.hierarchyLevel;
          await tx.user.update({ where: { id: unit.managerId }, data: { orgUnitId: created.id, branchId: branch.id, hierarchyLevel: level } });
          await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'USER', entityId: unit.managerId, oldState: { hierarchyLevel: manager.hierarchyLevel }, newState: { orgUnitId: created.id, branchId: branch.id, hierarchyLevel: level }, reason: `Responsable de l’agence ${branch.code}` });
        }
      }
      return branch;
    });
  }

  async updateBranch(id: string, patch: Partial<BranchInput>) {
    const before = await this.prisma.branch.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Agence introuvable' });
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
      if (patch.isHeadOffice) await tx.branch.updateMany({ where: { isHeadOffice: true, id: { not: id } }, data: { isHeadOffice: false } });
      const branch = await tx.branch.update({ where: { id }, data: patch });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'BRANCH', entityId: id, oldState: diff.old, newState: diff.new });
      return branch;
    });
  }

  listUnits() {
    return this.prisma.orgUnit.findMany({ orderBy: { code: 'asc' }, include: unitInclude });
  }

  async tree() {
    const units = await this.listUnits();
    type Node = (typeof units)[number] & { children: Node[] };
    const byId = new Map<string, Node>(units.map((u) => [u.id, { ...u, children: [] }]));
    const roots: Node[] = [];
    for (const node of byId.values()) {
      if (node.parentId && byId.has(node.parentId)) byId.get(node.parentId)!.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  async createUnit(input: UnitInput) {
    return this.prisma.$transaction(async (tx) => {
      const unit = await tx.orgUnit.create({ data: input, include: unitInclude });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'ORG_UNIT', entityId: unit.id, newState: { code: unit.code, name: unit.name, type: unit.type, parentId: unit.parentId } });
      return unit;
    });
  }

  async updateUnit(id: string, patch: Partial<UnitInput>) {
    const before = await this.prisma.orgUnit.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Unité introuvable' });
    if (patch.parentId) {
      if (patch.parentId === id) throw new ConflictException({ error: 'ORG_CYCLE', message: 'Une unité ne peut pas être son propre parent' });
      const cycle = await this.prisma.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE sub AS (
          SELECT id FROM org_units WHERE "parentId" = ${id}::uuid
          UNION SELECT o.id FROM org_units o JOIN sub ON o."parentId" = sub.id
        ) SELECT id FROM sub WHERE id = ${patch.parentId}::uuid LIMIT 1`;
      if (cycle.length) throw new ConflictException({ error: 'ORG_CYCLE', message: 'Ce rattachement créerait un cycle organisationnel' });
    }
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
      const unit = await tx.orgUnit.update({ where: { id }, data: patch, include: unitInclude });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'ORG_UNIT', entityId: id, oldState: diff.old, newState: diff.new });
      return unit;
    });
  }
}
