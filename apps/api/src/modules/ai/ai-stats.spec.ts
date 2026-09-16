import { deflateRawSync, deflateSync } from 'node:zlib';
import { BriefItem, deviationPercent, findDuplicateClients, findDuplicateDossiers, inCoteDIvoire, prioritize, renderBrief } from './ai-rules';
import { adjustProbability, exceedanceProbability, linearTrend, median, normalizeLandRef, projectCost, quantile, riskLevel, scoreCandidate, similarity } from './ai-stats';
import { pseudonymize, restoreNames } from './llm.service';
import { extractText, pdfToText, readZipEntry } from './text-extract';
import { expandQuery } from './thesaurus';

describe('ai-stats — statistiques explicables', () => {
  it('calcule quantiles et médiane', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(quantile([0, 10], 0.9)).toBe(9);
  });

  it('estime la probabilité conditionnelle de dépasser l’échéance', () => {
    const durations = [0.5, 0.6, 0.8, 0.9, 1.1, 1.2, 1.4, 1.5, 0.7, 0.95];
    const early = exceedanceProbability(durations, 0.1, 1);
    const late = exceedanceProbability(durations, 0.75, 1);
    expect(early.sample).toBe(10);
    expect(early.probability).toBeCloseTo(5 / 12, 5);
    // À 75 % du SLA sans avoir fini, la part des cas comparables qui ont dépassé est plus forte.
    expect(late).toEqual({ probability: 5 / 9, sample: 7 });
    expect(late.probability).toBeGreaterThan(early.probability);
    expect(exceedanceProbability(durations, 1.2, 1).probability).toBe(1);
    expect(exceedanceProbability([], 0.2, 1)).toEqual({ probability: 0.5, sample: 0 });
  });

  it('ajuste une probabilité et explique chaque facteur en points', () => {
    const r = adjustProbability(0.3, [{ label: 'Tâche bloquée', logOdds: 1.2 }, { label: 'Neutre', logOdds: 0 }, { label: 'Travail soumis', logOdds: -1 }]);
    expect(r.factors.map((f) => f.label)).toEqual(['Tâche bloquée', 'Travail soumis']);
    expect(r.factors[0].impact).toBeGreaterThan(0);
    expect(r.factors[1].impact).toBeLessThan(0);
    expect(r.probability).toBeGreaterThan(0.3);
    expect(riskLevel(0.9)).toBe('CRITIQUE');
    expect(riskLevel(0.4)).toBe('MODERE');
  });

  it('détecte une tendance linéaire', () => {
    const t = linearTrend([0, 1, 2, 3, 4, 5].map((x) => ({ x, y: 90 - 4 * x })))!;
    expect(t.slope).toBeCloseTo(-4);
    expect(t.r2).toBeCloseTo(1);
    expect(linearTrend([{ x: 0, y: 1 }, { x: 1, y: 2 }])).toBeNull();
    expect(linearTrend([0, 1, 2, 3].map((x) => ({ x, y: Number.NaN })))).toBeNull();
  });

  it('compare des textes et identifiants fonciers', () => {
    expect(similarity('Bornage parcelle Cocody Angré', 'Bornage de la parcelle Cocody Angre')).toBeGreaterThan(0.6);
    expect(similarity('Bornage Angré', 'Lotissement Tiassalé')).toBeLessThan(0.2);
    expect(normalizeLandRef('TF n° 12 345 de Bingerville')).toBe(normalizeLandRef('tf 12345 DE BINGERVILLE'));
  });

  it('projette le coût final selon l’avancement ou l’historique', () => {
    expect(projectCost({ costSoFar: 300, committedOutstanding: 50, progress: 0.5, historicalMedian: null })).toEqual({ projected: 600, method: 'EXTRAPOLATION' });
    expect(projectCost({ costSoFar: 10, committedOutstanding: 0, progress: 0.05, historicalMedian: 800 })).toEqual({ projected: 800, method: 'HISTORIQUE' });
    expect(projectCost({ costSoFar: 10, committedOutstanding: 900, progress: 0.5, historicalMedian: null }).projected).toBe(910);
    expect(projectCost({ costSoFar: 700, committedOutstanding: 20, progress: 1, historicalMedian: 100 })).toEqual({ projected: 720, method: 'REEL' });
  });

  it('classe les candidats à une affectation avec leurs raisons', () => {
    const base = { sameStep: 0, sameService: 0, onTimeRate: null, nonConformRate: null, openTasks: 2, overdueTasks: 0, blockedTasks: 0, dueSoonTasks: 0, daysSinceLogin: 1, absent: false, sameBranch: true, sameUnit: false };
    const expert = scoreCandidate({ ...base, sameStep: 12, sameService: 6, onTimeRate: 0.9, nonConformRate: 0.1 }, 2);
    const novice = scoreCandidate(base, 2);
    const overloaded = scoreCandidate({ ...base, sameStep: 12, sameService: 6, onTimeRate: 0.9, nonConformRate: 0.1, openTasks: 9, overdueTasks: 3 }, 2);
    const absent = scoreCandidate({ ...base, sameStep: 12, absent: true }, 2);
    expect(expert.score).toBeGreaterThan(novice.score);
    expect(expert.score).toBeGreaterThan(overloaded.score);
    expect(absent.availability).toBe(0);
    expect(expert.reasons.join(' ')).toContain('12 travail(aux) similaire(s)');
    expect(overloaded.reasons.join(' ')).toContain('3 tâche(s) déjà en retard');
    expect(expert.score).toBeLessThanOrEqual(100);
  });
});

