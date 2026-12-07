import { evaluateFieldPrerequisite } from './field-gate';

describe('verrou préalable terrain avant montage technique', () => {
  const steps = [
    { id: 's1', code: 'DOCUMENTS', name: 'Documents & préparation', status: 'TERMINEE' as const },
    { id: 's2', code: 'RECONNAISSANCE', name: 'Reconnaissance du terrain', status: 'TERMINEE' as const },
    { id: 's3', code: 'LEVE', name: 'Levé topographique (bornes & limites)', status: 'ACTIVE' as const },
    { id: 's4', code: 'TRAITEMENT', name: 'Contrôle et traitement des données', status: 'A_VENIR' as const },
    { id: 's5', code: 'MONTAGE', name: 'Montage & validation du dossier technique', status: 'A_VENIR' as const },
  ];

  it('bloque le passage en traitement ou montage tant que la reconnaissance ou le levé ne sont pas terminés', () => {
    const res = evaluateFieldPrerequisite('MONTAGE', steps, []);
    expect(res.allowed).toBe(false);
    expect(res.incompleteSteps.map((s) => s.code)).toEqual(['LEVE']);
    expect(res.message).toContain('préalables terrain');
  });

  it('bloque tant qu’une observation critique/majeure terrain (ex. borne absente) reste ouverte', () => {
    const allFieldDone = steps.map((s) => (s.code === 'LEVE' ? { ...s, status: 'TERMINEE' as const } : s));
    const res = evaluateFieldPrerequisite('TRAITEMENT', allFieldDone, [
      { code: 'OBS-01', stepId: 's3', severity: 'CRITIQUE', status: 'OUVERTE' },
    ]);
    expect(res.allowed).toBe(false);
    expect(res.blockingObservationCodes).toEqual(['OBS-01']);
  });

  it('autorise le montage dès que reconnaissance et levé sont terminés sans observation bloquante', () => {
    const allFieldDone = steps.map((s) => (s.code === 'LEVE' ? { ...s, status: 'TERMINEE' as const } : s));
    const res = evaluateFieldPrerequisite('MONTAGE', allFieldDone, [
      { code: 'OBS-01', stepId: 's3', severity: 'CRITIQUE', status: 'VERIFIEE' },
      { code: 'OBS-02', stepId: 's2', severity: 'MINEURE', status: 'OUVERTE' },
    ]);
    expect(res.allowed).toBe(true);
    expect(res.message).toBeNull();
  });

  it('n’impacte pas les workflows sans étape reconnaissance/levé (autres métiers ou anciens dossiers)', () => {
    const legacy = [
      { id: 'a', code: 'PREPARATION', name: 'Préparation', status: 'TERMINEE' as const },
      { id: 'b', code: 'BUREAU', name: 'Calculs & plans', status: 'ACTIVE' as const },
    ];
    expect(evaluateFieldPrerequisite('MONTAGE', legacy, []).allowed).toBe(true);
    expect(evaluateFieldPrerequisite('DOCUMENTS', steps, []).allowed).toBe(true);
  });
});
