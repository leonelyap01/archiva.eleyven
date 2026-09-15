import { applyDecision, applyTransition, AssignmentState, TransitionError } from './assignment-transitions';

const now = new Date('2026-09-15T10:00:00Z');
const base = (over: Partial<AssignmentState> = {}): AssignmentState => ({
  status: 'OUVERT',
  role: 'EXECUTANT',
  startedAt: null,
  returnedAt: null,
  correctedAt: null,
  correctionCycles: 0,
  ...over,
});
const fullStep = { requiresControl: true, requiresValidation: true };
const simpleStep = { requiresControl: false, requiresValidation: false };

describe('applyTransition — parcours nominal (CDC §9)', () => {
  it('RECEIVE horodate receivedAt et acknowledgedAt (US-001)', () => {
    const r = applyTransition(base(), 'RECEIVE', fullStep, undefined, now);
    expect(r.status).toBe('RECU');
    expect(r.data.receivedAt).toBe(now);
    expect(r.data.acknowledgedAt).toBe(now);
  });

  it('START fixe startedAt une seule fois et resumedAt après une pause', () => {
    const first = applyTransition(base({ status: 'RECU' }), 'START', fullStep, undefined, now);
    expect(first.status).toBe('EN_COURS');
    expect(first.data.startedAt).toBe(now);
    const later = new Date(now.getTime() + 1000);
    const resumed = applyTransition(base({ status: 'EN_ATTENTE', startedAt: now }), 'START', fullStep, undefined, later);
    expect(resumed.data.startedAt).toBeUndefined();
    expect(resumed.data.resumedAt).toBe(later);
  });

  it('WAIT / BLOCK exigent un motif', () => {
    expect(() => applyTransition(base({ status: 'EN_COURS' }), 'WAIT', fullStep, undefined, now)).toThrow(TransitionError);
    expect(applyTransition(base({ status: 'EN_COURS' }), 'WAIT', fullStep, 'Attente titre foncier', now).status).toBe('EN_ATTENTE');
    expect(applyTransition(base({ status: 'EN_COURS' }), 'BLOCK', fullStep, 'Accès terrain refusé', now).status).toBe('BLOQUE');
  });

  it('SUBMIT route vers le contrôle, la validation ou la fin selon l’étape', () => {
    expect(applyTransition(base({ status: 'EN_COURS' }), 'SUBMIT', fullStep, undefined, now).status).toBe('A_CONTROLER');
    expect(applyTransition(base({ status: 'EN_COURS' }), 'SUBMIT', { requiresControl: false, requiresValidation: true }, undefined, now).status).toBe('EN_VALIDATION');
    const done = applyTransition(base({ status: 'EN_COURS' }), 'SUBMIT', simpleStep, undefined, now);
    expect(done.status).toBe('TERMINE');
    expect(done.terminal).toBe(true);
    expect(done.data.completedAt).toBe(now);
  });

  it('une soumission après retour clôt un cycle de correction (CDC §12)', () => {
    const returned = new Date(now.getTime() - 60_000);
    const r = applyTransition(base({ status: 'EN_COURS', returnedAt: returned, correctionCycles: 1 }), 'SUBMIT', fullStep, undefined, now);
    expect(r.data.correctedAt).toBe(now);
    expect(r.data.correctionCycles).toBe(2);
  });

  it('refuse les transitions invalides et les actions hors rôle', () => {
    expect(() => applyTransition(base({ status: 'OUVERT' }), 'START', fullStep, undefined, now)).toThrow(/impossible/);
    expect(() => applyTransition(base({ status: 'TERMINE' }), 'RECEIVE', fullStep, undefined, now)).toThrow(/déjà/);
    expect(() => applyTransition(base({ status: 'RECU', role: 'CONTROLEUR' }), 'START', fullStep, undefined, now)).toThrow(/exécutant/);
  });

  it('CANCEL exige un motif et désactive l’affectation', () => {
    const r = applyTransition(base({ status: 'EN_COURS' }), 'CANCEL', fullStep, 'Dossier annulé', now);
    expect(r.status).toBe('ANNULE');
    expect(r.data.active).toBe(false);
  });
});

describe('applyDecision — contrôle et validation (RM-006, RM-014)', () => {
  it('contrôle conforme → validation si requise, sinon TERMINE', () => {
    const toValidation = applyDecision(base({ status: 'A_CONTROLER' }), 'CONTROLE', 'CONFORME', fullStep, undefined, now);
    expect(toValidation.status).toBe('EN_VALIDATION');
    expect(toValidation.data.controlledAt).toBe(now);
    const done = applyDecision(base({ status: 'A_CONTROLER' }), 'CONTROLE', 'CONFORME', { requiresControl: true, requiresValidation: false }, undefined, now);
    expect(done.status).toBe('TERMINE');
    expect(done.terminal).toBe(true);
  });

  it('non-conformité et rejet exigent un commentaire et renvoient en correction', () => {
    expect(() => applyDecision(base({ status: 'A_CONTROLER' }), 'CONTROLE', 'NON_CONFORME', fullStep, undefined, now)).toThrow(/commentaire/);
    const back = applyDecision(base({ status: 'A_CONTROLER' }), 'CONTROLE', 'NON_CONFORME', fullStep, 'Bornes manquantes', now);
    expect(back.status).toBe('A_CORRIGER');
    expect(back.data.returnedAt).toBe(now);
    const rejected = applyDecision(base({ status: 'EN_VALIDATION' }), 'VALIDATION', 'REJETE', fullStep, 'Plan non signé', now);
    expect(rejected.status).toBe('A_CORRIGER');
  });

  it('validation → VALIDE avec validatedAt, terminal', () => {
    const r = applyDecision(base({ status: 'EN_VALIDATION' }), 'VALIDATION', 'VALIDE', fullStep, undefined, now);
    expect(r.status).toBe('VALIDE');
    expect(r.data.validatedAt).toBe(now);
    expect(r.terminal).toBe(true);
  });

  it('refuse un résultat incohérent avec le type de décision ou le statut', () => {
    expect(() => applyDecision(base({ status: 'A_CONTROLER' }), 'CONTROLE', 'VALIDE', fullStep, undefined, now)).toThrow(/CONFORME/);
    expect(() => applyDecision(base({ status: 'EN_COURS' }), 'VALIDATION', 'VALIDE', fullStep, undefined, now)).toThrow(/impossible/);
  });
});
