import { average, bucketKey, bucketKeys, computeIndicators, defaultGranularity, delta, Facts, rate, resolvePeriod, splitFacts } from './reporting-rules';

const d = (s: string) => new Date(s);
const empty = (): Facts => ({ dossiers: [], steps: [], tasks: [], idle: [], controls: [], time: [], revenue: [] });
const dossier = (id: string, over: Partial<Facts['dossiers'][number]> = {}): Facts['dossiers'][number] => ({
  dossierId: id,
  createdInPeriod: true,
  closedInPeriod: false,
  open: true,
  leadDays: null,
  blockedInPeriod: false,
  cost: null,
  billed: null,
  ...over,
});

describe('reporting-rules — périodes et séries', () => {
  it('prend les 12 derniers mois par défaut et une période précédente de même durée', () => {
    const p = resolvePeriod(undefined, undefined, d('2026-09-16T10:00:00Z'));
    expect(p.from.toISOString()).toBe('2025-09-16T00:00:00.000Z');
    expect(p.to.toISOString()).toBe('2026-09-16T10:00:00.000Z');
    expect(p.previous.to.getTime()).toBe(p.from.getTime() - 1);
    expect(p.to.getTime() - p.from.getTime()).toBe(p.previous.to.getTime() - p.previous.from.getTime());
  });

  it('refuse une période inversée ou de plus de 5 ans', () => {
    expect(() => resolvePeriod(d('2026-02-01'), d('2026-01-01'))).toThrow('PERIOD_INVERTED');
    expect(() => resolvePeriod(d('2019-01-01'), d('2026-01-01'))).toThrow('PERIOD_TOO_LONG');
  });

  it('regroupe par mois ou par semaine ISO (lundi)', () => {
    expect(bucketKey(d('2026-09-16T23:59:00Z'), 'month')).toBe('2026-09');
    expect(bucketKey(d('2026-09-16T10:00:00Z'), 'week')).toBe('2026-09-14');
    expect(bucketKey(d('2026-09-13T10:00:00Z'), 'week')).toBe('2026-09-07');
  });

  it('produit une série continue, mois sans activité compris', () => {
    expect(bucketKeys(d('2025-11-20'), d('2026-02-03'), 'month')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(bucketKeys(d('2026-09-02'), d('2026-09-16'), 'week')).toEqual(['2026-08-31', '2026-09-07', '2026-09-14']);
    expect(defaultGranularity(d('2026-08-01'), d('2026-09-16'))).toBe('week');
    expect(defaultGranularity(d('2025-09-16'), d('2026-09-16'))).toBe('month');
  });

  it('calcule taux, moyennes et évolutions en gérant l’absence de données', () => {
    expect(rate(2, 3)).toBe(66.7);
    expect(rate(1, 0)).toBeNull();
    expect(average([])).toBeNull();
    expect(average([1, 2, 2], 2)).toBe(1.67);
    expect(delta(120, 100)).toBe(20);
    expect(delta(5, 0)).toBeNull();
    expect(delta(null, 3)).toBeNull();
  });
});

describe('reporting-rules — indicateurs du §18', () => {
  const facts = (): Facts => ({
    dossiers: [
      dossier('A', { closedInPeriod: true, open: false, leadDays: 10, cost: 600, billed: 1000 }),
      dossier('B', { closedInPeriod: true, open: false, leadDays: 20, cost: 900, billed: 800, createdInPeriod: false }),
      dossier('C', { blockedInPeriod: true }),
      dossier('D'),
    ],
    steps: [
      { dossierId: 'A', userId: 'u1', onTime: true },
      { dossierId: 'A', userId: 'u1', onTime: true },
      { dossierId: 'B', userId: 'u2', onTime: false },
    ],
    tasks: [
      { dossierId: 'A', userId: 'u1', cycles: 0, controlled: true },
      { dossierId: 'B', userId: 'u2', cycles: 2, controlled: true },
      { dossierId: 'B', userId: 'u2', cycles: 1, controlled: true },
      // Étape sans contrôle : ne pèse pas sur la moyenne des cycles.
      { dossierId: 'A', userId: 'u1', cycles: 0, controlled: false },
    ],
    idle: [
      { dossierId: 'C', userId: 'u1', idleHours: 10, inactive: false },
      { dossierId: 'D', userId: 'u3', idleHours: 70, inactive: true },
    ],
    controls: [
      { dossierId: 'A', controllerId: 'k1', executorId: 'u1', nonConforming: false },
      { dossierId: 'B', controllerId: 'k1', executorId: 'u2', nonConforming: true },
      { dossierId: 'B', controllerId: 'k2', executorId: 'u2', nonConforming: true },
      { dossierId: 'B', controllerId: 'k2', executorId: 'u2', nonConforming: false },
    ],
    time: [
      { dossierId: 'A', userId: 'u1', hours: 7.5 },
      { dossierId: 'C', userId: 'u4', hours: 2 },
    ],
    revenue: [
      { dossierId: 'A', amount: 1000 },
      { dossierId: 'B', amount: 300 },
    ],
  });

  it('agrège volumes, délais, SLA, corrections, productivité, blocages et rentabilité', () => {
    const k = computeIndicators(facts(), true);
    expect(k).toMatchObject({
      dossiersActive: 4,
      dossiersCreated: 3,
      dossiersClosed: 2,
      backlog: 2,
      averageLeadDays: 15,
      stepsClosed: 3,
      slaRate: 66.7,
      openTasks: 2,
      averageIdleHours: 40,
      inactiveTasks: 1,
      controls: 4,
      correctionRate: 50,
      tasksCompleted: 4,
      averageCorrectionCycles: 1,
      hoursLogged: 9.5,
      contributors: 3,
      tasksPerContributor: 1.3,
      blockedDossiers: 1,
      blockedRate: 25,
      averageCost: 750,
      averageMargin: 150,
      marginRate: 16.7,
      revenue: 1300,
    });
  });

  it('masque les montants sans accès au reporting financier', () => {
    const k = computeIndicators(facts(), false);
    expect([k.averageCost, k.averageMargin, k.marginRate, k.revenue]).toEqual([null, null, null, null]);
    expect(k.slaRate).toBe(66.7);
  });

  it('renvoie des indicateurs vides (null) sans activité', () => {
    const k = computeIndicators(empty(), true);
    expect(k.dossiersActive).toBe(0);
    expect(k.slaRate).toBeNull();
    expect(k.averageLeadDays).toBeNull();
    expect(k.blockedRate).toBeNull();
    expect(k.revenue).toBe(0);
  });

  const keys = (id: string) =>
    ({ A: { branch: 'ABJ', orgUnit: 'o1', serviceType: 'BORNAGE', owner: 'u1', origin: 'CLIENT', client: 'c1', priority: 'NORMALE' }, B: { branch: 'YAM', orgUnit: 'o2', serviceType: 'BORNAGE', owner: 'u2', origin: 'PARTENAIRE', client: 'c2', priority: 'HAUTE' }, C: { branch: 'ABJ', orgUnit: 'o1', serviceType: 'LEVE', owner: 'u1', origin: 'CLIENT', client: 'c1', priority: 'NORMALE' }, D: { branch: 'YAM', orgUnit: 'o2', serviceType: 'LEVE', owner: 'u3', origin: 'CLIENT', client: 'c3', priority: 'BASSE' } })[id];

  it('compare les succursales sur tous les indicateurs', () => {
    const g = splitFacts(facts(), 'branch', keys);
    const abj = computeIndicators(g.get('ABJ')!, true);
    const yam = computeIndicators(g.get('YAM')!, true);
    expect([abj.dossiersActive, abj.slaRate, abj.correctionRate, abj.blockedRate, abj.revenue]).toEqual([2, 100, 0, 50, 1000]);
    expect([yam.dossiersActive, yam.slaRate, yam.correctionRate, yam.averageCorrectionCycles, yam.revenue]).toEqual([2, 0, 66.7, 1.5, 300]);
  });

  it('attribue l’activité individuelle à la personne sur l’axe employé', () => {
    const g = splitFacts(facts(), 'employee', keys);
    expect(computeIndicators(g.get('u1')!, false)).toMatchObject({ dossiersActive: 2, tasksCompleted: 2, averageCorrectionCycles: 0, hoursLogged: 7.5, correctionRate: 0 });
    expect(computeIndicators(g.get('u2')!, false)).toMatchObject({ tasksCompleted: 2, correctionRate: 66.7, averageCorrectionCycles: 1.5 });
    // Temps saisi par u4 sur un dossier de u1 : compté pour u4.
    expect(computeIndicators(g.get('u4')!, false)).toMatchObject({ dossiersActive: 0, hoursLogged: 2 });
  });

  it('ne porte que les contrôles sur l’axe contrôleur', () => {
    const g = splitFacts(facts(), 'controller', keys);
    expect([...g.keys()].sort()).toEqual(['k1', 'k2']);
    expect(computeIndicators(g.get('k2')!, true)).toMatchObject({ controls: 2, correctionRate: 50, dossiersActive: 0, tasksCompleted: 0 });
  });

  it('calcule le CA par origine', () => {
    const g = splitFacts(facts(), 'origin', keys);
    expect(computeIndicators(g.get('CLIENT')!, true).revenue).toBe(1000);
    expect(computeIndicators(g.get('PARTENAIRE')!, true).revenue).toBe(300);
  });
});
