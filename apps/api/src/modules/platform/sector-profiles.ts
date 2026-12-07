/**
 * Profils métier d'ARCHIVA (positionnement v2.2 multi-métiers) :
 * le socle (dossiers, GED, circuits E01–E25, contrôle qualité, archivage probant, courrier,
 * bordereaux, finances, IA, MFA) est commun ; chaque secteur adapte les modules visibles,
 * les libellés d'inscription et le catalogue de types de dossiers préchargé.
 */

export type SectorCode = 'FONCIER' | 'BTP_ARCHITECTURE' | 'NOTARIAT_JURIDIQUE' | 'GENERIQUE';

export interface SectorModules {
  /** Carte SIG & fiches parcelles PostGIS. */
  sig: boolean;
  /** Séances de bornage contradictoire. */
  boundary: boolean;
  /** Mode Terrain mobile (PWA hors ligne, photos géolocalisées). */
  field: boolean;
}

export interface SectorServiceSeed {
  code: string;
  refCode: string;
  name: string;
  defaultSlaDays: number;
  workflow: 'standard' | 'simple' | 'foncier_technique';
  checklist: [string, boolean][];
  requiredDocumentClassCodes: string[];
  previousNames?: string[];
}

export interface SectorProfile {
  code: SectorCode;
  label: string;
  shortLabel: string;
  description: string;
  orgNoun: string;
  namePlaceholder: string;
  legalPlaceholder: string;
  orderLabel: string;
  orderPlaceholder: string;
  orderHint: string;
  orderRequired: boolean;
  adminJobTitle: string;
  signerRoleName: string;
  modules: SectorModules;
}

export const SECTOR_PROFILES: Record<SectorCode, SectorProfile> = {
  FONCIER: {
    code: 'FONCIER',
    label: 'Foncier & Géomètre-Expert',
    shortLabel: 'Foncier',
    description: 'Cabinets de géomètres-experts, topographie, bornage contradictoire, morcellement, immatriculation et SIG.',
    orgNoun: 'cabinet',
    namePlaceholder: 'Cabinet Kouassi & Associés',
    legalPlaceholder: 'Kouassi Géomètres SARL',
    orderLabel: 'N° d’inscription à l’Ordre',
    orderPlaceholder: 'N° au tableau de l’Ordre (OGECI)',
    orderHint: 'Tableau de l’Ordre des Géomètres-Experts de Côte d’Ivoire (OGECI)',
    orderRequired: true,
    adminJobTitle: 'Géomètre-Expert, gérant du cabinet',
    signerRoleName: 'Géomètre-Expert',
    modules: { sig: true, boundary: true, field: true },
  },
  BTP_ARCHITECTURE: {
    code: 'BTP_ARCHITECTURE',
    label: 'Architecture, Urbanisme & BTP',
    shortLabel: 'BTP & Archi',
    description: 'Cabinets d’architecture, bureaux d’études techniques, maîtrise d’œuvre, permis de construire et suivi de chantiers.',
    orgNoun: 'organisation',
    namePlaceholder: 'Atelier Koné Architecture & Ingénierie',
    legalPlaceholder: 'Koné Études & BTP SARL',
    orderLabel: 'N° d’Ordre ou d’agrément (facultatif)',
    orderPlaceholder: 'N° ONACI ou agrément technique',
    orderHint: 'Ordre des Architectes, agrément bureau d’études ou laisser vide',
    orderRequired: false,
    adminJobTitle: 'Architecte / Directeur technique',
    signerRoleName: 'Signataire habilité',
    modules: { sig: true, boundary: false, field: true },
  },
  NOTARIAT_JURIDIQUE: {
    code: 'NOTARIAT_JURIDIQUE',
    label: 'Notariat, Droit & Conseil',
    shortLabel: 'Juridique',
    description: 'Études notariales, cabinets d’avocats, juristes et conseils : actes, mutations, successions, contentieux et archivage probant.',
    orgNoun: 'étude / cabinet',
    namePlaceholder: 'Étude Me Diallo & Associés',
    legalPlaceholder: 'SCP Diallo Notaires / Avocats',
    orderLabel: 'N° de Chambre / Barreau (facultatif)',
    orderPlaceholder: 'Référence Chambre des Notaires ou Barreau',
    orderHint: 'Chambre des Notaires, Barreau ou laisser vide',
    orderRequired: false,
    adminJobTitle: 'Titulaire / Associé gérant',
    signerRoleName: 'Signataire habilité',
    modules: { sig: false, boundary: false, field: false },
  },
  GENERIQUE: {
    code: 'GENERIQUE',
    label: 'Entreprise, Cabinet ou Administration',
    shortLabel: 'Tous types',
    description: 'Toute organisation gérant des dossiers structurés : direction administrative, marchés, conformité, conseil ou archivage probant.',
    orgNoun: 'organisation',
    namePlaceholder: 'Direction des Affaires Juridiques / Société Ivoire Conseil',
    legalPlaceholder: 'Ivoire Conseil SAS',
    orderLabel: 'N° d’agrément / référence (facultatif)',
    orderPlaceholder: 'Agrément ou référence professionnelle (optionnel)',
    orderHint: 'Facultatif si votre organisation ne relève pas d’un ordre professionnel',
    orderRequired: false,
    adminJobTitle: 'Directeur / Administrateur de l’espace',
    signerRoleName: 'Signataire habilité',
    modules: { sig: false, boundary: false, field: true },
  },
};

