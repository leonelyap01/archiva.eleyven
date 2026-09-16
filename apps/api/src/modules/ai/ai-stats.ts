/**
 * Statistiques de la couche IA (CDC §19) — fonctions pures, déterministes et explicables.
 * Aucun modèle opaque : chaque score se décompose en facteurs lisibles par l'utilisateur.
 */

export type RiskLevel = 'FAIBLE' | 'MODERE' | 'ELEVE' | 'CRITIQUE';

export const round1 = (n: number) => Math.round(n * 10) / 10;
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));

/** Quantile (interpolation linéaire) d'une série ; null si vide. */
export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * clamp(q);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (values: number[]) => quantile(values, 0.5);

/**
 * Probabilité empirique de dépasser `allowed` sachant que `elapsed` est déjà écoulé :
 * P(D > allowed | D > elapsed), estimée sur les durées historiques comparables.
 * Lissage de Laplace pour éviter les certitudes sur de petits échantillons.
 */
export function exceedanceProbability(durations: number[], elapsed: number, allowed: number): { probability: number; sample: number } {
  if (elapsed >= allowed) return { probability: 1, sample: durations.length };
  const survivors = durations.filter((d) => d > elapsed);
  const base = survivors.length >= 5 ? survivors : durations;
  if (!base.length) return { probability: 0.5, sample: 0 };
  const late = base.filter((d) => d > allowed).length;
  return { probability: (late + 1) / (base.length + 2), sample: base.length };
}

const logit = (p: number) => Math.log(clamp(p, 0.001, 0.999) / (1 - clamp(p, 0.001, 0.999)));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export interface Factor {
  label: string;
  /** Effet sur le score, en points de pourcentage (positif = aggrave). */
  impact: number;
  detail?: string;
}

/**
 * Ajuste une probabilité de base par des facteurs exprimés en log-odds, puis traduit chaque
 * facteur en points de pourcentage pour l'explication.
 */
export function adjustProbability(base: number, adjustments: { label: string; logOdds: number; detail?: string }[]): { probability: number; factors: Factor[] } {
  let x = logit(base);
  const factors: Factor[] = [];
  for (const a of adjustments) {
    if (!a.logOdds) continue;
    const before = sigmoid(x);
    x += a.logOdds;
    factors.push({ label: a.label, impact: round1((sigmoid(x) - before) * 100), detail: a.detail });
  }
  return { probability: sigmoid(x), factors };
}

export function riskLevel(p: number): RiskLevel {
  if (p >= 0.85) return 'CRITIQUE';
  if (p >= 0.6) return 'ELEVE';
  if (p >= 0.35) return 'MODERE';
  return 'FAIBLE';
}

/** Régression linéaire pondérée (moindres carrés) : pente, ordonnée, R². */
export function linearTrend(points: { x: number; y: number; w?: number }[]): { slope: number; intercept: number; r2: number; n: number } | null {
  const pts = points.filter((p) => Number.isFinite(p.y));
  if (pts.length < 3) return null;
  const W = pts.reduce((s, p) => s + (p.w ?? 1), 0);
  const mx = pts.reduce((s, p) => s + (p.w ?? 1) * p.x, 0) / W;
  const my = pts.reduce((s, p) => s + (p.w ?? 1) * p.y, 0) / W;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of pts) {
    const w = p.w ?? 1;
    sxy += w * (p.x - mx) * (p.y - my);
    sxx += w * (p.x - mx) ** 2;
    syy += w * (p.y - my) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept: my - slope * mx, r2, n: pts.length };
}

// --- Texte ----------------------------------------------------------------------------