describe('ai-rules — doublons, incohérences, synthèse', () => {
  const d = (id: string, over: Partial<Parameters<typeof findDuplicateDossiers>[0][number]> = {}) => ({ id, reference: `SIG-${id}`, title: 'Bornage terrain', clientId: 'c1', serviceTypeId: 's1', landReference: null, createdAt: new Date(), ...over });

  it('trouve les dossiers ouverts en double', () => {
    const groups = findDuplicateDossiers([
      d('A'),
      d('B', { title: 'Autre intitulé' }),
      d('C', { clientId: 'c2', serviceTypeId: 's2', landReference: 'TF 12345 Bingerville' }),
      d('D', { clientId: 'c3', serviceTypeId: 's3', landReference: 'tf n°12345 bingerville' }),
      d('E', { clientId: 'c4', serviceTypeId: 's1', title: 'Levé topographique verger Songon' }),
      d('F', { clientId: 'c4', serviceTypeId: 's4', title: 'Levé topographique du verger de Songon' }),
    ]);
    expect(groups.map((g) => g.code).sort()).toEqual(['DUP_CLIENT_SERVICE', 'DUP_LAND_REF', 'DUP_TITLE']);
    expect(groups.find((g) => g.code === 'DUP_CLIENT_SERVICE')!.dossiers.map((x) => x.id)).toEqual(['A', 'B']);
    expect(groups.find((g) => g.code === 'DUP_TITLE')!.dossiers.map((x) => x.id)).toEqual(['E', 'F']);
  });

  it('trouve les fiches client en double', () => {
    const g = findDuplicateClients([
      { id: '1', code: 'CL1', name: 'Kouakou', firstName: 'Joseph', phone: '+225 07 00 00 00 01' },
      { id: '2', code: 'CL2', name: 'KOUAKOU', firstName: 'Joséph', phone: null },
      { id: '3', code: 'CL3', name: 'Yao', firstName: null, phone: '0700000001' },
      { id: '4', code: 'CL4', name: 'Konan', firstName: null, phone: '0102030405' },
    ]);
    expect(g).toHaveLength(2);
    expect(g.find((x) => x.detail === 'Même nom et prénom')!.clients.map((c) => c.id)).toEqual(['1', '2']);
    expect(g.find((x) => x.detail.startsWith('Même numéro'))!.clients.map((c) => c.id)).toEqual(['1', '3']);
  });

  it('contrôle surfaces et coordonnées', () => {
    expect(deviationPercent(1100, 1000)).toBe(10);
    expect(deviationPercent(null, 1000)).toBeNull();
    expect(inCoteDIvoire(5.35, -4.0)).toBe(true);
    expect(inCoteDIvoire(-4.0, 5.35)).toBe(false);
  });

  it('priorise les points d’intervention et rédige la synthèse', () => {
    const dossier = { id: 'x', reference: 'SIG-SG-2026-00001', title: 'T' };
    const items: BriefItem[] = [
      { kind: 'INACTIVITE', score: 40, dossier, reason: 'sans activité', action: 'Point' },
      { kind: 'RETARD', score: 110, dossier, reason: 'échue', user: 'Awa Traoré', action: 'Relancer' },
      { kind: 'RETARD', score: 105, dossier, reason: 'doublon moins grave', action: 'Relancer' },
    ];
    const p = prioritize(items);
    expect(p.map((i) => i.kind)).toEqual(['RETARD', 'INACTIVITE']);
    const text = renderBrief({ date: 'mercredi 16 septembre 2026', firstName: 'Adjoua', counts: { overdue: 1, highRisk: 0, blocked: 0, escalations: 0, controlsWaiting: 0, costOverruns: null, inactive: 1, anomalies: 0 }, items: p, yesterday: { created: 2, closed: 1, controls: 3, nonConforming: 1 } });
    expect(text).toContain('1. SIG-SG-2026-00001 — En retard : échue (Awa Traoré). → Relancer');
    expect(text).not.toContain('dépassement(s) de coût');
    expect(text).toContain('les arbitrages restent les vôtres');
  });

  it('pseudonymise les identités avant tout envoi externe', () => {
    const out = pseudonymize('Client Kouakou Joseph, tél. +225 07 00 00 00 01, jkouakou@mail.ci — Kouakou Joseph valide.', ['Kouakou Joseph', 'Kouakou']);
    expect(out).not.toMatch(/Kouakou|07 00|@mail/);
    expect(out).toContain('[PERSONNE 1]');
    expect(restoreNames('Relancer [PERSONNE 1] (dossier de [PERSONNE 2]).', ['Kouakou Joseph', 'Kouakou'])).toBe('Relancer Kouakou Joseph (dossier de Kouakou).');
  });
});

