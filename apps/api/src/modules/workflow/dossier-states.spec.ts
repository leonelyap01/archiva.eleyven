import { actionTarget, ALL_STATES, canReopen, canTransition, cancelPath, circuitPath, coarseStatus, nextStates, parseReasonList, ProjectionSnapshot, projectState, stateDurations, STATES } from './dossier-states';

const step = (position: number, status: 'A_VENIR' | 'ACTIVE' | 'TERMINEE', flags: { control?: boolean; validation?: boolean; code?: string } = {}) => ({
  position,
  code: flags.code ?? `S${position}`,
  status,
  requiresControl: !!flags.control,
  requiresValidation: !!flags.validation,
});
const snap = (over: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot => ({ status: 'EN_COURS', steps: [], executants: [], anyStarted: false, reopened: false, ...over });
const ex = (status: ProjectionSnapshot['executants'][number]['status'], returnedAt: Date | null = null, correctedAt: Date | null = null) => ({ status, returnedAt, correctedAt });

describe('états du dossier — CDC v2.2 §6.2', () => {
  it('numérote les 25 états de E01 à E25', () => {
    expect(ALL_STATES).toHaveLength(25);
    expect(ALL_STATES.map((s) => STATES[s].code).sort()).toEqual(Array.from({ length: 25 }, (_, i) => `E${String(i + 1).padStart(2, '0')}`));
  });

  it('applique le tableau des transitions (EF-WF-01)', () => {
    expect(canTransition('CREE', 'RECU')).toBe(true);
    expect(canTransition('CREE', 'EN_TRAITEMENT')).toBe(false);
    expect(canTransition('CONTROLE_QUALITE', 'VALIDE')).toBe(true);
    expect(canTransition('CORRECTION_DEMANDEE', 'CONTROLE_QUALITE')).toBe(false);
    expect(canTransition('LIVRE', 'ARCHIVE')).toBe(false); // EF-WF-07 : Clos est obligatoire avant l'archivage
    expect(canTransition('CLOS', 'ARCHIVE')).toBe(true);
    expect(canTransition('ARCHIVE', 'EN_TRAITEMENT')).toBe(false);
  });

  it('ouvre l’attente d’un tiers et le litige à tous les états actifs E05–E14 (EF-WF-08)', () => {
    for (const s of ['AFFECTE', 'EN_TRAITEMENT', 'CONTROLE_QUALITE', 'ATTENTE_SIGNATURE', 'PRET_A_LIVRER'] as const) {
      expect(nextStates(s)).toEqual(expect.arrayContaining(['ATTENTE_TIERS', 'LITIGE']));
    }
    expect(nextStates('CREE')).not.toContain('LITIGE');
    expect(nextStates('LIVRE')).not.toContain('ATTENTE_TIERS');
  });

  it('trouve les chemins du circuit sans simuler de décision humaine', () => {
    expect(circuitPath('CREE', 'AFFECTE')).toEqual(['RECU', 'EN_AFFECTATION', 'AFFECTE']);
    expect(circuitPath('CONTROLE_QUALITE', 'ATTENTE_SIGNATURE')).toEqual(['VALIDE', 'ATTENTE_SIGNATURE']);
    expect(circuitPath('CORRECTION_DEMANDEE', 'CONTROLE_QUALITE')).toEqual(['CORRIGE', 'CONTROLE_QUALITE']);
    expect(circuitPath('CORRECTION_DEMANDEE', 'ATTENTE_SIGNATURE')).toEqual(['CORRIGE', 'ATTENTE_SIGNATURE']);
    expect(circuitPath('ATTENTE_SIGNATURE', 'LIVRE')).toEqual(['SIGNE', 'PRET_A_LIVRER', 'LIVRE']);
    // Pas de contrôle qualité fictif : de « en traitement » à « livré », aucun chemin du tableau.
    expect(circuitPath('EN_TRAITEMENT', 'LIVRE')).toBeNull();
  });

  it('annule directement ou par une suspension préalable', () => {
    expect(cancelPath('CREE')).toEqual(['ANNULE']);
    expect(cancelPath('EN_TRAITEMENT')).toEqual(['SUSPENDU', 'ANNULE']);
    expect(cancelPath('LITIGE')).toEqual(['ANNULE']);
    expect(cancelPath('LIVRE')).toBeNull();
    expect(canReopen('ARCHIVE')).toBe(true);
    expect(canReopen('LIVRE')).toBe(false);
  });

  it('déduit les actions possibles de l’état courant', () => {
    expect(actionTarget('RECEIVE', { state: 'CREE', resumeState: null })).toBe('RECU');
    expect(actionTarget('HOLD', { state: 'EN_TRAITEMENT', resumeState: null })).toBe('EN_ATTENTE');
    expect(actionTarget('RESUME', { state: 'SUSPENDU', resumeState: 'EN_TRAITEMENT' })).toBe('EN_TRAITEMENT');
    expect(actionTarget('RESUME', { state: 'EN_ATTENTE', resumeState: null })).toBeNull(); // attente déclarée par l'exécutant
    expect(actionTarget('CLOSE', { state: 'LIVRE', resumeState: null })).toBe('CLOS');
    expect(actionTarget('CLOSE', { state: 'EN_TRAITEMENT', resumeState: null })).toBeNull();
    expect(actionTarget('ARCHIVE', { state: 'CLOS', resumeState: null })).toBe('ARCHIVE');
    expect(actionTarget('REJECT', { state: 'ATTENTE_SIGNATURE', resumeState: null })).toBe('REJETE');
  });

  it('conserve un statut synthétique cohérent', () => {
    expect(coarseStatus('EN_AFFECTATION', null, 'EN_QUALIFICATION')).toBe('EN_QUALIFICATION');
    expect(coarseStatus('ATTENTE_SIGNATURE', null, 'EN_COURS')).toBe('EN_COURS');
    expect(coarseStatus('SUSPENDU', 'CREE', 'EN_QUALIFICATION')).toBe('EN_QUALIFICATION');
    expect(coarseStatus('LITIGE', 'ACCOMPAGNEMENT', 'TERMINE')).toBe('TERMINE');
    expect(coarseStatus('CLOS', null, 'ANNULE')).toBe('ANNULE');
    expect(coarseStatus('CLOS', null, 'TERMINE')).toBe('TERMINE');
    expect(coarseStatus('REJETE', null, 'EN_COURS')).toBe('ANNULE');
  });

  it('lit la liste paramétrée des motifs', () => {
    expect(parseReasonList('Pièce manquante ; Attente administration;;')).toEqual(['Pièce manquante', 'Attente administration']);
    expect(parseReasonList(['A', ' B '])).toEqual(['A', 'B']);
  });
});

describe('projection du circuit', () => {
  const standard = (active: number) => [
    step(1, active > 1 ? 'TERMINEE' : active === 1 ? 'ACTIVE' : 'A_VENIR'),
    step(2, active > 2 ? 'TERMINEE' : active === 2 ? 'ACTIVE' : 'A_VENIR'),
    step(3, active > 3 ? 'TERMINEE' : active === 3 ? 'ACTIVE' : 'A_VENIR', { control: true }),
    step(4, active > 4 ? 'TERMINEE' : active === 4 ? 'ACTIVE' : 'A_VENIR', { validation: true }),
    step(5, active === 5 ? 'ACTIVE' : 'A_VENIR', { code: 'LIVRAISON' }),
  ];

  it('laisse la qualification et l’annulation aux actions explicites', () => {
    expect(projectState(snap({ status: 'EN_QUALIFICATION' }))).toBeNull();
    expect(projectState(snap({ status: 'ANNULE' }))).toBeNull();
    expect(projectState(snap({ status: 'TERMINE' }))).toBe('LIVRE');
  });

  it('suit le circuit standard pas à pas', () => {
    expect(projectState(snap({ steps: standard(1) }))).toBe('AFFECTE');
    expect(projectState(snap({ steps: standard(1), executants: [ex('RECU')] }))).toBe('AFFECTE');
    expect(projectState(snap({ steps: standard(1), executants: [ex('EN_COURS')], anyStarted: true }))).toBe('EN_TRAITEMENT');
    expect(projectState(snap({ steps: standard(1), executants: [ex('EN_ATTENTE')], anyStarted: true }))).toBe('EN_ATTENTE');
    expect(projectState(snap({ steps: standard(2), anyStarted: true }))).toBe('EN_TRAITEMENT');
    expect(projectState(snap({ steps: standard(3), executants: [ex('A_CONTROLER')], anyStarted: true }))).toBe('CONTROLE_QUALITE');
    const returned = new Date('2026-12-01T10:00:00Z');
    expect(projectState(snap({ steps: standard(3), executants: [ex('A_CORRIGER', returned)], anyStarted: true }))).toBe('CORRECTION_DEMANDEE');
    expect(projectState(snap({ steps: standard(3), executants: [ex('EN_COURS', returned)], anyStarted: true }))).toBe('CORRECTION_DEMANDEE');
    expect(projectState(snap({ steps: standard(4), anyStarted: true }))).toBe('ATTENTE_SIGNATURE');
    expect(projectState(snap({ steps: standard(4), executants: [ex('EN_COURS')], anyStarted: true }))).toBe('ATTENTE_SIGNATURE');
    expect(projectState(snap({ steps: standard(5), anyStarted: true }))).toBe('PRET_A_LIVRER');
  });

  it('suit le circuit simple (contrôle puis signature dans la même étape)', () => {
    const simple = [step(1, 'ACTIVE', { control: true, validation: true }), step(2, 'A_VENIR', { code: 'LIVRAISON' })];
    expect(projectState(snap({ steps: simple, executants: [ex('A_CONTROLER')], anyStarted: true }))).toBe('CONTROLE_QUALITE');
    expect(projectState(snap({ steps: simple, executants: [ex('EN_VALIDATION')], anyStarted: true }))).toBe('ATTENTE_SIGNATURE');
  });

  it('reprend en traitement après une réouverture', () => {
    expect(projectState(snap({ steps: [step(1, 'ACTIVE')], reopened: true }))).toBe('EN_TRAITEMENT');
  });
});

describe('décompte du temps hors cabinet (CDC v2.2 EF-SY-15, EF-WF-08)', () => {
  it('exclut l’attente d’un tiers et le litige du délai interne', () => {
    const h = (toState: Parameters<typeof stateDurations>[0][number]['toState'], iso: string) => ({ toState, occurredAt: new Date(iso) });
    const d = stateDurations([
      h('CREE', '2026-12-01T00:00:00Z'),
      h('EN_TRAITEMENT', '2026-12-02T00:00:00Z'),
      h('ATTENTE_TIERS', '2026-12-04T00:00:00Z'),
      h('EN_TRAITEMENT', '2026-12-14T00:00:00Z'),
      h('LITIGE', '2026-12-15T00:00:00Z'),
      h('EN_TRAITEMENT', '2026-12-17T00:00:00Z'),
      h('LIVRE', '2026-12-18T00:00:00Z'),
    ], new Date('2026-12-20T00:00:00Z'));
    const day = 86_400_000;
    expect(d).toEqual({ internalMs: 5 * day, thirdPartyMs: 10 * day, disputeMs: 2 * day, suspendedMs: 0 });
  });
});