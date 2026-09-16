import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DossierStatus, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { paged, skipTake } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { WorkflowService } from '../workflow/workflow.service';
import { CreateDossierInput, ListDossiersQuery, OriginInput, UpdateDossierInput } from './dossiers.schemas';

const OPEN_STATUSES: DossierStatus[] = ['EN_QUALIFICATION', 'EN_COURS'];

export const dossierListSelect = {
  id: true,
  reference: true,
  title: true,
  status: true,
  priority: true,
  urgent: true,
  dueAt: true,
  lastActivityAt: true,
  createdAt: true,
  qualifiedAt: true,
  closedAt: true,
  landReference: true,
  locality: true,
  client: { select: { id: true, code: true, name: true, firstName: true } },
  serviceType: { select: refSelect },
  branch: { select: refSelect },
  orgUnit: { select: refSelect },
  owner: { select: userPublicSelect },
  origin: { select: { code: true } },
  steps: { where: { status: 'ACTIVE' }, select: { id: true, position: true, name: true, dueAt: true, responsible: { select: userPublicSelect } } },
} satisfies Prisma.DossierSelect;

export const dossier360Include = {
  client: true,
  serviceType: { select: { ...refSelect, defaultSlaDays: true } },
  branch: { select: refSelect },
  orgUnit: { select: refSelect },
  owner: { select: userPublicSelect },
  createdBy: { select: userPublicSelect },
  qualifiedBy: { select: userPublicSelect },
  origin: {
    include: {
      partner: { select: refSelect },
      referrer: { select: refSelect },
      originBranch: { select: refSelect },
      originOrgUnit: { select: refSelect },
      initiator: { select: userPublicSelect },
    },
  },
  checklist: { orderBy: { position: 'asc' }, include: { checkedBy: { select: userPublicSelect } } },
  steps: {
    orderBy: { position: 'asc' },
    include: {
      responsible: { select: userPublicSelect },
      // Toutes les affectations, y compris closes ou remplacées : l'historique des acteurs reste visible (E06).
      assignments: { orderBy: [{ active: 'desc' }, { createdAt: 'asc' }], include: { user: { select: userPublicSelect }, assignedBy: { select: userPublicSelect } } },
    },
  },
  decisions: { orderBy: { decidedAt: 'desc' }, take: 20, include: { actor: { select: userPublicSelect } } },
} satisfies Prisma.DossierInclude;

