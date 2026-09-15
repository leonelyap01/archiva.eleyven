import { AssignmentStatus, EscalationTrigger } from '@prisma/client';

/**
 * Détection des dépassements de seuil sur une affectation active (CDC §10, §11, §17).
 * Fonction pure partagée par la Control Tower (indicateurs) et le job d'escalade.
 */
export interface Thresholds {
  inactivityHours: number;
  slaRiskPercent: number;
  blockedHours: number;
  waitingHours: number;
  controlDelayHours: number;
  correctionDelayHours: number;
  validationDelayHours: number;
  receiveHours: number;
  maxCorrectionCycles: number;
}

export interface MonitoredAssignment {
  status: AssignmentStatus;
  createdAt: Date;
  dueAt: Date | null;
  lastActivityAt: Date;
  submittedAt: Date | null;
  controlledAt: Date | null;
  returnedAt: Date | null;
  correctionCycles: number;
  stepActivatedAt: Date | null;
}

const HOUR = 3_600_000;
const hoursSince = (d: Date, now: Date) => (now.getTime() - d.getTime()) / HOUR;

export function detectTriggers(a: MonitoredAssignment, t: Thresholds, now: Date): EscalationTrigger[] {
  const out: EscalationTrigger[] = [];
  if (a.status === 'OUVERT' && hoursSince(a.createdAt, now) > t.receiveHours) out.push('NOT_RECEIVED');

  if (a.dueAt) {
    if (now > a.dueAt) out.push('SLA_OVERDUE');
    else {
      const start = a.stepActivatedAt ?? a.createdAt;
      const total = a.dueAt.getTime() - start.getTime();
      if (total > 0 && ((now.getTime() - start.getTime()) / total) * 100 >= t.slaRiskPercent) out.push('SLA_NEAR');
    }
  }

  if (['RECU', 'EN_COURS'].includes(a.status) && hoursSince(a.lastActivityAt, now) > t.inactivityHours) out.push('INACTIVE');
  if (a.status === 'BLOQUE' && hoursSince(a.lastActivityAt, now) > t.blockedHours) out.push('BLOCKED');
  if (a.status === 'EN_ATTENTE' && hoursSince(a.lastActivityAt, now) > t.waitingHours) out.push('WAITING_LONG');
  if (a.status === 'A_CONTROLER' && a.submittedAt && hoursSince(a.submittedAt, now) > t.controlDelayHours) out.push('CONTROL_LATE');
  if (a.status === 'A_CORRIGER' && a.returnedAt && hoursSince(a.returnedAt, now) > t.correctionDelayHours) out.push('CORRECTION_LATE');
  if (a.status === 'EN_VALIDATION' && hoursSince(a.controlledAt ?? a.submittedAt ?? a.lastActivityAt, now) > t.validationDelayHours) out.push('VALIDATION_LATE');
  if (t.maxCorrectionCycles > 0 && a.correctionCycles >= t.maxCorrectionCycles) out.push('REPEATED_CORRECTIONS');
  return out;
}

/** Libellés métier des déclencheurs. */
export const TRIGGER_LABELS: Record<EscalationTrigger, string> = {
  NOT_RECEIVED: 'Affectation non prise en charge',
  SLA_NEAR: 'SLA proche',
  SLA_OVERDUE: 'SLA dépassé',
  INACTIVE: 'Sans activité',
  BLOCKED: 'Blocage prolongé',
  WAITING_LONG: 'Attente longue',
  CONTROL_LATE: 'Contrôle en retard',
  CORRECTION_LATE: 'Correction en retard',
  VALIDATION_LATE: 'Validation en retard',
  REPEATED_CORRECTIONS: 'Corrections répétées',
};

/** Correspondance déclencheur → indicateur de la Control Tower (clé JSON exposée au web). */
export const TRIGGER_TO_FLAG: Record<EscalationTrigger, string> = {
  NOT_RECEIVED: 'notReceived',
  SLA_NEAR: 'atRisk',
  SLA_OVERDUE: 'overdue',
  INACTIVE: 'inactive',
  BLOCKED: 'blocked',
  WAITING_LONG: 'waitingLong',
  CONTROL_LATE: 'controlLate',
  CORRECTION_LATE: 'correctionLate',
  VALIDATION_LATE: 'validationLate',
  REPEATED_CORRECTIONS: 'repeatedCorrections',
};
