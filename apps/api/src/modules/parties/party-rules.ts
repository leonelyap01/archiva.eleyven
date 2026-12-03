/**
 * Parties d'un dossier (CDC ARCHIVA v2.2 EF-FO-04) : justificatifs attendus selon le rôle et la nature de la partie,
 * détection des doublons du référentiel. Fonctions pures, testées unitairement.
 */

export type PartyRoleCode = 'DEMANDEUR' | 'PROPRIETAIRE' | 'COINDIVISAIRE' | 'AYANT_DROIT' | 'USUFRUITIER' | 'VENDEUR' | 'ACQUEREUR' | 'MANDATAIRE' | 'OCCUPANT' | 'RIVERAIN';
export type ProofKindCode = 'PIECE_IDENTITE' | 'ACTE_NOTORIETE' | 'JUGEMENT_HEREDITE' | 'PROCURATION' | 'STATUTS' | 'RCCM' | 'TITRE_PROPRIETE' | 'AUTRE';
export type PartyTypeCode = 'PERSONNE_PHYSIQUE' | 'PERSONNE_MORALE' | 'ADMINISTRATION';

export const PROOF_LABELS: Record<ProofKindCode, string> = {
  PIECE_IDENTITE: 'Pièce d’identité',
  ACTE_NOTORIETE: 'Acte de notoriété',
  JUGEMENT_HEREDITE: 'Jugement d’hérédité',
  PROCURATION: 'Procuration',
  STATUTS: 'Statuts',
  RCCM: 'Extrait RCCM',
  TITRE_PROPRIETE: 'Titre de propriété',
  AUTRE: 'Autre justificatif',
};

/** Un besoin est satisfait par l'un quelconque des justificatifs listés. */
export interface ProofRequirement {
  anyOf: ProofKindCode[];
  label: string;
}

/** Rôles pour lesquels les justificatifs ne sont pas exigés (simples riverains ou occupants informés). */
const LIGHT_ROLES: PartyRoleCode[] = ['RIVERAIN', 'OCCUPANT'];

export function requiredProofs(partyType: PartyTypeCode, role: PartyRoleCode): ProofRequirement[] {
  if (LIGHT_ROLES.includes(role)) return [];
  const out: ProofRequirement[] = [];
  if (partyType === 'PERSONNE_PHYSIQUE') out.push({ anyOf: ['PIECE_IDENTITE'], label: PROOF_LABELS.PIECE_IDENTITE });
  else if (partyType === 'PERSONNE_MORALE') out.push({ anyOf: ['RCCM', 'STATUTS'], label: 'Statuts ou extrait RCCM' });
  if (role === 'MANDATAIRE') out.push({ anyOf: ['PROCURATION'], label: PROOF_LABELS.PROCURATION });
  if (role === 'AYANT_DROIT') out.push({ anyOf: ['ACTE_NOTORIETE', 'JUGEMENT_HEREDITE'], label: 'Acte de notoriété ou jugement d’hérédité' });
  return out;
}

export interface ProofLike {
  kind: ProofKindCode;
  validUntil?: Date | null;
  /** Justificatif rattaché à un rôle précis (procuration d'un dossier) ; null = valable pour tous les dossiers. */
  dossierPartyId?: string | null;
}

/**
 * Justificatifs manquants pour un rôle donné. Les pièces expirées ne comptent pas ; une pièce rattachée à un autre rôle
 * (procuration donnée pour un autre dossier) non plus.
 */
export function missingProofs(partyType: PartyTypeCode, role: PartyRoleCode, proofs: ProofLike[], dossierPartyId: string | null = null, now = new Date()): ProofRequirement[] {
  const usable = proofs.filter((p) => (!p.validUntil || p.validUntil >= startOfDay(now)) && (!p.dossierPartyId || p.dossierPartyId === dossierPartyId));
  return requiredProofs(partyType, role).filter((req) => !usable.some((p) => req.anyOf.includes(p.kind)));
}

function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Code d'une partie : PT-NNNNNN. */
export function partyCode(n: number): string {
  return `PT-${String(n).padStart(6, '0')}`;
}

/** Forme comparable d'un numéro (pièce, téléphone) : chiffres et lettres seulement, majuscules. */
export function compactId(v: string | null | undefined): string | null {
  if (!v) return null;
  const c = v.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c || null;
}

/** Téléphone ivoirien comparable : 10 derniers chiffres (préfixe +225 / 00225 ignoré). */
export function compactPhone(v: string | null | undefined): string | null {
  if (!v) return null;
  const digits = v.replace(/\D/g, '');
  return digits ? digits.slice(-10) : null;
}

/** Nom comparable : sans accents, majuscules, espaces réduits. */
export function compactName(v: string | null | undefined): string {
  return (v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}
