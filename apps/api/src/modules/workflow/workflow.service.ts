import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AssignmentRole, AssignmentStatus, DecisionResult, DecisionType, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { blockingObservations, ClosureCheck, evaluateClosure, parseSeverity } from '../quality/quality-rules';
import { ScopeService } from '../scope/scope.service';
import { CalendarService } from '../settings/calendar.service';
import { SettingsService } from '../settings/settings.service';
import { applyDecision, applyTransition, TERMINAL_STATUSES, TransitionAction, TransitionError, TransitionResult } from './assignment-transitions';
import { DossierStateService } from './dossier-state.service';
import { ASSEMBLY_STEP_CODES, evaluateFieldPrerequisite } from './field-gate';

export interface CreateAssignmentInput {
  dossierId: string;
  stepId: string;
  userId: string;
  role: AssignmentRole;
  instructions?: string | null;
  dueAt?: Date | null;
  /** Affectation retenue parmi les suggestions de l'assistant IA (rang, score). */
  suggestion?: { rank: number; score: number } | null;
}

const assignmentInclude = {
  user: { select: userPublicSelect },
  assignedBy: { select: userPublicSelect },
  step: { select: { id: true, position: true, code: true, name: true, status: true, requiresControl: true, requiresValidation: true, segregationOfDuties: true, dueAt: true, responsibleId: true } },
  dossier: { select: { id: true, reference: true, title: true, status: true, priority: true, urgent: true, ownerId: true, dueAt: true, serviceTypeId: true } },
} satisfies Prisma.AssignmentInclude;

type AssignmentFull = Prisma.AssignmentGetPayload<{ include: typeof assignmentInclude }>;