export const SECTOR_LIST: SectorProfile[] = [
  SECTOR_PROFILES.FONCIER,
  SECTOR_PROFILES.BTP_ARCHITECTURE,
  SECTOR_PROFILES.NOTARIAT_JURIDIQUE,
  SECTOR_PROFILES.GENERIQUE,
];

export function sectorProfile(sector?: string | null): SectorProfile {
  if (sector && sector in SECTOR_PROFILES) return SECTOR_PROFILES[sector as SectorCode];
  return SECTOR_PROFILES.FONCIER;
}

const IDENTITY_ITEM: [string, boolean] = ['Pièce d’identité du demandeur (CNI, passeport) ou statuts et RCCM', true];
const TITLE_ITEM: [string, boolean] = ['Titre de propriété (TF, ACD, lettre d’attribution, certificat foncier) ou acte de vente', true];
const EXTRACT_ITEM: [string, boolean] = ['Extrait topographique / plan de situation', false];

/** Catalogue de types de dossiers préchargé selon le profil métier choisi. */
export function sectorServiceTemplates(sector: SectorCode): SectorServiceSeed[] {
  switch (sector) {
    case 'BTP_ARCHITECTURE':
      return [
        {
          code: 'PERMIS_CONSTRUIRE',
          refCode: 'PDC',
          name: 'Dossier de permis de construire',
          defaultSlaDays: 45,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, TITLE_ITEM, ['Plans architecturaux (masse, niveaux, façades, coupes)', true], ['Notice descriptive et estimative', true], ['Étude géotechnique / structure', false]],
          requiredDocumentClassCodes: ['PLAN_ETUDE', 'DOSSIER_TECHNIQUE'],
        },
        {
          code: 'ETUDE_TECHNIQUE',
          refCode: 'ETU',
          name: 'Étude architecturale / technique (APS / APD / EXE)',
          defaultSlaDays: 30,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Programme du maître d’ouvrage / cahier des charges', true], ['Levé ou plan du site', false]],
          requiredDocumentClassCodes: ['PLAN_ETUDE', 'DOSSIER_TECHNIQUE'],
        },
        {
          code: 'SUIVI_CHANTIER',
          refCode: 'CHT',
          name: 'Suivi et contrôle de chantier',
          defaultSlaDays: 90,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Marché de travaux / ordre de service', true], ['Plans d’exécution visés', true]],
          requiredDocumentClassCodes: ['PROCES_VERBAL', 'DOSSIER_TECHNIQUE'],
        },
        {
          code: 'RECEPTION_TRAVAUX',
          refCode: 'REC',
          name: 'Dossier de réception / DOE',
          defaultSlaDays: 15,
          workflow: 'simple',
          checklist: [['Plans de récolement', true], ['Attestations et notices techniques', true]],
          requiredDocumentClassCodes: ['PROCES_VERBAL'],
        },
      ];
    case 'NOTARIAT_JURIDIQUE':
      return [
        {
          code: 'ACTE_IMMOBILIER',
          refCode: 'ACT',
          name: 'Acte de vente / mutation immobilière',
          defaultSlaDays: 45,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, TITLE_ITEM, ['État foncier / certificat de non-inscription', true], ['Quitus fiscal / justificatifs de règlement', false]],
          requiredDocumentClassCodes: ['CONTRAT_ACTE'],
        },
        {
          code: 'SUCCESSION',
          refCode: 'SUC',
          name: 'Dossier de succession / partage',
          defaultSlaDays: 60,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Acte de décès et acte de notoriété / jugement d’hérédité', true], ['Inventaire des biens et titres', true]],
          requiredDocumentClassCodes: ['CONTRAT_ACTE'],
        },
        {
          code: 'CONSTITUTION_SOC',
          refCode: 'SOC',
          name: 'Constitution / modification de société',
          defaultSlaDays: 15,
          workflow: 'simple',
          checklist: [IDENTITY_ITEM, ['Projet de statuts et répartition du capital', true], ['Justificatif de siège social', true]],
          requiredDocumentClassCodes: ['CONTRAT_ACTE'],
        },
        {
          code: 'CONTENTIEUX',
          refCode: 'CTX',
          name: 'Dossier de procédure / contentieux',
          defaultSlaDays: 90,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Mandat / lettre de mission', true], ['Pièces justificatives et actes de procédure', true]],
          requiredDocumentClassCodes: ['CONTRAT_ACTE'],
        },
      ];
    case 'GENERIQUE':
      return [
        {
          code: 'DOSSIER_STANDARD',
          refCode: 'DOS',
          name: 'Dossier administratif / client standard',
          defaultSlaDays: 15,
          workflow: 'simple',
          checklist: [IDENTITY_ITEM, ['Demande ou fiche d’ouverture', true], ['Pièces justificatives initiales', false]],
          requiredDocumentClassCodes: ['DOSSIER_TECHNIQUE'],
        },
        {
          code: 'DOSSIER_PROJET',
          refCode: 'PRJ',
          name: 'Dossier d’étude ou de projet (multi-étapes)',
          defaultSlaDays: 45,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Expression de besoin / termes de référence', true], ['Validation budgétaire ou devis signé', false]],
          requiredDocumentClassCodes: ['DOSSIER_TECHNIQUE'],
        },
        {
          code: 'MARCHE_CONTRAT',
          refCode: 'MCH',
          name: 'Dossier de marché / contrat',
          defaultSlaDays: 30,
          workflow: 'standard',
          checklist: [IDENTITY_ITEM, ['Pièces contractuelles ou appel d’offres', true], ['Pièces administratives et fiscales du prestataire', true]],
          requiredDocumentClassCodes: ['CONTRAT_ACTE'],
        },
        {
          code: 'ARCHIVAGE_DIRECT',
          refCode: 'ARC',
          name: 'Dossier d’archivage probant',
          defaultSlaDays: 5,
          workflow: 'simple',
          checklist: [['Pièces originales vérifiées et numérisées', true]],
          requiredDocumentClassCodes: ['AUTRE'],
        },
      ];
    case 'FONCIER':
    default: {
      const technical = ['PLAN_TOPO', 'PV_BORNAGE', 'CALCULS'];
      return [
        {
          code: 'MORCELLEMENT',
          refCode: 'MOR',
          name: 'Dossier technique de morcellement',
          defaultSlaDays: 45,
          workflow: 'foncier_technique',
          checklist: [IDENTITY_ITEM, TITLE_ITEM, ['Autorisation de morcellement (ministère en charge de la construction / Domaine urbain)', true], ['État foncier récent', true], ['Projet de morcellement du demandeur (plan de masse)', false], EXTRACT_ITEM],
          requiredDocumentClassCodes: technical,
          previousNames: ['Morcellement'],
        },
        {
          code: 'FUSION',
          refCode: 'FUS',
          name: 'Dossier technique de fusion',
          defaultSlaDays: 45,
          workflow: 'foncier_technique',
          checklist: [IDENTITY_ITEM, ['Titres de propriété de toutes les parcelles à fusionner', true], ['État foncier récent de chaque parcelle', true], ['Accord de tous les titulaires (si titulaires différents)', true], EXTRACT_ITEM],
          requiredDocumentClassCodes: technical,
        },
        {
          code: 'IMMATRICULATION',
          refCode: 'IMM',
          name: 'Dossier technique d’immatriculation',
          defaultSlaDays: 120,
          workflow: 'foncier_technique',
          checklist: [IDENTITY_ITEM, ['Pièce d’origine du droit (ACD, lettre d’attribution, certificat foncier, attestation villageoise…)', true], ['État foncier / certificat de non-litige', true], ['Quittances des droits et frais', true], EXTRACT_ITEM],
          requiredDocumentClassCodes: technical,
          previousNames: ['Immatriculation foncière (titre foncier)'],
        },
        {
          code: 'COPROPRIETE',
          refCode: 'COP',
          name: 'Dossier technique de copropriété',
          defaultSlaDays: 60,
          workflow: 'foncier_technique',
          checklist: [IDENTITY_ITEM, TITLE_ITEM, ['Permis de construire et plans architecturaux (niveaux, façades)', true], ['Projet d’état descriptif de division et de règlement de copropriété', false], EXTRACT_ITEM],
          requiredDocumentClassCodes: ['PLAN_TOPO', 'TABLEAU_LOTS', 'CALCULS'],
        },
        {
          code: 'CERT_LOCALISATION',
          refCode: 'CDL',
          name: 'Certificat de localisation',
          defaultSlaDays: 15,
          workflow: 'foncier_technique',
          checklist: [IDENTITY_ITEM, ['Référence foncière ou titre de la parcelle', true], ['Localisation du site (plan de situation, coordonnées, repères)', true]],
          requiredDocumentClassCodes: ['PLAN_TOPO', 'CERTIFICAT'],
        },
      ];
    }
  }
}
