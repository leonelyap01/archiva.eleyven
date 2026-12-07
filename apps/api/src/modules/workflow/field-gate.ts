import type { ObservationStatus, Severity, StepStatus } from '@prisma/client';
import { blockingObservations } from '../quality/quality-rules';

/**
 * Verrou métier « Préalables terrain avant montage technique » :
 * le montage d'un dossier technique ne peut pas démarrer uniquement à partir des documents
 * administratifs ; la reconnaissance du site et le levé topographique (y compris l'analyse
 * des bornes manquantes) doivent être validés au préalable.
 */

export const FIELD_PREREQ_STEP_CODES = new Set(['RECONNAISSANCE', 'LEVE']);
export const ASSEMBLY_STEP_CODES = new Set(['TRAITEMENT', 'PLAN', 'MONTAGE']);

export interface FieldGateStep {
  id: string;
  code: string;
  name: string;
  status: StepStatus;
}

export interface FieldGateObservation {
  code: string;
  stepId: string | null;
  severity: Severity;
  status: ObservationStatus;
}

export interface FieldGateResult {
  allowed: boolean;
  incompleteSteps: { code: string; name: string; status: StepStatus }[];
  blockingObservationCodes: string[];
  message: string | null;
}

export function evaluateFieldPrerequisite(
  targetStepCode: string,
  steps: FieldGateStep[],
  observations: FieldGateObservation[],
  blockingThreshold: Severity = 'MAJEURE',
): FieldGateResult {
  if (!ASSEMBLY_STEP_CODES.has(targetStepCode)) {
    return { allowed: true, incompleteSteps: [], blockingObservationCodes: [], message: null };
  }
  const fieldSteps = steps.filter((s) => FIELD_PREREQ_STEP_CODES.has(s.code));
  if (fieldSteps.length === 0) {
    return { allowed: true, incompleteSteps: [], blockingObservationCodes: [], message: null };
  }
  const incompleteSteps = fieldSteps
    .filter((s) => s.status !== 'TERMINEE')
    .map((s) => ({ code: s.code, name: s.name, status: s.status }));

  const fieldStepIds = new Set(fieldSteps.map((s) => s.id));
  const openFieldObs = observations.filter(
    (o) => o.stepId && fieldStepIds.has(o.stepId) && (o.status === 'OUVERTE' || o.status === 'EN_CORRECTION'),
  );
  const blockers = blockingObservations(openFieldObs, blockingThreshold).map((o) => o.code);

  if (incompleteSteps.length === 0 && blockers.length === 0) {
    return { allowed: true, incompleteSteps: [], blockingObservationCodes: [], message: null };
  }

  const parts: string[] = [];
  if (incompleteSteps.length > 0) {
    parts.push(`étapes terrain non terminées (${incompleteSteps.map((s) => s.name).join(', ')})`);
  }
  if (blockers.length > 0) {
    parts.push(`observations terrain / bornes manquantes non résolues (${blockers.join(', ')})`);
  }

  return {
    allowed: false,
    incompleteSteps,
    blockingObservationCodes: blockers,
    message: `Le traitement et le montage technique ne peuvent pas démarrer avant la validation des préalables terrain : ${parts.join(' ; ')}.`,
  };
}
