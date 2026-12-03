/**
 * Numérotation des dossiers, CDC v2.2 §7.3 et ADM-CB-08 : ARC-[CODE CABINET]-[TYPE]-[AAAA]-[N° séquentiel],
 * par exemple ARC-GEX01-MOR-2026-00125. Le numéro est unique et jamais réutilisé, même pour un dossier annulé.
 */

export interface NumberingSettings {
  prefix: string;
  cabinetCode: string;
  yearlyReset: boolean;
}

const clean = (v: string, max: number) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, max);

/** Code du cabinet dans la numérotation : saisi par l'administrateur, à défaut dérivé du code de connexion. */
export function cabinetCode(configured: string | null | undefined, tenantSlug: string): string {
  return clean(configured?.trim() || tenantSlug, 10) || 'CAB';
}

/** Code court du type de dossier (MOR, FUS, IMM, COP, CDL…), à défaut les trois premières lettres de son code. */
export function typeCode(refCode: string | null | undefined, serviceCode: string): string {
  return clean(refCode || serviceCode, 6).slice(0, refCode ? 6 : 3) || 'DOS';
}

export function numberingPrefix(prefix: string | null | undefined): string {
  return clean(prefix ?? '', 6) || 'ARC';
}

/** Clé du compteur : un compteur par année, ou un compteur unique si la numérotation ne repart pas à zéro. */
export function sequenceKey(year: number, yearlyReset: boolean): string {
  return yearlyReset ? `DOSSIER:${year}` : 'DOSSIER:ALL';
}

export function formatReference(parts: { prefix: string; cabinet: string; type: string; year: number; n: number }): string {
  return `${parts.prefix}-${parts.cabinet}-${parts.type}-${parts.year}-${String(parts.n).padStart(5, '0')}`;
}

/** Préfixe « ARC-CABINET-TYPE- » d'une référence, sans l'année ni le numéro (pour les codes dérivés, ex. NC-…). */
export function referenceStem(reference: string): string {
  return reference.replace(/^[A-Z]+-/, '');
}
