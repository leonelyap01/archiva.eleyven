import { ControlItemResult, DecisionResult, ObservationStatus, Severity } from '@prisma/client';

/**
 * Règles pures du contrôle qualité (CDC §12) — testées unitairement.
 */
const ORDER: Severity[] = ['MINEURE', 'MAJEURE', 'CRITIQUE'];

export function severityAtLeast(s: Severity, min: Severity): boolean {
  return ORDER.indexOf(s) >= ORDER.indexOf(min);
}

export function parseSeverity(value: unknown, fallback: Severity = 'MAJEURE'): Severity {
  return typeof value === 'string' && (ORDER as string[]).includes(value) ? (value as Severity) : fallback;
}

/** Statuts d'observation considérés « non résolus ». */
export const OPEN_OBSERVATION_STATUSES: ObservationStatus[] = ['OUVERTE', 'EN_CORRECTION', 'CORRIGEE'];

export interface ItemLike {
  label: string;
  mandatory: boolean;
  severity: Severity;
  result: ControlItemResult;
}
export interface ObservationLike {
  code: string;
  severity: Severity;
  status: ObservationStatus;
}

/** Éléments obligatoires non vérifiés : bloquent la clôture du contrôle. */
export function unverifiedMandatoryItems(items: ItemLike[]): ItemLike[] {
  return items.filter((i) => i.mandatory && i.result === 'NON_VERIFIE');
}

/**
 * Résultat d'un contrôle : NON CONFORME dès qu'un critère obligatoire est non conforme,
 * qu'un critère de gravité bloquante est non conforme, ou qu'une observation de gravité
 * bloquante reste non vérifiée (ouverte, en correction ou corrigée mais non contre-contrôlée).
 */
export function deriveControlResult(items: ItemLike[], stepObservations: ObservationLike[], blocking: Severity): DecisionResult {
  const badItem = items.some((i) => i.result === 'NON_CONFORME' && (i.mandatory || severityAtLeast(i.severity, blocking)));
  const badObs = stepObservations.some((o) => OPEN_OBSERVATION_STATUSES.includes(o.status) && severityAtLeast(o.severity, blocking));
  return badItem || badObs ? 'NON_CONFORME' : 'CONFORME';
}

/** Observations qui empêchent une re-soumission ou la clôture (RM-007). */
export function blockingObservations<T extends ObservationLike>(observations: T[], blocking: Severity, statuses: ObservationStatus[] = ['OUVERTE', 'EN_CORRECTION']): T[] {
  return observations.filter((o) => statuses.includes(o.status) && severityAtLeast(o.severity, blocking));
}

/** Prérequis de clôture du dossier (RM-012). */
export interface ClosureCheck {
  ready: boolean;
  missingDocuments: { code: string; name: string }[];
  blockingObservations: { code: string; severity: Severity; status: ObservationStatus }[];
  rules: { requireDocuments: boolean; blockOnOpenObservations: boolean; blockingSeverity: Severity };
}

export function evaluateClosure(
  requiredClasses: { code: string; name: string }[],
  presentClassCodes: string[],
  observations: ObservationLike[],
  rules: ClosureCheck['rules'],
): ClosureCheck {
  const missingDocuments = rules.requireDocuments ? requiredClasses.filter((c) => !presentClassCodes.includes(c.code)) : [];
  const blocking = rules.blockOnOpenObservations ? blockingObservations(observations, rules.blockingSeverity, OPEN_OBSERVATION_STATUSES).map((o) => ({ code: o.code, severity: o.severity, status: o.status })) : [];
  return { ready: missingDocuments.length === 0 && blocking.length === 0, missingDocuments, blockingObservations: blocking, rules };
}
