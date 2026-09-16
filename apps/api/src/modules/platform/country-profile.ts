/**
 * Profil pays de la plateforme : Côte d'Ivoire.
 * Valeurs par défaut des nouveaux cabinets (devise, TVA, carte) ; chaque cabinet peut les modifier
 * dans ses paramètres. Les listes de pièces et de prestations restent éditables par le cabinet.
 */
export const COUNTRY = {
  code: 'CI',
  name: 'Côte d’Ivoire',
  /** Franc CFA de la zone UEMOA (BCEAO). */
  currency: 'XOF',
  /** Taux normal de TVA (%). */
  vatRate: 18,
  phonePrefix: '+225',
  timezone: 'Africa/Abidjan',
  orderName: 'Ordre des Géomètres-Experts de Côte d’Ivoire',
  taxIdLabel: 'N° de compte contribuable (NCC)',
  tradeRegisterLabel: 'RCCM',
} as const;

/** Centre de carte par défaut : Abidjan. */
export const DEFAULT_MAP_CENTER: [number, number] = [5.345, -4.012];

/** Coordonnées (lat, lng) des principales villes, pour centrer la carte d'un nouveau cabinet. */
export const CITY_CENTERS: Record<string, [number, number]> = {
  abidjan: [5.345, -4.012],
  cocody: [5.36, -3.975],
  plateau: [5.324, -4.019],
  yopougon: [5.336, -4.089],
  'port-bouet': [5.255, -3.927],
  bingerville: [5.355, -3.885],
  anyama: [5.495, -4.052],
  songon: [5.31, -4.25],
  'grand-bassam': [5.212, -3.739],
  dabou: [5.326, -4.377],
  yamoussoukro: [6.828, -5.289],
  bouake: [7.691, -5.03],
  'san-pedro': [4.749, -6.636],
  daloa: [6.877, -6.45],
  korhogo: [9.458, -5.63],
  man: [7.413, -7.554],
  gagnoa: [6.132, -5.951],
  abengourou: [6.73, -3.496],
  divo: [5.837, -5.357],
  soubre: [5.786, -6.608],
  odienne: [9.505, -7.564],
  bondoukou: [8.04, -2.8],
  seguela: [7.961, -6.673],
  agboville: [5.928, -4.213],
  aboisso: [5.467, -3.2],
  tiassale: [5.898, -4.823],
  sassandra: [4.95, -6.083],
  ferkessedougou: [9.593, -5.194],
  katiola: [8.133, -5.1],
  bouafle: [6.99, -5.744],
  toumodi: [6.557, -5.019],
  adzope: [6.107, -3.86],
  guiglo: [6.543, -7.493],
  boundiali: [9.52, -6.487],
};

export function cityCenter(city?: string | null): [number, number] {
  if (!city) return DEFAULT_MAP_CENTER;
  const key = city
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[\s']+/g, '-');
  return CITY_CENTERS[key] ?? DEFAULT_MAP_CENTER;
}
