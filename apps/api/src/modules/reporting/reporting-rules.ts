/**
 * Règles de calcul du reporting (CDC §18) — fonctions pures, testées unitairement.
 * Les dates sont regroupées en UTC : le fuseau de référence de la Côte d'Ivoire (Africa/Abidjan) est UTC+0.
 */

export type Granularity = 'week' | 'month';

export const DIMENSIONS = ['branch', 'orgUnit', 'serviceType', 'employee', 'controller', 'origin', 'client', 'priority'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Période maximale analysée en une requête (5 ans). */
export const MAX_PERIOD_DAYS = 5 * 366;

export const round1 = (n: number) => Math.round(n * 10) / 10;
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Pourcentage arrondi à 0,1, ou null quand le dénominateur est nul (indicateur non calculable). */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? round1((numerator / denominator) * 100) : null;
}

export function average(values: number[], digits: 1 | 2 = 1): number | null {
  if (!values.length) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return digits === 1 ? round1(mean) : round2(mean);
}

export const hoursBetween = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / HOUR);
export const daysBetween = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / DAY);

export const inPeriod = (d: Date | null | undefined, from: Date, to: Date): d is Date => !!d && d >= from && d <= to;

/**
 * Période analysée : 12 derniers mois par défaut ; la période précédente, de même durée,
 * sert aux comparaisons (évolution affichée sur chaque indicateur).
 */
export function resolvePeriod(from: Date | undefined, to: Date | undefined, now = new Date()) {
  const end = to ?? now;
  const start = from ?? new Date(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), end.getUTCDate()));
  if (start > end) throw new RangeError('PERIOD_INVERTED');
  if (daysBetween(start, end) > MAX_PERIOD_DAYS) throw new RangeError('PERIOD_TOO_LONG');
  const length = end.getTime() - start.getTime();
  return { from: start, to: end, previous: { from: new Date(start.getTime() - length - 1), to: new Date(start.getTime() - 1) } };
}

/** Lundi (UTC) de la semaine ISO contenant la date. */
function isoWeekStart(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

/** Clé de regroupement : « 2026-09 » (mois) ou « 2026-09-14 » (semaine, date du lundi). */
export function bucketKey(d: Date, granularity: Granularity): string {
  if (granularity === 'month') return d.toISOString().slice(0, 7);
  return isoWeekStart(d).toISOString().slice(0, 10);
}

/** Toutes les clés de la période, dans l'ordre, pour une série continue (mois ou semaines sans activité inclus). */
export function bucketKeys(from: Date, to: Date, granularity: Granularity): string[] {
  const keys: string[] = [];
  let cursor = granularity === 'month' ? new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)) : isoWeekStart(from);
  while (cursor <= to) {
    keys.push(bucketKey(cursor, granularity));
    cursor = granularity === 'month'
      ? new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
      : new Date(cursor.getTime() + 7 * DAY);
  }
  return keys;
}

/** Au-delà de 26 semaines, la série est mensuelle pour rester lisible. */
export const defaultGranularity = (from: Date, to: Date): Granularity => (daysBetween(from, to) > 26 * 7 ? 'month' : 'week');

/** Évolution relative (%) entre deux valeurs, null si la base est nulle ou absente. */
export function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return round1(((current - previous) / Math.abs(previous)) * 100);
}

// --- Agrégation par axe ------------------------------------------------------------------

/** Faits élémentaires, déjà restreints au périmètre de l'utilisateur et à la période. */
export interface DossierFact {
  dossierId: string;
  createdInPeriod: boolean;
  closedInPeriod: boolean;
  open: boolean;
  leadDays: number | null;
  blockedInPeriod: boolean;
  /** Coût total réel (dépenses + personnel), connu pour les dossiers clôturés sur la période. */
  cost: number | null;
  /** Facturé HT (factures émises, toutes dates) — base de la marge des dossiers clôturés. */
  billed: number | null;
}
export interface StepFact { dossierId: string; userId: string | null; onTime: boolean }
/** Travail d'exécution terminé ; `controlled` : étape soumise à contrôle (base du nombre moyen de cycles). */
export interface TaskFact { dossierId: string; userId: string; cycles: number; controlled: boolean }
export interface IdleFact { dossierId: string; userId: string; idleHours: number; inactive: boolean }
export interface ControlFact { dossierId: string; controllerId: string; executorId: string; nonConforming: boolean }
export interface TimeFact { dossierId: string; userId: string; hours: number }
export interface RevenueFact { dossierId: string; amount: number }

export interface Facts {
  dossiers: DossierFact[];
  steps: StepFact[];
  tasks: TaskFact[];
  idle: IdleFact[];
  controls: ControlFact[];
  time: TimeFact[];
  revenue: RevenueFact[];
}

