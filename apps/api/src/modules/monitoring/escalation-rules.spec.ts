import { EscalationContext, maxLevel, resolveTargets } from './escalation-rules';
import { detectTriggers, Thresholds } from './flags';

const ctx: EscalationContext = {
  assigneeId: 'agent',
  stepResponsibleId: 'chef',
  dossierOwnerId: 'owner',
  managerChain: ['n1', 'n2', 'n3'],
  controllerIds: ['ctrl'],
  controllerManagerIds: ['ctrl-n1'],
  validatorIds: [],
  validatorManagerIds: [],
};

describe('resolveTargets — matrice §17', () => {
  it('SLA dépassé : niveau 1 = affectataire + N+1, puis N+2, puis N+3', () => {
    expect(resolveTargets('SLA_OVERDUE', 1, ctx).sort()).toEqual(['agent', 'n1']);
    expect(resolveTargets('SLA_OVERDUE', 2, ctx)).toEqual(['n2']);
    expect(resolveTargets('SLA_OVERDUE', 3, ctx)).toEqual(['n3']);
    expect(maxLevel('SLA_OVERDUE')).toBe(3);
  });

  it('remonte au dernier supérieur disponible en haut de hiérarchie', () => {
    const short = { ...ctx, managerChain: ['n1'] };
    expect(resolveTargets('SLA_NEAR', 3, short)).toEqual(['n1']);
  });

  it('contrôle en retard : contrôleurs désignés, à défaut le responsable d’étape', () => {
    expect(resolveTargets('CONTROL_LATE', 1, ctx).sort()).toEqual(['chef', 'ctrl']);
    expect(resolveTargets('CONTROL_LATE', 2, ctx)).toEqual(['ctrl-n1']);
    expect(resolveTargets('VALIDATION_LATE', 1, ctx)).toEqual(['chef']);
  });

  it('un niveau vide hérite du niveau précédent', () => {
    const noManagers = { ...ctx, managerChain: [], controllerManagerIds: [] };
    expect(resolveTargets('CONTROL_LATE', 2, noManagers).sort()).toEqual(['chef', 'ctrl']);
  });
});

describe('detectTriggers — seuils §10', () => {
  const t: Thresholds = { inactivityHours: 48, slaRiskPercent: 80, blockedHours: 24, waitingHours: 72, controlDelayHours: 24, correctionDelayHours: 48, validationDelayHours: 48, receiveHours: 8, maxCorrectionCycles: 2 };
  const now = new Date('2026-09-15T12:00:00Z');
  const h = (n: number) => new Date(now.getTime() - n * 3_600_000);
  const base = { status: 'EN_COURS' as const, createdAt: h(10), dueAt: null, lastActivityAt: h(1), submittedAt: null, controlledAt: null, returnedAt: null, correctionCycles: 0, stepActivatedAt: h(10) };

  it('détecte non-réception, SLA proche / dépassé, inactivité', () => {
    expect(detectTriggers({ ...base, status: 'OUVERT', createdAt: h(9) }, t, now)).toEqual(['NOT_RECEIVED']);
    expect(detectTriggers({ ...base, status: 'OUVERT', createdAt: h(2) }, t, now)).toEqual([]);
    expect(detectTriggers({ ...base, dueAt: new Date(now.getTime() + 3_600_000), stepActivatedAt: h(9) }, t, now)).toEqual(['SLA_NEAR']);
    expect(detectTriggers({ ...base, dueAt: h(1) }, t, now)).toEqual(['SLA_OVERDUE']);
    expect(detectTriggers({ ...base, lastActivityAt: h(49) }, t, now)).toEqual(['INACTIVE']);
  });

  it('blocage, attente, contrôle / correction / validation en retard, corrections répétées', () => {
    expect(detectTriggers({ ...base, status: 'BLOQUE', lastActivityAt: h(25) }, t, now)).toEqual(['BLOCKED']);
    expect(detectTriggers({ ...base, status: 'EN_ATTENTE', lastActivityAt: h(73) }, t, now)).toEqual(['WAITING_LONG']);
    expect(detectTriggers({ ...base, status: 'A_CONTROLER', submittedAt: h(25) }, t, now)).toEqual(['CONTROL_LATE']);
    expect(detectTriggers({ ...base, status: 'A_CORRIGER', returnedAt: h(49) }, t, now)).toEqual(['CORRECTION_LATE']);
    expect(detectTriggers({ ...base, status: 'EN_VALIDATION', controlledAt: h(49) }, t, now)).toEqual(['VALIDATION_LATE']);
    expect(detectTriggers({ ...base, correctionCycles: 2 }, t, now)).toEqual(['REPEATED_CORRECTIONS']);
  });
});
