import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AssignmentStatus, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { FinanceService } from '../finance/finance.service';
import { detectTriggers, TRIGGER_TO_FLAG } from '../monitoring/flags';
import { MonitoringService } from '../monitoring/monitoring.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';

/** Indicateurs de la Control Tower (CDC §10) — clés exposées au web. */
export const FLAGS = ['overdue', 'atRisk', 'inactive', 'blocked', 'waitingLong', 'controlLate', 'correctionLate', 'validationLate', 'notReceived', 'repeatedCorrections'] as const;
export type Flag = (typeof FLAGS)[number];

export interface AttentionInput {
  targetUserId: string;
  dossierId: string;
  assignmentId?: string;
  message: string;
  priority: 'BASSE' | 'NORMALE' | 'HAUTE' | 'CRITIQUE';
  dueAt?: Date | null;
}

const HOUR = 3_600_000;

@Injectable()
export class SupervisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly monitoring: MonitoringService,
    private readonly notifications: NotificationsService,
    private readonly events: EventLogService,
    private readonly finance: FinanceService,
  ) {}

  async overview(user: AuthUser) {
    const scope = await this.scope.forUser(user);
    const dossierWhere = this.scope.dossierWhere(scope, user);
    const now = new Date();
    const thresholds = await this.monitoring.thresholds();

    const [dossiersByStatus, assignments, escalations] = await Promise.all([
      this.prisma.dossier.groupBy({ by: ['status'], where: dossierWhere, _count: { _all: true } }),
      this.prisma.assignment.findMany({
        where: { active: true, status: { notIn: TERMINAL_STATUSES }, dossier: dossierWhere },
        include: {
          user: { select: userPublicSelect },
          step: { select: { id: true, name: true, position: true, activatedAt: true, dueAt: true } },
          dossier: { select: { id: true, reference: true, title: true, priority: true, urgent: true, status: true, branch: { select: { code: true } } } },
        },
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }],
        take: 2000,
      }),
      this.prisma.escalation.groupBy({ by: ['level'], where: { resolvedAt: null, dossier: dossierWhere }, _count: { _all: true } }),
    ]);

    const items = assignments.map((a) => {
      const flags = detectTriggers({ ...a, stepActivatedAt: a.step.activatedAt }, thresholds, now).map((t) => TRIGGER_TO_FLAG[t] as Flag);
      return {
        assignmentId: a.id,
        dossierId: a.dossierId,
        reference: a.dossier.reference,
        title: a.dossier.title,
        branch: a.dossier.branch.code,
        priority: a.dossier.priority,
        urgent: a.dossier.urgent,
        step: { id: a.step.id, name: a.step.name, position: a.step.position },
        user: a.user,
        role: a.role,
        status: a.status,
        dueAt: a.dueAt,
        lastActivityAt: a.lastActivityAt,
        correctionCycles: a.correctionCycles,
        flags,
      };
    });

    const assignmentsByStatus: Partial<Record<AssignmentStatus, number>> = {};
    for (const a of assignments) assignmentsByStatus[a.status] = (assignmentsByStatus[a.status] ?? 0) + 1;
    const byFlag = (flag: Flag) => items.filter((i) => i.flags.includes(flag));
    // Indicateur « Budget à risque » (CDC §10) — réservé aux profils ayant accès aux données financières.
    const budgetAtRisk = hasPermission(user, 'finance.read') ? await this.finance.budgetAtRisk(user) : [];

    return {
      budgetAtRisk,
      generatedAt: now,
      scope: { global: scope.global, userCount: scope.userIds.length, orgUnitCount: scope.orgUnitIds.length, branchCount: scope.branchIds.length },
      thresholds,
      dossiersByStatus: Object.fromEntries(dossiersByStatus.map((d) => [d.status, d._count._all])),
      assignmentsByStatus,
      activeAssignments: assignments.length,
      escalations: { open: escalations.reduce((n, e) => n + e._count._all, 0), byLevel: Object.fromEntries(escalations.map((e) => [e.level, e._count._all])) },
      indicators: Object.fromEntries(FLAGS.map((f) => [f, byFlag(f).length])),
      lists: Object.fromEntries(FLAGS.map((f) => [f, byFlag(f).slice(0, 50)])),
      needsAttention: items.filter((i) => i.flags.length > 0).slice(0, 100),
    };
  }

  /** Suivi par employé (M05) : charge, retards, inactivité pour chaque collaborateur du périmètre. */
  async team(user: AuthUser) {
    const scope = await this.scope.forUser(user);
    const now = new Date();
    const { inactivityHours } = await this.monitoring.thresholds();
    const userWhere: Prisma.UserWhereInput = scope.global ? { deactivatedAt: null } : { id: { in: scope.userIds }, deactivatedAt: null };
    const users = await this.prisma.user.findMany({
      where: userWhere,
      select: {
        ...userPublicSelect,
        lastLoginAt: true,
        orgUnit: { select: { code: true, name: true } },
        assignments: { where: { active: true, status: { notIn: TERMINAL_STATUSES } }, select: { status: true, dueAt: true, lastActivityAt: true, correctionCycles: true } },
      },
      orderBy: [{ lastName: 'asc' }],
      take: 500,
    });
    return users.map((u) => {
      const open = u.assignments;
      return {
        user: { id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, jobTitle: u.jobTitle, hierarchyLevel: u.hierarchyLevel },
        orgUnit: u.orgUnit,
        lastLoginAt: u.lastLoginAt,
        open: open.length,
        byStatus: open.reduce<Record<string, number>>((acc, a) => ((acc[a.status] = (acc[a.status] ?? 0) + 1), acc), {}),
        overdue: open.filter((a) => a.dueAt && a.dueAt < now).length,
        inactive: open.filter((a) => now.getTime() - a.lastActivityAt.getTime() > inactivityHours * HOUR).length,
        notReceived: open.filter((a) => a.status === 'OUVERT').length,
        lastActivityAt: open.reduce<Date | null>((m, a) => (!m || a.lastActivityAt > m ? a.lastActivityAt : m), null),
      };
    });
  }

  /** Action « ATTIRER L'ATTENTION » (CDC §10) : horodatée, auditée, notifiée au destinataire. */
  async requestAttention(actor: AuthUser, input: AttentionInput) {
    await this.scope.assertDossierAccess(actor, input.dossierId);
    if (!(await this.scope.supervises(actor, input.targetUserId))) {
      throw new ForbiddenException({ error: 'NOT_SUPERVISOR', message: "Ce collaborateur n'est pas dans votre périmètre de supervision" });
    }
    if (input.assignmentId) {
      const a = await this.prisma.assignment.findFirst({ where: { id: input.assignmentId, dossierId: input.dossierId } });
      if (!a) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Affectation introuvable' });
    }
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: input.dossierId }, select: { reference: true, title: true } });
    await this.prisma.$transaction(async (tx) => {
      await this.events.append(tx, {
        eventType: EventTypes.ATTENTION_REQUESTED,
        entityType: input.assignmentId ? 'ASSIGNMENT' : 'DOSSIER',
        entityId: input.assignmentId ?? input.dossierId,
        dossierId: input.dossierId,
        newState: { targetUserId: input.targetUserId, message: input.message, priority: input.priority, dueAt: input.dueAt ?? null, requestedBy: actor.id },
      });
      await this.notifications.notify(tx, {
        userIds: [input.targetUserId],
        category: 'ATTENTION',
        type: 'SUPERVISION.ATTENTION',
        title: `${actor.firstName} ${actor.lastName} attire votre attention — ${dossier.reference}`,
        body: `${input.message}${input.dueAt ? `\nAttendu pour le ${input.dueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}`,
        link: `/dossiers/${input.dossierId}?tab=workflow`,
        priority: input.priority,
        dossierId: input.dossierId,
        assignmentId: input.assignmentId ?? null,
      });
    });
    return { ok: true };
  }

  /** Demandes d'attention adressées à l'utilisateur courant (les 50 dernières). */
  async myAttentions(user: AuthUser) {
    const events = await this.prisma.event.findMany({
      where: { eventType: EventTypes.ATTENTION_REQUESTED, newState: { path: ['targetUserId'], equals: user.id } },
      orderBy: { occurredAt: 'desc' },
      take: 50,
    });
    const dossierIds = [...new Set(events.map((e) => e.dossierId).filter((id): id is string => !!id))];
    const actorIds = [...new Set(events.map((e) => e.actorId).filter((id): id is string => !!id))];
    const [dossiers, actors] = await Promise.all([
      this.prisma.dossier.findMany({ where: { id: { in: dossierIds } }, select: { id: true, reference: true, title: true } }),
      this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: userPublicSelect }),
    ]);
    return events.map((e) => ({
      id: e.id,
      occurredAt: e.occurredAt,
      dossier: dossiers.find((d) => d.id === e.dossierId) ?? null,
      from: actors.find((a) => a.id === e.actorId) ?? null,
      ...(e.newState as Record<string, unknown>),
    }));
  }
}
