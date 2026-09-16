import { BadRequestException, Injectable } from '@nestjs/common';
import { AssignmentStatus, DossierStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { BILLED_STATUSES } from '../finance/finance-rules';
import { MonitoringService } from '../monitoring/monitoring.service';
import { Scope, ScopeService } from '../scope/scope.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';
import {
  bucketKey,
  bucketKeys,
  computeIndicators,
  daysBetween,
  defaultGranularity,
  delta,
  Dimension,
  DossierKeys,
  Facts,
  Granularity,
  hoursBetween,
  inPeriod,
  Indicators,
  rate,
  resolvePeriod,
  round1,
  round2,
  splitFacts,
} from './reporting-rules';

export interface ReportFilters {
  from?: Date;
  to?: Date;
  branchId?: string;
  orgUnitId?: string;
  serviceTypeId?: string;
}

export type DrillMetric = 'closed' | 'late-steps' | 'blocked' | 'non-conforming' | 'inactive';
export type ScopeLevel = 'CABINET' | 'SUCCURSALE' | 'EQUIPE' | 'PERSONNEL';

const OPEN_DOSSIER: DossierStatus[] = ['EN_QUALIFICATION', 'EN_COURS'];
const DONE_TASK: AssignmentStatus[] = ['VALIDE', 'TERMINE'];
/** Garde-fou mémoire : au-delà, les résultats sont signalés comme tronqués. */
const MAX_DOSSIERS = 50_000;
const DRILL_LIMIT = 200;
const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const name = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}` : '—');

type Period = { from: Date; to: Date };

/** Données brutes d'une période, chargées une fois puis transformées en faits (calculs) ou en listes (drill-down). */
interface Raw {
  period: Period;
  truncated: boolean;
  dossiers: { id: string; reference: string; title: string; status: DossierStatus; createdAt: Date; closedAt: Date | null; keys: DossierKeys }[];
  steps: { dossierId: string; name: string; responsible: { id: string; firstName: string; lastName: string } | null; dueAt: Date; completedAt: Date }[];
  tasks: { dossierId: string; userId: string; correctionCycles: number; controlled: boolean; completedAt: Date }[];
  open: { dossierId: string; user: { id: string; firstName: string; lastName: string }; status: AssignmentStatus; lastActivityAt: Date; step: string }[];
  controls: { dossierId: string; controller: { id: string; firstName: string; lastName: string }; executorId: string; executor: string; step: string; cycle: number; result: string; comment: string | null; completedAt: Date }[];
  blocked: { dossierId: string; userId: string; user: string; step: string; reason: string | null; at: Date }[];
  time: { dossierId: string; userId: string; hours: number }[];
  revenue: { dossierId: string; amount: number; at: Date }[];
  collected: { amount: number; at: Date }[];
  costs: Map<string, { cost: number; billed: number }>;
}

@Injectable()
export class ReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly monitoring: MonitoringService,
  ) {}

  /** Cockpit : indicateurs du §18 sur la période, évolution par rapport à la période précédente, tendances, backlog. */
  async summary(user: AuthUser, f: ReportFilters, granularity?: Granularity) {
    const { scope, base, period, withFinance, level } = await this.context(user, f);
    const now = new Date();
    const { inactivityHours } = await this.monitoring.thresholds();
    const [current, previous, backlog, tasksByStatus] = await Promise.all([
      this.load(base, period, withFinance, now),
      this.load(base, period.previous, withFinance, now, { snapshot: false }),
      this.prisma.dossier.groupBy({ by: ['status', 'priority'], where: { AND: [base, { status: { in: OPEN_DOSSIER } }] }, _count: { _all: true } }),
      this.prisma.assignment.groupBy({ by: ['status'], where: { active: true, status: { notIn: TERMINAL_STATUSES }, dossier: base }, _count: { _all: true } }),
    ]);
    const currentFacts = this.facts(current, scope, inactivityHours, now);
    const indicators = computeIndicators(currentFacts, withFinance);
    const before = computeIndicators(this.facts(previous, scope, inactivityHours, now), withFinance);
    const g = granularity ?? defaultGranularity(period.from, period.to);
    const labels = await this.labels(current, 'origin');
    const byOrigin = splitFacts(currentFacts, 'origin', this.keysOf(current));

    return {
      generatedAt: now,
      period: { from: period.from, to: period.to, previous: period.previous, granularity: g },
      scope: { level, global: scope.global, users: scope.userIds.length, orgUnits: scope.orgUnitIds.length, branches: scope.branchIds.length },
      finance: withFinance,
      truncated: current.truncated,
      thresholds: { inactivityHours },
      indicators,
      previous: before,
      deltas: Object.fromEntries((Object.keys(indicators) as (keyof Indicators)[]).map((k) => [k, delta(indicators[k], before[k])])),
      trend: this.trend(current, g),
      backlog: {
        dossiers: backlog.map((b) => ({ status: b.status, priority: b.priority, count: b._count._all })),
        tasks: Object.fromEntries(tasksByStatus.map((t) => [t.status, t._count._all])),
      },
      revenueByOrigin: withFinance
        ? [...byOrigin.entries()]
            .map(([key, facts]) => ({ key, label: labels.get(key) ?? key, amount: round2(facts.revenue.reduce((s, r) => s + r.amount, 0)), dossiers: facts.dossiers.length }))
            .sort((a, b) => b.amount - a.amount)
        : [],
    };
  }

  /** Tableau comparatif par axe (succursale, unité, prestation, employé, contrôleur, origine, client, priorité). */
  async breakdown(user: AuthUser, f: ReportFilters, dimension: Dimension) {
    const { scope, base, period, withFinance } = await this.context(user, f);
    const now = new Date();
    const { inactivityHours } = await this.monitoring.thresholds();
    const raw = await this.load(base, period, withFinance, now);
    const groups = splitFacts(this.facts(raw, scope, inactivityHours, now), dimension, this.keysOf(raw));
    // Hors vision globale, l'axe « employé » ne montre que les collaborateurs du périmètre de supervision.
    if (dimension === 'employee' && !scope.global) for (const key of groups.keys()) if (!scope.userIds.includes(key)) groups.delete(key);
    const labels = await this.labels(raw, dimension, [...groups.keys()]);
    const rows = [...groups.entries()].map(([key, facts]) => ({ key, label: labels.get(key) ?? '—', ...computeIndicators(facts, withFinance) }));
    rows.sort((a, b) => b.dossiersActive - a.dossiersActive || b.tasksCompleted - a.tasksCompleted || b.controls - a.controls || a.label.localeCompare(b.label, 'fr'));
    return { period: { from: period.from, to: period.to }, dimension, finance: withFinance, truncated: raw.truncated, rows };
  }

  /**
   * Drill-down (CDC §10) : de l'indicateur à la liste des dossiers concernés, avec l'étape, l'employé,
   * la date et le problème. Optionnellement restreint à une ligne du tableau comparatif.
   */
  async drilldown(user: AuthUser, f: ReportFilters, metric: DrillMetric, row?: { dimension: Dimension; key: string }) {
    const { base, period, withFinance } = await this.context(user, f);
    const now = new Date();
    const { inactivityHours } = await this.monitoring.thresholds();
    const raw = await this.load(base, period, withFinance && metric === 'closed', now);
    const byId = new Map(raw.dossiers.map((d) => [d.id, d]));
    const keep = (dossierId: string, userId?: string | null, controllerId?: string) => {
      if (!byId.has(dossierId)) return false;
      if (!row) return true;
      if (row.dimension === 'controller') return controllerId === row.key;
      if (row.dimension === 'employee') return (userId ?? byId.get(dossierId)!.keys.owner) === row.key;
      return byId.get(dossierId)!.keys[row.dimension] === row.key;
    };
    const dossier = (id: string) => {
      const d = byId.get(id)!;
      return { id: d.id, reference: d.reference, title: d.title, status: d.status };
    };
    type Item = { dossier: ReturnType<typeof dossier>; step: string | null; user: string | null; at: Date; value: number | null; detail: string; amounts?: { cost: number; billed: number; margin: number } | null };
    let items: Item[] = [];
    switch (metric) {
      case 'closed':
        items = raw.dossiers
          .filter((d) => inPeriod(d.closedAt, period.from, period.to) && keep(d.id))
          .map((d) => {
            const c = raw.costs.get(d.id);
            return { dossier: dossier(d.id), step: null, user: null, at: d.closedAt!, value: round1(daysBetween(d.createdAt, d.closedAt!)), detail: 'Délai de traitement (jours)', amounts: c ? { cost: round2(c.cost), billed: round2(c.billed), margin: round2(c.billed - c.cost) } : null };
          })
          .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
        break;
      case 'late-steps':
        items = raw.steps
          .filter((s) => s.completedAt > s.dueAt && keep(s.dossierId, s.responsible?.id))
          .map((s) => ({ dossier: dossier(s.dossierId), step: s.name, user: s.responsible ? name(s.responsible) : null, at: s.completedAt, value: round1(hoursBetween(s.dueAt, s.completedAt)), detail: 'Étape terminée après son échéance (h de retard)' }))
          .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
        break;
      case 'blocked':
        items = raw.blocked
          .filter((b) => keep(b.dossierId, b.userId))
          .map((b) => ({ dossier: dossier(b.dossierId), step: b.step, user: b.user, at: b.at, value: null, detail: b.reason ?? 'Blocage sans motif saisi' }))
          .sort((a, b) => b.at.getTime() - a.at.getTime());
        break;
      case 'non-conforming':
        items = raw.controls
          .filter((c) => c.result === 'NON_CONFORME' && keep(c.dossierId, c.executorId, c.controller.id))
          .map((c) => ({ dossier: dossier(c.dossierId), step: c.step, user: c.executor, at: c.completedAt, value: c.cycle, detail: `Contrôle cycle ${c.cycle} par ${name(c.controller)}${c.comment ? ` — ${c.comment}` : ''}` }))
          .sort((a, b) => b.at.getTime() - a.at.getTime());
        break;
      case 'inactive':
        items = raw.open
          .filter((o) => hoursBetween(o.lastActivityAt, now) > inactivityHours && keep(o.dossierId, o.user.id))
          .map((o) => ({ dossier: dossier(o.dossierId), step: o.step, user: name(o.user), at: o.lastActivityAt, value: round1(hoursBetween(o.lastActivityAt, now)), detail: `Sans activité depuis plus de ${inactivityHours} h (statut ${o.status})` }))
          .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
        break;
    }
    return { metric, total: items.length, items: items.slice(0, DRILL_LIMIT) };
  }

  /** Export CSV (séparateur « ; », BOM UTF-8 pour Excel) du tableau comparatif. */
  async exportCsv(user: AuthUser, f: ReportFilters, dimension: Dimension): Promise<string> {
    const { rows, finance, period } = await this.breakdown(user, f, dimension);
    const esc = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : `"${String(v).replace(/"/g, '""')}"`);
    const cols: [keyof (typeof rows)[number], string][] = [
      ['label', 'axe'],
      ['dossiersActive', 'dossiers_actifs'],
      ['dossiersCreated', 'dossiers_crees'],
      ['dossiersClosed', 'dossiers_clotures'],
      ['backlog', 'backlog'],
      ['averageLeadDays', 'delai_moyen_jours'],
      ['stepsClosed', 'etapes_terminees'],
      ['slaRate', 'taux_respect_sla'],
      ['averageIdleHours', 'inactivite_moyenne_h'],
      ['inactiveTasks', 'taches_sans_activite'],
      ['controls', 'controles'],
      ['correctionRate', 'taux_correction'],
      ['averageCorrectionCycles', 'cycles_correction_moyens'],
      ['tasksCompleted', 'taches_terminees'],
      ['hoursLogged', 'heures_saisies'],
      ['tasksPerContributor', 'taches_par_collaborateur'],
      ['blockedDossiers', 'dossiers_bloques'],
      ['blockedRate', 'taux_dossiers_bloques'],
      ...(finance
        ? ([
            ['averageCost', 'cout_moyen_dossier'],
            ['averageMargin', 'marge_moyenne_dossier'],
            ['marginRate', 'taux_marge'],
            ['revenue', 'ca_ht'],
          ] as [keyof (typeof rows)[number], string][])
        : []),
    ];
    const header = `# SIGTAF — reporting par ${dimension} du ${period.from.toISOString().slice(0, 10)} au ${period.to.toISOString().slice(0, 10)}`;
    const lines = [header, cols.map((c) => c[1]).join(';'), ...rows.map((r) => cols.map(([k]) => esc(r[k])).join(';'))];
    return '\uFEFF' + lines.join('\r\n');
  }

  // --- Internes -----------------------------------------------------------------------

  private async context(user: AuthUser, f: ReportFilters) {
    let period: ReturnType<typeof resolvePeriod>;
    try {
      period = resolvePeriod(f.from, f.to);
    } catch (e) {
      const code = e instanceof RangeError ? e.message : 'PERIOD_INVALID';
      throw new BadRequestException({ error: code, message: code === 'PERIOD_TOO_LONG' ? 'La période analysée ne peut pas dépasser 5 ans' : 'La date de début doit précéder la date de fin' });
    }
    const scope = await this.scope.forUser(user);
    const base: Prisma.DossierWhereInput = {
      AND: [
        this.scope.dossierWhere(scope, user),
        f.branchId ? { branchId: f.branchId } : {},
        f.orgUnitId ? { orgUnitId: f.orgUnitId } : {},
        f.serviceTypeId ? { serviceTypeId: f.serviceTypeId } : {},
      ],
    };
    const level: ScopeLevel = scope.global ? 'CABINET' : scope.branchIds.length ? 'SUCCURSALE' : scope.userIds.length > 1 || scope.orgUnitIds.length ? 'EQUIPE' : 'PERSONNEL';
    return { scope, base, period, level, withFinance: hasPermission(user, 'finance.report') };
  }

  /** Dossiers « actifs » sur la période : créés avant sa fin et non clôturés / annulés avant son début. */
  private alive(base: Prisma.DossierWhereInput, p: Period): Prisma.DossierWhereInput {
    return {
      AND: [
        base,
        { createdAt: { lte: p.to } },
        { OR: [{ closedAt: null }, { closedAt: { gte: p.from } }] },
        { OR: [{ cancelledAt: null }, { cancelledAt: { gte: p.from } }] },
      ],
    };
  }

  private async load(base: Prisma.DossierWhereInput, p: Period, withFinance: boolean, now: Date, opts: { snapshot?: boolean } = {}): Promise<Raw> {
    const alive = this.alive(base, p);
    const range = { gte: p.from, lte: p.to };
    // L'état « actuel » (tâches ouvertes, blocages en cours) n'a de sens que si la période inclut aujourd'hui.
    const snapshot = (opts.snapshot ?? true) && p.to.getTime() >= now.getTime() - 86_400_000;
    const person = { select: { id: true, firstName: true, lastName: true } } as const;
    const closedAlive: Prisma.DossierWhereInput = { AND: [alive, { closedAt: range }] };

    const [dossiers, steps, tasks, open, controls, blockedHistory, blockedNow, time, revenue, collected, spent, labor, billed] = await Promise.all([
      this.prisma.dossier.findMany({
        where: alive,
        select: { id: true, reference: true, title: true, status: true, priority: true, createdAt: true, closedAt: true, branchId: true, orgUnitId: true, serviceTypeId: true, ownerId: true, clientId: true, origin: { select: { code: true } } },
        orderBy: { createdAt: 'desc' },
        take: MAX_DOSSIERS + 1,
      }),
      this.prisma.dossierStep.findMany({
        where: { status: 'TERMINEE', dueAt: { not: null }, completedAt: range, dossier: alive },
        select: { dossierId: true, name: true, dueAt: true, completedAt: true, responsible: person },
      }),
      this.prisma.assignment.findMany({
        where: { role: 'EXECUTANT', status: { in: DONE_TASK }, completedAt: range, dossier: alive },
        select: { dossierId: true, userId: true, correctionCycles: true, completedAt: true, step: { select: { requiresControl: true } } },
      }),
      snapshot
        ? this.prisma.assignment.findMany({
            where: { active: true, status: { notIn: TERMINAL_STATUSES }, dossier: alive },
            select: { dossierId: true, status: true, lastActivityAt: true, user: person, step: { select: { name: true } } },
          })
        : Promise.resolve([]),
      this.prisma.control.findMany({
        where: { completedAt: range, cancelledAt: null, result: { not: null }, dossier: alive },
        select: { dossierId: true, cycle: true, result: true, comment: true, completedAt: true, controller: person, step: { select: { name: true } }, assignment: { select: { user: person } } },
      }),
      this.prisma.statusHistory.findMany({
        where: { toStatus: 'BLOQUE', occurredAt: range, assignment: { dossier: alive } },
        select: { reason: true, occurredAt: true, assignment: { select: { dossierId: true, user: person, step: { select: { name: true } } } } },
      }),
      snapshot
        ? this.prisma.assignment.findMany({
            where: { active: true, status: 'BLOQUE', dossier: alive },
            select: { dossierId: true, statusReason: true, lastActivityAt: true, user: person, step: { select: { name: true } } },
          })
        : Promise.resolve([]),
      this.prisma.timeEntry.groupBy({ by: ['dossierId', 'userId'], where: { cancelledAt: null, workDate: range, dossier: alive }, _sum: { hours: true } }),
      withFinance
        ? this.prisma.invoice.findMany({ where: { status: { in: BILLED_STATUSES }, issuedAt: range, dossier: alive }, select: { dossierId: true, subtotal: true, issuedAt: true } })
        : Promise.resolve([]),
      withFinance
        ? this.prisma.payment.findMany({ where: { cancelledAt: null, paidAt: range, invoice: { dossier: alive } }, select: { amount: true, paidAt: true } })
        : Promise.resolve([]),
      withFinance
        ? this.prisma.costEntry.groupBy({ by: ['dossierId'], where: { type: 'DEPENSE', cancelledAt: null, dossier: closedAlive }, _sum: { amount: true } })
        : Promise.resolve([]),
      withFinance
        ? this.prisma.timeEntry.groupBy({ by: ['dossierId'], where: { cancelledAt: null, dossier: closedAlive }, _sum: { cost: true } })
        : Promise.resolve([]),
      withFinance
        ? this.prisma.invoice.groupBy({ by: ['dossierId'], where: { status: { in: BILLED_STATUSES }, dossier: closedAlive }, _sum: { subtotal: true } })
        : Promise.resolve([]),
    ]);

    const costs = new Map<string, { cost: number; billed: number }>();
    if (withFinance) {
      for (const d of dossiers) if (inPeriod(d.closedAt, p.from, p.to)) costs.set(d.id, { cost: 0, billed: 0 });
      for (const s of spent) { const c = costs.get(s.dossierId); if (c) c.cost += num(s._sum.amount); }
      for (const l of labor) { const c = costs.get(l.dossierId); if (c) c.cost += num(l._sum.cost); }
      for (const b of billed) { const c = costs.get(b.dossierId); if (c) c.billed += num(b._sum.subtotal); }
    }

    // Un blocage en cours compte pour la période même s'il a commencé avant (sans doublon avec l'historique).
    const blocked = blockedHistory.map((h) => ({ dossierId: h.assignment.dossierId, userId: h.assignment.user.id, user: name(h.assignment.user), step: h.assignment.step.name, reason: h.reason, at: h.occurredAt }));
    const seen = new Set(blocked.map((b) => `${b.dossierId}:${b.userId}`));
    for (const b of blockedNow) {
      if (!seen.has(`${b.dossierId}:${b.user.id}`)) blocked.push({ dossierId: b.dossierId, userId: b.user.id, user: name(b.user), step: b.step.name, reason: b.statusReason, at: b.lastActivityAt });
    }

    const truncated = dossiers.length > MAX_DOSSIERS;
    return {
      period: p,
      truncated,
      dossiers: dossiers.slice(0, MAX_DOSSIERS).map((d) => ({
        id: d.id,
        reference: d.reference,
        title: d.title,
        status: d.status,
        createdAt: d.createdAt,
        closedAt: d.closedAt,
        keys: { branch: d.branchId, orgUnit: d.orgUnitId, serviceType: d.serviceTypeId, owner: d.ownerId, origin: d.origin?.code ?? 'INCONNUE', client: d.clientId, priority: d.priority },
      })),
      steps: steps.map((s) => ({ dossierId: s.dossierId, name: s.name, responsible: s.responsible, dueAt: s.dueAt!, completedAt: s.completedAt! })),
      tasks: tasks.map((t) => ({ dossierId: t.dossierId, userId: t.userId, correctionCycles: t.correctionCycles, controlled: t.step.requiresControl, completedAt: t.completedAt! })),
      open: open.map((o) => ({ dossierId: o.dossierId, user: o.user, status: o.status, lastActivityAt: o.lastActivityAt, step: o.step.name })),
      controls: controls.map((c) => ({ dossierId: c.dossierId, controller: c.controller, executorId: c.assignment.user.id, executor: name(c.assignment.user), step: c.step.name, cycle: c.cycle, result: c.result!, comment: c.comment, completedAt: c.completedAt! })),
      blocked,
      time: time.map((t) => ({ dossierId: t.dossierId, userId: t.userId, hours: num(t._sum.hours) })),
      revenue: revenue.map((r) => ({ dossierId: r.dossierId, amount: num(r.subtotal), at: r.issuedAt! })),
      collected: collected.map((c) => ({ amount: num(c.amount), at: c.paidAt })),
      costs,
    };
  }

  private facts(raw: Raw, scope: Scope, inactivityHours: number, now: Date): Facts {
    const { from, to } = raw.period;
    const known = new Set(raw.dossiers.map((d) => d.id));
    // Hors vision globale, l'activité individuelle (tâches, temps, inactivité) se limite aux collaborateurs supervisés.
    const mine = (userId: string) => scope.global || scope.userIds.includes(userId);
    const blocked = new Set(raw.blocked.map((b) => b.dossierId));
    return {
      dossiers: raw.dossiers.map((d) => {
        const closedInPeriod = d.status === 'TERMINE' && inPeriod(d.closedAt, from, to);
        const c = raw.costs.get(d.id);
        return {
          dossierId: d.id,
          createdInPeriod: inPeriod(d.createdAt, from, to),
          closedInPeriod,
          open: OPEN_DOSSIER.includes(d.status),
          leadDays: closedInPeriod ? daysBetween(d.createdAt, d.closedAt!) : null,
          blockedInPeriod: blocked.has(d.id),
          cost: closedInPeriod && c ? c.cost : null,
          billed: closedInPeriod && c ? c.billed : null,
        };
      }),
      steps: raw.steps.filter((s) => known.has(s.dossierId)).map((s) => ({ dossierId: s.dossierId, userId: s.responsible?.id ?? null, onTime: s.completedAt <= s.dueAt })),
      tasks: raw.tasks.filter((t) => known.has(t.dossierId) && mine(t.userId)).map((t) => ({ dossierId: t.dossierId, userId: t.userId, cycles: t.correctionCycles, controlled: t.controlled })),
      idle: raw.open
        .filter((o) => known.has(o.dossierId) && mine(o.user.id))
        .map((o) => {
          const idleHours = hoursBetween(o.lastActivityAt, now);
          return { dossierId: o.dossierId, userId: o.user.id, idleHours, inactive: idleHours > inactivityHours };
        }),
      controls: raw.controls.filter((c) => known.has(c.dossierId)).map((c) => ({ dossierId: c.dossierId, controllerId: c.controller.id, executorId: c.executorId, nonConforming: c.result === 'NON_CONFORME' })),
      time: raw.time.filter((t) => known.has(t.dossierId) && mine(t.userId)),
      revenue: raw.revenue.filter((r) => known.has(r.dossierId)).map((r) => ({ dossierId: r.dossierId, amount: r.amount })),
    };
  }

  private keysOf(raw: Raw) {
    const map = new Map(raw.dossiers.map((d) => [d.id, d.keys]));
    return (id: string) => map.get(id);
  }

  private trend(raw: Raw, g: Granularity) {
    const series = new Map(
      bucketKeys(raw.period.from, raw.period.to, g).map((k) => [k, { key: k, created: 0, closed: 0, stepsClosed: 0, stepsOnTime: 0, controls: 0, nonConforming: 0, revenue: 0, collected: 0 }]),
    );
    const at = (d: Date) => series.get(bucketKey(d, g));
    const { from, to } = raw.period;
    for (const d of raw.dossiers) {
      if (inPeriod(d.createdAt, from, to)) at(d.createdAt)!.created++;
      if (d.status === 'TERMINE' && inPeriod(d.closedAt, from, to)) at(d.closedAt)!.closed++;
    }
    for (const s of raw.steps) { const b = at(s.completedAt); if (b) { b.stepsClosed++; if (s.completedAt <= s.dueAt) b.stepsOnTime++; } }
    for (const c of raw.controls) { const b = at(c.completedAt); if (b) { b.controls++; if (c.result === 'NON_CONFORME') b.nonConforming++; } }
    for (const r of raw.revenue) { const b = at(r.at); if (b) b.revenue += r.amount; }
    for (const c of raw.collected) { const b = at(c.at); if (b) b.collected += c.amount; }
    return [...series.values()].map((b) => ({
      key: b.key,
      created: b.created,
      closed: b.closed,
      stepsClosed: b.stepsClosed,
      slaRate: rate(b.stepsOnTime, b.stepsClosed),
      controls: b.controls,
      correctionRate: rate(b.nonConforming, b.controls),
      revenue: round2(b.revenue),
      collected: round2(b.collected),
    }));
  }

  /** Libellés lisibles des clés d'un axe (identifiants → noms). */
  private async labels(raw: Raw, dimension: Dimension, keys: string[] = []): Promise<Map<string, string>> {
    const ids = keys.length ? keys : [...new Set(raw.dossiers.map((d) => (dimension === 'employee' || dimension === 'controller' ? d.keys.owner : d.keys[dimension])))];
    switch (dimension) {
      case 'branch':
        return new Map((await this.prisma.branch.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } })).map((b) => [b.id, `${b.name} (${b.code})`]));
      case 'orgUnit':
        return new Map((await this.prisma.orgUnit.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
      case 'serviceType':
        return new Map((await this.prisma.serviceType.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
      case 'employee':
      case 'controller':
        return new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, name(u)]));
      case 'client':
        return new Map((await this.prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, firstName: true } })).map((c) => [c.id, `${c.name}${c.firstName ? ` ${c.firstName}` : ''}`]));
      case 'origin':
        return new Map(ids.map((k) => [k, ORIGIN_LABELS[k] ?? k]));
      case 'priority':
        return new Map(ids.map((k) => [k, PRIORITY_LABELS[k] ?? k]));
    }
  }
}

const ORIGIN_LABELS: Record<string, string> = {
  SIEGE: 'Siège (direct)',
  SUCCURSALE: 'Succursale',
  CLIENT: 'Client direct',
  RECOMMANDATION: 'Recommandation',
  PARTENAIRE: 'Partenaire',
  APPORTEUR: 'Apporteur d’affaires',
  INTERNE: 'Interne',
  INCONNUE: 'Non renseignée',
};
const PRIORITY_LABELS: Record<string, string> = { BASSE: 'Basse', NORMALE: 'Normale', HAUTE: 'Haute', CRITIQUE: 'Critique' };