@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly calendar: CalendarService,
    private readonly notifications: NotificationsService,
    private readonly states: DossierStateService,
  ) {}

  // --- Étapes ----------------------------------------------------------------

  /** Active une étape (responsable obligatoire) et calcule son échéance. */
  async activateStep(tx: Tx, actor: AuthUser, stepId: string, responsibleId: string, extra?: Record<string, unknown>) {
    const step = await tx.dossierStep.findUniqueOrThrow({ where: { id: stepId }, include: { dossier: { select: { reference: true, title: true } } } });
    await this.assertFieldPrerequisite(tx, step.dossierId, step.code);
    const slaHours = step.slaHours ?? (await this.settings.getNumber('workflow.default_step_sla_hours'));
    const now = new Date();
    const dueAt = await this.calendar.addHours(now, slaHours);
    const updated = await tx.dossierStep.update({
      where: { id: stepId },
      data: { status: 'ACTIVE', responsibleId, activatedAt: now, completedAt: null, dueAt },
    });
    await tx.dossier.update({ where: { id: step.dossierId }, data: { lastActivityAt: now } });
    await this.events.append(tx, {
      eventType: EventTypes.STEP_ACTIVATED,
      entityType: 'STEP',
      entityId: stepId,
      dossierId: step.dossierId,
      oldState: { status: step.status },
      newState: { status: 'ACTIVE', position: step.position, name: step.name, responsibleId, dueAt: updated.dueAt, ...extra },
    });
    await this.notifications.notify(tx, {
      userIds: [responsibleId],
      excludeUserId: actor.id,
      category: 'WORKFLOW',
      type: 'STEP.ACTIVATED',
      title: `Vous êtes responsable de l’étape ${step.position} « ${step.name} » — ${step.dossier.reference}`,
      body: `${step.dossier.title}\nÉchéance de l’étape : ${fmt(updated.dueAt)}. Désignez un exécutant si nécessaire.`,
      link: `/dossiers/${step.dossierId}?tab=workflow`,
      dossierId: step.dossierId,
    });
    return updated;
  }

  async setStepResponsible(actor: AuthUser, stepId: string, userId: string, reason?: string | null) {
    const step = await this.prisma.dossierStep.findUnique({ where: { id: stepId } });
    if (!step) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Étape introuvable' });
    await this.scope.assertDossierAccess(actor, step.dossierId);
    if (step.status !== 'ACTIVE') throw new ConflictException({ error: 'STEP_NOT_ACTIVE', message: "L'étape n'est pas active" });
    await this.states.assertWorkable(this.prisma, step.dossierId);
    await this.assertActiveUser(userId);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.dossierStep.update({ where: { id: stepId }, data: { responsibleId: userId }, include: { responsible: { select: userPublicSelect } } });
      await tx.dossier.update({ where: { id: step.dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, {
        eventType: EventTypes.STEP_RESPONSIBLE_CHANGED,
        entityType: 'STEP',
        entityId: stepId,
        dossierId: step.dossierId,
        oldState: { responsibleId: step.responsibleId },
        newState: { responsibleId: userId },
        reason,
      });
      const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: step.dossierId }, select: { reference: true, title: true } });
      await this.notifications.notify(tx, {
        userIds: [userId],
        excludeUserId: actor.id,
        category: 'WORKFLOW',
        type: 'STEP.RESPONSIBLE_CHANGED',
        title: `Vous êtes désormais responsable de l’étape ${step.position} « ${step.name} » — ${dossier.reference}`,
        body: `${dossier.title}${reason ? `\nMotif : ${reason}` : ''}`,
        link: `/dossiers/${step.dossierId}?tab=workflow`,
        dossierId: step.dossierId,
      });
      return updated;
    });
  }

  // --- Affectations ----------------------------------------------------------

  async createAssignment(tx: Tx, actor: AuthUser, input: CreateAssignmentInput) {
    const step = await tx.dossierStep.findUnique({ where: { id: input.stepId }, include: { dossier: { select: { id: true, status: true, reference: true, title: true } } } });
    if (!step || step.dossierId !== input.dossierId) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Étape introuvable' });
    if (step.status !== 'ACTIVE') throw new ConflictException({ error: 'STEP_NOT_ACTIVE', message: "L'étape n'est pas active" });
    if (step.dossier.status !== 'EN_COURS') throw new ConflictException({ error: 'DOSSIER_NOT_IN_PROGRESS', message: 'Le dossier doit être en cours' });
    await this.assertFieldPrerequisite(tx, input.dossierId, step.code);
    await this.states.assertWorkable(tx, input.dossierId);
    await this.assertActiveUser(input.userId, tx);

    const existing = await tx.assignment.findMany({ where: { stepId: step.id, active: true, status: { notIn: TERMINAL_STATUSES } }, select: { userId: true, role: true } });
    if (existing.some((e) => e.userId === input.userId && e.role === input.role)) {
      throw new ConflictException({ error: 'ALREADY_ASSIGNED', message: 'Cet utilisateur a déjà cette affectation sur cette étape' });
    }
    if (step.segregationOfDuties) {
      const checkerRoles: AssignmentRole[] = ['CONTROLEUR', 'VALIDEUR'];
      const conflict =
        (checkerRoles.includes(input.role) && existing.some((e) => e.userId === input.userId && e.role === 'EXECUTANT')) ||
        (input.role === 'EXECUTANT' && existing.some((e) => e.userId === input.userId && checkerRoles.includes(e.role)));
      if (conflict) throw new ConflictException({ error: 'SEGREGATION_OF_DUTIES', message: "Séparation des fonctions (PN-04) : l'exécutant ne peut pas contrôler ni valider son propre travail" });
    }

    const now = new Date();
    const assignment = await tx.assignment.create({
      data: {
        dossierId: input.dossierId,
        stepId: input.stepId,
        userId: input.userId,
        role: input.role,
        assignedById: actor.id,
        instructions: input.instructions ?? null,
        dueAt: input.dueAt ?? step.dueAt,
        statusHistory: { create: { toStatus: 'OUVERT', actorId: actor.id } },
      },
      include: assignmentInclude,
    });
    await tx.dossier.update({ where: { id: input.dossierId }, data: { lastActivityAt: now } });
    await this.events.append(tx, {
      eventType: EventTypes.ASSIGNMENT_CREATED,
      entityType: 'ASSIGNMENT',
      entityId: assignment.id,
      dossierId: input.dossierId,
      newState: { userId: input.userId, role: input.role, stepId: input.stepId, stepName: step.name, status: 'OUVERT', dueAt: assignment.dueAt, instructions: input.instructions ?? undefined, aiSuggestion: input.suggestion ?? undefined },
    });
    // Matrice §17 « Dossier reçu » : exécutant + N+1.
    const roleLabel = { EXECUTANT: 'exécutant', CONTROLEUR: 'contrôleur', VALIDEUR: 'valideur', OBSERVATEUR: 'observateur', SUPPLEANT: 'suppléant' }[input.role];
    await this.notifications.notify(tx, {
      userIds: [input.userId, await this.notifications.managerOf(tx, input.userId)],
      excludeUserId: actor.id,
      category: 'WORKFLOW',
      type: 'ASSIGNMENT.CREATED',
      title: `Nouvelle affectation (${roleLabel}) — ${step.dossier.reference}`,
      body: `${step.dossier.title}\nÉtape ${step.position} · ${step.name} — affecté(e) par ${actor.firstName} ${actor.lastName}.${assignment.dueAt ? ` Échéance : ${fmt(assignment.dueAt)}.` : ''}${input.instructions ? `\nConsignes : ${input.instructions}` : ''}`,
      link: `/dossiers/${input.dossierId}?tab=workflow`,
      priority: assignment.dossier.urgent ? 'HAUTE' : 'NORMALE',
      dossierId: input.dossierId,
      assignmentId: assignment.id,
    });
    await this.states.sync(tx, input.dossierId);
    return assignment;
  }

  async assign(actor: AuthUser, input: CreateAssignmentInput) {
    await this.scope.assertDossierAccess(actor, input.dossierId);
    return this.prisma.$transaction((tx) => this.createAssignment(tx, actor, input));
  }

  /** Réaffectation (RM-005) : l'ancienne affectation est close et conservée, une nouvelle est créée. */
  async reassign(actor: AuthUser, assignmentId: string, toUserId: string, reason: string) {
    const old = await this.loadActive(actor, assignmentId);
    if (TERMINAL_STATUSES.includes(old.status)) throw new ConflictException({ error: 'ALREADY_CLOSED', message: `Affectation déjà ${old.status}` });
    if (old.userId === toUserId) throw new BadRequestException({ error: 'SAME_USER', message: 'Le nouvel affectataire est identique' });
    await this.states.assertWorkable(this.prisma, old.dossierId);
    await this.assertActiveUser(toUserId);
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.assignment.update({ where: { id: old.id }, data: { active: false, endedAt: now, endReason: reason, lastActivityAt: now } });
      const replacement = await tx.assignment.create({
        data: {
          dossierId: old.dossierId,
          stepId: old.stepId,
          userId: toUserId,
          role: old.role,
          assignedById: actor.id,
          instructions: old.instructions,
          dueAt: old.dueAt,
          correctionCycles: old.correctionCycles,
          replacesId: old.id,
          statusHistory: { create: { toStatus: 'OUVERT', actorId: actor.id, reason } },
        },
        include: assignmentInclude,
      });
      await tx.dossier.update({ where: { id: old.dossierId }, data: { lastActivityAt: now } });
      await this.events.append(tx, {
        eventType: EventTypes.ASSIGNMENT_REASSIGNED,
        entityType: 'ASSIGNMENT',
        entityId: replacement.id,
        dossierId: old.dossierId,
        oldState: { assignmentId: old.id, userId: old.userId, status: old.status },
        newState: { assignmentId: replacement.id, userId: toUserId, role: old.role, stepName: old.step.name },
        reason,
      });
      await this.notifications.notify(tx, {
        userIds: [toUserId, await this.notifications.managerOf(tx, toUserId)],
        excludeUserId: actor.id,
        category: 'WORKFLOW',
        type: 'ASSIGNMENT.REASSIGNED',
        title: `Affectation reçue par réaffectation — ${old.dossier.reference}`,
        body: `${old.dossier.title}\nÉtape ${old.step.position} · ${old.step.name}, précédemment confiée à ${old.user.firstName} ${old.user.lastName}.\nMotif : ${reason}`,
        link: `/dossiers/${old.dossierId}?tab=workflow`,
        dossierId: old.dossierId,
        assignmentId: replacement.id,
      });
      await this.notifications.notify(tx, {
        userIds: [old.userId],
        excludeUserId: actor.id,
        category: 'WORKFLOW',
        type: 'ASSIGNMENT.REMOVED',
        title: `Affectation retirée — ${old.dossier.reference}`,
        body: `Étape ${old.step.position} · ${old.step.name} réaffectée par ${actor.firstName} ${actor.lastName}.\nMotif : ${reason}`,
        link: `/dossiers/${old.dossierId}?tab=workflow`,
        dossierId: old.dossierId,
      });
      await this.states.sync(tx, old.dossierId);
      return replacement;
    });
  }

  async transition(actor: AuthUser, assignmentId: string, action: TransitionAction, reason?: string | null, comment?: string | null) {
    const a = await this.loadActive(actor, assignmentId);
    const isHolder = a.userId === actor.id;
    if (action === 'CANCEL') {
      if (!isHolder && !hasPermission(actor, 'workflow.reassign')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Annulation réservée au responsable ou au manager' });
    } else if (!isHolder) {
      throw new ForbiddenException({ error: 'NOT_ASSIGNEE', message: "Seul l'affectataire peut effectuer cette action" });
    }
    await this.states.assertWorkable(this.prisma, a.dossierId);
    let result: TransitionResult;
    try {
      result = applyTransition(a, action, a.step, reason ?? undefined, new Date());
    } catch (e) {
      throw toHttp(e);
    }
    // RM-007 : pas de re-soumission tant que des observations bloquantes ne sont pas corrigées.
    if (action === 'SUBMIT' && a.returnedAt && (await this.settings.get<boolean>('quality.block_submit_on_open_observations')) !== false) {
      const open = await this.prisma.observation.findMany({ where: { stepId: a.stepId, status: { in: ['OUVERTE', 'EN_CORRECTION'] } }, select: { code: true, severity: true, status: true } });
      const blockers = blockingObservations(open, parseSeverity(await this.settings.get('quality.blocking_severity')));
      if (blockers.length) throw new ConflictException({ error: 'OBSERVATIONS_OPEN', message: 'Des observations bloquantes ne sont pas corrigées', observations: blockers.map((o) => o.code) });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await this.persistTransition(tx, actor, a, result, reason ?? comment ?? null, action);
      const link = `/dossiers/${a.dossierId}?tab=workflow`;
      const head = `${a.dossier.reference} — étape ${a.step.position} · ${a.step.name}`;
      if (action === 'BLOCK') {
        // Matrice §17 « Blocage » : responsable d'étape + N+1.
        await this.notifications.notify(tx, { userIds: [a.step.responsibleId, await this.notifications.managerOf(tx, a.userId)], excludeUserId: actor.id, category: 'WORKFLOW', type: 'ASSIGNMENT.BLOCKED', title: `Blocage signalé par ${a.user.firstName} ${a.user.lastName} — ${head}`, body: `${a.dossier.title}\nMotif : ${reason}`, link, priority: 'HAUTE', dossierId: a.dossierId, assignmentId: a.id });
      } else if (action === 'WAIT') {
        await this.notifications.notify(tx, { userIds: [a.step.responsibleId], excludeUserId: actor.id, category: 'WORKFLOW', type: 'ASSIGNMENT.WAITING', title: `Mise en attente — ${head}`, body: `${a.user.firstName} ${a.user.lastName} : ${reason}`, link, dossierId: a.dossierId, assignmentId: a.id });
      } else if (action === 'CANCEL' && actor.id !== a.userId) {
        await this.notifications.notify(tx, { userIds: [a.userId], category: 'WORKFLOW', type: 'ASSIGNMENT.CANCELLED', title: `Affectation annulée — ${head}`, body: `Par ${actor.firstName} ${actor.lastName}. Motif : ${reason}`, link, dossierId: a.dossierId });
      } else if (action === 'SUBMIT') {
        await this.notifyReviewers(tx, actor, updated);
      }
      if (result.terminal) await this.onAssignmentTerminated(tx, actor, updated);
      await this.states.sync(tx, a.dossierId, { reason: reason ?? comment ?? null });
      return tx.assignment.findUniqueOrThrow({ where: { id: a.id }, include: assignmentInclude });
    });
  }

  /** Décision de contrôle ou de validation par un tiers habilité (PN-04, RM-006, RM-014). */
  async decide(actor: AuthUser, assignmentId: string, type: DecisionType, result: DecisionResult, comment?: string | null) {
    return this.prisma.$transaction(async (tx) => (await this.decideInTx(tx, actor, assignmentId, type, result, comment ?? null)).assignment);
  }

  /** Vérifie qu'un acteur peut contrôler / valider l'affectation : permission, PN-04, désignation sur l'étape ou hiérarchie. */
  async assertReviewer(actor: AuthUser, assignmentId: string, type: DecisionType, db: Tx | PrismaService = this.prisma): Promise<AssignmentFull> {
    const a = await this.loadActive(actor, assignmentId, db);
    const permission = type === 'CONTROLE' ? 'workflow.control' : 'workflow.validate';
    if (!hasPermission(actor, permission)) throw new ForbiddenException({ error: 'FORBIDDEN', message: `Permission ${permission} requise` });
    if (a.step.segregationOfDuties && a.userId === actor.id) {
      throw new ForbiddenException({ error: 'SEGREGATION_OF_DUTIES', message: 'Vous ne pouvez pas contrôler ni valider votre propre travail (PN-04)' });
    }
    const eligible =
      a.step.responsibleId === actor.id ||
      (await db.assignment.count({ where: { stepId: a.stepId, userId: actor.id, active: true, role: type === 'CONTROLE' ? 'CONTROLEUR' : 'VALIDEUR' } })) > 0 ||
      (await this.scope.supervises(actor, a.userId));
    if (!eligible) throw new ForbiddenException({ error: 'NOT_ELIGIBLE', message: "Vous n'êtes ni désigné sur cette étape ni supérieur de l'exécutant" });
    return a;
  }

  /** Décision dans une transaction appelante (utilisée par le contrôle qualité structuré, M07). */
  async decideInTx(tx: Tx, actor: AuthUser, assignmentId: string, type: DecisionType, result: DecisionResult, comment: string | null): Promise<{ assignment: AssignmentFull; decisionId: string }> {
    const a = await this.assertReviewer(actor, assignmentId, type, tx);
    await this.states.assertWorkable(tx, a.dossierId);
    let outcome: TransitionResult;
    try {
      outcome = applyDecision(a, type, result, a.step, comment ?? undefined, new Date());
    } catch (e) {
      throw toHttp(e);
    }
    const run = async () => {
      const cycle = a.correctionCycles + 1;
      const decision = await tx.stepDecision.create({
        data: { dossierId: a.dossierId, stepId: a.stepId, assignmentId: a.id, type, result, actorId: actor.id, comment: comment ?? null, cycle },
      });
      await this.events.append(tx, {
        eventType: type === 'CONTROLE' ? EventTypes.DECISION_CONTROL : EventTypes.DECISION_VALIDATION,
        entityType: 'DECISION',
        entityId: decision.id,
        dossierId: a.dossierId,
        oldState: { assignmentId: a.id, status: a.status },
        newState: { assignmentId: a.id, result, cycle, stepName: a.step.name, executantId: a.userId },
        reason: comment,
      });
      let updated = await this.persistTransition(tx, actor, a, outcome, comment ?? null, `${type}:${result}`);
      const link = `/dossiers/${a.dossierId}?tab=workflow`;
      const head = `${a.dossier.reference} — étape ${a.step.position} · ${a.step.name}`;
      if (outcome.status === 'A_CORRIGER') {
        // Matrice §17 « Correction demandée » : correcteur + responsable d'étape.
        await this.notifications.notify(tx, { userIds: [a.userId, a.step.responsibleId], excludeUserId: actor.id, category: type === 'CONTROLE' ? 'CONTROLE' : 'VALIDATION', type: 'CORRECTION.REQUESTED', title: `Correction demandée (${type === 'CONTROLE' ? 'contrôle non conforme' : 'validation rejetée'}) — ${head}`, body: `Par ${actor.firstName} ${actor.lastName} — cycle ${cycle}.\nObservations : ${comment}`, link, priority: 'HAUTE', dossierId: a.dossierId, assignmentId: a.id });
      } else if (outcome.status === 'EN_VALIDATION') {
        await this.notifyReviewers(tx, actor, updated);
      } else if (outcome.status === 'VALIDE') {
        await this.notifications.notify(tx, { userIds: [a.userId, a.step.responsibleId], excludeUserId: actor.id, category: 'VALIDATION', type: 'VALIDATION.APPROVED', title: `Livrable validé — ${head}`, body: `Validé par ${actor.firstName} ${actor.lastName}.${comment ? `\n${comment}` : ''}`, link, dossierId: a.dossierId, assignmentId: a.id });
      }
      if (outcome.status === 'VALIDE') {
        // VALIDÉ (étape approuvée) puis TERMINÉ (responsabilité de l'employé achevée) — CDC §9.
        const now = new Date();
        updated = await this.persistTransition(tx, actor, updated, { status: 'TERMINE', data: { completedAt: now, lastActivityAt: now }, terminal: true }, null, 'AUTO');
      }
      if (outcome.terminal) await this.onAssignmentTerminated(tx, actor, updated);
      await this.states.sync(tx, a.dossierId, { reason: comment });
      return { assignment: await tx.assignment.findUniqueOrThrow({ where: { id: a.id }, include: assignmentInclude }), decisionId: decision.id };
    };
    return run();
  }

  /** Prérequis de clôture du dossier (RM-012) : documents exigés par la prestation et observations bloquantes. */
  async closureCheck(user: AuthUser, dossierId: string): Promise<ClosureCheck> {
    await this.scope.assertDossierAccess(user, dossierId);
    return this.evaluateClosure(this.prisma, dossierId);
  }

  private async evaluateClosure(db: Tx | PrismaService, dossierId: string): Promise<ClosureCheck> {
    const dossier = await db.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { serviceType: { select: { requiredDocumentClassCodes: true } } } });
    const codes = dossier.serviceType.requiredDocumentClassCodes;
    const classes = codes.length ? await db.documentClass.findMany({ where: { code: { in: codes } }, select: { code: true, name: true } }) : [];
    const present = await db.document.findMany({ where: { dossierId, deletedAt: null, versionCount: { gt: 0 } }, select: { class: { select: { code: true } } } });
    const observations = await db.observation.findMany({ where: { dossierId }, select: { code: true, severity: true, status: true } });
    const rules = {
      requireDocuments: (await this.settings.get<boolean>('closure.require_documents')) !== false,
      blockOnOpenObservations: (await this.settings.get<boolean>('closure.block_on_open_observations')) !== false,
      blockingSeverity: parseSeverity(await this.settings.get('quality.blocking_severity')),
    };
    const required = codes.map((c) => classes.find((k) => k.code === c) ?? { code: c, name: c });
    return evaluateClosure(required, present.map((d) => d.class.code), observations, rules);
  }

  /** Annule toutes les affectations et étapes actives d'un dossier (annulation de dossier). */
  async cancelAllActive(tx: Tx, actor: AuthUser, dossierId: string, reason: string) {
    const now = new Date();
    const active = await tx.assignment.findMany({ where: { dossierId, active: true, status: { notIn: TERMINAL_STATUSES } } });
    for (const a of active) {
      await tx.assignment.update({ where: { id: a.id }, data: { status: 'ANNULE', active: false, endedAt: now, endReason: reason, lastActivityAt: now, statusHistory: { create: { fromStatus: a.status, toStatus: 'ANNULE', actorId: actor.id, reason } } } });
      await this.events.append(tx, { eventType: EventTypes.ASSIGNMENT_STATUS_CHANGED, entityType: 'ASSIGNMENT', entityId: a.id, dossierId, oldState: { status: a.status }, newState: { status: 'ANNULE', userId: a.userId }, reason });
    }
    await tx.dossierStep.updateMany({ where: { dossierId, status: { in: ['ACTIVE', 'A_VENIR'] } }, data: { status: 'ANNULEE' } });
    if (active.length) {
      const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { reference: true, title: true } });
      await this.notifications.notify(tx, { userIds: active.map((a) => a.userId), excludeUserId: actor.id, category: 'DOSSIER', type: 'DOSSIER.CANCELLED', title: `Dossier annulé — ${dossier.reference}`, body: `${dossier.title}\nVos affectations sur ce dossier sont closes. Motif : ${reason}`, link: `/dossiers/${dossierId}`, dossierId });
    }
  }

  /** Matrice §17 « Contrôle à effectuer » / « Validation requise » : désignés sur l'étape, à défaut le responsable d'étape. */
  private async notifyReviewers(tx: Tx, actor: AuthUser, a: AssignmentFull): Promise<void> {
    if (a.status !== 'A_CONTROLER' && a.status !== 'EN_VALIDATION') return;
    const control = a.status === 'A_CONTROLER';
    const reviewers = await tx.assignment.findMany({ where: { stepId: a.stepId, active: true, role: control ? 'CONTROLEUR' : 'VALIDEUR', status: { notIn: TERMINAL_STATUSES } }, select: { userId: true } });
    const targets = reviewers.length ? reviewers.map((r) => r.userId) : [a.step.responsibleId];
    await this.notifications.notify(tx, {
      userIds: targets,
      excludeUserId: actor.id,
      category: control ? 'CONTROLE' : 'VALIDATION',
      type: control ? 'CONTROL.REQUESTED' : 'VALIDATION.REQUESTED',
      title: `${control ? 'Contrôle à effectuer' : 'Validation requise'} — ${a.dossier.reference} — étape ${a.step.position} · ${a.step.name}`,
      body: `${a.dossier.title}\nTravail soumis par ${a.user.firstName} ${a.user.lastName}${a.correctionCycles ? ` (cycle de correction ${a.correctionCycles})` : ''}.${reviewers.length ? '' : ' Aucun ' + (control ? 'contrôleur' : 'valideur') + ' désigné : à affecter ou traiter.'}`,
      link: `/dossiers/${a.dossierId}?tab=workflow`,
      priority: a.dossier.urgent ? 'HAUTE' : 'NORMALE',
      dossierId: a.dossierId,
      assignmentId: a.id,
    });
  }

  // --- Lectures --------------------------------------------------------------

  async get(actor: AuthUser, assignmentId: string) {
    const a = await this.prisma.assignment.findUnique({
      where: { id: assignmentId },
      include: { ...assignmentInclude, statusHistory: { orderBy: { occurredAt: 'asc' } }, replaces: { select: { id: true, userId: true, endedAt: true, endReason: true, user: { select: userPublicSelect } } } },
    });
    if (!a) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Affectation introuvable' });
    await this.scope.assertDossierAccess(actor, a.dossierId);
    return a;
  }

  /** Tableau de bord personnel (E01) : mes affectations actives, échéance la plus proche en premier. */
  async myAssignments(actor: AuthUser, includeClosed = false) {
    return this.prisma.assignment.findMany({
      where: { userId: actor.id, active: true, ...(includeClosed ? {} : { status: { notIn: TERMINAL_STATUSES } }) },
      include: assignmentInclude,
      orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 200,
    });
  }

  // --- Internes --------------------------------------------------------------

  private async persistTransition(tx: Tx, actor: AuthUser, a: AssignmentFull, result: TransitionResult, reason: string | null, label: string): Promise<AssignmentFull> {
    const { active, ...rest } = result.data as Record<string, Date | number | boolean> & { active?: boolean };
    const updated = await tx.assignment.update({
      where: { id: a.id },
      data: {
        ...(rest as Prisma.AssignmentUncheckedUpdateInput),
        status: result.status,
        ...(active === false ? { active: false } : {}),
        statusReason: reason,
        version: { increment: 1 },
        statusHistory: { create: { fromStatus: a.status, toStatus: result.status, actorId: actor.id, reason } },
      },
      include: assignmentInclude,
    });
    await tx.dossier.update({ where: { id: a.dossierId }, data: { lastActivityAt: new Date() } });
    await this.events.append(tx, {
      eventType: EventTypes.ASSIGNMENT_STATUS_CHANGED,
      entityType: 'ASSIGNMENT',
      entityId: a.id,
      dossierId: a.dossierId,
      oldState: { status: a.status },
      newState: { status: result.status, action: label, userId: a.userId, stepName: a.step.name, ...serializableStamps(rest) },
      reason,
    });
    return updated;
  }

  /** Clôture d'étape et enchaînement lorsque l'exécutant a terminé (CDC §7, §11). */
  private async onAssignmentTerminated(tx: Tx, actor: AuthUser, a: AssignmentFull): Promise<void> {
    const pending = await tx.assignment.count({ where: { stepId: a.stepId, active: true, role: 'EXECUTANT', status: { notIn: TERMINAL_STATUSES } } });
    if (pending > 0) return;
    const now = new Date();

    const others = await tx.assignment.findMany({ where: { stepId: a.stepId, active: true, status: { notIn: TERMINAL_STATUSES } } });
    for (const o of others) {
      await tx.assignment.update({ where: { id: o.id }, data: { status: 'TERMINE', completedAt: now, endedAt: now, active: false, lastActivityAt: now, statusHistory: { create: { fromStatus: o.status, toStatus: 'TERMINE', actorId: actor.id, reason: 'Étape terminée' } } } });
    }
    await tx.assignment.updateMany({ where: { stepId: a.stepId, active: true }, data: { active: false, endedAt: now } });

    const step = await tx.dossierStep.update({ where: { id: a.stepId }, data: { status: 'TERMINEE', completedAt: now } });
    await this.events.append(tx, { eventType: EventTypes.STEP_COMPLETED, entityType: 'STEP', entityId: step.id, dossierId: step.dossierId, oldState: { status: 'ACTIVE' }, newState: { status: 'TERMINEE', position: step.position, name: step.name } });

    const next = await tx.dossierStep.findFirst({ where: { dossierId: step.dossierId, position: { gt: step.position }, status: 'A_VENIR' }, orderBy: { position: 'asc' } });
    const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: step.dossierId } });
    await this.notifications.notify(tx, {
      userIds: [dossier.ownerId, step.responsibleId],
      excludeUserId: actor.id,
      category: 'WORKFLOW',
      type: 'STEP.COMPLETED',
      title: `Étape ${step.position} « ${step.name} » terminée — ${dossier.reference}`,
      body: `${dossier.title}\n${next ? `Étape suivante activée : ${next.position} · ${next.name}.` : 'Toutes les étapes sont terminées.'}`,
      link: `/dossiers/${dossier.id}?tab=workflow`,
      dossierId: dossier.id,
    });
    if (next) {
      await this.activateStep(tx, actor, next.id, dossier.ownerId);
      return;
    }
    // RM-012 : toutes les étapes sont terminées → clôture du dossier (prérequis qualité/GED/facturation : lots L4/L5).
    const remaining = await tx.dossierStep.count({ where: { dossierId: step.dossierId, status: { in: ['ACTIVE', 'A_VENIR'] } } });
    if (remaining === 0 && dossier.status === 'EN_COURS') {
      const closure = await this.evaluateClosure(tx, dossier.id);
      if (!closure.ready) {
        throw new ConflictException({ error: 'CLOSURE_PREREQUISITES', message: 'Prérequis de clôture non satisfaits : documents exigés ou observations bloquantes', missingDocuments: closure.missingDocuments, blockingObservations: closure.blockingObservations });
      }
      await tx.dossier.update({ where: { id: dossier.id }, data: { status: 'TERMINE', closedAt: now, lastActivityAt: now, version: { increment: 1 } } });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CLOSED, entityType: 'DOSSIER', entityId: dossier.id, dossierId: dossier.id, oldState: { status: 'EN_COURS' }, newState: { status: 'TERMINE' } });
      await this.notifications.notify(tx, { userIds: [dossier.ownerId, dossier.createdById], excludeUserId: actor.id, category: 'DOSSIER', type: 'DOSSIER.CLOSED', title: `Dossier terminé — ${dossier.reference}`, body: dossier.title, link: `/dossiers/${dossier.id}`, dossierId: dossier.id });
    }
  }

  private async loadActive(actor: AuthUser, assignmentId: string, db: Tx | PrismaService = this.prisma): Promise<AssignmentFull> {
    const a = await db.assignment.findUnique({ where: { id: assignmentId }, include: assignmentInclude });
    if (!a) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Affectation introuvable' });
    await this.scope.assertDossierAccess(actor, a.dossierId);
    if (!a.active) throw new ConflictException({ error: 'ASSIGNMENT_INACTIVE', message: 'Affectation remplacée ou close' });
    return a;
  }

  /** Verrou préalable terrain : bloque traitement, plan et montage tant que reconnaissance / levé ou bornes manquantes ne sont pas validés. */
  private async assertFieldPrerequisite(tx: Tx, dossierId: string, targetStepCode: string): Promise<void> {
    if (!ASSEMBLY_STEP_CODES.has(targetStepCode)) return;
    const [steps, observations, threshold] = await Promise.all([
      tx.dossierStep.findMany({ where: { dossierId }, select: { id: true, code: true, name: true, status: true } }),
      tx.observation.findMany({ where: { dossierId, status: { in: ['OUVERTE', 'EN_CORRECTION'] } }, select: { code: true, stepId: true, severity: true, status: true } }),
      this.settings.get('quality.blocking_severity'),
    ]);
    const gate = evaluateFieldPrerequisite(targetStepCode, steps, observations, parseSeverity(threshold));
    if (!gate.allowed) {
      throw new ConflictException({
        error: 'FIELD_PREREQUISITE_BLOCKED',
        message: gate.message,
        incompleteSteps: gate.incompleteSteps,
        blockingObservations: gate.blockingObservationCodes,
      });
    }
  }

  private async assertActiveUser(userId: string, tx: Tx | PrismaService = this.prisma): Promise<void> {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { deactivatedAt: true } });
    if (!u || u.deactivatedAt) throw new BadRequestException({ error: 'INVALID_USER', message: 'Utilisateur inexistant ou inactif' });
  }
}

function fmt(d: Date | null | undefined): string {
  return d ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }).format(d) + ' UTC' : '—';
}

function serializableStamps(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (k !== 'lastActivityAt') out[k] = v;
  return out;
}

function toHttp(e: unknown): Error {
  if (e instanceof TransitionError) {
    return e.code === 'ROLE_MISMATCH' ? new ForbiddenException({ error: e.code, message: e.message }) : new ConflictException({ error: e.code, message: e.message });
  }
  return e as Error;
}

export type { AssignmentStatus };
