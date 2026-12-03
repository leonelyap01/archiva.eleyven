import { cabinetCode, formatReference, numberingPrefix, referenceStem, sequenceKey, typeCode } from './numbering';

describe('numérotation ARC (CDC v2.2 §7.3)', () => {
  it('compose ARC-[CABINET]-[TYPE]-[AAAA]-[N°]', () => {
    expect(formatReference({ prefix: 'ARC', cabinet: 'GEX01', type: 'BOR', year: 2026, n: 125 })).toBe('ARC-GEX01-BOR-2026-00125');
  });

  it('dérive le code du cabinet de son code de connexion à défaut de paramétrage', () => {
    expect(cabinetCode('', 'demo')).toBe('DEMO');
    expect(cabinetCode(null, 'cabinet-kouassi-et-fils')).toBe('CABINETKOU');
    expect(cabinetCode(' gex-01 ', 'demo')).toBe('GEX01');
    expect(cabinetCode('', '---')).toBe('CAB');
  });

  it('utilise le code court du type, à défaut les trois premières lettres', () => {
    expect(typeCode('MOR', 'MORCELLEMENT')).toBe('MOR');
    expect(typeCode(null, 'CERT_LOCALISATION')).toBe('CER');
    expect(typeCode('', 'immatriculation')).toBe('IMM');
  });

  it('normalise le préfixe et la clé du compteur', () => {
    expect(numberingPrefix('')).toBe('ARC');
    expect(numberingPrefix('arc')).toBe('ARC');
    expect(sequenceKey(2026, true)).toBe('DOSSIER:2026');
    expect(sequenceKey(2026, false)).toBe('DOSSIER:ALL');
  });

  it('retire le préfixe pour les codes dérivés', () => {
    expect(referenceStem('ARC-DEMO-MOR-2026-00001')).toBe('DEMO-MOR-2026-00001');
    expect(referenceStem('SIG-SG-2026-00012')).toBe('SG-2026-00012');
  });
});
