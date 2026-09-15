import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrgUnitType, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';

interface BranchInput { code: string; name: string; city?: string | null; address?: string | null; phone?: string | null; isHeadOffice?: boolean; active?: boolean }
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
    return this.prisma.branch.findMany({ orderBy: [{ isHeadOffice: 'desc' }, { code: 'asc' }], include: { _count: { select: { users: true, dossiers: true } } } });
  }

  async createBranch(input: BranchInput) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({ data: input });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'BRANCH', entityId: branch.id, newState: branch });
      return branch;
    });
  }

  async updateBranch(id: string, patch: Partial<BranchInput>) {
    const before = await this.prisma.branch.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Succursale introuvable' });
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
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
