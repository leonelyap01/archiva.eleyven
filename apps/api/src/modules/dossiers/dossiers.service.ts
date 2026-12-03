import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DossierState, DossierStatus, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { paged, skipTake } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { DossierStateService, stateLabel } from '../workflow/dossier-state.service';
import { actionTarget, cancelPath, canReopen, circuitPath, STATES } from '../workflow/dossier-states';
import { WorkflowService } from '../workflow/workflow.service';
import { CreateDossierInput, ListDossiersQuery, OriginInput, StateActionInput, UpdateDossierInput } from './dossiers.schemas';
import { cabinetCode, formatReference, numberingPrefix, sequenceKey, typeCode } from './numbering';

const OPEN_STATUSES: DossierStatus[] = ['EN_QUALIFICATION', 'EN_COURS'];
/** États depuis lesquels la qualification (affectation de l'étape 1) est possible. */
const QUALIFIABLE: DossierState[] = ['CREE', 'RECU', 'INCOMPLET', 'EN_AFFECTATION'];

export const dossierListSelect = {
  id: true,
  reference: true,
  title: true,
  status: true,
  state: true,
  resumeState: true,
  stateChangedAt: true,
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
  reopenedFrom: { select: { id: true, reference: true } },
} satisfies Prisma.DossierInclude;