/** Minuscules, sans accents ni ponctuation, espaces normalisés. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Identifiant foncier normalisé (« TF n° 12 345 de Bingerville » → « TF12345BINGERVILLE »). */
export function normalizeLandRef(s: string): string {
  return normalizeText(s).replace(/\bn(o|umero)?\b/g, '').replace(/\s+/g, '').toUpperCase();
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of normalizeText(s).split(' ')) {
    if (!word) continue;
    const w = `  ${word} `;
    for (let i = 0; i < w.length - 2; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

/** Similarité de trigrammes (même principe que pg_trgm), entre 0 et 1. */
export function similarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

// --- Suggestion d'affectation ---------------------------------------------------------

export interface CandidateStats {
  /** Travaux terminés (ou contrôles réalisés) sur la même étape (code) ; dont même prestation. */
  sameStep: number;
  sameService: number;
  /** Part des travaux terminés dans les délais (null = pas d'historique). */
  onTimeRate: number | null;
  /** Part des contrôles non conformes sur ses travaux (null = jamais contrôlé). */
  nonConformRate: number | null;
  openTasks: number;
  overdueTasks: number;
  blockedTasks: number;
  dueSoonTasks: number;
  daysSinceLogin: number | null;
  absent: boolean;
  sameBranch: boolean;
  sameUnit: boolean;
  /** Profil d'encadrement (direction) : proposé en dernier recours pour un travail d'exécution. */
  management?: boolean;
}

export interface Suggestion {
  score: number;
  competence: number;
  workload: number;
  availability: number;
  proximity: number;
  reasons: string[];
}

/**
 * Score 0–100 = compétence (45) + charge (25) + disponibilité (20) + proximité (10), minoré d'un quart
 * pour un profil d'encadrement. `teamLoad` : charge médiane des candidats, pour situer la charge.
 */
export function scoreCandidate(c: CandidateStats, teamLoad: number): Suggestion {
  const reasons: string[] = [];
  const experience = clamp(c.sameStep / 10) * 0.7 + clamp(c.sameService / 5) * 0.3;
  const quality = c.onTimeRate === null && c.nonConformRate === null ? 0.5 : 0.6 * (c.onTimeRate ?? 0.5) + 0.4 * (1 - (c.nonConformRate ?? 0.3));
  const competence = 45 * (0.65 * experience + 0.35 * (experience > 0 ? quality : 0.3));
  if (c.sameStep > 0) reasons.push(`${c.sameStep} travail(aux) similaire(s) terminé(s)${c.sameService ? `, dont ${c.sameService} sur cette prestation` : ''}`);
  else reasons.push('Aucune expérience enregistrée sur cette étape');
  if (c.onTimeRate !== null) reasons.push(`${Math.round(c.onTimeRate * 100)} % de ses travaux rendus dans les délais`);
  if (c.nonConformRate !== null) reasons.push(`${Math.round(c.nonConformRate * 100)} % de contrôles non conformes`);

  const capacity = Math.max(6, teamLoad * 2);
  const workload = 25 * (1 - clamp(c.openTasks / capacity));
  reasons.push(c.openTasks === 0 ? 'Aucune tâche en cours' : `${c.openTasks} tâche(s) en cours (médiane : ${round1(teamLoad)})`);

  let availability = 20;
  if (c.absent) {
    availability = 0;
    reasons.push('Absent : délégation de ses responsabilités en cours');
  }
  if (c.overdueTasks) {
    availability -= Math.min(10, c.overdueTasks * 4);
    reasons.push(`${c.overdueTasks} tâche(s) déjà en retard`);
  }
  if (c.blockedTasks) availability -= Math.min(4, c.blockedTasks * 2);
  if (c.dueSoonTasks > 2) {
    availability -= 4;
    reasons.push(`${c.dueSoonTasks} échéances dans les 7 jours`);
  }
  if (c.daysSinceLogin === null || c.daysSinceLogin > 14) {
    availability -= 6;
    reasons.push(c.daysSinceLogin === null ? 'Jamais connecté' : `Dernière connexion il y a ${Math.round(c.daysSinceLogin)} j`);
  }
  availability = Math.max(0, availability);

  const proximity = (c.sameBranch ? 6 : 0) + (c.sameUnit ? 4 : 0);
  if (c.sameBranch) reasons.push('Même succursale que le dossier');

  let score = competence + workload + availability + proximity;
  if (c.management) {
    score *= 0.75;
    reasons.push('Profil d’encadrement : à solliciter si l’équipe est saturée');
  }
  return { score: Math.round(score), competence: round1(competence), workload: round1(workload), availability: round1(availability), proximity, reasons };
}

// --- Prévision de coût ----------------------------------------------------------------

/**
 * Coût final projeté d'un dossier en cours : extrapolation du coût réel selon l'avancement
 * (part du SLA des étapes terminées), bornée par l'historique de la prestation quand l'avancement
 * est trop faible pour extrapoler.
 */
export function projectCost(input: { costSoFar: number; committedOutstanding: number; progress: number; historicalMedian: number | null }): { projected: number; method: 'EXTRAPOLATION' | 'HISTORIQUE' | 'REEL' } {
  const { costSoFar, committedOutstanding, progress, historicalMedian } = input;
  if (progress >= 0.999) return { projected: round2(costSoFar + committedOutstanding), method: 'REEL' };
  if (progress < 0.15) {
    if (historicalMedian !== null) return { projected: round2(Math.max(costSoFar + committedOutstanding, historicalMedian)), method: 'HISTORIQUE' };
    return { projected: round2(costSoFar + committedOutstanding), method: 'REEL' };
  }
  return { projected: round2(Math.max(costSoFar / progress, costSoFar + committedOutstanding)), method: 'EXTRAPOLATION' };
}