export interface Indicators {
  dossiersCreated: number;
  dossiersClosed: number;
  dossiersActive: number;
  backlog: number;
  averageLeadDays: number | null;
  stepsClosed: number;
  slaRate: number | null;
  openTasks: number;
  averageIdleHours: number | null;
  inactiveTasks: number;
  controls: number;
  correctionRate: number | null;
  tasksCompleted: number;
  averageCorrectionCycles: number | null;
  hoursLogged: number;
  contributors: number;
  tasksPerContributor: number | null;
  blockedDossiers: number;
  blockedRate: number | null;
  /** Indicateurs financiers : null quand l'utilisateur n'a pas accès au reporting financier. */
  averageCost: number | null;
  averageMargin: number | null;
  marginRate: number | null;
  revenue: number | null;
}

/** Calcule tous les indicateurs du §18 sur un ensemble de faits. */
export function computeIndicators(f: Facts, withFinance: boolean): Indicators {
  const active = f.dossiers;
  const closed = active.filter((d) => d.closedInPeriod);
  const lead = closed.map((d) => d.leadDays).filter((v): v is number => v !== null);
  const costed = closed.filter((d) => d.cost !== null);
  const margins = costed.map((d) => (d.billed ?? 0) - (d.cost ?? 0));
  const billedTotal = costed.reduce((s, d) => s + (d.billed ?? 0), 0);
  const contributors = new Set([...f.tasks.map((t) => t.userId), ...f.time.map((t) => t.userId)]);
  const blocked = active.filter((d) => d.blockedInPeriod).length;
  return {
    dossiersCreated: active.filter((d) => d.createdInPeriod).length,
    dossiersClosed: closed.length,
    dossiersActive: active.length,
    backlog: active.filter((d) => d.open).length,
    averageLeadDays: average(lead),
    stepsClosed: f.steps.length,
    slaRate: rate(f.steps.filter((s) => s.onTime).length, f.steps.length),
    openTasks: f.idle.length,
    averageIdleHours: average(f.idle.map((i) => i.idleHours)),
    inactiveTasks: f.idle.filter((i) => i.inactive).length,
    controls: f.controls.length,
    correctionRate: rate(f.controls.filter((c) => c.nonConforming).length, f.controls.length),
    tasksCompleted: f.tasks.length,
    averageCorrectionCycles: average(f.tasks.filter((t) => t.controlled).map((t) => t.cycles), 2),
    hoursLogged: round1(f.time.reduce((s, t) => s + t.hours, 0)),
    contributors: contributors.size,
    tasksPerContributor: contributors.size ? round1(f.tasks.length / contributors.size) : null,
    blockedDossiers: blocked,
    blockedRate: rate(blocked, active.length),
    averageCost: withFinance ? average(costed.map((d) => d.cost ?? 0), 2) : null,
    averageMargin: withFinance ? average(margins, 2) : null,
    marginRate: withFinance ? rate(margins.reduce((s, m) => s + m, 0), billedTotal) : null,
    revenue: withFinance ? round2(f.revenue.reduce((s, r) => s + r.amount, 0)) : null,
  };
}

export interface DossierKeys {
  branch: string;
  orgUnit: string;
  serviceType: string;
  owner: string;
  origin: string;
  client: string;
  priority: string;
}

/**
 * Répartit les faits par valeur de l'axe choisi. Les faits liés à une personne (étape, tâche,
 * inactivité, temps) sont attribués à cette personne sur l'axe « employee » ; les faits du dossier
 * à son propriétaire. L'axe « controller » ne porte que les contrôles (taux de correction par contrôleur).
 */
export function splitFacts(f: Facts, dimension: Dimension, keysOf: (dossierId: string) => DossierKeys | undefined): Map<string, Facts> {
  const groups = new Map<string, Facts>();
  const bucket = (key: string | null | undefined) => {
    if (!key) return null;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { dossiers: [], steps: [], tasks: [], idle: [], controls: [], time: [], revenue: [] }));
    return g;
  };
  const dossierKey = (dossierId: string) => {
    const k = keysOf(dossierId);
    if (!k || dimension === 'controller') return null;
    return dimension === 'employee' ? k.owner : k[dimension];
  };
  const personKey = (dossierId: string, userId: string | null) => (dimension === 'employee' ? userId : dossierKey(dossierId));

  for (const d of f.dossiers) bucket(dossierKey(d.dossierId))?.dossiers.push(d);
  for (const r of f.revenue) bucket(dossierKey(r.dossierId))?.revenue.push(r);
  if (dimension === 'controller') {
    for (const c of f.controls) bucket(c.controllerId)?.controls.push(c);
    return groups;
  }
  for (const s of f.steps) bucket(personKey(s.dossierId, s.userId))?.steps.push(s);
  for (const t of f.tasks) bucket(personKey(t.dossierId, t.userId))?.tasks.push(t);
  for (const i of f.idle) bucket(personKey(i.dossierId, i.userId))?.idle.push(i);
  for (const t of f.time) bucket(personKey(t.dossierId, t.userId))?.time.push(t);
  // Sur l'axe « employee », le taux de correction est celui des travaux de l'exécutant contrôlé.
  for (const c of f.controls) bucket(personKey(c.dossierId, c.executorId))?.controls.push(c);
  return groups;
}
