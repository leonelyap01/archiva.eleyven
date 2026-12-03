import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ControlItemResult, DecisionResult, ObservationStatus, Prisma, Severity } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { WorkflowService } from '../workflow/workflow.service';
import { deriveControlResult, parseSeverity, severityAtLeast, unverifiedMandatoryItems } from './quality-rules';
import { referenceStem } from '../dossiers/numbering';

const versionRef = { select: { id: true, version: true, fileName: true, sha256: true, documentId: true, document: { select: { id: true, title: true } } } } satisfies { select: Prisma.DocumentVersionSelect };

export const observationInclude = {
  raisedBy: { select: userPublicSelect },
  correctionResponsible: { select: userPublicSelect },
  correctedBy: { select: userPublicSelect },
  verifiedBy: { select: userPublicSelect },
  closedBy: { select: userPublicSelect },
  proof: versionRef,
  correctionVersion: versionRef,
  step: { select: { id: true, position: true, name: true } },
  control: { select: { id: true, cycle: true } },
} satisfies Prisma.ObservationInclude;

export const controlInclude = {
  controller: { select: userPublicSelect },
  checklist: { select: { id: true, code: true, name: true, requiresReport: true } },
  report: versionRef,
  items: { orderBy: { position: 'asc' } },
  observations: { orderBy: { raisedAt: 'asc' }, include: observationInclude },
  assignment: { select: { id: true, status: true, correctionCycles: true, user: { select: userPublicSelect } } },
  step: { select: { id: true, position: true, name: true, code: true } },
  dossier: { select: { id: true, reference: true, title: true, serviceTypeId: true } },
} satisfies Prisma.ControlInclude;

interface ChecklistInput {
  code: string;
  name: string;
  description?: string | null;
  serviceTypeId?: string | null;
  stepCode?: string | null;
  requiresReport?: boolean;
  active?: boolean;
  items?: { position: number; label: string; mandatory: boolean; severity: Severity; guidance?: string | null }[];
}

