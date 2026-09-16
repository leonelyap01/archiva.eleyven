import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { AssignmentStatus, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';
import { ALL_PERMISSIONS, AuthUser, hasPermission } from '../auth/auth.types';
import { BILLED_STATUSES } from '../finance/finance-rules';
import { MonitoringService } from '../monitoring/monitoring.service';
import { NotificationsService } from '../notifications/notifications.service';
import { bucketKey, bucketKeys } from '../reporting/reporting-rules';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';
import { BriefCounts, BriefItem, deviationPercent, findDuplicateClients, findDuplicateDossiers, inCoteDIvoire, prioritize, renderBrief } from './ai-rules';
import { adjustProbability, clamp, exceedanceProbability, Factor, linearTrend, median, projectCost, quantile, RiskLevel, riskLevel, round1, round2 } from './ai-stats';
import { AiSearchService } from './ai-search.service';

const H = 3_600_000;
const D = 24 * H;
const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const person = { select: { id: true, firstName: true, lastName: true } } as const;
const fullName = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}` : null);
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const DONE: AssignmentStatus[] = ['VALIDE', 'TERMINE'];

/** Utilisateur technique du job IA : vision globale, pour calculer les signaux de tout le cabinet. */
function systemUser(): AuthUser {
  return { id: ZERO_UUID, email: 'ia@sigtaf', firstName: 'Assistant', lastName: 'IA', hierarchyLevel: 'PDG', orgUnitId: null, branchId: null, managerId: null, roles: [], permissions: [ALL_PERMISSIONS], sessionId: 'ia', mustChangePassword: false, tenant: currentTenant().slug };
}

type Ref = { id: string; reference: string; title: string };

export interface DelayRisk {
  assignmentId: string;
  dossier: Ref & { dueAt: Date | null };
  step: { id: string; name: string; position: number };
  user: { id: string; name: string };
  responsibleId: string | null;
  status: AssignmentStatus;
  dueAt: Date;
  overdue: boolean;
  probability: number;
  level: RiskLevel;
  expectedEnd: Date;
  basis: { sample: number; scope: 'PRESTATION_ETAPE' | 'ETAPE' | 'TOUTES_ETAPES' | 'AUCUN' };
  factors: Factor[];
  projectedDossierEnd: Date | null;
  dossierSlipDays: number | null;
}

export interface CostForecast {
  dossier: Ref & { ownerId: string };
  budget: number;
  costSoFar: number;
  committedOutstanding: number;
  progress: number;
  projected: number;
  percent: number;
  method: 'EXTRAPOLATION' | 'HISTORIQUE' | 'REEL';
  historicalMedian: number | null;
  level: RiskLevel;
  explanation: string;
}

export interface InactivityAnomaly {
  assignmentId: string;
  dossier: Ref;
  step: string;
  user: { id: string; name: string };
  status: AssignmentStatus;
  idleHours: number;
  typicalHours: number | null;
  thresholdHours: number;
  sample: number;
  severity: 'MODEREE' | 'ELEVEE';
  explanation: string;
}

export interface Anomaly {
  key: string;
  kind: 'DOUBLON' | 'INCOHERENCE';
  code: string;
  severity: 'INFO' | 'MODEREE' | 'ELEVEE';
  title: string;
  detail: string;
  dossiers: Ref[];
  clients?: { id: string; code: string; name: string }[];
  firstSeenAt?: Date | null;
  dismissed?: { at: Date; reason: string | null } | null;
}

export interface Trend {
  dimension: 'branch' | 'serviceType' | 'orgUnit';
  key: string;
  label: string;
  metric: 'slaRate' | 'leadDays' | 'correctionRate' | 'volume';
  direction: 'DEGRADATION' | 'AMELIORATION' | 'HAUSSE' | 'BAISSE';
  change: number;
  unit: 'pts' | '%';
  series: (number | null)[];
  r2: number;
  sample: number;
  explanation: string;
}

export interface RunReport {
  startedAt: Date;
  durationMs: number;
  indexed: number;
  signals: number;
  raised: number;
  resolved: number;
  briefs: number;
}

/**
 * Analyses assistives du CDC §19 : risque de retard, dépassement de coût, inactivité anormale,
 * doublons et incohérences, tendances, synthèse managériale quotidienne ; et automatisations
 * (alertes préventives, synthèse envoyée chaque matin). Tout est calculé dans le périmètre de
 * l'utilisateur, avec les facteurs qui expliquent chaque résultat.
 */
@Injectable()
export class AiInsightsService implements OnModuleInit {
  private readonly logger = new Logger('IA');
  private readonly env = loadEnv();
  private readonly running = new Set<string>();
  private readonly lastRuns = new Map<string, RunReport>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly monitoring: MonitoringService,
    private readonly notifications: NotificationsService,
    private readonly events: EventLogService,
    private readonly search: AiSearchService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    const job = new CronJob(this.env.AI_CRON, () => void this.runAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('ai', job);
    job.start();
  }

  get lastRun(): RunReport | null {
    return this.lastRuns.get(currentTenant().slug) ?? null;
  }

  private async dossierScope(user: AuthUser, extra: Prisma.DossierWhereInput = {}): Promise<Prisma.DossierWhereInput> {
    const scope = await this.scope.forUser(user);
    return { AND: [this.scope.dossierWhere(scope, user), extra] };
  }

  // --- Risque de retard ---------------------------------------------------------------

  async delayRisks(user: AuthUser, opts: { dossierId?: string; minProbability?: number } = {}): Promise<DelayRisk[]> {
    const now = new Date();
    const [minHistory, defaultSla, { inactivityHours }] = await Promise.all([this.settings.getNumber('ia.min_history'), this.settings.getNumber('workflow.default_step_sla_hours'), this.monitoring.thresholds()]);
    const where = await this.dossierScope(user, { status: 'EN_COURS', ...(opts.dossierId ? { id: opts.dossierId } : {}) });
    const active = await this.prisma.assignment.findMany({
      where: { role: 'EXECUTANT', active: true, status: { notIn: TERMINAL_STATUSES }, step: { status: 'ACTIVE' }, dossier: where },
      select: {
        id: true, status: true, statusReason: true, createdAt: true, dueAt: true, lastActivityAt: true, correctionCycles: true, userId: true,
        user: person,
        step: { select: { id: true, name: true, code: true, position: true, slaHours: true, activatedAt: true, dueAt: true, responsibleId: true } },
        dossier: { select: { id: true, reference: true, title: true, dueAt: true, serviceTypeId: true, steps: { where: { status: 'A_VENIR' }, select: { code: true, slaHours: true } } } },
      },
      take: 2000,
    });
    if (!active.length) return [];

    // Historique : durées des étapes terminées, rapportées à leur SLA (18 derniers mois).
    const history = await this.prisma.dossierStep.findMany({
      where: { status: 'TERMINEE', activatedAt: { not: null }, completedAt: { gte: new Date(now.getTime() - 548 * D) } },
      select: { code: true, slaHours: true, activatedAt: true, completedAt: true, dossier: { select: { serviceTypeId: true } }, assignments: { where: { role: 'EXECUTANT', status: { in: DONE } }, select: { userId: true }, take: 1 } },
      take: 30_000,
    });
    const byKey = new Map<string, number[]>();
    const byCode = new Map<string, number[]>();
    const byUser = new Map<string, number[]>();
    const all: number[] = [];
    const push = (m: Map<string, number[]>, k: string, v: number) => m.set(k, [...(m.get(k) ?? []), v]);
    for (const s of history) {
      const ratio = (s.completedAt!.getTime() - s.activatedAt!.getTime()) / H / (s.slaHours ?? defaultSla);
      if (!Number.isFinite(ratio) || ratio < 0) continue;
      push(byKey, `${s.dossier.serviceTypeId}:${s.code}`, ratio);
      push(byCode, s.code, ratio);
      if (s.assignments[0]) push(byUser, s.assignments[0].userId, ratio);
      all.push(ratio);
    }
    const allMedian = median(all);
    const load = await this.prisma.assignment.groupBy({ by: ['userId'], where: { active: true, status: { notIn: TERMINAL_STATUSES } }, _count: { _all: true } });
    const loadOf = new Map(load.map((l) => [l.userId, l._count._all]));
    const teamLoad = median(load.map((l) => l._count._all)) ?? 0;

    const out: DelayRisk[] = [];
    for (const a of active) {
      const dueAt = a.dueAt ?? a.step.dueAt;
      if (!dueAt) continue;
      const sla = a.step.slaHours ?? defaultSla;
      const start = a.step.activatedAt ?? a.createdAt;
      const elapsed = (now.getTime() - start.getTime()) / H / sla;
      const allowed = (dueAt.getTime() - start.getTime()) / H / sla;
      const keySample = byKey.get(`${a.dossier.serviceTypeId}:${a.step.code}`) ?? [];
      const codeSample = byCode.get(a.step.code) ?? [];
      const [sample, scope] = keySample.length >= minHistory ? [keySample, 'PRESTATION_ETAPE' as const] : codeSample.length >= minHistory ? [codeSample, 'ETAPE' as const] : all.length ? [all, 'TOUTES_ETAPES' as const] : [[], 'AUCUN' as const];
      const overdue = now > dueAt;
      const base = exceedanceProbability(sample, elapsed, allowed);

      const adjustments: { label: string; logOdds: number; detail?: string }[] = [];
      const userSample = byUser.get(a.userId) ?? [];
      const userMedian = median(userSample);
      // Rythme de l'exécutant, retenu seulement s'il s'écarte d'au moins 10 % de la médiane générale.
      if (!overdue && userSample.length >= minHistory && userMedian && allMedian && Math.abs(Math.log(userMedian / allMedian)) >= 0.1) {
        const ratio = userMedian / allMedian;
        adjustments.push({ label: ratio > 1 ? 'Rythme habituel plus lent que la moyenne' : 'Rythme habituel plus rapide que la moyenne', logOdds: clamp(1.5 * Math.log(ratio), -1, 1), detail: `durée médiane ${round1(userMedian)} × SLA contre ${round1(allMedian)} × SLA (${userSample.length} étapes)` });
      }
      if (a.status === 'BLOQUE') adjustments.push({ label: 'Tâche bloquée', logOdds: 1.2, detail: a.statusReason ?? undefined });
      if (a.status === 'EN_ATTENTE') adjustments.push({ label: 'Tâche en attente', logOdds: 0.6, detail: a.statusReason ?? undefined });
      if (a.status === 'OUVERT' && elapsed > 0.15) adjustments.push({ label: 'Affectation pas encore prise en charge', logOdds: 0.5 });
      if (a.status === 'A_CORRIGER') adjustments.push({ label: 'Corrections en cours', logOdds: 0.5 });
      if (a.correctionCycles > 0) adjustments.push({ label: `${a.correctionCycles} cycle(s) de correction`, logOdds: Math.min(1.2, 0.4 * a.correctionCycles) });
      const idle = (now.getTime() - a.lastActivityAt.getTime()) / H;
      if (idle > inactivityHours) adjustments.push({ label: 'Aucune activité récente', logOdds: 0.6, detail: `depuis ${round1(idle)} h` });
      const userLoad = loadOf.get(a.userId) ?? 0;
      if (teamLoad > 0 && userLoad > teamLoad * 1.5) adjustments.push({ label: 'Charge de l’exécutant élevée', logOdds: 0.4, detail: `${userLoad} tâches ouvertes (médiane ${round1(teamLoad)})` });
      if (a.status === 'A_CONTROLER' || a.status === 'EN_VALIDATION') adjustments.push({ label: 'Travail déjà soumis', logOdds: -1 });

      const adjusted = overdue ? { probability: 1, factors: [{ label: 'Échéance dépassée', impact: 0, detail: `depuis ${round1((now.getTime() - dueAt.getTime()) / H)} h` }] } : adjustProbability(base.probability, adjustments);
      const factors: Factor[] = overdue ? adjusted.factors : [{ label: 'Base historique', impact: round1(base.probability * 100), detail: sample.length ? `${base.sample} étape(s) comparable(s) ; ${round1(elapsed * 100)} % du SLA déjà écoulé` : 'aucun historique : estimation neutre' }, ...adjusted.factors];

      // Fin prévue de l'étape : médiane des durées comparables encore en cours à ce stade.
      const survivors = sample.filter((r) => r > elapsed);
      const expectedRatio = median(survivors.length ? survivors : sample) ?? allowed;
      const pace = userSample.length >= minHistory && userMedian && allMedian ? userMedian / allMedian : 1;
      const expectedEnd = new Date(Math.max(now.getTime() + H, start.getTime() + expectedRatio * pace * sla * H));
      const remaining = a.dossier.steps.reduce((s, st) => s + (median(byCode.get(st.code) ?? []) ?? 1) * (st.slaHours ?? defaultSla) * H, 0);
      const projectedDossierEnd = new Date(expectedEnd.getTime() + remaining);

      const probability = round1(adjusted.probability * 100);
      if (opts.minProbability !== undefined && probability < opts.minProbability) continue;
      out.push({
        assignmentId: a.id,
        dossier: { id: a.dossier.id, reference: a.dossier.reference, title: a.dossier.title, dueAt: a.dossier.dueAt },
        step: { id: a.step.id, name: a.step.name, position: a.step.position },
        user: { id: a.user.id, name: fullName(a.user)! },
        responsibleId: a.step.responsibleId,
        status: a.status,
        dueAt,
        overdue,
        probability,
        level: riskLevel(adjusted.probability),
        expectedEnd,
        basis: { sample: base.sample, scope },
        factors,
        projectedDossierEnd,
        dossierSlipDays: a.dossier.dueAt ? round1((projectedDossierEnd.getTime() - a.dossier.dueAt.getTime()) / D) : null,
      });
    }
    return out.sort((x, y) => y.probability - x.probability || x.dueAt.getTime() - y.dueAt.getTime());
  }

  // --- Dépassement de coût ------------------------------------------------------------

  async costForecasts(user: AuthUser, opts: { dossierId?: string; onlyAlerts?: boolean } = {}): Promise<CostForecast[]> {
    if (!hasPermission(user, 'finance.read')) return [];
    const [threshold, minHistory] = await Promise.all([this.settings.getNumber('ia.cost_overrun_alert_percent'), this.settings.getNumber('ia.min_history')]);
    const where = await this.dossierScope(user, { status: 'EN_COURS', budgetLines: { some: {} }, ...(opts.dossierId ? { id: opts.dossierId } : {}) });
    const dossiers = await this.prisma.dossier.findMany({
      where,
      select: { id: true, reference: true, title: true, ownerId: true, serviceTypeId: true, budgetLines: { select: { initialAmount: true, revisedAmount: true } }, steps: { where: { status: { not: 'ANNULEE' } }, select: { status: true, slaHours: true } } },
      take: 5000,
    });
    if (!dossiers.length) return [];
    const ids = dossiers.map((d) => d.id);
    const [costs, times] = await Promise.all([
      this.prisma.costEntry.findMany({ where: { dossierId: { in: ids }, cancelledAt: null }, select: { id: true, dossierId: true, type: true, amount: true, engagementId: true } }),
      this.prisma.timeEntry.groupBy({ by: ['dossierId'], where: { dossierId: { in: ids }, cancelledAt: null }, _sum: { cost: true } }),
    ]);
    // Coût final médian des dossiers clôturés de la même prestation (12 derniers mois).
    const services = [...new Set(dossiers.map((d) => d.serviceTypeId))];
    const closed = await this.prisma.dossier.findMany({ where: { status: 'TERMINE', serviceTypeId: { in: services }, closedAt: { gte: new Date(Date.now() - 365 * D) } }, select: { id: true, serviceTypeId: true }, take: 5000 });
    const closedIds = closed.map((c) => c.id);
    const [closedSpent, closedLabor] = await Promise.all([
      this.prisma.costEntry.groupBy({ by: ['dossierId'], where: { dossierId: { in: closedIds }, type: 'DEPENSE', cancelledAt: null }, _sum: { amount: true } }),
      this.prisma.timeEntry.groupBy({ by: ['dossierId'], where: { dossierId: { in: closedIds }, cancelledAt: null }, _sum: { cost: true } }),
    ]);
    const closedCost = new Map<string, number>();
    for (const s of closedSpent) closedCost.set(s.dossierId, (closedCost.get(s.dossierId) ?? 0) + num(s._sum.amount));
    for (const l of closedLabor) closedCost.set(l.dossierId, (closedCost.get(l.dossierId) ?? 0) + num(l._sum.cost));
    const histBy = new Map<string, number[]>();
    for (const c of closed) if (closedCost.has(c.id)) histBy.set(c.serviceTypeId, [...(histBy.get(c.serviceTypeId) ?? []), closedCost.get(c.id)!]);

    const settled = new Map<string, number>();
    for (const c of costs) if (c.type === 'DEPENSE' && c.engagementId) settled.set(c.engagementId, (settled.get(c.engagementId) ?? 0) + num(c.amount));
    const out: CostForecast[] = [];
    for (const d of dossiers) {
      const budget = d.budgetLines.reduce((s, l) => s + num(l.revisedAmount ?? l.initialAmount), 0);
      if (budget <= 0) continue;
      const dc = costs.filter((c) => c.dossierId === d.id);
      const spent = dc.filter((c) => c.type === 'DEPENSE').reduce((s, c) => s + num(c.amount), 0);
      const outstanding = dc.filter((c) => c.type === 'ENGAGEMENT').reduce((s, c) => s + Math.max(0, num(c.amount) - (settled.get(c.id) ?? 0)), 0);
      const labor = num(times.find((t) => t.dossierId === d.id)?._sum.cost);
      const totalSla = d.steps.reduce((s, st) => s + (st.slaHours ?? 72), 0);
      const doneSla = d.steps.reduce((s, st) => s + (st.status === 'TERMINEE' ? (st.slaHours ?? 72) : st.status === 'ACTIVE' ? (st.slaHours ?? 72) / 2 : 0), 0);
      const progress = totalSla > 0 ? doneSla / totalSla : 0;
      const hist = histBy.get(d.serviceTypeId) ?? [];
      const historicalMedian = hist.length >= minHistory ? median(hist) : null;
      const costSoFar = spent + labor;
      const p = projectCost({ costSoFar, committedOutstanding: outstanding, progress, historicalMedian });
      const percent = round1((p.projected / budget) * 100);
      if (opts.onlyAlerts && percent < threshold) continue;
      const how = p.method === 'EXTRAPOLATION' ? `coût réel ${Math.round(costSoFar).toLocaleString('fr-FR')} FCFA à ${Math.round(progress * 100)} % d’avancement, extrapolé` : p.method === 'HISTORIQUE' ? `avancement trop faible (${Math.round(progress * 100)} %) : coût médian de la prestation (${Math.round(historicalMedian ?? 0).toLocaleString('fr-FR')} FCFA, ${hist.length} dossiers)` : 'coût réel et engagements restants';
      out.push({
        dossier: { id: d.id, reference: d.reference, title: d.title, ownerId: d.ownerId },
        budget: round2(budget),
        costSoFar: round2(costSoFar),
        committedOutstanding: round2(outstanding),
        progress: round1(progress * 100),
        projected: p.projected,
        percent,
        method: p.method,
        historicalMedian: historicalMedian === null ? null : round2(historicalMedian),
        level: percent >= threshold + 20 ? 'CRITIQUE' : percent >= threshold ? 'ELEVE' : percent >= threshold - 15 ? 'MODERE' : 'FAIBLE',
        explanation: `Coût final projeté ${Math.round(p.projected).toLocaleString('fr-FR')} FCFA, soit ${percent} % du budget (${how}).`,
      });
    }
    return out.sort((a, b) => b.percent - a.percent);
  }

  // --- Inactivité anormale ------------------------------------------------------------

  async inactivityAnomalies(user: AuthUser, opts: { dossierId?: string } = {}): Promise<InactivityAnomaly[]> {
    const now = new Date();
    const [q, minHistory] = await Promise.all([this.settings.getNumber('ia.inactivity_quantile'), this.settings.getNumber('ia.min_history')]);
    const where = await this.dossierScope(user, { status: 'EN_COURS', ...(opts.dossierId ? { id: opts.dossierId } : {}) });
    const open = await this.prisma.assignment.findMany({
      where: { active: true, status: { in: ['RECU', 'EN_COURS', 'A_CORRIGER', 'EN_ATTENTE'] }, dossier: where },
      select: { id: true, status: true, lastActivityAt: true, user: person, step: { select: { name: true, code: true } }, dossier: { select: { id: true, reference: true, title: true } } },
      take: 2000,
    });
    if (!open.length) return [];
    // Intervalles entre deux changements de statut sur les travaux terminés (12 derniers mois), par étape.
    const hist = await this.prisma.statusHistory.findMany({
      where: { occurredAt: { gte: new Date(now.getTime() - 365 * D) }, assignment: { status: { in: DONE } } },
      select: { assignmentId: true, occurredAt: true, assignment: { select: { step: { select: { code: true } } } } },
      orderBy: [{ assignmentId: 'asc' }, { occurredAt: 'asc' }],
      take: 60_000,
    });
    const gaps = new Map<string, number[]>();
    const allGaps: number[] = [];
    for (let i = 1; i < hist.length; i++) {
      if (hist[i].assignmentId !== hist[i - 1].assignmentId) continue;
      const g = (hist[i].occurredAt.getTime() - hist[i - 1].occurredAt.getTime()) / H;
      const code = hist[i].assignment.step.code;
      gaps.set(code, [...(gaps.get(code) ?? []), g]);
      allGaps.push(g);
    }
    const out: InactivityAnomaly[] = [];
    for (const a of open) {
      const sample = (gaps.get(a.step.code)?.length ?? 0) >= minHistory ? gaps.get(a.step.code)! : allGaps;
      const usual = quantile(sample, q / 100);
      const threshold = Math.max(24, usual ?? 48);
      const idle = (now.getTime() - a.lastActivityAt.getTime()) / H;
      if (idle <= threshold) continue;
      const typical = median(sample);
      out.push({
        assignmentId: a.id,
        dossier: a.dossier,
        step: a.step.name,
        user: { id: a.user.id, name: fullName(a.user)! },
        status: a.status,
        idleHours: round1(idle),
        typicalHours: typical === null ? null : round1(typical),
        thresholdHours: round1(threshold),
        sample: sample.length,
        severity: idle > threshold * 2 ? 'ELEVEE' : 'MODEREE',
        explanation: `Aucune activité depuis ${round1(idle / 24)} j ; sur cette étape, ${q} % des intervalles entre deux actions durent moins de ${usual === null ? '—' : `${round1(usual)} h`} (${sample.length} observations${typical !== null ? `, médiane ${round1(typical)} h` : ''} ; seuil retenu ${round1(threshold)} h).`,
      });
    }
    return out.sort((a, b) => b.idleHours / b.thresholdHours - a.idleHours / a.thresholdHours);
  }

  // --- Doublons et incohérences -------------------------------------------------------

  async anomalies(user: AuthUser, opts: { includeDismissed?: boolean; dossierId?: string } = {}): Promise<Anomaly[]> {
    const tolerance = await this.settings.getNumber('ia.area_tolerance_percent');
    const scopeWhere = await this.dossierScope(user);
    const inScope = await this.prisma.dossier.findMany({ where: scopeWhere, select: { id: true }, take: 50_000 });
    const visible = new Set(inScope.map((d) => d.id));
    if (opts.dossierId && !visible.has(opts.dossierId)) return [];
    // Dossiers examinés : un seul (résumé, assistant de contrôle) ou tout le périmètre.
    const targets = opts.dossierId ? new Set([opts.dossierId]) : visible;
    const concerns = (ids: string[]) => !opts.dossierId || ids.includes(opts.dossierId);
    const ref = (d: Ref) => ({ id: d.id, reference: d.reference, title: d.title });
    const out: Anomaly[] = [];

    // Doublons de dossiers ouverts (comparés à tout le cabinet, affichés si l'un d'eux est visible).
    const openDossiers = await this.prisma.dossier.findMany({ where: { status: { in: ['EN_QUALIFICATION', 'EN_COURS'] } }, select: { id: true, reference: true, title: true, clientId: true, serviceTypeId: true, landReference: true, createdAt: true }, take: 20_000 });
    for (const g of findDuplicateDossiers(openDossiers)) {
      const shown = g.dossiers.filter((d) => visible.has(d.id));
      if (!shown.length || !concerns(g.dossiers.map((d) => d.id))) continue;
      out.push({ key: g.key, kind: 'DOUBLON', code: g.code, severity: g.code === 'DUP_TITLE' ? 'MODEREE' : 'ELEVEE', title: g.code === 'DUP_LAND_REF' ? 'Même identifiant foncier sur plusieurs dossiers' : g.code === 'DUP_TITLE' ? 'Dossiers très semblables' : 'Dossiers en double probable', detail: `${g.detail}.${shown.length < g.dossiers.length ? ` ${g.dossiers.length - shown.length} dossier(s) hors de votre périmètre.` : ''}`, dossiers: shown.map(ref) });
    }

    // Parcelles quasi identiques (objets distincts) : l'intersection couvre l'essentiel de la plus grande des deux ;
    // un lot inclus dans sa parcelle mère (morcellement) n'est donc pas signalé.
    const overlaps = await this.prisma.$queryRaw<{ a: string; b: string; ra: string; rb: string; ratio: number }[]>`
      SELECT a.id AS a, b.id AS b, a.reference AS ra, b.reference AS rb,
             (ST_Area(ST_Intersection(a.geom, b.geom)::geography) / NULLIF(GREATEST(ST_Area(a.geom::geography), ST_Area(b.geom::geography)), 0))::float8 AS ratio
      FROM land_objects a JOIN land_objects b ON a.id < b.id AND a.geom && b.geom
      WHERE a."archivedAt" IS NULL AND b."archivedAt" IS NULL
        AND GeometryType(a.geom) IN ('POLYGON','MULTIPOLYGON') AND GeometryType(b.geom) IN ('POLYGON','MULTIPOLYGON')
        AND ST_Intersects(a.geom, b.geom)
      LIMIT 500`;
    const strong = overlaps.filter((o) => o.ratio >= 0.8);
    if (strong.length) {
      const links = await this.prisma.dossierLandObject.findMany({ where: { landObjectId: { in: strong.flatMap((o) => [o.a, o.b]) } }, select: { landObjectId: true, dossier: { select: { id: true, reference: true, title: true } } } });
      for (const o of strong) {
        const ds = links.filter((l) => l.landObjectId === o.a || l.landObjectId === o.b).map((l) => l.dossier);
        const shown = ds.filter((d) => visible.has(d.id));
        if (!shown.length || !concerns(ds.map((d) => d.id))) continue;
        out.push({ key: `dup-parcel:${o.a}:${o.b}`, kind: 'DOUBLON', code: 'DUP_PARCEL', severity: 'ELEVEE', title: 'Parcelles superposées', detail: `Les objets fonciers ${o.ra} et ${o.rb} se recouvrent à ${Math.round(o.ratio * 100)} % : doublon de saisie ou chevauchement de limites à vérifier.`, dossiers: [...new Map(shown.map((d) => [d.id, ref(d)])).values()] });
      }
    }

    // Fiches client en double (référentiel du cabinet).
    if (!opts.dossierId && hasPermission(user, 'referential.read')) {
      const clients = await this.prisma.client.findMany({ where: { deactivatedAt: null }, select: { id: true, code: true, name: true, firstName: true, phone: true }, take: 20_000 });
      for (const g of findDuplicateClients(clients)) {
        out.push({ key: g.key, kind: 'DOUBLON', code: 'DUP_CLIENT', severity: 'MODEREE', title: 'Fiches client en double probable', detail: `${g.detail} : ${g.clients.map((c) => `${c.code} ${c.name}${c.firstName ? ` ${c.firstName}` : ''}`).join(', ')}.`, dossiers: [], clients: g.clients.map((c) => ({ id: c.id, code: c.code, name: `${c.name}${c.firstName ? ` ${c.firstName}` : ''}` })) });
      }
    }

    // Surfaces : déclarée vs calculée (objet foncier), et dossier vs objet principal.
    const links = await this.prisma.dossierLandObject.findMany({
      where: { dossierId: { in: [...targets] } },
      select: { role: true, dossier: { select: { id: true, reference: true, title: true, areaSqm: true } }, landObject: { select: { id: true, reference: true, declaredAreaSqm: true, computedAreaSqm: true, archivedAt: true } } },
      take: 20_000,
    });
    const seenObjects = new Set<string>();
    for (const l of links) {
      if (l.landObject.archivedAt) continue;
      const computed = l.landObject.computedAreaSqm === null ? null : num(l.landObject.computedAreaSqm);
      const dev = deviationPercent(l.landObject.declaredAreaSqm === null ? null : num(l.landObject.declaredAreaSqm), computed);
      if (dev !== null && dev > tolerance && !seenObjects.has(l.landObject.id)) {
        seenObjects.add(l.landObject.id);
        out.push({ key: `inc-area-object:${l.landObject.id}`, kind: 'INCOHERENCE', code: 'INC_AREA_OBJECT', severity: dev > tolerance * 3 ? 'ELEVEE' : 'MODEREE', title: 'Surface déclarée incohérente avec la géométrie', detail: `${l.landObject.reference} : ${num(l.landObject.declaredAreaSqm).toLocaleString('fr-FR')} m² déclarés, ${computed!.toLocaleString('fr-FR')} m² calculés (écart ${dev} %, tolérance ${tolerance} %).`, dossiers: [ref(l.dossier)] });
      }
      const devD = l.role === 'PRINCIPAL' ? deviationPercent(l.dossier.areaSqm === null ? null : num(l.dossier.areaSqm), computed) : null;
      if (devD !== null && devD > tolerance) {
        out.push({ key: `inc-area-dossier:${l.dossier.id}:${l.landObject.id}`, kind: 'INCOHERENCE', code: 'INC_AREA_DOSSIER', severity: devD > tolerance * 3 ? 'ELEVEE' : 'MODEREE', title: 'Superficie du dossier différente de la parcelle', detail: `Le dossier indique ${num(l.dossier.areaSqm).toLocaleString('fr-FR')} m², la parcelle principale ${l.landObject.reference} mesure ${computed!.toLocaleString('fr-FR')} m² (écart ${devD} %).`, dossiers: [ref(l.dossier)] });
      }
    }

    const dossierFilter = { id: { in: [...targets] } };
    const [located, openWithSteps, uncontrolled, timeOutsiders] = await Promise.all([
      this.prisma.dossier.findMany({ where: { ...dossierFilter, latitude: { not: null }, longitude: { not: null } }, select: { id: true, reference: true, title: true, latitude: true, longitude: true } }),
      this.prisma.dossier.findMany({ where: { ...dossierFilter, status: { in: ['EN_QUALIFICATION', 'EN_COURS'] }, dueAt: { not: null } }, select: { id: true, reference: true, title: true, createdAt: true, dueAt: true, steps: { where: { status: { not: 'ANNULEE' } }, select: { slaHours: true } } } }),
      this.prisma.dossierStep.findMany({
        where: { dossierId: { in: [...targets] }, status: 'TERMINEE', requiresControl: true, controls: { none: { result: 'CONFORME', cancelledAt: null } }, decisions: { none: { type: 'CONTROLE', result: 'CONFORME' } } },
        select: { id: true, name: true, position: true, dossier: { select: { id: true, reference: true, title: true } } },
        take: 500,
      }),
      this.prisma.$queryRaw<{ id: string; dossierId: string; name: string; hours: number }[]>`
        SELECT t.id, t."dossierId", u."firstName" || ' ' || u."lastName" AS name, t.hours::float8 AS hours
        FROM time_entries t JOIN users u ON u.id = t."userId" JOIN dossiers d ON d.id = t."dossierId"
        WHERE t."cancelledAt" IS NULL AND t."dossierId" = ANY(${[...targets]}::uuid[])
          AND t."userId" <> d."ownerId"
          AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a."dossierId" = t."dossierId" AND a."userId" = t."userId")
          AND NOT EXISTS (SELECT 1 FROM dossier_steps s WHERE s."dossierId" = t."dossierId" AND s."responsibleId" = t."userId")
        LIMIT 500`,
    ]);
    const byId = new Map<string, Ref>();
    for (const d of located) {
      byId.set(d.id, d);
      if (!inCoteDIvoire(num(d.latitude), num(d.longitude))) {
        out.push({ key: `inc-coords:${d.id}`, kind: 'INCOHERENCE', code: 'INC_COORDS', severity: 'ELEVEE', title: 'Coordonnées hors de la Côte d’Ivoire', detail: `Position ${num(d.latitude)}, ${num(d.longitude)} : inversion latitude/longitude ou erreur de saisie probable.`, dossiers: [ref(d)] });
      }
    }
    for (const d of openWithSteps) {
      const slaHours = d.steps.reduce((s, st) => s + (st.slaHours ?? 72), 0);
      const available = (d.dueAt!.getTime() - d.createdAt.getTime()) / H;
      if (slaHours > 0 && available < slaHours * 0.5) {
        out.push({ key: `inc-deadline:${d.id}`, kind: 'INCOHERENCE', code: 'INC_DEADLINE', severity: 'MODEREE', title: 'Échéance irréaliste', detail: `Échéance à ${round1(available / 24)} j de la création alors que les étapes prévoient ${round1(slaHours / 24)} j de SLA cumulés.`, dossiers: [ref(d)] });
      }
    }
    for (const s of uncontrolled) {
      out.push({ key: `inc-uncontrolled:${s.id}`, kind: 'INCOHERENCE', code: 'INC_STEP_UNCONTROLLED', severity: 'ELEVEE', title: 'Étape à contrôler terminée sans contrôle conforme', detail: `Étape ${s.position} « ${s.name} » close sans contrôle ni décision de conformité enregistrés.`, dossiers: [ref(s.dossier)] });
    }
    if (timeOutsiders.length) {
      const refs = await this.prisma.dossier.findMany({ where: { id: { in: [...new Set(timeOutsiders.map((t) => t.dossierId))] } }, select: { id: true, reference: true, title: true } });
      for (const t of timeOutsiders) {
        const d = refs.find((r) => r.id === t.dossierId);
        if (d) out.push({ key: `inc-time:${t.id}`, kind: 'INCOHERENCE', code: 'INC_TIME_OUTSIDER', severity: 'MODEREE', title: 'Temps imputé par une personne non affectée', detail: `${t.name} a imputé ${round1(t.hours)} h sans avoir jamais été affecté(e) au dossier.`, dossiers: [ref(d)] });
      }
    }

    // Facturation (réservé aux profils financiers).
    if (hasPermission(user, 'finance.read')) {
      const closedUnbilled = await this.prisma.dossier.findMany({
        where: { ...dossierFilter, status: 'TERMINE', closedAt: { gte: new Date(Date.now() - 180 * D), lte: new Date(Date.now() - 7 * D) }, invoices: { none: { status: { in: BILLED_STATUSES } } } },
        select: { id: true, reference: true, title: true, closedAt: true, quotedPrice: true },
        take: 500,
      });
      for (const d of closedUnbilled) {
        out.push({ key: `inc-unbilled:${d.id}`, kind: 'INCOHERENCE', code: 'INC_CLOSED_UNBILLED', severity: 'ELEVEE', title: 'Dossier clôturé non facturé', detail: `Clôturé le ${d.closedAt!.toISOString().slice(0, 10)} sans facture émise${d.quotedPrice ? ` (devis ${num(d.quotedPrice).toLocaleString('fr-FR')} FCFA HT)` : ''}.`, dossiers: [ref(d)] });
      }
      const billed = await this.prisma.invoice.groupBy({ by: ['dossierId'], where: { dossierId: { in: [...targets] }, status: { in: BILLED_STATUSES } }, _sum: { subtotal: true } });
      const quoted = await this.prisma.dossier.findMany({ where: { id: { in: billed.map((b) => b.dossierId) }, quotedPrice: { gt: 0 }, status: 'TERMINE' }, select: { id: true, reference: true, title: true, quotedPrice: true } });
      for (const d of quoted) {
        const amount = num(billed.find((b) => b.dossierId === d.id)?._sum.subtotal);
        const dev = deviationPercent(amount, num(d.quotedPrice));
        if (dev !== null && dev > 25) {
          out.push({ key: `inc-quote:${d.id}`, kind: 'INCOHERENCE', code: 'INC_INVOICE_QUOTE', severity: 'MODEREE', title: 'Facturation éloignée du devis', detail: `Facturé ${amount.toLocaleString('fr-FR')} FCFA HT pour un devis de ${num(d.quotedPrice).toLocaleString('fr-FR')} FCFA HT (écart ${dev} %).`, dossiers: [ref(d)] });
        }
      }
    }

    // État des signaux : première détection et mises à l'écart motivées.
    const states = await this.prisma.aiSignal.findMany({ where: { key: { in: out.map((a) => a.key) } } });
    const stateOf = new Map(states.map((s) => [s.key, s]));
    const merged = out.map((a) => {
      const s = stateOf.get(a.key);
      return { ...a, firstSeenAt: s?.firstSeenAt ?? null, dismissed: s?.dismissedAt ? { at: s.dismissedAt, reason: s.dismissReason } : null };
    });
    const rank = { ELEVEE: 0, MODEREE: 1, INFO: 2 };
    return merged.filter((a) => opts.includeDismissed || !a.dismissed).sort((a, b) => rank[a.severity] - rank[b.severity] || a.title.localeCompare(b.title, 'fr'));
  }

  async dismiss(user: AuthUser, key: string, reason: string) {
    const signal = await this.prisma.aiSignal.findUnique({ where: { key } });
    if (!signal) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Signal introuvable (il n’a pas encore été enregistré par l’analyse périodique)' });
    if (signal.dossierId) await this.scope.assertDossierAccess(user, signal.dossierId);
    else if (!hasPermission(user, 'referential.manage') && !hasPermission(user, 'dossier.read_all')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Signal hors de votre périmètre' });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.aiSignal.update({ where: { key }, data: { dismissedAt: new Date(), dismissedById: user.id, dismissReason: reason } });
      await this.events.append(tx, { eventType: EventTypes.AI_SIGNAL_DISMISSED, entityType: 'AI_SIGNAL', entityId: signal.dossierId ?? ZERO_UUID, dossierId: signal.dossierId, newState: { key, kind: signal.kind, title: signal.title }, reason });
      return updated;
    });
  }

  /** Enregistre les signaux détectés (anomalies) pour pouvoir les suivre et les écarter. */
  async recordAnomalies(user: AuthUser): Promise<number> {
    const list = await this.anomalies(user, { includeDismissed: true });
    await this.syncSignals('ANOMALIE', list.map((a) => ({ key: a.key, dossierId: a.dossiers[0]?.id ?? null, severity: a.severity, title: a.title, score: null })));
    return list.length;
  }

  // --- Tendances ----------------------------------------------------------------------

  async trends(user: AuthUser): Promise<{ weeks: string[]; items: Trend[] }> {
    const nWeeks = Math.max(4, Math.min(52, await this.settings.getNumber('ia.trend_weeks')));
    // Semaines complètes uniquement : la semaine en cours, partielle, fausserait la pente.
    const weekStart = new Date(`${bucketKey(new Date(), 'week')}T00:00:00Z`);
    const until = new Date(weekStart.getTime() - 1);
    const from = new Date(weekStart.getTime() - nWeeks * 7 * D);
    const weeks = bucketKeys(from, until, 'week');
    const range = { gte: from, lte: until };
    const where = await this.dossierScope(user);
    const dims = { branch: 'branchId', serviceType: 'serviceTypeId', orgUnit: 'orgUnitId' } as const;
    const dossierSel = { branchId: true, serviceTypeId: true, orgUnitId: true } as const;
    const [steps, controls, created, closed, branches, services, units] = await Promise.all([
      this.prisma.dossierStep.findMany({ where: { status: 'TERMINEE', dueAt: { not: null }, completedAt: range, dossier: where }, select: { completedAt: true, dueAt: true, dossier: { select: dossierSel } } }),
      this.prisma.control.findMany({ where: { completedAt: range, cancelledAt: null, result: { not: null }, dossier: where }, select: { completedAt: true, result: true, dossier: { select: dossierSel } } }),
      this.prisma.dossier.findMany({ where: { AND: [where, { createdAt: range }] }, select: { createdAt: true, ...dossierSel } }),
      this.prisma.dossier.findMany({ where: { AND: [where, { status: 'TERMINE', closedAt: range }] }, select: { createdAt: true, closedAt: true, ...dossierSel } }),
      this.prisma.branch.findMany({ select: { id: true, name: true } }),
      this.prisma.serviceType.findMany({ select: { id: true, name: true } }),
      this.prisma.orgUnit.findMany({ select: { id: true, name: true } }),
    ]);
    const names = new Map([...branches, ...services, ...units].map((x) => [x.id, x.name]));
    const idx = new Map(weeks.map((w, i) => [w, i]));
    type Acc = { num: number[]; den: number[] };
    const blank = (): Acc => ({ num: weeks.map(() => 0), den: weeks.map(() => 0) });
    const acc = new Map<string, Acc>();
    const add = (metric: string, dim: string, key: string, at: Date, n: number, d = 1) => {
      const i = idx.get(bucketKey(at, 'week'));
      if (i === undefined) return;
      const k = `${metric}|${dim}|${key}`;
      const a = acc.get(k) ?? blank();
      a.num[i] += n;
      a.den[i] += d;
      acc.set(k, a);
    };
    for (const [dim, field] of Object.entries(dims)) {
      for (const s of steps) add('slaRate', dim, s.dossier[field], s.completedAt!, s.completedAt! <= s.dueAt! ? 100 : 0);
      for (const c of controls) add('correctionRate', dim, c.dossier[field], c.completedAt!, c.result === 'NON_CONFORME' ? 100 : 0);
      for (const d of created) add('volume', dim, d[field], d.createdAt, 1, 0);
      for (const d of closed) add('leadDays', dim, d[field], d.closedAt!, (d.closedAt!.getTime() - d.createdAt.getTime()) / D);
    }
    const items: Trend[] = [];
    const labels = { slaRate: 'Respect des délais', correctionRate: 'Taux de correction', leadDays: 'Délai de traitement', volume: 'Nouveaux dossiers' };
    const dimLabel = { branch: 'succursale', serviceType: 'prestation', orgUnit: 'unité' };
    for (const [k, a] of acc) {
      const [metric, dim, key] = k.split('|') as [Trend['metric'], Trend['dimension'], string];
      const isVolume = metric === 'volume';
      const series = weeks.map((_, i) => (isVolume ? a.num[i] : a.den[i] ? a.num[i] / a.den[i] : null));
      const sample = isVolume ? a.num.reduce((s, v) => s + v, 0) : a.den.reduce((s, v) => s + v, 0);
      const withData = series.map((v, x) => (v === null ? -1 : x)).filter((x) => x >= 0);
      if (sample < 8 || withData.length < 6) continue;
      const fit = linearTrend(series.map((y, x) => ({ x, y: y ?? Number.NaN, w: isVolume ? 1 : Math.max(1, a.den[x]) })));
      if (!fit || fit.r2 < 0.3) continue;
      // Évolution entre les valeurs ajustées de la première et de la dernière semaine renseignées, bornées au plausible.
      const bound = (v: number) => (metric === 'slaRate' || metric === 'correctionRate' ? clamp(v, 0, 100) : Math.max(0, v));
      const at = (x: number) => bound(fit.intercept + fit.slope * x);
      const change = at(withData[withData.length - 1]) - at(withData[0]);
      const mean = withData.reduce((s, x) => s + (series[x] ?? 0), 0) / withData.length;
      let direction: Trend['direction'];
      let value: number;
      let unit: Trend['unit'];
      if (metric === 'slaRate' || metric === 'correctionRate') {
        if (Math.abs(change) < 10) continue;
        value = round1(change);
        unit = 'pts';
        direction = (metric === 'slaRate') === change > 0 ? 'AMELIORATION' : 'DEGRADATION';
      } else {
        const rel = mean > 0 ? (change / mean) * 100 : 0;
        if (metric === 'leadDays' ? Math.abs(rel) < 20 : Math.abs(rel) < 30 || Math.abs(change) < 2) continue;
        value = round1(rel);
        unit = '%';
        direction = metric === 'leadDays' ? (change > 0 ? 'DEGRADATION' : 'AMELIORATION') : change > 0 ? 'HAUSSE' : 'BAISSE';
      }
      const label = names.get(key) ?? key;
      items.push({
        dimension: dim,
        key,
        label,
        metric,
        direction,
        change: value,
        unit,
        series: series.map((v) => (v === null ? null : round1(v))),
        r2: round2(fit.r2),
        sample,
        explanation: `${labels[metric]} (${dimLabel[dim]} ${label}) : ${value > 0 ? '+' : ''}${value.toLocaleString('fr-FR')} ${unit === 'pts' ? 'points' : '%'} sur ${weeks.length} semaines (tendance linéaire, R² ${round2(fit.r2)}, ${sample} ${isVolume ? 'dossiers' : 'mesures'}).`,
      });
    }
    const order = { DEGRADATION: 0, HAUSSE: 1, BAISSE: 1, AMELIORATION: 2 };
    items.sort((a, b) => order[a.direction] - order[b.direction] || Math.abs(b.change) - Math.abs(a.change));
    return { weeks, items };
  }

  // --- Synthèse managériale quotidienne -----------------------------------------------

  async dailyBrief(user: AuthUser) {
    const now = new Date();
    const [alertPercent, thresholds] = await Promise.all([this.settings.getNumber('ia.delay_risk_alert_percent'), this.monitoring.thresholds()]);
    const where = await this.dossierScope(user);
    const [risks, idle, costs, anomalies, escalations, waitingControls, blocked, yesterday] = await Promise.all([
      this.delayRisks(user),
      this.inactivityAnomalies(user),
      this.costForecasts(user, { onlyAlerts: true }),
      this.anomalies(user),
      this.prisma.escalation.findMany({ where: { resolvedAt: null, acknowledgedAt: null, level: { gte: 2 }, dossier: where }, select: { trigger: true, level: true, dossier: { select: { id: true, reference: true, title: true } }, assignment: { select: { user: person } } }, take: 200 }),
      this.prisma.assignment.findMany({ where: { active: true, status: 'A_CONTROLER', submittedAt: { lt: new Date(now.getTime() - thresholds.controlDelayHours * H) }, dossier: where }, select: { submittedAt: true, step: { select: { name: true } }, dossier: { select: { id: true, reference: true, title: true } }, user: person }, take: 200 }),
      this.prisma.assignment.findMany({ where: { active: true, status: 'BLOQUE', lastActivityAt: { lt: new Date(now.getTime() - thresholds.blockedHours * H) }, dossier: where }, select: { statusReason: true, lastActivityAt: true, step: { select: { name: true } }, dossier: { select: { id: true, reference: true, title: true } }, user: person }, take: 200 }),
      this.yesterday(where, now),
    ]);
    const items: BriefItem[] = [];
    for (const r of risks) {
      if (r.overdue) items.push({ kind: 'RETARD', score: 100 + Math.min(50, (now.getTime() - r.dueAt.getTime()) / H / 24), dossier: r.dossier, step: r.step.name, user: r.user.name, reason: `étape « ${r.step.name} » échue le ${r.dueAt.toISOString().slice(0, 10)}`, action: r.status === 'BLOQUE' ? 'Lever le blocage ou réaffecter' : 'Relancer l’exécutant ou réaffecter' });
      else if (r.probability >= alertPercent) items.push({ kind: 'RISQUE', score: 50 + r.probability / 2, dossier: r.dossier, step: r.step.name, user: r.user.name, reason: `${r.probability} % de risque de dépasser l’échéance du ${r.dueAt.toISOString().slice(0, 10)} (${r.factors.slice(1, 3).map((f) => f.label.toLowerCase()).join(', ') || 'historique de l’étape'})`, action: 'Anticiper : vérifier la charge et les prérequis' });
    }
    for (const b of blocked) items.push({ kind: 'BLOCAGE', score: 85, dossier: b.dossier, step: b.step.name, user: fullName(b.user), reason: `bloqué depuis ${round1((now.getTime() - b.lastActivityAt.getTime()) / D)} j${b.statusReason ? ` — ${b.statusReason}` : ''}`, action: 'Arbitrer ou débloquer' });
    for (const e of escalations) items.push({ kind: 'ESCALADE', score: 80 + e.level, dossier: e.dossier, user: fullName(e.assignment?.user), reason: `escalade de niveau ${e.level} non prise en charge`, action: 'Prendre en charge l’escalade' });
    for (const c of waitingControls) items.push({ kind: 'CONTROLE', score: 60, dossier: c.dossier, step: c.step.name, user: fullName(c.user), reason: `travail soumis le ${c.submittedAt!.toISOString().slice(0, 10)} en attente de contrôle`, action: 'Désigner ou relancer le contrôleur' });
    for (const c of costs) items.push({ kind: 'COUT', score: 55 + Math.min(30, c.percent - 100), dossier: c.dossier, reason: `coût final projeté à ${c.percent} % du budget`, action: 'Réviser le budget ou maîtriser les dépenses' });
    for (const i of idle) items.push({ kind: 'INACTIVITE', score: i.severity === 'ELEVEE' ? 50 : 40, dossier: i.dossier, step: i.step, user: i.user.name, reason: `sans activité depuis ${round1(i.idleHours / 24)} j (inhabituel pour cette étape)`, action: 'Demander un point d’avancement' });
    const dayAgo = now.getTime() - D;
    const fresh = anomalies.filter((a) => a.severity === 'ELEVEE' && (!a.firstSeenAt || a.firstSeenAt.getTime() >= dayAgo) && a.dossiers.length).slice(0, 3);
    for (const a of fresh) items.push({ kind: 'ANOMALIE', score: 30, dossier: a.dossiers[0], reason: a.title.toLowerCase(), action: 'Vérifier et corriger les données' });

    const counts: BriefCounts = {
      overdue: risks.filter((r) => r.overdue).length,
      highRisk: risks.filter((r) => !r.overdue && r.probability >= alertPercent).length,
      blocked: blocked.length,
      escalations: escalations.length,
      controlsWaiting: waitingControls.length,
      costOverruns: hasPermission(user, 'finance.read') ? costs.length : null,
      inactive: idle.length,
      anomalies: anomalies.length,
    };
    const prioritized = prioritize(items);
    const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: this.env.APP_TIMEZONE }).format(now);
    return { generatedAt: now, alertPercent, counts, items: prioritized, yesterday, text: renderBrief({ date, firstName: user.firstName, counts, items: prioritized, yesterday }) };
  }

  private async yesterday(where: Prisma.DossierWhereInput, now: Date) {
    const from = new Date(now.getTime() - D);
    const [created, closed, controls, nonConforming] = await Promise.all([
      this.prisma.dossier.count({ where: { AND: [where, { createdAt: { gte: from } }] } }),
      this.prisma.dossier.count({ where: { AND: [where, { closedAt: { gte: from } }] } }),
      this.prisma.control.count({ where: { completedAt: { gte: from }, cancelledAt: null, dossier: where } }),
      this.prisma.control.count({ where: { completedAt: { gte: from }, cancelledAt: null, result: 'NON_CONFORME', dossier: where } }),
    ]);
    return { created, closed, controls, nonConforming };
  }

  /** Envoie la synthèse du jour aux responsables (supervision.view), une fois par jour et par personne. */
  async sendDailyBriefs(): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: { deactivatedAt: null, roles: { some: { role: { OR: [{ code: 'ADMIN' }, { permissions: { some: { permissionCode: 'supervision.view' } } }] } } } },
      include: { roles: { include: { role: { include: { permissions: true } } } } },
    });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: this.env.APP_TIMEZONE }).format(new Date());
    let sent = 0;
    for (const u of users) {
      if (u.id === ZERO_UUID) continue;
      const permissions = new Set<string>();
      for (const ur of u.roles) {
        if (ur.role.code === 'ADMIN') permissions.add(ALL_PERMISSIONS);
        for (const p of ur.role.permissions) permissions.add(p.permissionCode);
      }
      const auth: AuthUser = { id: u.id, email: u.email, firstName: u.firstName, lastName: u.lastName, hierarchyLevel: u.hierarchyLevel, orgUnitId: u.orgUnitId, branchId: u.branchId, managerId: u.managerId, roles: u.roles.map((r) => r.role.code), permissions: [...permissions], sessionId: 'ia-brief', mustChangePassword: false, tenant: currentTenant().slug };
      if (!hasPermission(auth, 'ai.insights')) continue;
      const brief = await this.dailyBrief(auth);
      const c = brief.counts;
      const total = c.overdue + c.highRisk + c.blocked + c.escalations + c.controlsWaiting + (c.costOverruns ?? 0) + c.inactive;
      if (total === 0 && brief.yesterday.created + brief.yesterday.closed === 0) continue;
      const created = await this.prisma.$transaction((tx) =>
        this.notifications.notify(tx, {
          userIds: [u.id],
          category: 'SYNTHESE',
          type: 'IA.SYNTHESE_QUOTIDIENNE',
          title: `Synthèse du jour : ${total} point(s) d’attention${c.overdue ? `, dont ${c.overdue} retard(s)` : ''}`,
          body: brief.text,
          link: '/assistant',
          priority: c.overdue + c.blocked + c.escalations > 0 ? 'HAUTE' : 'NORMALE',
          dedupKey: `brief:${day}`,
        }),
      );
      sent += created;
    }
    if (sent) await this.events.appendNow({ eventType: EventTypes.AI_DAILY_BRIEF_SENT, entityType: 'AI', entityId: ZERO_UUID, actorId: null, newState: { day, recipients: sent } });
    return sent;
  }

  // --- Automatisations ----------------------------------------------------------------

  async runAll(): Promise<number> {
    return this.tenants.forEachServed(
      'ai',
      async () => {
        await this.run();
      },
      (t, err) => this.logger.error(`Analyse IA du cabinet ${t.slug} en échec : ${(err as Error).message}`),
    );
  }

  /** Passe périodique : indexation documentaire, signaux et alertes préventives, synthèse du matin. */
  async run(opts: { forceBrief?: boolean } = {}): Promise<RunReport> {
    const tenant = currentTenant().slug;
    const startedAt = new Date();
    const report: RunReport = { startedAt, durationMs: 0, indexed: 0, signals: 0, raised: 0, resolved: 0, briefs: 0 };
    if (this.running.has(tenant)) return this.lastRuns.get(tenant) ?? report;
    this.running.add(tenant);
    try {
      report.indexed = await this.search.indexPending(500);
      const sys = systemUser();
      const [riskPercent, costPercent] = await Promise.all([this.settings.getNumber('ia.delay_risk_alert_percent'), this.settings.getNumber('ia.cost_overrun_alert_percent')]);

      const risks = (await this.delayRisks(sys)).filter((r) => !r.overdue && r.probability >= riskPercent);
      const r1 = await this.syncSignals('RISQUE_RETARD', risks.map((r) => ({ key: `risk:${r.assignmentId}`, dossierId: r.dossier.id, severity: r.level, title: `Risque de retard ${r.probability} % — ${r.step.name}`, score: r.probability })));
      for (const r of risks.filter((x) => r1.fresh.has(`risk:${x.assignmentId}`))) {
        await this.prisma.$transaction(async (tx) => {
          await this.notifications.notify(tx, {
            userIds: [r.user.id, r.responsibleId, await this.notifications.managerOf(tx, r.user.id)],
            category: 'SYNTHESE',
            type: 'IA.RISQUE_RETARD',
            title: `Risque de retard (${r.probability} %) — ${r.dossier.reference}`,
            body: `Étape ${r.step.position} · ${r.step.name} (${r.user.name}), échéance ${r.dueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.\nFin estimée : ${r.expectedEnd.toISOString().slice(0, 10)}.\nFacteurs : ${r.factors.map((f) => f.label + (f.detail ? ` (${f.detail})` : '')).join(' ; ')}.\nAlerte préventive de l’assistant : à apprécier par le responsable.`,
            link: `/dossiers/${r.dossier.id}?tab=workflow`,
            priority: r.level === 'CRITIQUE' ? 'HAUTE' : 'NORMALE',
            dossierId: r.dossier.id,
            assignmentId: r.assignmentId,
            dedupKey: `ai-risk:${r.assignmentId}`,
          });
          await this.events.append(tx, { eventType: EventTypes.AI_SIGNAL_RAISED, entityType: 'ASSIGNMENT', entityId: r.assignmentId, dossierId: r.dossier.id, actorId: null, newState: { kind: 'RISQUE_RETARD', probability: r.probability, level: r.level, basis: r.basis, factors: r.factors } });
        });
        await this.prisma.aiSignal.update({ where: { key: `risk:${r.assignmentId}` }, data: { notifiedAt: new Date() } });
        report.raised++;
      }

      const costs = await this.costForecasts(sys, { onlyAlerts: true });
      const r2 = await this.syncSignals('DEPASSEMENT_COUT', costs.filter((c) => c.percent >= costPercent).map((c) => ({ key: `cost:${c.dossier.id}`, dossierId: c.dossier.id, severity: c.level, title: `Coût projeté ${c.percent} % du budget`, score: c.percent })));
      for (const c of costs.filter((x) => r2.fresh.has(`cost:${x.dossier.id}`))) {
        await this.prisma.$transaction(async (tx) => {
          await this.notifications.notify(tx, {
            userIds: [c.dossier.ownerId, await this.notifications.managerOf(tx, c.dossier.ownerId)],
            category: 'SYNTHESE',
            type: 'IA.DEPASSEMENT_COUT',
            title: `Dépassement de budget prévu (${c.percent} %) — ${c.dossier.reference}`,
            body: `${c.explanation}\nBudget ${Math.round(c.budget).toLocaleString('fr-FR')} FCFA · réel ${Math.round(c.costSoFar).toLocaleString('fr-FR')} FCFA · engagé restant ${Math.round(c.committedOutstanding).toLocaleString('fr-FR')} FCFA.`,
            link: `/dossiers/${c.dossier.id}?tab=finance`,
            priority: c.level === 'CRITIQUE' ? 'HAUTE' : 'NORMALE',
            dossierId: c.dossier.id,
            dedupKey: `ai-cost:${c.dossier.id}`,
          });
          await this.events.append(tx, { eventType: EventTypes.AI_SIGNAL_RAISED, entityType: 'DOSSIER', entityId: c.dossier.id, dossierId: c.dossier.id, actorId: null, newState: { kind: 'DEPASSEMENT_COUT', percent: c.percent, projected: c.projected, budget: c.budget, method: c.method } });
        });
        await this.prisma.aiSignal.update({ where: { key: `cost:${c.dossier.id}` }, data: { notifiedAt: new Date() } });
        report.raised++;
      }

      const idle = await this.inactivityAnomalies(sys);
      const r3 = await this.syncSignals('INACTIVITE', idle.map((i) => ({ key: `idle:${i.assignmentId}`, dossierId: i.dossier.id, severity: i.severity, title: `Inactivité anormale — ${i.step}`, score: i.idleHours })));
      const anomalies = await this.recordAnomalies(sys);
      report.signals = risks.length + costs.length + idle.length + anomalies;
      report.resolved = r1.resolved + r2.resolved + r3.resolved;

      const [briefEnabled, briefHour] = await Promise.all([this.settings.get<boolean>('ia.daily_brief_enabled'), this.settings.getNumber('ia.daily_brief_hour')]);
      const hour = Number(new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', hourCycle: 'h23', timeZone: this.env.APP_TIMEZONE }).format(new Date()));
      if (opts.forceBrief || (briefEnabled !== false && hour === briefHour)) report.briefs = await this.sendDailyBriefs();
    } finally {
      this.running.delete(tenant);
      report.durationMs = Date.now() - startedAt.getTime();
      this.lastRuns.set(tenant, report);
      this.logger.log(`Analyse IA [${tenant}] : ${report.indexed} document(s) indexé(s), ${report.signals} signal(aux), ${report.raised} alerte(s), ${report.resolved} résolu(s), ${report.briefs} synthèse(s) (${report.durationMs} ms)`);
    }
    return report;
  }

  /** Met à jour l'état des signaux d'une nature : nouveaux, toujours présents, disparus (résolus). */
  private async syncSignals(kind: string, current: { key: string; dossierId: string | null; severity: string; title: string; score: number | null }[]): Promise<{ fresh: Set<string>; resolved: number }> {
    const now = new Date();
    const existing = await this.prisma.aiSignal.findMany({ where: { kind, resolvedAt: null } });
    const open = new Map(existing.map((e) => [e.key, e]));
    const fresh = new Set<string>();
    for (const s of current) {
      const known = open.get(s.key);
      if (known) {
        await this.prisma.aiSignal.update({ where: { key: s.key }, data: { lastSeenAt: now, severity: s.severity, title: s.title, score: s.score } });
        open.delete(s.key);
        if (!known.notifiedAt && !known.dismissedAt) fresh.add(s.key);
      } else {
        const row = await this.prisma.aiSignal.upsert({
          where: { key: s.key },
          create: { key: s.key, kind, dossierId: s.dossierId, severity: s.severity, title: s.title, score: s.score, firstSeenAt: now, lastSeenAt: now },
          // Signal réapparu après résolution : on le rouvre, en conservant une éventuelle mise à l'écart.
          update: { resolvedAt: null, lastSeenAt: now, severity: s.severity, title: s.title, score: s.score, notifiedAt: null },
        });
        if (!row.dismissedAt) fresh.add(s.key);
      }
    }
    if (open.size) await this.prisma.aiSignal.updateMany({ where: { key: { in: [...open.keys()] } }, data: { resolvedAt: now } });
    return { fresh, resolved: open.size };
  }
}
