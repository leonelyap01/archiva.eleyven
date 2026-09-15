import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AssignmentRole, AssignmentStatus, DecisionResult, DecisionType, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { applyDecision, applyTransition, TERMINAL_STATUSES, TransitionAction, TransitionError, TransitionResult } from './assignment-transitions';

export interface CreateAssignmentInput {
  dossierId: string;
  stepId: string;
  userId: string;
  role: AssignmentRole;
  instructions?: string | null;
  dueAt?: Date | null;
}

const assignmentInclude = {
  user: { select: userPublicSelect },
  assignedBy: { select: userPublicSelect },
  step: { select: { id: true, position: true, code: true, name: true, status: true, requiresControl: true, requiresValidation: true, segregationOfDuties: true, dueAt: true, responsibleId: true } },
  dossier: { select: { id: true, reference: true, title: true, status: true, priority: true, urgent: true, ownerId: true, dueAt: true } },
} satisfies Prisma.AssignmentInclude;

type AssignmentFull = Prisma.AssignmentGetPayload<{ include: typeof assignmentInclude }>;

@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
  ) {}

  // --- Étapes ----------------------------------------------------------------

  /** Active une étape (RM-003 : responsable obligatoire) et calcule son échéance. */
  async activateStep(tx: Tx, actor: AuthUser, stepId: string, responsibleId: string, extra?: Record<string, unknown>) {
    const step = await tx.dossierStep.findUniqueOrThrow({ where: { id: stepId } });
    const slaHours = step.slaHours ?? (await this.settings.getNumber('workflow.default_step_sla_hours'));
    const now = new Date();
    const updated = await tx.dossierStep.update({
      where: { id: stepId },
      data: { status: 'ACTIVE', responsibleId, activatedAt: now, completedAt: null, dueAt: new Date(now.getTime() + slaHours * 3_600_000) },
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
    return updated;
  }

  async setStepResponsible(actor: AuthUser, stepId: string, userId: string, reason?: string | null) {
    const step = await this.prisma.dossierStep.findUnique({ where: { id: stepId } });
    if (!step) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Étape introuvable' });
    await this.scope.assertDossierAccess(actor, step.dossierId);
    if (step.status !== 'ACTIVE') throw new ConflictException({ error: 'STEP_NOT_ACTIVE', message: "L'étape n'est pas active" });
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
      return updated;
    });
  }

  // --- Affectations ----------------------------------------------------------

  async createAssignment(tx: Tx, actor: AuthUser, input: CreateAssignmentInput) {
    const step = await tx.dossierStep.findUnique({ where: { id: input.stepId }, include: { dossier: { select: { id: true, status: true } } } });
    if (!step || step.dossierId !== input.dossierId) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Étape introuvable' });
    if (step.status !== 'ACTIVE') throw new ConflictException({ error: 'STEP_NOT_ACTIVE', message: "L'étape n'est pas active" });
    if (step.dossier.status !== 'EN_COURS') throw new ConflictException({ error: 'DOSSIER_NOT_IN_PROGRESS', message: 'Le dossier doit être en cours' });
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
      newState: { userId: input.userId, role: input.role, stepId: input.stepId, stepName: step.name, status: 'OUVERT', dueAt: assignment.dueAt, instructions: input.instructions ?? undefined },
    });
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
    let result: TransitionResult;
    try {
      result = applyTransition(a, action, a.step, reason ?? undefined, new Date());
    } catch (e) {
      throw toHttp(e);
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await this.persistTransition(tx, actor, a, result, reason ?? comment ?? null, action);
      if (result.terminal) await this.onAssignmentTerminated(tx, actor, updated);
      return tx.assignment.findUniqueOrThrow({ where: { id: a.id }, include: assignmentInclude });
    });
  }

  /** Décision de contrôle ou de validation par un tiers habilité (PN-04, RM-006, RM-014). */
  async decide(actor: AuthUser, assignmentId: string, type: DecisionType, result: DecisionResult, comment?: string | null) {
    const a = await this.loadActive(actor, assignmentId);
    const permission = type === 'CONTROLE' ? 'workflow.control' : 'workflow.validate';
    if (!hasPermission(actor, permission)) throw new ForbiddenException({ error: 'FORBIDDEN', message: `Permission ${permission} requise` });
    if (a.step.segregationOfDuties && a.userId === actor.id) {
      throw new ForbiddenException({ error: 'SEGREGATION_OF_DUTIES', message: 'Vous ne pouvez pas contrôler ni valider votre propre travail (PN-04)' });
    }
    const eligible =
      a.step.responsibleId === actor.id ||
      (await this.prisma.assignment.count({ where: { stepId: a.stepId, userId: actor.id, active: true, role: type === 'CONTROLE' ? 'CONTROLEUR' : 'VALIDEUR' } })) > 0 ||
      (await this.scope.supervises(actor, a.userId));
    if (!eligible) throw new ForbiddenException({ error: 'NOT_ELIGIBLE', message: "Vous n'êtes ni désigné sur cette étape ni supérieur de l'exécutant" });

    let outcome: TransitionResult;
    try {
      outcome = applyDecision(a, type, result, a.step, comment ?? undefined, new Date());
    } catch (e) {
      throw toHttp(e);
    }
    return this.prisma.$transaction(async (tx) => {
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
      if (outcome.status === 'VALIDE') {
        // VALIDÉ (étape approuvée) puis TERMINÉ (responsabilité de l'employé achevée) — CDC §9.
        const now = new Date();
        updated = await this.persistTransition(tx, actor, updated, { status: 'TERMINE', data: { completedAt: now, lastActivityAt: now }, terminal: true }, null, 'AUTO');
      }
      if (outcome.terminal) await this.onAssignmentTerminated(tx, actor, updated);
      return tx.assignment.findUniqueOrThrow({ where: { id: a.id }, include: assignmentInclude });
    });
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
    if (next) {
      await this.activateStep(tx, actor, next.id, dossier.ownerId);
      return;
    }
    // RM-012 : toutes les étapes sont terminées → clôture du dossier (prérequis qualité/GED/facturation : lots L4/L5).
    const remaining = await tx.dossierStep.count({ where: { dossierId: step.dossierId, status: { in: ['ACTIVE', 'A_VENIR'] } } });
    if (remaining === 0 && dossier.status === 'EN_COURS') {
      await tx.dossier.update({ where: { id: dossier.id }, data: { status: 'TERMINE', closedAt: now, lastActivityAt: now, version: { increment: 1 } } });
      await this.events.append(tx, { eventType: EventTypes.DOSSIER_CLOSED, entityType: 'DOSSIER', entityId: dossier.id, dossierId: dossier.id, oldState: { status: 'EN_COURS' }, newState: { status: 'TERMINE' } });
    }
  }

  private async loadActive(actor: AuthUser, assignmentId: string): Promise<AssignmentFull> {
    const a = await this.prisma.assignment.findUnique({ where: { id: assignmentId }, include: assignmentInclude });
    if (!a) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Affectation introuvable' });
    await this.scope.assertDossierAccess(actor, a.dossierId);
    if (!a.active) throw new ConflictException({ error: 'ASSIGNMENT_INACTIVE', message: 'Affectation remplacée ou close' });
    return a;
  }

  private async assertActiveUser(userId: string, tx: Tx | PrismaService = this.prisma): Promise<void> {
    const u = await tx.user.findUnique({ where: { id: userId }, select: { deactivatedAt: true } });
    if (!u || u.deactivatedAt) throw new BadRequestException({ error: 'INVALID_USER', message: 'Utilisateur inexistant ou inactif' });
  }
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