/** Contrôle qualité structuré, non-conformités, corrections et contre-contrôle (M07, CDC §12). */
@Injectable()
export class QualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly workflow: WorkflowService,
  ) {}

  // --- Référentiel des checklists de contrôle -------------------------------------

  listChecklists(includeInactive = false) {
    return this.prisma.controlChecklist.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { code: 'asc' }, include: { items: { orderBy: { position: 'asc' } }, serviceType: { select: refSelect }, _count: { select: { controls: true } } } });
  }

  async createChecklist(input: ChecklistInput) {
    return this.prisma.$transaction(async (tx) => {
      const { items, ...data } = input;
      const row = await tx.controlChecklist.create({ data: { ...data, code: data.code.toUpperCase(), items: { create: items ?? [] } }, include: { items: { orderBy: { position: 'asc' } } } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'CONTROL_CHECKLIST', entityId: row.id, newState: { code: row.code, name: row.name, items: row.items.map((i) => i.label) } });
      return row;
    });
  }

  async updateChecklist(id: string, input: Partial<ChecklistInput>) {
    const before = await this.prisma.controlChecklist.findUnique({ where: { id }, include: { items: true } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Checklist introuvable' });
    return this.prisma.$transaction(async (tx) => {
      const { items, code: _code, ...data } = input;
      if (items) {
        await tx.controlChecklistItem.deleteMany({ where: { checklistId: id } });
        await tx.controlChecklistItem.createMany({ data: items.map((i) => ({ ...i, checklistId: id })) });
      }
      const row = await tx.controlChecklist.update({ where: { id }, data, include: { items: { orderBy: { position: 'asc' } } } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'CONTROL_CHECKLIST', entityId: id, oldState: { name: before.name, items: before.items.map((i) => i.label) }, newState: { name: row.name, items: row.items.map((i) => i.label) } });
      return row;
    });
  }

  /** Checklist applicable : prestation + étape, sinon étape seule, sinon prestation seule. */
  async findChecklistFor(serviceTypeId: string, stepCode: string) {
    const candidates = await this.prisma.controlChecklist.findMany({ where: { active: true, OR: [{ serviceTypeId, stepCode }, { serviceTypeId: null, stepCode }, { serviceTypeId, stepCode: null }] }, include: { items: { orderBy: { position: 'asc' } } } });
    return candidates.find((c) => c.serviceTypeId === serviceTypeId && c.stepCode === stepCode) ?? candidates.find((c) => c.serviceTypeId === null && c.stepCode === stepCode) ?? candidates.find((c) => c.stepCode === null) ?? null;
  }

  // --- Sessions de contrôle ----------------------------------------------------------

  async startControl(actor: AuthUser, assignmentId: string, checklistId?: string | null) {
    const a = await this.workflow.assertReviewer(actor, assignmentId, 'CONTROLE');
    if (a.status !== 'A_CONTROLER') throw new ConflictException({ error: 'INVALID_STATUS', message: `Le travail n’est pas soumis au contrôle (statut ${a.status})` });
    const existing = await this.prisma.control.findFirst({ where: { assignmentId, status: 'EN_COURS' } });
    if (existing) {
      if (existing.controllerId !== actor.id) throw new ConflictException({ error: 'CONTROL_IN_PROGRESS', message: 'Un contrôle est déjà en cours par un autre contrôleur' });
      return this.getControl(actor, existing.id);
    }
    const checklist = checklistId ? await this.prisma.controlChecklist.findFirst({ where: { id: checklistId, active: true }, include: { items: { orderBy: { position: 'asc' } } } }) : await this.findChecklistFor(a.dossier.serviceTypeId, a.step.code);
    if (checklistId && !checklist) throw new BadRequestException({ error: 'INVALID_CHECKLIST', message: 'Checklist inexistante ou inactive' });
    const cycle = (await this.prisma.control.count({ where: { assignmentId, status: 'TERMINE' } })) + 1;
    const created = await this.prisma.$transaction(async (tx) => {
      const control = await tx.control.create({
        data: {
          dossierId: a.dossierId,
          stepId: a.stepId,
          assignmentId,
          checklistId: checklist?.id ?? null,
          cycle,
          controllerId: actor.id,
          items: { create: (checklist?.items ?? []).map((i) => ({ templateItemId: i.id, position: i.position, label: i.label, mandatory: i.mandatory, severity: i.severity })) },
        },
      });
      await this.events.append(tx, { eventType: EventTypes.CONTROL_STARTED, entityType: 'CONTROL', entityId: control.id, dossierId: a.dossierId, newState: { assignmentId, cycle, checklist: checklist?.code ?? null, stepName: a.step.name, executantId: a.userId } });
      return control;
    });
    return this.getControl(actor, created.id);
  }

  async getControl(user: AuthUser, id: string) {
    const control = await this.prisma.control.findUnique({ where: { id }, include: controlInclude });
    if (!control) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Contrôle introuvable' });
    await this.scope.assertDossierAccess(user, control.dossierId);
    // Observations des cycles précédents à contre-contrôler dans cette session.
    const pendingVerifications = await this.prisma.observation.findMany({ where: { stepId: control.stepId, status: 'CORRIGEE', controlId: { not: id } }, include: observationInclude, orderBy: { raisedAt: 'asc' } });
    const openPrevious = await this.prisma.observation.findMany({ where: { stepId: control.stepId, status: { in: ['OUVERTE', 'EN_CORRECTION'] }, controlId: { not: id } }, include: observationInclude, orderBy: { raisedAt: 'asc' } });
    const blocking = parseSeverity(await this.settings.get('quality.blocking_severity'));
    const previewResult = control.status === 'EN_COURS' ? deriveControlResult(control.items, [...control.observations, ...pendingVerifications, ...openPrevious], blocking) : control.result;
    return { ...control, pendingVerifications, openPrevious, previewResult, blockingSeverity: blocking };
  }

  async setItems(actor: AuthUser, controlId: string, items: { id: string; result: ControlItemResult; comment?: string | null }[]) {
    const control = await this.loadOpenControl(actor, controlId);
    const ids = new Set(control.items.map((i) => i.id));
    for (const it of items) if (!ids.has(it.id)) throw new BadRequestException({ error: 'INVALID_ITEM', message: 'Critère inconnu pour ce contrôle' });
    await this.prisma.$transaction(items.map((it) => this.prisma.controlItem.update({ where: { id: it.id }, data: { result: it.result, comment: it.comment ?? null, checkedAt: it.result === 'NON_VERIFIE' ? null : new Date() } })));
    return this.getControl(actor, controlId);
  }

  async addObservation(actor: AuthUser, controlId: string, input: { description: string; severity: Severity; location?: string | null; proofVersionId?: string | null; itemId?: string | null; correctionResponsibleId?: string | null; correctionDueAt?: Date | null }) {
    const control = await this.loadOpenControl(actor, controlId);
    if (input.severity === 'CRITIQUE' && !input.proofVersionId && (await this.settings.get<boolean>('quality.proof_required_for_critical'))) {
      throw new BadRequestException({ error: 'PROOF_REQUIRED', message: 'Une preuve documentaire est obligatoire pour une observation CRITIQUE' });
    }
    if (input.proofVersionId) await this.assertVersionInDossier(input.proofVersionId, control.dossierId);
    if (input.itemId && !control.items.some((i) => i.id === input.itemId)) throw new BadRequestException({ error: 'INVALID_ITEM', message: 'Critère inconnu pour ce contrôle' });
    const responsibleId = input.correctionResponsibleId ?? control.assignment.user.id;
    const dueHours = await this.settings.getNumber('quality.correction_due_hours');
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: control.dossierId }, select: { reference: true } });

    return this.prisma.$transaction(async (tx) => {
      const n = (await tx.observation.count({ where: { dossierId: control.dossierId } })) + 1;
      const code = `NC-${referenceStem(dossier.reference)}-${String(n).padStart(3, '0')}`;
      const obs = await tx.observation.create({
        data: {
          dossierId: control.dossierId,
          stepId: control.stepId,
          controlId,
          code,
          description: input.description,
          severity: input.severity,
          location: input.location ?? null,
          proofVersionId: input.proofVersionId ?? null,
          raisedById: actor.id,
          correctionResponsibleId: responsibleId,
          correctionDueAt: input.correctionDueAt ?? new Date(Date.now() + dueHours * 3_600_000),
        },
        include: observationInclude,
      });
      if (input.itemId) await tx.controlItem.updateMany({ where: { id: input.itemId, result: { in: ['NON_VERIFIE', 'CONFORME'] } }, data: { result: 'NON_CONFORME', checkedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.OBSERVATION_CREATED, entityType: 'OBSERVATION', entityId: obs.id, dossierId: control.dossierId, newState: { code, severity: input.severity, description: input.description, location: input.location, proofVersionId: input.proofVersionId, controlId, cycle: control.cycle, responsibleId, dueAt: obs.correctionDueAt } });
      return obs;
    });
  }

  /**
   * Clôture du contrôle : vérifie critères obligatoires, rapport requis, contre-contrôles en attente,
   * puis prend la décision de contrôle via le workflow (transitions, notifications, événements).
   */
  async completeControl(actor: AuthUser, controlId: string, input: { comment?: string | null; reportVersionId?: string | null }) {
    const control = await this.loadOpenControl(actor, controlId);
    const unverified = unverifiedMandatoryItems(control.items);
    if (unverified.length) throw new ConflictException({ error: 'ITEMS_UNVERIFIED', message: 'Des critères obligatoires ne sont pas vérifiés', missing: unverified.map((i) => i.label) });
    if (control.checklist?.requiresReport && !input.reportVersionId) throw new ConflictException({ error: 'REPORT_REQUIRED', message: 'Un rapport de contrôle (document) est obligatoire pour cette checklist' });
    if (input.reportVersionId) await this.assertVersionInDossier(input.reportVersionId, control.dossierId);
    const pending = await this.prisma.observation.findMany({ where: { stepId: control.stepId, status: 'CORRIGEE' }, select: { code: true } });
    if (pending.length) throw new ConflictException({ error: 'VERIFICATIONS_PENDING', message: 'Des corrections attendent votre contre-contrôle', pending: pending.map((p) => p.code) });

    const blocking = parseSeverity(await this.settings.get('quality.blocking_severity'));
    const stepObservations = await this.prisma.observation.findMany({ where: { stepId: control.stepId }, select: { code: true, severity: true, status: true } });
    const result: DecisionResult = deriveControlResult(control.items, stepObservations, blocking);
    const openCodes = stepObservations.filter((o) => ['OUVERTE', 'EN_CORRECTION'].includes(o.status)).map((o) => o.code);
    const comment = input.comment?.trim() || (result === 'NON_CONFORME' ? `Non-conformités à corriger : ${openCodes.join(', ') || 'critères non conformes'}` : undefined);

    return this.prisma.$transaction(async (tx) => {
      await tx.control.update({ where: { id: controlId }, data: { status: 'TERMINE', result, comment: comment ?? null, reportVersionId: input.reportVersionId ?? null, completedAt: new Date() } });
      const { decisionId } = await this.workflow.decideInTx(tx, actor, control.assignment.id, 'CONTROLE', result, comment ?? null);
      await tx.control.update({ where: { id: controlId }, data: { decisionId } });
      await this.events.append(tx, {
        eventType: EventTypes.CONTROL_COMPLETED,
        entityType: 'CONTROL',
        entityId: controlId,
        dossierId: control.dossierId,
        newState: { result, cycle: control.cycle, checklist: control.checklist?.code ?? null, items: control.items.map((i) => ({ label: i.label, result: i.result })), observations: control.observations.map((o) => o.code), reportVersionId: input.reportVersionId ?? null },
        reason: comment,
      });
      return tx.control.findUniqueOrThrow({ where: { id: controlId }, include: controlInclude });
    });
  }

  async cancelControl(actor: AuthUser, controlId: string, reason: string) {
    const control = await this.loadOpenControl(actor, controlId, true);
    if (control.observations.length) throw new ConflictException({ error: 'HAS_OBSERVATIONS', message: 'Impossible d’annuler un contrôle ayant émis des observations' });
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.control.update({ where: { id: controlId }, data: { status: 'ANNULE', cancelledAt: new Date(), cancelReason: reason }, include: controlInclude });
      await this.events.append(tx, { eventType: EventTypes.CONTROL_CANCELLED, entityType: 'CONTROL', entityId: controlId, dossierId: control.dossierId, reason });
      return row;
    });
  }

  // --- Observations -----------------------------------------------------------------

  async listControls(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    return this.prisma.control.findMany({ where: { dossierId }, orderBy: [{ startedAt: 'desc' }], include: { controller: { select: userPublicSelect }, checklist: { select: { code: true, name: true } }, step: { select: { id: true, position: true, name: true } }, assignment: { select: { id: true, user: { select: userPublicSelect } } }, items: { select: { result: true } }, _count: { select: { observations: true } } } });
  }

  async listObservations(user: AuthUser, dossierId: string, q: { stepId?: string; status?: ObservationStatus }) {
    await this.scope.assertDossierAccess(user, dossierId);
    return this.prisma.observation.findMany({ where: { dossierId, ...(q.stepId ? { stepId: q.stepId } : {}), ...(q.status ? { status: q.status } : {}) }, orderBy: [{ raisedAt: 'asc' }], include: observationInclude });
  }

  /** Action corrective de l'exécutant (CDC §12) : action, commentaire et version produite. */
  async correctObservation(actor: AuthUser, id: string, input: { action: string; documentVersionId?: string | null }) {
    const obs = await this.loadObservation(actor, id);
    if (!['OUVERTE', 'EN_CORRECTION'].includes(obs.status)) throw new ConflictException({ error: 'INVALID_STATUS', message: `Observation ${obs.status.toLowerCase()} : correction impossible` });
    const isResponsible = obs.correctionResponsibleId === actor.id;
    const isExecutant = (await this.prisma.assignment.count({ where: { stepId: obs.stepId, userId: actor.id, role: 'EXECUTANT', active: true } })) > 0;
    if (!isResponsible && !isExecutant) throw new ForbiddenException({ error: 'NOT_RESPONSIBLE', message: 'Seul le responsable de la correction ou l’exécutant de l’étape peut corriger' });
    if (input.documentVersionId) await this.assertVersionInDossier(input.documentVersionId, obs.dossierId);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: obs.dossierId }, select: { reference: true } });
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.observation.update({ where: { id }, data: { status: 'CORRIGEE', correctionAction: input.action, correctedAt: new Date(), correctedById: actor.id, correctionVersionId: input.documentVersionId ?? null }, include: observationInclude });
      if (input.documentVersionId) await tx.documentVersion.updateMany({ where: { id: input.documentVersionId, correctionOfObservationId: null }, data: { correctionOfObservationId: id } });
      await tx.dossier.update({ where: { id: obs.dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.OBSERVATION_CORRECTED, entityType: 'OBSERVATION', entityId: id, dossierId: obs.dossierId, oldState: { status: obs.status }, newState: { status: 'CORRIGEE', code: obs.code, action: input.action, documentVersionId: input.documentVersionId ?? null } });
      await this.notifications.notify(tx, { userIds: [obs.raisedById], excludeUserId: actor.id, category: 'CONTROLE', type: 'OBSERVATION.CORRECTED', title: `Correction déclarée pour ${obs.code} — ${dossier.reference}`, body: `${actor.firstName} ${actor.lastName} : ${input.action}\nÀ contre-contrôler lors de la prochaine soumission.`, link: `/dossiers/${obs.dossierId}?tab=qualite`, dossierId: obs.dossierId });
      return row;
    });
  }

  /** Contre-contrôle (CDC §12) : vérifie une correction ; un refus rouvre l'observation. */
  async verifyObservation(actor: AuthUser, id: string, input: { result: 'CONFORME' | 'NON_CONFORME'; comment?: string | null; controlId?: string | null }) {
    const obs = await this.loadObservation(actor, id);
    if (obs.status !== 'CORRIGEE') throw new ConflictException({ error: 'INVALID_STATUS', message: `Observation ${obs.status.toLowerCase()} : rien à contre-contrôler` });
    if (!hasPermission(actor, 'workflow.control')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Permission workflow.control requise' });
    if (obs.correctedById === actor.id || obs.correctionResponsibleId === actor.id) throw new ForbiddenException({ error: 'SEGREGATION_OF_DUTIES', message: 'Le correcteur ne peut pas contre-contrôler sa propre correction (PN-04)' });
    if (input.result === 'NON_CONFORME' && !input.comment?.trim()) throw new BadRequestException({ error: 'COMMENT_REQUIRED', message: 'Un commentaire est obligatoire pour refuser une correction' });
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: obs.dossierId }, select: { reference: true } });
    const ok = input.result === 'CONFORME';
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.observation.update({
        where: { id },
        data: { status: ok ? 'VERIFIEE' : 'OUVERTE', verifiedAt: new Date(), verifiedById: actor.id, verificationResult: input.result, verificationComment: input.comment ?? null, verificationControlId: input.controlId ?? null, ...(ok ? {} : { reopenCount: { increment: 1 }, correctedAt: null, correctedById: null, correctionAction: null }) },
        include: observationInclude,
      });
      await this.events.append(tx, { eventType: ok ? EventTypes.OBSERVATION_VERIFIED : EventTypes.OBSERVATION_REOPENED, entityType: 'OBSERVATION', entityId: id, dossierId: obs.dossierId, oldState: { status: 'CORRIGEE' }, newState: { status: row.status, code: obs.code, result: input.result }, reason: input.comment });
      await this.notifications.notify(tx, { userIds: [obs.correctionResponsibleId, obs.correctedById], excludeUserId: actor.id, category: 'CONTROLE', type: ok ? 'OBSERVATION.VERIFIED' : 'OBSERVATION.REOPENED', title: `${ok ? 'Correction acceptée' : 'Correction refusée'} — ${obs.code} — ${dossier.reference}`, body: `${actor.firstName} ${actor.lastName}${input.comment ? ` : ${input.comment}` : ''}`, link: `/dossiers/${obs.dossierId}?tab=qualite`, priority: ok ? 'NORMALE' : 'HAUTE', dossierId: obs.dossierId });
      return row;
    });
  }

  /** Clôture par un valideur / supérieur (motif obligatoire) — y compris acceptation en l'état. */
  async closeObservation(actor: AuthUser, id: string, reason: string) {
    const obs = await this.loadObservation(actor, id);
    if (obs.status === 'CLOTUREE') return obs;
    const allowed = hasPermission(actor, 'workflow.validate') || (await this.scope.supervises(actor, obs.correctionResponsibleId ?? obs.raisedById));
    if (!allowed) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Clôture réservée aux valideurs et à la hiérarchie' });
    if (obs.status !== 'VERIFIEE' && obs.severity === 'CRITIQUE' && !hasPermission(actor, 'workflow.validate')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Une observation critique non vérifiée ne peut être close que par un valideur' });
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: obs.dossierId }, select: { reference: true } });
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.observation.update({ where: { id }, data: { status: 'CLOTUREE', closedAt: new Date(), closedById: actor.id, closeReason: reason }, include: observationInclude });
      await this.events.append(tx, { eventType: EventTypes.OBSERVATION_CLOSED, entityType: 'OBSERVATION', entityId: id, dossierId: obs.dossierId, oldState: { status: obs.status }, newState: { status: 'CLOTUREE', code: obs.code, acceptedAsIs: obs.status !== 'VERIFIEE' }, reason });
      await this.notifications.notify(tx, { userIds: [obs.raisedById, obs.correctionResponsibleId], excludeUserId: actor.id, category: 'CONTROLE', type: 'OBSERVATION.CLOSED', title: `Observation ${obs.code} close — ${dossier.reference}`, body: `Par ${actor.firstName} ${actor.lastName} : ${reason}`, link: `/dossiers/${obs.dossierId}?tab=qualite`, dossierId: obs.dossierId });
      return row;
    });
  }

  // --- Internes ------------------------------------------------------------------------

  private async loadOpenControl(actor: AuthUser, id: string, allowManager = false) {
    const control = await this.prisma.control.findUnique({ where: { id }, include: controlInclude });
    if (!control) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Contrôle introuvable' });
    await this.scope.assertDossierAccess(actor, control.dossierId);
    if (control.status !== 'EN_COURS') throw new ConflictException({ error: 'CONTROL_CLOSED', message: `Contrôle déjà ${control.status.toLowerCase()}` });
    if (control.controllerId !== actor.id && !(allowManager && hasPermission(actor, 'workflow.reassign'))) throw new ForbiddenException({ error: 'NOT_CONTROLLER', message: 'Seul le contrôleur de cette session peut la modifier' });
    return control;
  }

  private async loadObservation(actor: AuthUser, id: string) {
    const obs = await this.prisma.observation.findUnique({ where: { id }, include: observationInclude });
    if (!obs) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Observation introuvable' });
    await this.scope.assertDossierAccess(actor, obs.dossierId);
    return obs;
  }

  private async assertVersionInDossier(versionId: string, dossierId: string): Promise<void> {
    const v = await this.prisma.documentVersion.findFirst({ where: { id: versionId, document: { dossierId, deletedAt: null } }, select: { id: true } });
    if (!v) throw new BadRequestException({ error: 'INVALID_DOCUMENT_VERSION', message: 'Version de document inexistante pour ce dossier' });
  }
}

export { severityAtLeast };
export type { Tx };
