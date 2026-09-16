import { cityCenter, COUNTRY, DEFAULT_MAP_CENTER } from './country-profile';

describe('profil pays Côte d’Ivoire', () => {
  it('fixe devise, TVA et indicatif', () => {
    expect(COUNTRY).toMatchObject({ code: 'CI', currency: 'XOF', vatRate: 18, phonePrefix: '+225', timezone: 'Africa/Abidjan' });
  });

  it('centre la carte sur la ville du cabinet, avec Abidjan par défaut', () => {
    expect(cityCenter('Bouaké')).toEqual([7.691, -5.03]);
    expect(cityCenter('  SAN PEDRO ')).toEqual([4.749, -6.636]);
    expect(cityCenter('Grand-Bassam')).toEqual([5.212, -3.739]);
    expect(cityCenter('Ville inconnue')).toEqual(DEFAULT_MAP_CENTER);
    expect(cityCenter(null)).toEqual(DEFAULT_MAP_CENTER);
    // Les centres restent dans l'emprise approximative du pays.
    for (const [lat, lng] of [DEFAULT_MAP_CENTER, cityCenter('Korhogo'), cityCenter('Man'), cityCenter('Bondoukou')]) {
      expect(lat).toBeGreaterThan(4.3);
      expect(lat).toBeLessThan(10.8);
      expect(lng).toBeGreaterThan(-8.7);
      expect(lng).toBeLessThan(-2.4);
    }
  });
});
