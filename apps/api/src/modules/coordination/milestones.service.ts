import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MilestoneStatus, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { normalizeOfficialRef } from '../sig/parcel-rules';
import { DossierStateService } from '../workflow/dossier-state.service';
import { AT_THIRD_PARTY, canMoveMilestone, catalogEntry, COMMENT_REQUIRED, DECISION_REQUIRED, MILESTONE_CATALOG, MILESTONE_DONE, MILESTONE_STATUS_LABELS, milestoneDueAt, nextMilestoneStatuses } from './coordination-rules';
import { assertVersionsInDossier } from './coordination.shared';
import { TransmittalsService } from './transmittals.service';

export interface MilestoneInput {
  code?: string | null;
  object?: string | null;
  organization?: string | null;
  service?: string | null;
  landObjectId?: string | null;
  blocking?: boolean;
  legalDelayDays?: number | null;
  externalRef?: string | null;
  notes?: string | null;
  /** Création d'un jalon déjà déposé (récépissé en main). */
  deposited?: boolean;
  depositedAt?: Date | null;
  depositedVersionIds?: string[];
}

export interface MilestoneMoveInput {
  status: MilestoneStatus;
  comment?: string | null;
  externalRef?: string | null;
  depositedAt?: Date | null;
  depositedVersionIds?: string[];
  decision?: string | null;
  decisionRef?: string | null;
  decisionAt?: Date | null;
  decisionVersionId?: string | null;
}

const include = {
  landObject: { select: { id: true, reference: true, archivaId: true } },
  createdBy: { select: userPublicSelect },
  decisionVersion: { select: { id: true, version: true, fileName: true, document: { select: { id: true, title: true } } } },
  history: { orderBy: { occurredAt: 'asc' }, include: { actor: { select: userPublicSelect } } },
  transmittals: { select: { id: true, number: true, status: true, subject: true } },
} satisfies Prisma.ExternalMilestoneInclude;

type Row = Prisma.ExternalMilestoneGetPayload<{ include: typeof include }>;

/**
 * Jalons externes (CDC ARCHIVA v2.2 §29.4, EF-SY-13 à 16) : démarches auprès des administrations, notaires et
 * concessionnaires, avec leur chronologie ; pilotent l'état « En attente d'un tiers » (E21) du dossier.
 */
