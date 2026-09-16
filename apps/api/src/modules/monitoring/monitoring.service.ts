import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { EscalationTrigger, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { Pagination, paged, skipTake } from '../../common/validation/zod';
import { loadEnv } from '../../config/env';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';
import { EscalationContext, ESCALATION_RULES, maxLevel, resolveTargets } from './escalation-rules';
import { detectTriggers, Thresholds, TRIGGER_LABELS } from './flags';

const HOUR = 3_600_000;

const monitoredInclude = {
  user: { select: { id: true, firstName: true, lastName: true } },
  step: { select: { id: true, name: true, position: true, activatedAt: true, responsibleId: true } },
  dossier: { select: { id: true, reference: true, title: true, ownerId: true, priority: true, urgent: true } },
} satisfies Prisma.AssignmentInclude;
type Monitored = Prisma.AssignmentGetPayload<{ include: typeof monitoredInclude }>;

export interface RunReport {
  startedAt: Date;
  durationMs: number;
  scanned: number;
  created: number;
  raised: number;
  reminded: number;
  resolved: number;
  notified: number;
}

/**
 * Job de surveillance (CDC §11, §17) : détecte les dépassements de seuil, crée les escalades,
 * notifie les niveaux hiérarchiques successifs, relance, et clôt les escalades résolues.
 */
@Injectable()
export class MonitoringService implements OnModuleInit {
  private readonly logger = new Logger('Monitoring');
  private readonly env = loadEnv();
  /** Cabinets en cours de traitement et dernier rapport, par cabinet. */
  private readonly running = new Set<string>();
  private readonly lastRuns = new Map<string, RunReport>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    const job = new CronJob(this.env.MONITORING_CRON, () => void this.runAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('monitoring', job);
    job.start();
    // Première passe peu après le démarrage pour que la Control Tower soit à jour.
    setTimeout(() => void this.runAll().catch((e) => this.logger.error(e)), 15_000).unref();
  }

  /** Dernier rapport du cabinet courant. */
  get lastRun(): RunReport | null {
    return this.lastRuns.get(currentTenant().slug) ?? null;
  }

  /** Passe de surveillance sur tous les cabinets servis (une base après l'autre, erreurs isolées). */
  async runAll(): Promise<number> {
    return this.tenants.forEachServed(
      'monitoring',
      async () => {
        await this.run();
      },
      (t, err) => this.logger.error(`Surveillance du cabinet ${t.slug} en échec : ${(err as Error).message}`),
    );
  }

  async thresholds(): Promise<Thresholds> {
    const [inactivityHours, slaRiskPercent, blockedHours, waitingHours, controlDelayHours, correctionDelayHours, validationDelayHours, receiveHours, maxCorrectionCycles] = await Promise.all([
      this.settings.getNumber('monitoring.inactivity_hours'),
      this.settings.getNumber('monitoring.sla_risk_percent'),
      this.settings.getNumber('monitoring.blocked_hours'),
      this.settings.getNumber('monitoring.waiting_hours'),
      this.settings.getNumber('monitoring.control_delay_hours'),
      this.settings.getNumber('monitoring.correction_delay_hours'),
      this.settings.getNumber('monitoring.validation_delay_hours'),
      this.settings.getNumber('monitoring.receive_hours'),
      this.settings.getNumber('monitoring.max_correction_cycles'),
    ]);
    return { inactivityHours, slaRiskPercent, blockedHours, waitingHours, controlDelayHours, correctionDelayHours, validationDelayHours, receiveHours, maxCorrectionCycles };
  }

  async run(): Promise<RunReport> {
    const tenant = currentTenant().slug;
    if (this.running.has(tenant)) return this.lastRun ?? { startedAt: new Date(), durationMs: 0, scanned: 0, created: 0, raised: 0, reminded: 0, resolved: 0, notified: 0 };
    this.running.add(tenant);
    const startedAt = new Date();
    const report: RunReport = { startedAt, durationMs: 0, scanned: 0, created: 0, raised: 0, reminded: 0, resolved: 0, notified: 0 };
    try {
      await (async () => {
        const [t, levelDelayHours, reminderHours] = await Promise.all([this.thresholds(), this.settings.getNumber('escalation.level_delay_hours'), this.settings.getNumber('escalation.reminder_hours')]);
        const now = new Date();
        const assignments = await this.prisma.assignment.findMany({ where: { active: true, status: { notIn: TERMINAL_STATUSES } }, include: monitoredInclude });
        report.scanned = assignments.length;
        const open = await this.prisma.escalation.findMany({ where: { resolvedAt: null } });
        const stillActive = new Set<string>();

        for (const a of assignments) {
          const triggers = detectTriggers({ ...a, stepActivatedAt: a.step.activatedAt }, t, now);
          for (const trigger of triggers) {
            const key = `${a.id}:${trigger}`;
            stillActive.add(key);
            const existing = open.find((e) => e.assignmentId === a.id && e.trigger === trigger);
            if (!existing) {
              await this.prisma.$transaction(async (tx) => {
                const ctx = await this.context(tx, a);
                const targets = resolveTargets(trigger, 1, ctx);
                const esc = await tx.escalation.create({
                  data: {
                    dossierId: a.dossierId,
                    assignmentId: a.id,
                    stepId: a.stepId,
                    trigger,
                    level: 1,
                    maxLevel: maxLevel(trigger),
                    targetUserIds: targets,
                    detail: this.detail(a, now),
                    nextActionAt: new Date(now.getTime() + levelDelayHours * HOUR),
                    notificationCount: 1,
                  },
                });
                report.notified += await this.notifyLevel(tx, esc.id, a, trigger, 1, targets, 'created');
                await this.events.append(tx, { eventType: EventTypes.ESCALATION_CREATED, entityType: 'ESCALATION', entityId: esc.id, dossierId: a.dossierId, newState: { trigger, level: 1, assignmentId: a.id, userId: a.userId, targets, stepName: a.step.name } });
              });
              report.created++;
            } else if (existing.nextActionAt && existing.nextActionAt <= now && !existing.acknowledgedAt) {
              await this.prisma.$transaction(async (tx) => {
                const ctx = await this.context(tx, a);
                if (existing.level < existing.maxLevel) {
                  const level = existing.level + 1;
                  const targets = resolveTargets(trigger, level, ctx);
                  await tx.escalation.update({ where: { id: existing.id }, data: { level, targetUserIds: targets, lastNotifiedAt: now, nextActionAt: new Date(now.getTime() + (level < existing.maxLevel ? levelDelayHours : reminderHours) * HOUR), notificationCount: { increment: 1 }, detail: this.detail(a, now) } });
                  report.notified += await this.notifyLevel(tx, existing.id, a, trigger, level, targets, 'raised');
                  await this.events.append(tx, { eventType: EventTypes.ESCALATION_RAISED, entityType: 'ESCALATION', entityId: existing.id, dossierId: a.dossierId, oldState: { level: existing.level, targets: existing.targetUserIds }, newState: { level, targets, trigger } });
                  report.raised++;
                } else {
                  await tx.escalation.update({ where: { id: existing.id }, data: { lastNotifiedAt: now, nextActionAt: new Date(now.getTime() + reminderHours * HOUR), notificationCount: { increment: 1 }, detail: this.detail(a, now) } });
                  report.notified += await this.notifyLevel(tx, existing.id, a, trigger, existing.level, existing.targetUserIds, 'reminder', existing.notificationCount + 1);
                  await this.events.append(tx, { eventType: EventTypes.ESCALATION_REMINDED, entityType: 'ESCALATION', entityId: existing.id, dossierId: a.dossierId, newState: { level: existing.level, trigger, reminder: existing.notificationCount + 1 } });
                  report.reminded++;
                }
              });
            }
          }
        }

        for (const e of open) {
          if (e.assignmentId && !stillActive.has(`${e.assignmentId}:${e.trigger}`)) {
            await this.prisma.$transaction(async (tx) => {
              await tx.escalation.update({ where: { id: e.id }, data: { resolvedAt: now } });
              await this.events.append(tx, { eventType: EventTypes.ESCALATION_RESOLVED, entityType: 'ESCALATION', entityId: e.id, dossierId: e.dossierId, oldState: { level: e.level, trigger: e.trigger }, newState: { resolved: true } });
            });
            report.resolved++;
          }
        }

        // CDC §15 : factures échues non soldées → propriétaire du dossier et émetteur, une fois par facture.
        const overdue = await this.prisma.invoice.findMany({ where: { status: { in: ['EMISE', 'PARTIELLEMENT_PAYEE'] }, dueAt: { lt: now } }, include: { dossier: { select: { id: true, ownerId: true, reference: true } } } });
        for (const inv of overdue) {
          await this.prisma.$transaction(async (tx) => {
            report.notified += await this.notifications.notify(tx, {
              userIds: [inv.dossier.ownerId, inv.createdById],
              category: 'FINANCE',
              type: 'INVOICE.OVERDUE',
              title: `Facture ${inv.number} impayée — ${inv.dossier.reference}`,
              body: `Échéance ${inv.dueAt?.toISOString().slice(0, 10)} dépassée · reste dû ${(Number(inv.total) - Number(inv.paidAmount)).toLocaleString('fr-FR')} ${inv.currency}.`,
              link: `/dossiers/${inv.dossier.id}?tab=finance`,
              priority: 'HAUTE',
              dossierId: inv.dossier.id,
              dedupKey: `invoice-overdue:${inv.id}`,
            });
          });
        }
      })();
    } finally {
      this.running.delete(tenant);
      report.durationMs = Date.now() - startedAt.getTime();
      this.lastRuns.set(tenant, report);
      this.logger.log(`Surveillance [${tenant}] : ${report.scanned} affectations, +${report.created} escalades, ${report.raised} remontées, ${report.reminded} relances, ${report.resolved} résolues, ${report.notified} notifications (${report.durationMs} ms)`);
    }
    return report;
  }

  // --- Lecture / accusé de réception --------------------------------------------

  async list(user: AuthUser, q: Pagination & { active?: boolean; dossierId?: string; trigger?: EscalationTrigger }) {
    const scope = await this.scope.forUser(user);
    const where: Prisma.EscalationWhereInput = {
      AND: [
        { dossier: this.scope.dossierWhere(scope, user) },
        q.active === false ? { resolvedAt: { not: null } } : q.active === undefined ? {} : { resolvedAt: null },
        q.dossierId ? { dossierId: q.dossierId } : {},
        q.trigger ? { trigger: q.trigger } : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.escalation.findMany({
        where,
        orderBy: [{ resolvedAt: { sort: 'asc', nulls: 'first' } }, { level: 'desc' }, { firstDetectedAt: 'asc' }],
        include: { dossier: { select: { id: true, reference: true, title: true, priority: true, urgent: true } }, assignment: { select: { id: true, status: true, role: true, dueAt: true, user: { select: userPublicSelect }, step: { select: { id: true, name: true, position: true } } } } },
        ...skipTake(q),
      }),
      this.prisma.escalation.count({ where }),
    ]);
    const userIds = [...new Set(rows.flatMap((r) => [...r.targetUserIds, r.acknowledgedById]).filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: userPublicSelect });
    const byId = new Map(users.map((u) => [u.id, u]));
    return paged(
      rows.map((r) => ({ ...r, triggerLabel: TRIGGER_LABELS[r.trigger], targets: r.targetUserIds.map((id) => byId.get(id) ?? { id }), acknowledgedBy: r.acknowledgedById ? (byId.get(r.acknowledgedById) ?? null) : null })),
      total,
      q,
    );
  }

  /** Accusé de prise en charge par un destinataire ou un supérieur : suspend les relances, trace la décision. */
  async acknowledge(user: AuthUser, id: string, comment: string) {
    const esc = await this.prisma.escalation.findUnique({ where: { id } });
    if (!esc) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Escalade introuvable' });
    await this.scope.assertDossierAccess(user, esc.dossierId);
    if (!esc.targetUserIds.includes(user.id) && !(await this.scope.supervises(user, esc.targetUserIds[0] ?? user.id)) && user.permissions.every((p) => p !== '*' && p !== 'supervision.attention')) {
      throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Vous n’êtes pas destinataire de cette escalade' });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.escalation.update({ where: { id }, data: { acknowledgedAt: new Date(), acknowledgedById: user.id, acknowledgeComment: comment } });
      await this.events.append(tx, { eventType: EventTypes.ESCALATION_ACKNOWLEDGED, entityType: 'ESCALATION', entityId: id, dossierId: esc.dossierId, newState: { trigger: esc.trigger, level: esc.level }, reason: comment });
      return updated;
    });
  }

  // --- Internes ---------------------------------------------------------------------

  private async context(tx: Tx, a: Monitored): Promise<EscalationContext> {
    const others = await tx.assignment.findMany({ where: { stepId: a.stepId, active: true, role: { in: ['CONTROLEUR', 'VALIDEUR'] } }, select: { userId: true, role: true, user: { select: { managerId: true } } } });
    const controllers = others.filter((o) => o.role === 'CONTROLEUR');
    const validators = others.filter((o) => o.role === 'VALIDEUR');
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
    return {
      assigneeId: a.userId,
      stepResponsibleId: a.step.responsibleId,
      dossierOwnerId: a.dossier.ownerId,
      managerChain: await this.notifications.managerChain(tx, a.userId),
      controllerIds: uniq(controllers.map((c) => c.userId)),
      controllerManagerIds: uniq(controllers.map((c) => c.user.managerId)),
      validatorIds: uniq(validators.map((v) => v.userId)),
      validatorManagerIds: uniq(validators.map((v) => v.user.managerId)),
    };
  }

  private detail(a: Monitored, now: Date) {
    return { status: a.status, dueAt: a.dueAt, lastActivityAt: a.lastActivityAt, hoursOverdue: a.dueAt && a.dueAt < now ? Math.round((now.getTime() - a.dueAt.getTime()) / HOUR) : null, correctionCycles: a.correctionCycles, stepName: a.step.name, assignee: `${a.user.firstName} ${a.user.lastName}` };
  }

  private notifyLevel(tx: Tx, escalationId: string, a: Monitored, trigger: EscalationTrigger, level: number, targets: string[], kind: 'created' | 'raised' | 'reminder', reminderNo = 0): Promise<number> {
    const label = TRIGGER_LABELS[trigger];
    const levelTxt = level > 1 ? ` — escalade niveau ${level}` : '';
    const title = kind === 'reminder' ? `Relance : ${label} — ${a.dossier.reference}` : `${label} — ${a.dossier.reference}${levelTxt}`;
    const due = a.dueAt ? ` Échéance : ${a.dueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.` : '';
    const body = `${a.dossier.title}\nÉtape ${a.step.position} · ${a.step.name} — ${a.user.firstName} ${a.user.lastName} (statut ${a.status}).${due}${kind === 'raised' ? ' Aucune résolution au niveau précédent.' : ''}`;
    return this.notifications.notify(tx, {
      userIds: targets,
      category: 'ESCALADE',
      type: `ESCALATION.${trigger}`,
      title,
      body,
      link: `/dossiers/${a.dossierId}?tab=workflow`,
      priority: ESCALATION_RULES[trigger].priority,
      dossierId: a.dossierId,
      assignmentId: a.id,
      escalationId,
      dedupKey: `esc:${escalationId}:L${level}${kind === 'reminder' ? `:R${reminderNo}` : ''}`,
    });
  }
}
