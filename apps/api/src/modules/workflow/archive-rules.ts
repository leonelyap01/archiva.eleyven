import { createHash } from 'node:crypto';

/**
 * Règles pures de l'archivage probant (CDC ARCHIVA v2.2) :
 * - détection de la conformité PDF/A (ISO 19005 : XMP pdfaid:part + pdfaid:conformance) ;
 * - numérotation des bordereaux de versement BV-AAAA-NNNNN ;
 * - sérialisation canonique et calcul d'empreinte SHA-256 du manifeste d'archive.
 */

export interface PdfAInspection {
  isPdf: boolean;
  pdfA: boolean | null;
  part: string | null;
  conformance: string | null;
  label: string | null;
}

/**
 * Inspecte un fichier binaire pour vérifier s'il s'agit d'un PDF et s'il porte une déclaration PDF/A (XMP pdfaid).
 * Reconnaît les formes élément (`<pdfaid:part>1</pdfaid:part>`) et attribut (`pdfaid:part="1"`).
 */
export function inspectPdfA(buf: Buffer, mimeType?: string | null): PdfAInspection {
  const headerIsPdf = buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
  const isPdf = headerIsPdf || (mimeType ?? '').toLowerCase() === 'application/pdf';
  if (!isPdf) return { isPdf: false, pdfA: null, part: null, conformance: null, label: null };
  // Les métadonnées XMP sont en clair (UTF-8 / ASCII) dans le flux PDF.
  const text = buf.toString('latin1');
  const partMatch =
    text.match(/<pdfaid:part>\s*([1-4])\s*<\/pdfaid:part>/i) ??
    text.match(/pdfaid:part\s*=\s*["']([1-4])["']/i);
  const confMatch =
    text.match(/<pdfaid:conformance>\s*([ABUabuef]{1,2})\s*<\/pdfaid:conformance>/i) ??
    text.match(/pdfaid:conformance\s*=\s*["']([ABUabuef]{1,2})["']/i);
  if (!partMatch) return { isPdf: true, pdfA: false, part: null, conformance: null, label: null };
  const part = partMatch[1];
  const conformance = confMatch ? confMatch[1].toUpperCase() : null;
  const label = conformance ? `PDF/A-${part}${conformance}` : `PDF/A-${part}`;
  return { isPdf: true, pdfA: true, part, conformance, label };
}

/** Numéro de bordereau de versement : BV-AAAA-NNNNN. */
export function archiveSlipNumber(year: number, n: number): string {
  return `BV-${year}-${String(n).padStart(5, '0')}`;
}

/** Sérialisation JSON déterministe (clés triées récursivement) pour scellement cryptographique. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

/** Empreinte SHA-256 hexadécimale du manifeste d'archive probante. */
export function computeArchiveManifestHash(manifest: unknown): string {
  return createHash('sha256').update(canonicalJson(manifest), 'utf8').digest('hex');
}