@Injectable()
export class DossiersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly workflow: WorkflowService,
    private readonly notifications: NotificationsService,
  ) {}

  // --- Registre ------------------------------------------------------------

  async list(user: AuthUser, q: ListDossiersQuery) {
    const scope = await this.scope.forUser(user);
    const now = new Date();
    const where: Prisma.DossierWhereInput = {
      AND: [
        this.scope.dossierWhere(scope, user),
        q.status ? { status: q.status } : {},
        q.branchId ? { branchId: q.branchId } : {},
        q.orgUnitId ? { orgUnitId: q.orgUnitId } : {},
        q.clientId ? { clientId: q.clientId } : {},
        q.serviceTypeId ? { serviceTypeId: q.serviceTypeId } : {},
        q.ownerId ? { ownerId: q.ownerId } : {},
        q.originCode ? { origin: { code: q.originCode } } : {},
        q.priority ? { priority: q.priority } : {},
        q.urgent === undefined ? {} : { urgent: q.urgent },
        q.overdue ? { dueAt: { lt: now }, status: { in: OPEN_STATUSES } } : {},
        q.periodTo ? { createdAt: { lte: new Date(q.periodTo.getTime() + 86_399_999) } } : {},
        q.periodFrom ? { AND: [{ OR: [{ closedAt: null }, { closedAt: { gte: q.periodFrom } }] }, { OR: [{ cancelledAt: null }, { cancelledAt: { gte: q.periodFrom } }] }] } : {},
        q.q
          ? {
              OR: [
                { reference: { contains: q.q.toUpperCase() } },
                { title: { contains: q.q, mode: 'insensitive' } },
                { landReference: { contains: q.q, mode: 'insensitive' } },
                { client: { name: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.dossier.findMany({ where, select: dossierListSelect, orderBy: { [q.sort]: q.dir }, ...skipTake(q) }),
      this.prisma.dossier.count({ where }),
    ]);
    return paged(items, total, q);
  }

  async get360(user: AuthUser, id: string) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUnique({ where: { id }, include: dossier360Include });
    if (!dossier) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Dossier introuvable' });
    return dossier;
  }

  async findDuplicates(filter: { clientId?: string; serviceTypeId?: string; landReference?: string; excludeId?: string }) {
    const or: Prisma.DossierWhereInput[] = [];
    if (filter.clientId && filter.serviceTypeId) or.push({ clientId: filter.clientId, serviceTypeId: filter.serviceTypeId });
    if (filter.landReference) or.push({ landReference: { equals: filter.landReference, mode: 'insensitive' } });
    if (!or.length) return [];
    return this.prisma.dossier.findMany({
      where: { AND: [{ OR: or }, { status: { in: OPEN_STATUSES } }, filter.excludeId ? { id: { not: filter.excludeId } } : {}] },
      select: { id: true, reference: true, title: true, status: true, landReference: true, createdAt: true, client: { select: { name: true } }, serviceType: { select: { name: true } } },
      take: 10,
    });
  }

  // --- Création & qualification (CDC §7.2) ---------------------------------

  async create(user: AuthUser, input: CreateDossierInput) {
    const [client, service, branch, unit] = await Promise.all([
      this.prisma.client.findUnique({ where: { id: input.clientId } }),
      this.prisma.serviceType.findUnique({ where: { id: input.serviceTypeId }, include: { checklistItems: { orderBy: { position: 'asc' } }, workflowTemplate: { include: { steps: { orderBy: { position: 'asc' } } } } } }),
      this.prisma.branch.findUnique({ where: { id: input.branchId } }),
      this.prisma.orgUnit.findUnique({ where: { id: input.orgUnitId } }),
    ]);
    if (!client || client.deactivatedAt) throw new BadRequestException({ error: 'INVALID_CLIENT', message: 'Client inexistant ou inactif' });
    if (!service || !service.active) throw new BadRequestException({ error: 'INVALID_SERVICE_TYPE', message: 'Prestation inexistante ou inactive' });
    if (!branch || !branch.active) throw new BadRequestException({ error: 'INVALID_BRANCH', message: 'Succursale inexistante ou inactive' });
    if (!unit || !unit.active) throw new BadRequestException({ error: 'INVALID_ORG_UNIT', message: 'Unité organisationnelle inexistante ou inactive' });

    const ownerId = input.ownerId ?? user.id;
    const owner = await this.prisma.user.findUnique({ where: { id: ownerId }, select: { id: true, deactivatedAt: true } });
    if (!owner || owner.deactivatedAt) throw new BadRequestException({ error: 'INVALID_OWNER', message: 'Propriétaire inexistant ou inactif' });
    await this.assertOriginReferences(input.origin);

    const duplicates = await this.findDuplicates({ clientId: input.clientId, serviceTypeId: input.serviceTypeId, landReference: input.landReference ?? undefined });
    if (duplicates.length && !input.ignoreDuplicates) {
      throw new ConflictException({ error: 'POSSIBLE_DUPLICATE', message: 'Des dossiers ouverts similaires existent déjà', duplicates });
    }

    const steps = service.workflowTemplate?.steps ?? [];
    const { origin, ignoreDuplicates, ...fields } = input;
    const { code: originCode, occurredAt, ...originFields } = origin;

    return this.prisma.$transaction(async (tx) => {
      const reference = await this.nextReference(tx, branch.id, branch.code);
      const dossier = await tx.dossier.create({
        data: {
          ...fields,
          reference,
          ownerId,
          createdById: user.id,
          dueAt: input.dueAt ?? (service.defaultSlaDays ? new Date(Date.now() + service.defaultSlaDays * 86_400_000) : null),
          origin: { create: { code: originCode, occurredAt: occurredAt ?? new Date(), ...originFields } },
          checklist: { create: service.checklistItems.map((c) => ({ label: c.label, mandatory: c.mandatory, position: c.position })) },
          steps: {
            create: steps.length
              ? steps.map((s) => ({
                  templateStepId: s.id,
                  position: s.position,
                  code: s.code,
                  name: s.name,
                  slaHours: s.slaHours,
                  requiresControl: s.requiresControl,
                  requiresValidation: s.requiresValidation,
                  segregationOfDuties: s.segregationOfDuties,
                }))
              : [{ position: 1, code: 'REALISATION', name: 'Réalisation', requiresValidation: true }],
          },
        },
        include: dossier360Include,
      });
      await this.events.append(tx, {
        eventType: EventTypes.DOSSIER_CREATED,
        entityType: 'DOSSIER',
        entityId: dossier.id,
        dossierId: dossier.id,
        newState: {
          reference,
          title: dossier.title,
          status: dossier.status,
          clientId: dossier.clientId,
          serviceTypeId: dossier.serviceTypeId,
          branchId: dossier.branchId,
          orgUnitId: dossier.orgUnitId,
          ownerId,
          priority: dossier.priority,
          urgent: dossier.urgent,
          origin: { code: originCode, ...originFields },
          duplicatesIgnored: duplicates.length ? duplicates.map((d) => d.reference) : undefined,
        },
      });
      // Matrice §17 « Nouveau dossier » : responsable désigné.
      await this.notifications.notify(tx, {
        userIds: [ownerId],
        excludeUserId: user.id,
        category: 'DOSSIER',
        type: 'DOSSIER.CREATED',
        title: `Nouveau dossier à qualifier — ${reference}`,
        body: `${dossier.title}\n${service.name} · ${client.name} · créé par ${user.firstName} ${user.lastName}. Vous en êtes le propriétaire.`,
        link: `/dossiers/${dossier.id}`,
        priority: dossier.urgent ? 'HAUTE' : 'NORMALE',
        dossierId: dossier.id,
      });
      return dossier;
    });
  }

  async update(user: AuthUser, id: string, input: UpdateDossierInput) {
    await this.scope.assertDossierAccess(user, id);
    const before = await this.prisma.dossier.findUniqueOrThrow({ where: { id } });
    if (before.status === 'ANNULE' || before.status === 'TERMINE') {
      throw new ConflictException({ error: 'DOSSIER_CLOSED', message: 'Dossier clos : réouvrir avant modification' });
    }
    const { version, reason, ...patch } = input;
    if (patch.ownerId) {
      const owner = await this.prisma.user.findUnique({ where: { id: patch.ownerId }, select: { deactivatedAt: true } });
      if (!owner || owner.deactivatedAt) throw new BadRequestException({ error: 'INVALID_OWNER', message: 'Propriétaire inexistant ou inactif' });
    }
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.dossier.updateMany({
        where: { id, version },
        data: { ...patch, version: { increment: 1 }, lastActivityAt: new Date() },
      });
      if (res.count === 0) throw new ConflictException({ error: 'VERSION_CONFLICT', message: 'Le dossier a été modifié entre-temps ; rechargez-le' });
      if (Object.keys(diff.new).length) {
        await this.events.append(tx, { eventType: EventTypes.DOSSIER_UPDATED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: diff.old, newState: diff.new, reason });
      }
      if (patch.ownerId && patch.ownerId !== before.ownerId) {
        await this.events.append(tx, { eventType: EventTypes.DOSSIER_OWNER_CHANGED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: { ownerId: before.ownerId }, newState: { ownerId: patch.ownerId }, reason });
        await this.notifications.notify(tx, { userIds: [patch.ownerId], excludeUserId: user.id, category: 'DOSSIER', type: 'DOSSIER.OWNER_CHANGED', title: `Vous êtes désormais propriétaire du dossier ${before.reference}`, body: `${before.title}${reason ? `\nMotif : ${reason}` : ''}`, link: `/dossiers/${id}`, dossierId: id });
      }
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  async setChecklistItem(user: AuthUser, dossierId: string, itemId: string, input: { checked: boolean; comment?: string | null }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const item = await this.prisma.dossierChecklistItem.findFirst({ where: { id: itemId, dossierId } });
    if (!item) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Élément de checklist introuvable' });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.dossierChecklistItem.update({
        where: { id: itemId },
        data: { checked: input.checked, comment: input.comment ?? item.comment, checkedById: input.checked ? user.id : null, checkedAt: input.checked ? new Date() : null },
        include: { checkedBy: { select: userPublicSelect } },
      });
      await this.touch(tx, dossierId);
      await this.events.append(tx, {
        eventType: EventTypes.DOSSIER_CHECKLIST_UPDATED,
        entityType: 'CHECKLIST_ITEM',
        entityId: itemId,
        dossierId,
        oldState: { label: item.label, checked: item.checked },
        newState: { label: item.label, checked: input.checked, comment: input.comment ?? undefined },
      });
      return updated;
    });
  }

  async addChecklistItem(user: AuthUser, dossierId: string, input: { label: string; mandatory: boolean }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const count = await this.prisma.dossierChecklistItem.count({ where: { dossierId } });
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.dossierChecklistItem.create({ data: { dossierId, label: input.label, mandatory: input.mandatory, position: count + 1 } });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CHECKLIST_UPDATED, entityType: 'CHECKLIST_ITEM', entityId: item.id, dossierId, newState: { label: item.label, mandatory: item.mandatory, added: true } });
      return item;
    });
  }

  /** Validation de la qualification → passage en production et activation de la première étape. */
  async qualify(user: AuthUser, id: string, input: { firstStepResponsibleId?: string; executantId?: string; comment?: string | null }) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { checklist: true, steps: { orderBy: { position: 'asc' } } } });
    if (dossier.status !== 'EN_QUALIFICATION') {
      throw new ConflictException({ error: 'INVALID_STATUS', message: `Le dossier est déjà ${dossier.status}` });
    }
    const missing = dossier.checklist.filter((c) => c.mandatory && !c.checked).map((c) => c.label);
    if (missing.length) throw new ConflictException({ error: 'CHECKLIST_INCOMPLETE', message: 'Pièces / informations obligatoires manquantes', missing });
    const first = dossier.steps[0];
    if (!first) throw new ConflictException({ error: 'NO_WORKFLOW', message: 'Aucune étape de workflow définie pour ce dossier' });

    return this.prisma.$transaction(async (tx) => {
      await tx.dossier.update({ where: { id }, data: { status: 'EN_COURS', qualifiedAt: new Date(), qualifiedById: user.id, lastActivityAt: new Date(), version: { increment: 1 } } });
      await this.events.append(tx, {
        eventType: EventTypes.DOSSIER_QUALIFIED,
        entityType: 'DOSSIER',
        entityId: id,
        dossierId: id,
        oldState: { status: 'EN_QUALIFICATION' },
        newState: { status: 'EN_COURS', checklist: dossier.checklist.map((c) => ({ label: c.label, checked: c.checked })) },
        reason: input.comment,
      });
      await this.workflow.activateStep(tx, user, first.id, input.firstStepResponsibleId ?? dossier.ownerId);
      if (input.executantId) {
        await this.workflow.createAssignment(tx, user, { dossierId: id, stepId: first.id, userId: input.executantId, role: 'EXECUTANT' });
      }
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  async cancel(user: AuthUser, id: string, reason: string) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id } });
    if (dossier.status === 'ANNULE' || dossier.status === 'TERMINE') throw new ConflictException({ error: 'INVALID_STATUS', message: `Le dossier est déjà ${dossier.status}` });
    return this.prisma.$transaction(async (tx) => {
      await this.workflow.cancelAllActive(tx, user, id, reason);
      await tx.dossier.update({ where: { id }, data: { status: 'ANNULE', cancelledAt: new Date(), cancelReason: reason, lastActivityAt: new Date(), version: { increment: 1 } } });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CANCELLED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: { status: dossier.status }, newState: { status: 'ANNULE' }, reason });
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  /** Réouverture : nouvel événement, état historique préservé (CDC §11). */
  async reopen(user: AuthUser, id: string, reason: string) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { position: 'asc' } } } });
    if (dossier.status !== 'ANNULE' && dossier.status !== 'TERMINE') throw new ConflictException({ error: 'INVALID_STATUS', message: 'Seul un dossier terminé ou annulé peut être réouvert' });
    return this.prisma.$transaction(async (tx) => {
      const target = dossier.qualifiedAt ? 'EN_COURS' : 'EN_QUALIFICATION';
      await tx.dossier.update({
        where: { id },
        data: { status: target, closedAt: null, cancelledAt: null, reopenCount: { increment: 1 }, lastActivityAt: new Date(), version: { increment: 1 } },
      });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_REOPENED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: { status: dossier.status }, newState: { status: target, reopenCount: dossier.reopenCount + 1 }, reason });
      if (target === 'EN_COURS') {
        // Réactive la dernière étape (ou la première si aucune n'a été jouée) pour reprendre le travail.
        const last = [...dossier.steps].reverse().find((s) => s.status === 'TERMINEE' || s.status === 'ANNULEE') ?? dossier.steps[0];
        if (last) await this.workflow.activateStep(tx, user, last.id, dossier.ownerId, { reopened: true });
      }
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  // --- Internes ------------------------------------------------------------

  /** Numérotation atomique : SIG-{SUCCURSALE}-{AAAA}-{NNNNN}. */
  private async nextReference(tx: Tx, branchId: string, branchCode: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    const [row] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO dossier_sequences ("branchId", year, "lastValue") VALUES (${branchId}::uuid, ${year}, 1)
      ON CONFLICT ("branchId", year) DO UPDATE SET "lastValue" = dossier_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    return formatReference(branchCode, year, row.lastValue);
  }

  private async assertOriginReferences(origin: OriginInput): Promise<void> {
    const check = async (label: string, ok: Promise<unknown>) => {
      if (!(await ok)) throw new BadRequestException({ error: 'INVALID_ORIGIN', message: `Origine : ${label} introuvable ou inactif` });
    };
    if ('partnerId' in origin) await check('partenaire', this.prisma.partner.findFirst({ where: { id: origin.partnerId, deactivatedAt: null } }));
    if ('referrerId' in origin) await check('apporteur', this.prisma.referrer.findFirst({ where: { id: origin.referrerId, deactivatedAt: null } }));
    if ('originBranchId' in origin) await check('succursale', this.prisma.branch.findFirst({ where: { id: origin.originBranchId, active: true } }));
    if ('originOrgUnitId' in origin) await check('unité', this.prisma.orgUnit.findFirst({ where: { id: origin.originOrgUnitId, active: true } }));
    if ('initiatorUserId' in origin && origin.initiatorUserId) await check('initiateur', this.prisma.user.findFirst({ where: { id: origin.initiatorUserId, deactivatedAt: null } }));
  }

  private touch(tx: Tx, dossierId: string) {
    return tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
  }
}

export function formatReference(branchCode: string, year: number, n: number): string {
  return `SIG-${branchCode}-${year}-${String(n).padStart(5, '0')}`;
}