describe('recherche documentaire — thésaurus et extraction de texte', () => {
  it('élargit la requête avec les synonymes fonciers', () => {
    const q = expandQuery('Titre foncier Bingerville PV');
    expect(q.expansions.map((e) => e.term).sort()).toEqual(['pv', 'titre foncier']);
    expect(q.groups).toEqual(
      expect.arrayContaining([
        { alternatives: ['titre foncier', 'tf', 'titre de propriete'], prefix: false },
        { alternatives: ['pv', 'proces verbal'], prefix: false },
        { alternatives: ['bingerville'], prefix: true },
      ]),
    );
    expect(expandQuery('  ! ').groups).toEqual([]);
    expect(expandQuery('Lot 12').groups).toEqual([{ alternatives: ['lot', 'parcelle', 'terrain', 'ilot'], prefix: false }, { alternatives: ['12'], prefix: false }]);
  });

  it('extrait le texte des formats courants', () => {
    expect(extractText(Buffer.from('\uFEFFProcès-verbal de bornage\r\n\r\nParcelle 12', 'utf8'), 'text/plain', 'pv.txt')).toEqual({ status: 'OK', text: 'Procès-verbal de bornage\nParcelle 12', method: 'text' });
    expect(extractText(Buffer.from('Superficie calcul\xe9e', 'latin1'), 'text/plain', 'a.txt').text).toBe('Superficie calculée');
    expect(extractText(Buffer.from('<html><style>x{}</style><p>Plan &amp; levé</p></html>'), 'text/html', 'a.html').text).toBe('Plan & levé');
    expect(extractText(Buffer.from([0, 1, 2]), 'image/png', 'scan.png').status).toBe('UNSUPPORTED');
  });

  it('lit un DOCX (archive ZIP)', () => {
    const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Certificat foncier</w:t></w:r></w:p><w:p><w:r><w:t>Lot 7</w:t></w:r></w:p></w:body></w:document>');
    const zip = makeZip('word/document.xml', xml);
    expect(readZipEntry(zip, 'absent.xml')).toBeNull();
    expect(extractText(zip, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'acte.docx')).toEqual({ status: 'OK', text: 'Certificat foncier\nLot 7', method: 'docx' });
  });

  it('lit le texte natif d’un PDF (flux compressé ou non)', () => {
    const content = Buffer.from('BT /F1 12 Tf 72 700 Td (Titre foncier n\\260 12345) Tj T* [(Borne ) -250 (B1)] TJ ET');
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 99 /Filter /FlateDecode >>\nstream\n'),
      deflateSync(content),
      Buffer.from('\nendstream\nendobj\n2 0 obj\n<< /Length 20 >>\nstream\nBT (Plan) Tj ET\nendstream\nendobj\n%%EOF'),
    ]);
    const text = pdfToText(pdf);
    expect(text).toContain('Titre foncier n° 12345');
    expect(text).toContain('Borne B1');
    expect(text).toContain('Plan');
    expect(extractText(Buffer.from('%PDF-1.4\n%%EOF'), 'application/pdf', 'scan.pdf').status).toBe('EMPTY');
  });
});

/** Archive ZIP minimale (une entrée compressée « deflate »). */
function makeZip(name: string, data: Buffer): Buffer {
  const comp = deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBuf.length + comp.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameBuf, comp, central, nameBuf, eocd]);
}