@Injectable()
export class DossiersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly workflow: WorkflowService,
    private readonly notifications: NotificationsService,
    private readonly states: DossierStateService,
    private readonly settings: SettingsService,
  ) {}

  // --- Registre ------------------------------------------------------------

  async list(user: AuthUser, q: ListDossiersQuery) {
    const scope = await this.scope.forUser(user);
    const now = new Date();
    const where: Prisma.DossierWhereInput = {
      AND: [
        this.scope.dossierWhere(scope, user),
        q.status ? { status: q.status } : {},
        q.state ? { state: { in: q.state } } : {},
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
    if (!branch || !branch.active) throw new BadRequestException({ error: 'INVALID_BRANCH', message: 'Agence inexistante ou inactive' });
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
      const reference = await this.nextReference(tx, service);
      const dossier = await tx.dossier.create({
        data: {
          ...fields,
          reference,
          ownerId,
          createdById: user.id,
          state: 'CREE',
          stateHistory: { create: { fromState: null, toState: 'CREE', actorId: user.id } },
          dueAt: input.dueAt ?? (service.defaultSlaDays ? new Date(Date.now() + service.defaultSlaDays * 86_400_000) : null),
          origin: { create: { code: originCode, occurredAt: occurredAt ?? new Date(), ...originFields } },
          checklist: { create: service.checklistItems.map((c) => ({ label: c.label, mandatory: c.mandatory, position: c.position })) },
          steps: { create: templateSteps(steps) },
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
          state: dossier.state,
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

  /** Qualification = affectation (E04 → E05, CDC §7.4) : activation de la première étape avec son responsable. */
  async qualify(user: AuthUser, id: string, input: { firstStepResponsibleId?: string; executantId?: string; comment?: string | null }) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { checklist: true, steps: { orderBy: { position: 'asc' } } } });
    if (dossier.status !== 'EN_QUALIFICATION' || !QUALIFIABLE.includes(dossier.state)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: `Qualification impossible depuis l’état ${stateLabel(dossier.state)}` });
    }
    const missing = dossier.checklist.filter((c) => c.mandatory && !c.checked).map((c) => c.label);
    if (missing.length) throw new ConflictException({ error: 'CHECKLIST_INCOMPLETE', message: 'Pièces / informations obligatoires manquantes', missing });
    const first = dossier.steps[0];
    if (!first) throw new ConflictException({ error: 'NO_WORKFLOW', message: 'Aucune étape de workflow définie pour ce dossier' });
    const path = circuitPath(dossier.state, 'AFFECTE') ?? ['AFFECTE'];

    return this.prisma.$transaction(async (tx) => {
      await tx.dossier.update({ where: { id }, data: { status: 'EN_COURS', qualifiedAt: new Date(), qualifiedById: user.id, lastActivityAt: new Date(), version: { increment: 1 } } });
      await this.events.append(tx, {
        eventType: EventTypes.DOSSIER_QUALIFIED,
        entityType: 'DOSSIER',
        entityId: id,
        dossierId: id,
        oldState: { status: 'EN_QUALIFICATION', state: dossier.state },
        newState: { status: 'EN_COURS', state: 'AFFECTE', checklist: dossier.checklist.map((c) => ({ label: c.label, checked: c.checked })) },
        reason: input.comment,
      });
      // Réception et transmission pour affectation enchaînées par le système si l'accueil ne les a pas faites.
      await this.states.move(tx, id, path, { actorId: user.id, reason: input.comment ?? null, chainAutomatic: true });
      await this.workflow.activateStep(tx, user, first.id, input.firstStepResponsibleId ?? dossier.ownerId);
      if (input.executantId) {
        await this.workflow.createAssignment(tx, user, { dossierId: id, stepId: first.id, userId: input.executantId, role: 'EXECUTANT' });
      }
      await this.states.sync(tx, id);
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  /** Annulation (E19) : directe depuis Créé, Incomplet, Suspendu ou Litige ; ailleurs, par une suspension tracée (§6.2). */
  async cancel(user: AuthUser, id: string, reason: string) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id } });
    const path = cancelPath(dossier.state);
    if (!path) throw new ConflictException({ error: 'INVALID_STATUS', message: `Annulation impossible depuis l’état ${stateLabel(dossier.state)}` });
    return this.prisma.$transaction(async (tx) => {
      await this.workflow.cancelAllActive(tx, user, id, reason);
      const now = new Date();
      await this.states.move(tx, id, path, { actorId: user.id, reason, resumeState: null, data: { cancelledAt: now, cancelReason: reason, version: { increment: 1 } } });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CANCELLED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: { status: dossier.status, state: dossier.state }, newState: { status: 'ANNULE', state: 'ANNULE' }, reason });
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  /**
   * Réouverture (E20, CDC §6.2) depuis Rejeté, Litige ou En garantie : le traitement reprend dans le dossier.
   * Un dossier archivé n'est jamais modifié : la réouverture crée une nouvelle instance liée (EF-WF-05).
   */
  async reopen(user: AuthUser, id: string, reason: string) {
    await this.scope.assertDossierAccess(user, id);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { position: 'asc' } } } });
    if (!canReopen(dossier.state)) {
      throw new ConflictException({ error: 'INVALID_STATUS', message: `Réouverture impossible depuis l’état ${stateLabel(dossier.state)} : seuls les dossiers archivés, rejetés, en litige ou en garantie peuvent être réouverts` });
    }
    if (dossier.state === 'ARCHIVE') return this.reopenAsInstance(user, id, reason);
    return this.prisma.$transaction(async (tx) => {
      await this.states.move(tx, id, ['REOUVERT'], {
        actorId: user.id,
        reason,
        resumeState: null,
        data: { closedAt: null, cancelledAt: null, cancelReason: null, finalizedAt: null, reopenCount: { increment: 1 }, version: { increment: 1 } },
      });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_REOPENED, entityType: 'DOSSIER', entityId: id, dossierId: id, oldState: { status: dossier.status, state: dossier.state }, newState: { status: 'EN_COURS', state: 'REOUVERT', reopenCount: dossier.reopenCount + 1 }, reason });
      if (!dossier.steps.some((s) => s.status === 'ACTIVE')) {
        // Reprend à la première étape interrompue (ou la dernière jouée) ; les étapes interrompues suivantes redeviennent à venir.
        const target = dossier.steps.find((s) => s.status === 'ANNULEE') ?? [...dossier.steps].reverse().find((s) => s.status === 'TERMINEE') ?? dossier.steps[0];
        if (target) {
          await tx.dossierStep.updateMany({ where: { dossierId: id, status: 'ANNULEE', position: { gt: target.position } }, data: { status: 'A_VENIR' } });
          await this.workflow.activateStep(tx, user, target.id, dossier.ownerId, { reopened: true });
        }
      }
      await this.states.sync(tx, id);
      return tx.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
    });
  }

  /** Nouvelle instance liée à un dossier archivé (EF-WF-05) : mêmes données, nouvelle référence, circuit repris à l'étape 1. */
  private async reopenAsInstance(user: AuthUser, id: string, reason: string) {
    const orig = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { checklist: { orderBy: { position: 'asc' } }, origin: true } });
    const service = await this.prisma.serviceType.findUniqueOrThrow({ where: { id: orig.serviceTypeId }, include: { workflowTemplate: { include: { steps: { orderBy: { position: 'asc' } } } } } });
    const now = new Date();
    const instance = await this.prisma.$transaction(async (tx) => {
      const reference = await this.nextReference(tx, service);
      const { dossierId: _d, notes: _n, ...origin } = orig.origin ?? { dossierId: id, notes: null, code: 'INTERNE' as const, originOrgUnitId: orig.orgUnitId };
      const created = await tx.dossier.create({
        data: {
          reference,
          title: orig.title,
          description: orig.description,
          priority: orig.priority,
          urgent: orig.urgent,
          clientId: orig.clientId,
          serviceTypeId: orig.serviceTypeId,
          branchId: orig.branchId,
          orgUnitId: orig.orgUnitId,
          ownerId: orig.ownerId,
          createdById: user.id,
          landReference: orig.landReference,
          region: orig.region,
          department: orig.department,
          district: orig.district,
          locality: orig.locality,
          latitude: orig.latitude,
          longitude: orig.longitude,
          areaSqm: orig.areaSqm,
          estimatedCost: orig.estimatedCost,
          estimatedDelayDays: orig.estimatedDelayDays,
          quotedPrice: orig.quotedPrice,
          dueAt: service.defaultSlaDays ? new Date(now.getTime() + service.defaultSlaDays * 86_400_000) : null,
          status: 'EN_COURS',
          qualifiedAt: now,
          qualifiedById: user.id,
          state: 'REOUVERT',
          reopenedFromId: orig.id,
          stateReason: reason,
          stateHistory: { create: { fromState: null, toState: 'REOUVERT', actorId: user.id, reason: `Réouverture du dossier archivé ${orig.reference} : ${reason}` } },
          origin: { create: { ...origin, notes: `Réouverture du dossier archivé ${orig.reference}` } },
          checklist: { create: orig.checklist.map((c) => ({ label: c.label, mandatory: c.mandatory, position: c.position, checked: c.checked, comment: c.comment, checkedById: c.checkedById, checkedAt: c.checkedAt })) },
          steps: { create: templateSteps(service.workflowTemplate?.steps ?? []) },
        },
        include: { steps: { orderBy: { position: 'asc' } } },
      });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CREATED, entityType: 'DOSSIER', entityId: created.id, dossierId: created.id, newState: { reference, title: created.title, status: 'EN_COURS', state: 'REOUVERT', reopenedFrom: orig.reference }, reason });
      // Le dossier archivé n'est pas modifié : seul un événement de son journal mentionne la nouvelle instance.
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_REOPENED, entityType: 'DOSSIER', entityId: orig.id, dossierId: orig.id, oldState: { state: 'ARCHIVE' }, newState: { state: 'ARCHIVE', instanceId: created.id, instanceReference: reference }, reason });
      await this.workflow.activateStep(tx, user, created.steps[0].id, orig.ownerId, { reopened: true });
      await this.states.sync(tx, created.id);
      await this.notifications.notify(tx, { userIds: [orig.ownerId], excludeUserId: user.id, category: 'DOSSIER', type: 'DOSSIER.REOPENED', title: `Dossier archivé ${orig.reference} réouvert — nouvelle instance ${reference}`, body: `${orig.title}\nMotif : ${reason}`, link: `/dossiers/${created.id}`, dossierId: created.id });
      return created;
    });
    return this.prisma.dossier.findUniqueOrThrow({ where: { id: instance.id }, include: dossier360Include });
  }

  /** Action explicite sur l'état du dossier (CDC §6.2, EF-WF-02, EF-WF-04, EF-WF-07). */
  async stateAction(user: AuthUser, id: string, input: StateActionInput) {
    await this.scope.assertDossierAccess(user, id);
    this.states.assertPermission(user, input.action);
    const d = await this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: { checklist: true } });
    const target = actionTarget(input.action, d);
    if (!target) throw new ConflictException({ error: 'INVALID_STATE_TRANSITION', message: `Action impossible depuis l’état ${stateLabel(d.state)}`, state: d.state, code: STATES[d.state].code });
    const { reason, reasonCode } = await this.states.checkReason(input.action, input);
    const base = { actorId: user.id, reason, reasonCode };
    const underlying = d.resumeState ?? d.state;

    await this.prisma.$transaction(async (tx) => {
      switch (input.action) {
        case 'RECEIVE': {
          const missing = d.checklist.filter((c) => c.mandatory && !c.checked).map((c) => c.label);
          if (missing.length) throw new ConflictException({ error: 'CHECKLIST_INCOMPLETE', message: 'Pièces obligatoires manquantes : déclarer le dossier incomplet', missing });
          await this.states.move(tx, id, ['RECU'], base);
          await this.states.move(tx, id, ['EN_AFFECTATION'], { actorId: user.id, automatic: true, reason: 'Transmis au responsable pour affectation' });
          break;
        }
        case 'MARK_INCOMPLETE':
          await this.states.move(tx, id, d.state === 'CREE' ? ['RECU', 'INCOMPLET'] : ['INCOMPLET'], { ...base, chainAutomatic: true });
          break;
        case 'HOLD':
          await this.states.move(tx, id, ['EN_ATTENTE'], { ...base, resumeState: 'EN_TRAITEMENT' });
          break;
        case 'SUSPEND':
        case 'WAIT_THIRD_PARTY':
        case 'DISPUTE':
          await this.states.move(tx, id, [target], { ...base, resumeState: underlying });
          break;
        case 'RESUME':
          await this.states.move(tx, id, [target], { ...base, resumeState: null });
          await this.states.sync(tx, id);
          break;
        case 'REJECT':
          await this.workflow.cancelAllActive(tx, user, id, reason ?? 'Rejet du signataire');
          await this.states.move(tx, id, ['REJETE'], { ...base, data: { cancelledAt: new Date(), cancelReason: reason } });
          break;
        case 'CLOSE': {
          const obligations = await this.states.closureObligations(tx, id);
          if (obligations.length) throw new ConflictException({ error: 'CLOSURE_OBLIGATIONS', message: `Clôture impossible : ${obligations.map((o) => `${o.label} (${o.count})`).join(', ')}`, obligations });
          await this.states.move(tx, id, ['CLOS'], base);
          break;
        }
        case 'ARCHIVE':
          await this.states.sealArchivePackageInTx(tx, id, user.id, reason);
          await this.states.move(tx, id, ['ARCHIVE'], base);
          break;
        default:
          await this.states.move(tx, id, [target], base);
      }
      await this.states.notifyOwner(tx, user, id, target, reason ?? reasonCode);
    });
    return this.prisma.dossier.findUniqueOrThrow({ where: { id }, include: dossier360Include });
  }

  // --- Internes ------------------------------------------------------------

  /** Numérotation atomique ARC-{CABINET}-{TYPE}-{AAAA}-{NNNNN} (CDC v2.2 §7.3, ADM-CB-08). */
  private async nextReference(tx: Tx, service: { code: string; refCode: string | null }): Promise<string> {
    const [prefix, configured, yearly] = await Promise.all([this.settings.get<string>('numbering.prefix'), this.settings.get<string>('numbering.cabinet_code'), this.settings.get<boolean>('numbering.yearly_reset')]);
    const year = new Date().getUTCFullYear();
    const key = sequenceKey(year, yearly !== false);
    const [row] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES (${key}, 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    return formatReference({ prefix: numberingPrefix(prefix), cabinet: cabinetCode(configured, currentTenant().slug), type: typeCode(service.refCode, service.code), year, n: row.lastValue });
  }

  private async assertOriginReferences(origin: OriginInput): Promise<void> {
    const check = async (label: string, ok: Promise<unknown>) => {
      if (!(await ok)) throw new BadRequestException({ error: 'INVALID_ORIGIN', message: `Origine : ${label} introuvable ou inactif` });
    };
    if ('partnerId' in origin) await check('partenaire', this.prisma.partner.findFirst({ where: { id: origin.partnerId, deactivatedAt: null } }));
    if ('referrerId' in origin) await check('apporteur', this.prisma.referrer.findFirst({ where: { id: origin.referrerId, deactivatedAt: null } }));
    if ('originBranchId' in origin) await check('agence', this.prisma.branch.findFirst({ where: { id: origin.originBranchId, active: true } }));
    if ('originOrgUnitId' in origin) await check('unité', this.prisma.orgUnit.findFirst({ where: { id: origin.originOrgUnitId, active: true } }));
    if ('initiatorUserId' in origin && origin.initiatorUserId) await check('initiateur', this.prisma.user.findFirst({ where: { id: origin.initiatorUserId, deactivatedAt: null } }));
  }

  private touch(tx: Tx, dossierId: string) {
    return tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
  }
}

/** Étapes d'un dossier à partir du modèle de circuit de son type (étape unique de réalisation à défaut). */
export function templateSteps(steps: { id: string; position: number; code: string; name: string; slaHours: number | null; requiresControl: boolean; requiresValidation: boolean; segregationOfDuties: boolean }[]) {
  return steps.length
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
    : [{ position: 1, code: 'REALISATION', name: 'Réalisation', requiresValidation: true }];
}
