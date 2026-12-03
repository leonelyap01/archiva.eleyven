/**
 * Fiche parcelle (CDC ARCHIVA v2.2 §30.1, EF-FO-01 et EF-FO-03) : normalisation et contrôle de format des
 * références officielles, identifiant ARCHIVA. Fonctions pures, testées unitairement.
 */

export type OfficialRefKind = 'titleNumber' | 'acdNumber' | 'landCertificate' | 'allocationLetter' | 'blockNumber' | 'lotNumber' | 'cadastralRef';

export const OFFICIAL_REF_LABELS: Record<OfficialRefKind, string> = {
  titleNumber: 'Titre foncier',
  acdNumber: 'ACD',
  landCertificate: 'Certificat foncier',
  allocationLetter: 'Lettre d’attribution',
  blockNumber: 'Îlot',
  lotNumber: 'Lot',
  cadastralRef: 'Référence cadastrale',
};

/** Formats par défaut (paramétrables : `parcel.format.<champ>`). Insensibles à la casse après normalisation. */
export const DEFAULT_REF_PATTERNS: Partial<Record<OfficialRefKind, string>> = {
  titleNumber: '^[0-9]{1,8}(/[A-Z0-9]{1,8})?$',
  acdNumber: '^[A-Z0-9][A-Z0-9./-]{0,39}$',
  landCertificate: '^[A-Z0-9][A-Z0-9./-]{0,39}$',
  blockNumber: '^[A-Z0-9-]{1,10}$',
  lotNumber: '^[A-Z0-9-]{1,10}$',
};

const PREFIXES: Partial<Record<OfficialRefKind, RegExp>> = {
  titleNumber: /^(T\.?F\.?|TITRE\s+FONCIER)\s*/,
  acdNumber: /^A\.?C\.?D\.?\s*/,
  landCertificate: /^(C\.?F\.?|CERTIFICAT\s+FONCIER)\s*/,
  blockNumber: /^(ILOT|ÎLOT)\s*/,
  lotNumber: /^LOT\s*/,
};

/**
 * Forme canonique d'une référence officielle : majuscules, espaces réduits, préfixe usuel (« TF », « ACD », « n° »)
 * retiré, de sorte que « TF n° 12 345 » et « 12345 » désignent le même titre.
 */
export function normalizeOfficialRef(kind: OfficialRefKind, value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  let v = value.normalize('NFC').toUpperCase().trim().replace(/\s+/g, ' ');
  const prefix = PREFIXES[kind];
  if (prefix) v = v.replace(prefix, '');
  v = v.replace(/^(N°|NO\.?|N\.)\s*/, '').trim();
  if (kind === 'titleNumber' || kind === 'blockNumber' || kind === 'lotNumber') v = v.replace(/(\d)\s+(?=\d)/g, '$1');
  if (kind === 'titleNumber') v = v.replace(/\s*\/\s*/, '/');
  return v || null;
}

export interface FormatIssue {
  field: OfficialRefKind;
  label: string;
  value: string;
}

/** Références au format invalide (EF-FO-03). Un motif mal formé dans les paramètres est ignoré. */
export function invalidRefs(refs: Partial<Record<OfficialRefKind, string | null | undefined>>, patterns: Partial<Record<OfficialRefKind, string>> = DEFAULT_REF_PATTERNS): FormatIssue[] {
  const out: FormatIssue[] = [];
  for (const [field, raw] of Object.entries(refs) as [OfficialRefKind, string | null | undefined][]) {
    if (!raw) continue;
    const pattern = patterns[field];
    if (!pattern) continue;
    let re: RegExp;
    try {
      re = new RegExp(pattern, 'i');
    } catch {
      continue;
    }
    const v = normalizeOfficialRef(field, raw) ?? '';
    const needsDigit = field === 'acdNumber' || field === 'landCertificate';
    if (!re.test(v) || (needsDigit && !/\d/.test(v))) out.push({ field, label: OFFICIAL_REF_LABELS[field], value: raw });
  }
  return out;
}

/** Identifiant ARCHIVA de la fiche parcelle : PAR-AAAA-NNNNNN. */
export function parcelArchivaId(year: number, n: number): string {
  return `PAR-${year}-${String(n).padStart(6, '0')}`;
}

export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type ParcelAlertCode = 'DUPLICATE_REFERENCE' | 'CONCURRENT_PROCEDURE' | 'DISPUTE' | 'INVALID_FORMAT' | 'OVERLAP';

export interface ParcelAlert {
  code: ParcelAlertCode;
  severity: AlertSeverity;
  message: string;
  dossiers?: { id: string; reference: string; title?: string; state?: string }[];
  landObjects?: { id: string; reference: string; archivaId: string | null; overlapSqm?: number }[];
}

/** Recouvrement significatif : au moins 1 m² et 1 % de la plus petite des deux emprises. */
export function significantOverlap(overlapSqm: number, areaA: number | null, areaB: number | null): boolean {
  if (!(overlapSqm >= 1)) return false;
  const smaller = Math.min(areaA ?? Infinity, areaB ?? Infinity);
  return !Number.isFinite(smaller) || overlapSqm >= smaller * 0.01;
}

/** Ordre d'affichage : critique d'abord. */
export function sortAlerts(alerts: ParcelAlert[]): ParcelAlert[] {
  const rank: Record<AlertSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return [...alerts].sort((a, b) => rank[a.severity] - rank[b.severity]);
}
