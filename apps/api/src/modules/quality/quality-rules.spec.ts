import { blockingObservations, deriveControlResult, evaluateClosure, severityAtLeast, unverifiedMandatoryItems } from './quality-rules';

describe('règles de contrôle qualité (CDC §12)', () => {
  const item = (result: 'NON_VERIFIE' | 'CONFORME' | 'NON_CONFORME' | 'NON_APPLICABLE', mandatory = true, severity: 'MINEURE' | 'MAJEURE' | 'CRITIQUE' = 'MAJEURE') => ({ label: 'x', mandatory, severity, result });
  const obs = (code: string, severity: 'MINEURE' | 'MAJEURE' | 'CRITIQUE', status: 'OUVERTE' | 'EN_CORRECTION' | 'CORRIGEE' | 'VERIFIEE' | 'CLOTUREE') => ({ code, severity, status });

  it('ordonne les gravités', () => {
    expect(severityAtLeast('CRITIQUE', 'MAJEURE')).toBe(true);
    expect(severityAtLeast('MINEURE', 'MAJEURE')).toBe(false);
  });

  it('liste les critères obligatoires non vérifiés', () => {
    expect(unverifiedMandatoryItems([item('NON_VERIFIE'), item('NON_VERIFIE', false), item('CONFORME')])).toHaveLength(1);
  });

  it('résultat conforme si tous les critères passent et aucune observation bloquante', () => {
    expect(deriveControlResult([item('CONFORME'), item('NON_APPLICABLE')], [obs('NC-1', 'MINEURE', 'OUVERTE'), obs('NC-2', 'CRITIQUE', 'VERIFIEE')], 'MAJEURE')).toBe('CONFORME');
  });

  it('non conforme sur critère obligatoire, critère bloquant ou observation bloquante non vérifiée', () => {
    expect(deriveControlResult([item('NON_CONFORME')], [], 'MAJEURE')).toBe('NON_CONFORME');
    expect(deriveControlResult([item('NON_CONFORME', false, 'CRITIQUE')], [], 'MAJEURE')).toBe('NON_CONFORME');
    expect(deriveControlResult([item('NON_CONFORME', false, 'MINEURE')], [], 'MAJEURE')).toBe('CONFORME');
    expect(deriveControlResult([item('CONFORME')], [obs('NC-1', 'MAJEURE', 'CORRIGEE')], 'MAJEURE')).toBe('NON_CONFORME');
  });

  it('observations bloquant la re-soumission (RM-007)', () => {
    const list = [obs('A', 'CRITIQUE', 'OUVERTE'), obs('B', 'MINEURE', 'OUVERTE'), obs('C', 'MAJEURE', 'CORRIGEE'), obs('D', 'MAJEURE', 'EN_CORRECTION')];
    expect(blockingObservations(list, 'MAJEURE').map((o) => o.code)).toEqual(['A', 'D']);
    expect(blockingObservations(list, 'CRITIQUE').map((o) => o.code)).toEqual(['A']);
  });

  it('prérequis de clôture (RM-012) : documents exigés et observations non closes', () => {
    const rules = { requireDocuments: true, blockOnOpenObservations: true, blockingSeverity: 'MAJEURE' as const };
    const r = evaluateClosure([{ code: 'PV', name: 'PV' }, { code: 'PLAN', name: 'Plan' }], ['PLAN'], [obs('NC-1', 'MAJEURE', 'CORRIGEE'), obs('NC-2', 'MINEURE', 'OUVERTE')], rules);
    expect(r.ready).toBe(false);
    expect(r.missingDocuments.map((d) => d.code)).toEqual(['PV']);
    expect(r.blockingObservations.map((o) => o.code)).toEqual(['NC-1']);
    expect(evaluateClosure([{ code: 'PV', name: 'PV' }], ['PV'], [obs('NC-1', 'MAJEURE', 'VERIFIEE')], rules).ready).toBe(true);
    expect(evaluateClosure([{ code: 'PV', name: 'PV' }], [], [], { ...rules, requireDocuments: false }).ready).toBe(true);
  });
});
