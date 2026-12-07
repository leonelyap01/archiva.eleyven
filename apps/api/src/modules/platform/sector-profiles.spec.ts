import { SECTOR_LIST, SECTOR_PROFILES, sectorProfile, sectorServiceTemplates } from './sector-profiles';

describe('profils métier multi-secteurs (ARCHIVA v2.2)', () => {
  it('expose les 4 secteurs avec leurs modules et règles d’inscription', () => {
    expect(SECTOR_LIST).toHaveLength(4);
    expect(SECTOR_PROFILES.FONCIER.orderRequired).toBe(true);
    expect(SECTOR_PROFILES.FONCIER.modules).toEqual({ sig: true, boundary: true, field: true });

    expect(SECTOR_PROFILES.BTP_ARCHITECTURE.orderRequired).toBe(false);
    expect(SECTOR_PROFILES.BTP_ARCHITECTURE.modules).toEqual({ sig: true, boundary: false, field: true });

    expect(SECTOR_PROFILES.NOTARIAT_JURIDIQUE.orderRequired).toBe(false);
    expect(SECTOR_PROFILES.NOTARIAT_JURIDIQUE.modules).toEqual({ sig: false, boundary: false, field: false });

    expect(SECTOR_PROFILES.GENERIQUE.orderRequired).toBe(false);
    expect(SECTOR_PROFILES.GENERIQUE.modules).toEqual({ sig: false, boundary: false, field: true });
  });

  it('fournit un catalogue de types de dossiers dédié pour chaque secteur', () => {
    for (const s of SECTOR_LIST) {
      const list = sectorServiceTemplates(s.code);
      expect(list.length).toBeGreaterThanOrEqual(4);
      for (const item of list) expect(item.refCode).toMatch(/^[A-Z]{3}$/);
    }
    expect(sectorProfile(undefined).code).toBe('FONCIER');
    expect(sectorProfile('INCONNU').code).toBe('FONCIER');

    const foncier = sectorServiceTemplates('FONCIER');
    expect(foncier.map((x) => x.code)).toEqual(['MORCELLEMENT', 'FUSION', 'IMMATRICULATION', 'COPROPRIETE', 'CERT_LOCALISATION']);
    for (const item of foncier) expect(item.workflow).toBe('foncier_technique');
  });
});