@Injectable()
export class MilestonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly states: DossierStateService,
    private readonly notifications: NotificationsService,
    private readonly transmittals: TransmittalsService,
  ) {}

  catalog() {
    return MILESTONE_CATALOG.map((m) => ({ ...m }));
  }

  async list(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.externalMilestone.findMany({ where: { dossierId }, include, orderBy: [{ createdAt: 'asc' }] });
    return rows.map((r) => this.serialize(r));
  }

  async create(user: AuthUser, dossierId: string, input: MilestoneInput) {
    await this.scope.assertDossierAccess(user, dossierId);
    const template = input.code ? catalogEntry(input.code) : null;
    if (input.code && !template) throw new BadRequestException({ error: 'UNKNOWN_MILESTONE_CODE', message: `Jalon inconnu au catalogue : ${input.code}` });
    const object = input.object?.trim() || template?.object;
    const organization = input.organization?.trim() || template?.organization;
    if (!object || !organization) throw new BadRequestException({ error: 'MILESTONE_INCOMPLETE', message: 'Indiquer l’objet de la démarche et l’organisme' });
    if (input.landObjectId) await this.assertLinkedParcel(dossierId, input.landObjectId);
    if (input.depositedVersionIds?.length) await assertVersionsInDossier(this.prisma, dossierId, input.depositedVersionIds);
    const depositedAt = input.deposited ? (input.depositedAt ?? new Date()) : null;
    const id = await this.prisma.$transaction(async (tx) => {
      const m = await tx.externalMilestone.create({
        data: {
          dossierId,
          code: template?.code ?? null,
          object,
          organization,
          service: input.service ?? null,
          landObjectId: input.landObjectId ?? null,
          blocking: input.blocking ?? true,
          legalDelayDays: input.legalDelayDays ?? null,
          externalRef: input.externalRef ?? null,
          notes: input.notes ?? null,
          status: input.deposited ? 'DEPOSE' : 'A_DEPOSER',
          depositedAt,
          dueAt: milestoneDueAt(depositedAt, input.legalDelayDays),
          depositedVersionIds: input.depositedVersionIds ?? [],
          createdById: user.id,
        },
      });
      await tx.externalMilestoneEvent.create({ data: { milestoneId: m.id, fromStatus: null, toStatus: m.status, actorId: user.id, comment: input.externalRef ? `Récépissé ${input.externalRef}` : null } });
      await this.events.append(tx, { eventType: EventTypes.MILESTONE_CREATED, entityType: 'MILESTONE', entityId: m.id, dossierId, newState: { code: m.code, object, organization, status: m.status, blocking: m.blocking, externalRef: m.externalRef, dueAt: m.dueAt } });
      await this.states.syncThirdParty(tx, dossierId, this.reason(m.object, m.organization, m.status));
      return m.id;
    });
    return this.get(user, id);
  }

  async get(user: AuthUser, id: string) {
    const m = await this.prisma.externalMilestone.findUnique({ where: { id }, include });
    if (!m) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Jalon introuvable' });
    await this.scope.assertDossierAccess(user, m.dossierId);
    return this.serialize(m);
  }

  async update(user: AuthUser, id: string, input: Partial<Pick<MilestoneInput, 'service' | 'externalRef' | 'legalDelayDays' | 'notes' | 'blocking' | 'landObjectId' | 'organization' | 'object'>>) {
    const before = await this.prisma.externalMilestone.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Jalon introuvable' });
    await this.scope.assertDossierAccess(user, before.dossierId);
    if (input.landObjectId) await this.assertLinkedParcel(before.dossierId, input.landObjectId);
    const legalDelayDays = input.legalDelayDays === undefined ? before.legalDelayDays : input.legalDelayDays;
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.ExternalMilestoneUncheckedUpdateInput = { legalDelayDays, dueAt: milestoneDueAt(before.depositedAt, legalDelayDays) };
      if (input.object) data.object = input.object;
      if (input.organization) data.organization = input.organization;
      if (input.service !== undefined) data.service = input.service;
      if (input.externalRef !== undefined) data.externalRef = input.externalRef;
      if (input.notes !== undefined) data.notes = input.notes;
      if (input.blocking !== undefined) data.blocking = input.blocking;
      if (input.landObjectId !== undefined) data.landObjectId = input.landObjectId;
      const after = await tx.externalMilestone.update({ where: { id }, data });
      const changed = Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify(v)));
      if (Object.keys(changed).length) await this.events.append(tx, { eventType: EventTypes.MILESTONE_UPDATED, entityType: 'MILESTONE', entityId: id, dossierId: before.dossierId, oldState: Object.fromEntries(Object.keys(changed).map((k) => [k, (before as Record<string, unknown>)[k]])), newState: changed });
      if (input.blocking !== undefined && input.blocking !== before.blocking) await this.states.syncThirdParty(tx, before.dossierId, this.reason(after.object, after.organization, after.status));
    });
    return this.get(user, id);
  }

  /** Changement de statut (EF-SY-14) avec ses exigences : récépissé au dépôt, décision écrite au rejet, motif au complément. */
  async move(user: AuthUser, id: string, input: MilestoneMoveInput) {
    const m = await this.prisma.externalMilestone.findUnique({ where: { id } });
    if (!m) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Jalon introuvable' });
    await this.scope.assertDossierAccess(user, m.dossierId);
    if (!canMoveMilestone(m.status, input.status)) {
      throw new ConflictException({ error: 'INVALID_MILESTONE_TRANSITION', message: `Passage impossible : ${MILESTONE_STATUS_LABELS[m.status]} → ${MILESTONE_STATUS_LABELS[input.status]}`, allowed: nextMilestoneStatuses(m.status) });
    }
    const comment = input.comment?.trim() || null;
    const decision = input.decision?.trim() || null;
    if (COMMENT_REQUIRED.includes(input.status) && !comment) throw new BadRequestException({ error: 'COMMENT_REQUIRED', message: 'Un motif est obligatoire pour ce statut' });
    if (DECISION_REQUIRED.includes(input.status) && !decision) throw new BadRequestException({ error: 'DECISION_REQUIRED', message: 'Le contenu de la décision est obligatoire' });
    if (input.depositedVersionIds?.length) await assertVersionsInDossier(this.prisma, m.dossierId, input.depositedVersionIds);
    if (input.decisionVersionId) await assertVersionsInDossier(this.prisma, m.dossierId, [input.decisionVersionId]);
    const now = new Date();
    const done = MILESTONE_DONE.includes(input.status);
    const template = catalogEntry(m.code);

    await this.prisma.$transaction(async (tx) => {
      const depositedAt = input.status === 'DEPOSE' && !m.depositedAt ? (input.depositedAt ?? now) : m.depositedAt;
      const data: Prisma.ExternalMilestoneUncheckedUpdateInput = {
        status: input.status,
        depositedAt,
        dueAt: milestoneDueAt(depositedAt, m.legalDelayDays),
        closedAt: done ? now : null,
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
        ...(input.depositedVersionIds?.length ? { depositedVersionIds: [...new Set([...m.depositedVersionIds, ...input.depositedVersionIds])] } : {}),
        ...(done ? { decision: decision ?? m.decision, decisionRef: input.decisionRef ?? m.decisionRef, decisionAt: input.decisionAt ?? now, decisionVersionId: input.decisionVersionId ?? m.decisionVersionId } : {}),
      };
      const after = await tx.externalMilestone.update({ where: { id }, data });
      await tx.externalMilestoneEvent.create({ data: { milestoneId: id, fromStatus: m.status, toStatus: input.status, actorId: user.id, comment: comment ?? decision } });
      await this.events.append(tx, {
        eventType: EventTypes.MILESTONE_STATUS_CHANGED,
        entityType: 'MILESTONE',
        entityId: id,
        dossierId: m.dossierId,
        oldState: { status: m.status },
        newState: { status: input.status, label: MILESTONE_STATUS_LABELS[input.status], code: m.code, object: m.object, organization: m.organization, externalRef: after.externalRef, decisionRef: after.decisionRef },
        reason: comment ?? decision,
      });

      // Fiche parcelle mise à jour par la décision (titre, ACD, certificat foncier délivré).
      if (input.status === 'DELIVRE' && template?.parcelField && m.landObjectId && input.decisionRef) {
        const value = normalizeOfficialRef(template.parcelField, input.decisionRef);
        const parcel = await tx.landObject.findUniqueOrThrow({ where: { id: m.landObjectId }, select: { [template.parcelField]: true } as Prisma.LandObjectSelect });
        const previous = (parcel as Record<string, unknown>)[template.parcelField] ?? null;
        if (value && value !== previous) {
          await tx.landObject.update({ where: { id: m.landObjectId }, data: { [template.parcelField]: value } });
          await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_UPDATED, entityType: 'LAND_OBJECT', entityId: m.landObjectId, dossierId: m.dossierId, oldState: { [template.parcelField]: previous }, newState: { [template.parcelField]: value, source: `${m.code} ${m.object}` } });
        }
      }

      // EF-SY-16 : une demande de complément prépare le bordereau de réponse et alerte le responsable.
      if (input.status === 'COMPLEMENT_DEMANDE') {
        await this.transmittals.createInTx(tx, user, m.dossierId, { kind: 'ADMINISTRATION', subject: `Réponse à la demande de complément — ${m.object}`, recipientName: m.service ?? m.organization, recipientOrg: m.organization, channel: 'DEPOT_PHYSIQUE', milestoneId: id, items: [] });
      }
      const owner = await tx.dossier.findUniqueOrThrow({ where: { id: m.dossierId }, select: { ownerId: true, reference: true } });
      if (input.status === 'COMPLEMENT_DEMANDE' || done || input.status === 'EN_RECOURS') {
        await this.notifications.notify(tx, {
          userIds: [owner.ownerId, m.createdById],
          excludeUserId: user.id,
          category: 'DOSSIER',
          type: input.status === 'COMPLEMENT_DEMANDE' ? 'MILESTONE.COMPLEMENT_REQUESTED' : 'MILESTONE.STATUS_CHANGED',
          title: `${owner.reference} — ${m.object} : ${MILESTONE_STATUS_LABELS[input.status]}`,
          body: `${m.organization}${comment ? `\n${comment}` : ''}${decision ? `\nDécision : ${decision}` : ''}`,
          link: `/dossiers/${m.dossierId}?tab=jalons`,
          priority: input.status === 'COMPLEMENT_DEMANDE' || input.status === 'REJETE' || input.status === 'AVIS_DEFAVORABLE' ? 'HAUTE' : 'NORMALE',
          dossierId: m.dossierId,
        });
      }
      await this.states.syncThirdParty(tx, m.dossierId, this.reason(m.object, m.organization, input.status));
    });
    return this.get(user, id);
  }

  // --- Internes ----------------------------------------------------------------------------------

  private reason(object: string, organization: string, status: MilestoneStatus): string {
    return `Jalon externe « ${object} » (${organization}) : ${MILESTONE_STATUS_LABELS[status].toLowerCase()}`;
  }

  private async assertLinkedParcel(dossierId: string, landObjectId: string) {
    const link = await this.prisma.dossierLandObject.findFirst({ where: { dossierId, landObjectId } });
    if (!link) throw new BadRequestException({ error: 'LAND_OBJECT_NOT_LINKED', message: 'La parcelle n’est pas rattachée à ce dossier' });
  }

  private serialize(m: Row, now = new Date()) {
    const atThirdParty = AT_THIRD_PARTY.includes(m.status);
    const end = m.closedAt ?? now;
    return {
      ...m,
      label: MILESTONE_STATUS_LABELS[m.status],
      next: nextMilestoneStatuses(m.status),
      template: catalogEntry(m.code),
      atThirdParty,
      overdue: atThirdParty && !!m.dueAt && m.dueAt < now,
      thirdPartyMs: m.depositedAt ? Math.max(0, end.getTime() - m.depositedAt.getTime()) : 0,
    };
  }
}
