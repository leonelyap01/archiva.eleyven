/** Profil pays de la plateforme : Côte d'Ivoire (libellés, villes, formats). */
export const COUNTRY = {
  code: 'CI',
  name: 'Côte d’Ivoire',
  currency: 'XOF',
  vatRate: 18,
  phonePlaceholder: '+225 07 00 00 00 00',
  emailDomainExample: 'cabinet.ci',
  publicDomain: 'archiva.ci',
  orderName: 'Ordre des Géomètres-Experts de Côte d’Ivoire (OGECI)',
  taxIdLabel: 'N° de compte contribuable (NCC)',
  tradeRegisterLabel: 'RCCM',
  landReferenceExample: 'TF 12345 de Bingerville',
} as const;

/** Découpage administratif ivoirien, dans l'ordre des champs region / department / district / locality. */
export const ADMIN_LABELS = {
  region: 'Région / district autonome',
  department: 'Département',
  district: 'Sous-préfecture / commune',
  locality: 'Localité / quartier / village',
} as const;

export const CITIES = [
  'Abidjan', 'Yamoussoukro', 'Bouaké', 'San-Pédro', 'Daloa', 'Korhogo', 'Man', 'Gagnoa', 'Abengourou', 'Divo', 'Soubré',
  'Grand-Bassam', 'Bingerville', 'Anyama', 'Dabou', 'Agboville', 'Aboisso', 'Adzopé', 'Tiassalé', 'Toumodi', 'Bouaflé',
  'Séguéla', 'Odienné', 'Bondoukou', 'Ferkessédougou', 'Katiola', 'Boundiali', 'Guiglo', 'Sassandra',
];
