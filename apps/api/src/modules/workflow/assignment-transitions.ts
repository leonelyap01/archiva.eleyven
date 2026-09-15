import { AssignmentRole, AssignmentStatus, DecisionResult, DecisionType } from '@prisma/client';

/**
 * Machine à états des affectations (CDC §9, §11, §12) — fonctions pures, testées unitairement.
 * Le service applique le résultat en base, écrit STATUS_HISTORY et l'Event Log.
 */
export type TransitionAction = 'RECEIVE' | 'START' | 'WAIT' | 'BLOCK' | 'SUBMIT' | 'CANCEL';

export interface StepFlags {
  requiresControl: boolean;
  requiresValidation: boolean;
}

export interface AssignmentState {
  status: AssignmentStatus;
  role: AssignmentRole;
  startedAt: Date | null;
  returnedAt: Date | null;
  correctedAt: Date | null;
  correctionCycles: number;
}

export interface TransitionResult {
  status: AssignmentStatus;
  /** Champs à persister (horodatages serveur, compteurs). */
  data: Record<string, Date | number | boolean>;
  /** Le passage en TERMINE doit déclencher l'évaluation de clôture de l'étape. */
  terminal: boolean;
}

export class TransitionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const TERMINAL_STATUSES: AssignmentStatus[] = ['TERMINE', 'ANNULE'];
export const REASON_REQUIRED: TransitionAction[] = ['WAIT', 'BLOCK', 'CANCEL'];

const EXECUTANT_ONLY: TransitionAction[] = ['START', 'WAIT', 'BLOCK', 'SUBMIT'];

function assertFrom(a: AssignmentState, action: TransitionAction, allowed: AssignmentStatus[]): void {
  if (!allowed.includes(a.status)) {
    throw new TransitionError('INVALID_TRANSITION', `Action ${action} impossible depuis le statut ${a.status}`);
  }
}

/** Statut atteint après soumission ou contrôle conforme, selon les exigences de l'étape. */
function afterWork(step: StepFlags, controlDone: boolean): AssignmentStatus {
  if (step.requiresControl && !controlDone) return 'A_CONTROLER';
  if (step.requiresValidation) return 'EN_VALIDATION';
  return 'TERMINE';
}

export function applyTransition(a: AssignmentState, action: TransitionAction, step: StepFlags, reason: string | undefined, now: Date): TransitionResult {
  if (TERMINAL_STATUSES.includes(a.status)) throw new TransitionError('ALREADY_CLOSED', `Affectation déjà ${a.status}`);
  if (REASON_REQUIRED.includes(action) && !reason?.trim()) throw new TransitionError('REASON_REQUIRED', `Un motif est obligatoire pour ${action}`);
  if (EXECUTANT_ONLY.includes(action) && a.role !== 'EXECUTANT') {
    throw new TransitionError('ROLE_MISMATCH', `Seul l'exécutant peut effectuer ${action}`);
  }
  const data: TransitionResult['data'] = { lastActivityAt: now };

  switch (action) {
    case 'RECEIVE':
      assertFrom(a, action, ['OUVERT']);
      return { status: 'RECU', data: { ...data, receivedAt: now, acknowledgedAt: now }, terminal: false };

    case 'START': {
      assertFrom(a, action, ['RECU', 'EN_ATTENTE', 'BLOQUE', 'A_CORRIGER']);
      if (!a.startedAt) data.startedAt = now;
      if (a.status === 'EN_ATTENTE' || a.status === 'BLOQUE') data.resumedAt = now;
      return { status: 'EN_COURS', data, terminal: false };
    }

    case 'WAIT':
      assertFrom(a, action, ['EN_COURS']);
      return { status: 'EN_ATTENTE', data: { ...data, pausedAt: now }, terminal: false };

    case 'BLOCK':
      assertFrom(a, action, ['RECU', 'EN_COURS', 'EN_ATTENTE']);
      return { status: 'BLOQUE', data, terminal: false };

    case 'SUBMIT': {
      assertFrom(a, action, ['EN_COURS']);
      data.submittedAt = now;
      // Une soumission qui suit un retour en correction clôt un cycle de correction (CDC §12).
      if (a.returnedAt && (!a.correctedAt || a.correctedAt < a.returnedAt)) {
        data.correctedAt = now;
        data.correctionCycles = a.correctionCycles + 1;
      }
      const status = afterWork(step, false);
      if (status === 'TERMINE') data.completedAt = now;
      return { status, data, terminal: status === 'TERMINE' };
    }

    case 'CANCEL':
      return { status: 'ANNULE', data: { ...data, endedAt: now, active: false }, terminal: false };
  }
}

export function applyDecision(a: AssignmentState, type: DecisionType, result: DecisionResult, step: StepFlags, comment: string | undefined, now: Date): TransitionResult {
  if (a.role !== 'EXECUTANT') throw new TransitionError('ROLE_MISMATCH', "Les décisions portent sur l'affectation de l'exécutant");
  const negative = result === 'NON_CONFORME' || result === 'REJETE';
  if (negative && !comment?.trim()) throw new TransitionError('COMMENT_REQUIRED', 'Un commentaire est obligatoire en cas de non-conformité ou de rejet');
  const data: TransitionResult['data'] = { lastActivityAt: now };

  if (type === 'CONTROLE') {
    if (a.status !== 'A_CONTROLER') throw new TransitionError('INVALID_TRANSITION', `Contrôle impossible depuis le statut ${a.status}`);
    if (!['CONFORME', 'NON_CONFORME'].includes(result)) throw new TransitionError('INVALID_RESULT', 'Résultat de contrôle attendu : CONFORME ou NON_CONFORME');
    data.controlledAt = now;
    if (negative) return { status: 'A_CORRIGER', data: { ...data, returnedAt: now }, terminal: false };
    const status = afterWork(step, true);
    if (status === 'TERMINE') data.completedAt = now;
    return { status, data, terminal: status === 'TERMINE' };
  }

  if (a.status !== 'EN_VALIDATION') throw new TransitionError('INVALID_TRANSITION', `Validation impossible depuis le statut ${a.status}`);
  if (!['VALIDE', 'REJETE'].includes(result)) throw new TransitionError('INVALID_RESULT', 'Résultat de validation attendu : VALIDE ou REJETE');
  if (negative) return { status: 'A_CORRIGER', data: { ...data, returnedAt: now }, terminal: false };
  return { status: 'VALIDE', data: { ...data, validatedAt: now }, terminal: true };
}
