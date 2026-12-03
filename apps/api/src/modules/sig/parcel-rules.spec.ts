import { invalidRefs, normalizeOfficialRef, parcelArchivaId, significantOverlap, sortAlerts } from './parcel-rules';

describe('fiche parcelle (CDC v2.2 EF-FO-01, EF-FO-03)', () => {
  it('normalise les références officielles', () => {
    expect(normalizeOfficialRef('titleNumber', 'TF n° 12 345')).toBe('12345');
    expect(normalizeOfficialRef('titleNumber', ' t.f. 5510 / bv ')).toBe('5510/BV');
    expect(normalizeOfficialRef('acdNumber', 'ACD N° 2019/0457')).toBe('2019/0457');
    expect(normalizeOfficialRef('landCertificate', 'Certificat foncier 01-245')).toBe('01-245');
    expect(normalizeOfficialRef('lotNumber', 'Lot 12')).toBe('12');
    expect(normalizeOfficialRef('titleNumber', '   ')).toBeNull();
    expect(normalizeOfficialRef('titleNumber', null)).toBeNull();
  });

  it('signale les références au format invalide', () => {
    expect(invalidRefs({ titleNumber: 'TF 12345', acdNumber: 'ACD 2019/457', lotNumber: '12' })).toEqual([]);
    const issues = invalidRefs({ titleNumber: 'TF douze', acdNumber: 'ACD sans numéro', blockNumber: 'îlot très long 1234567' });
    expect(issues.map((i) => i.field)).toEqual(['titleNumber', 'acdNumber', 'blockNumber']);
    expect(issues[0].label).toBe('Titre foncier');
  });

  it('accepte un format paramétré et ignore un motif mal formé', () => {
    expect(invalidRefs({ titleNumber: 'TF ABC' }, { titleNumber: '^[A-Z]{3}$' })).toEqual([]);
    expect(invalidRefs({ titleNumber: 'TF ABC' }, { titleNumber: '([' })).toEqual([]);
  });

  it('numérote les fiches parcelles', () => {
    expect(parcelArchivaId(2026, 42)).toBe('PAR-2026-000042');
  });

  it('ne retient que les recouvrements significatifs', () => {
    expect(significantOverlap(0.5, 1000, 1000)).toBe(false);
    expect(significantOverlap(5, 1000, 1000)).toBe(false);
    expect(significantOverlap(15, 1000, 2000)).toBe(true);
    expect(significantOverlap(2, null, null)).toBe(true);
  });

  it('trie les alertes par gravité', () => {
    const sorted = sortAlerts([
      { code: 'INVALID_FORMAT', severity: 'INFO', message: 'a' },
      { code: 'DISPUTE', severity: 'CRITICAL', message: 'b' },
      { code: 'OVERLAP', severity: 'WARNING', message: 'c' },
    ]);
    expect(sorted.map((a) => a.code)).toEqual(['DISPUTE', 'OVERLAP', 'INVALID_FORMAT']);
  });
});
