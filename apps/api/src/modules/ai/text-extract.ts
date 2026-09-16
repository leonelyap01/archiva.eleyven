import { inflateRawSync, inflateSync } from 'node:zlib';

/**
 * Extraction du texte des fichiers GED pour la recherche documentaire (sans dépendance externe).
 * Formats : texte, CSV, JSON/GeoJSON, XML/HTML, DOCX, ODT, PDF (texte natif ; les PDF scannés
 * n'ont pas de texte et sont signalés comme tels — pas d'OCR).
 */

export type ExtractionStatus = 'OK' | 'EMPTY' | 'UNSUPPORTED' | 'FAILED';
export interface Extraction {
  status: ExtractionStatus;
  text: string;
  method: string;
}

/** Taille maximale de texte conservée par document (caractères). */
export const MAX_TEXT = 200_000;

const clean = (s: string) =>
  s
    .replace(/\u0000/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, MAX_TEXT);

const decodeEntities = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');

/** Texte d'un document XML/HTML : balises de paragraphe → sauts de ligne, reste supprimé. */
export function xmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(w:p|text:p|text:h|p|div|li|tr|h\d)>/gi, '\n')
      .replace(/<(w:tab|text:tab|br)\b[^>]*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ''),
  );
}

function utf8(buf: Buffer): string {
  const s = buf.toString('utf8');
  // Fichier probablement en Latin-1 (Windows) si le décodage UTF-8 produit des caractères de remplacement.
  return s.includes('\uFFFD') ? buf.toString('latin1') : s.replace(/^\uFEFF/, '');
}

/** Lecture minimale d'une archive ZIP (répertoire central) : renvoie le contenu d'une entrée. */
export function readZipEntry(buf: Buffer, name: string): Buffer | null {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const entryName = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (entryName === name) {
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      return null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function decodePdfString(s: string): string {
  // Chaîne littérale PDF : séquences d'échappement et octaux.
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') {
      bytes.push(s.charCodeAt(i) & 0xff);
      continue;
    }
    const n = s[++i];
    const map: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
    if (n in map) bytes.push(map[n]);
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) oct += s[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    }
  }
  const buf = Buffer.from(bytes);
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return buf.subarray(2).swap16().toString('utf16le');
  return buf.toString('latin1');
}

function decodePdfHex(h: string): string {
  const hex = h.replace(/\s+/g, '');
  const buf = Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return buf.subarray(2).swap16().toString('utf16le');
  // Polices composites (Identity-H) : sans table ToUnicode le texte n'est pas récupérable.
  return /^[\x20-\x7e\s]*$/.test(buf.toString('latin1')) ? buf.toString('latin1') : '';
}

/** Texte des opérateurs Tj / TJ / ' / " des flux de contenu d'un PDF (au mieux). */
export function pdfToText(buf: Buffer): string {
  const raw = buf.toString('latin1');
  const out: string[] = [];
  const streamRe = /<<((?:(?!>>\s*stream)[\s\S])*)>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw))) {
    const dict = m[1];
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    if (/\/Subtype\s*\/Image|\/Type\s*\/XObject|\/FontFile/.test(dict)) continue;
    let data = buf.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = inflateSync(data);
      } catch {
        continue;
      }
    } else if (/\/Filter/.test(dict)) continue;
    const content = data.toString('latin1');
    if (!/\bBT\b/.test(content)) continue;
    const blocks = content.match(/BT[\s\S]*?ET/g) ?? [];
    for (const block of blocks) {
      const parts: string[] = [];
      const tokenRe = /\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]+>|\bT\*|\bTd\b|\bTD\b|'/g;
      let t: RegExpExecArray | null;
      while ((t = tokenRe.exec(block))) {
        const tok = t[0];
        if (tok.startsWith('(')) parts.push(decodePdfString(tok.slice(1, -1)));
        else if (tok.startsWith('<')) parts.push(decodePdfHex(tok.slice(1, -1)));
        else parts.push('\n');
      }
      out.push(parts.join('').replace(/\n+/g, '\n'));
    }
  }
  return out.join('\n');
}

export function extractText(buf: Buffer, mimeType: string, fileName: string): Extraction {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const mime = mimeType.toLowerCase();
  try {
    // Formats conteneurs d'abord : leur type MIME contient souvent « xml ».
    if (ext === 'docx' || mime.includes('wordprocessingml')) {
      const xml = readZipEntry(buf, 'word/document.xml');
      return xml ? result(xmlToText(xml.toString('utf8')), 'docx') : { status: 'FAILED', text: '', method: 'docx' };
    }
    if (ext === 'odt' || mime.includes('opendocument.text')) {
      const xml = readZipEntry(buf, 'content.xml');
      return xml ? result(xmlToText(xml.toString('utf8')), 'odt') : { status: 'FAILED', text: '', method: 'odt' };
    }
    if (ext === 'pdf' || mime === 'application/pdf') return result(pdfToText(buf), 'pdf');
    if (mime.startsWith('text/') || ['txt', 'csv', 'md', 'json', 'geojson', 'kml', 'gml', 'xml', 'html', 'htm', 'dxf'].includes(ext) || mime.includes('json') || mime.endsWith('/xml') || mime.endsWith('+xml')) {
      const text = utf8(buf);
      const isMarkup = ['xml', 'html', 'htm', 'kml', 'gml'].includes(ext) || mime.includes('html') || mime.endsWith('xml');
      return result(isMarkup ? xmlToText(text) : text, isMarkup ? 'markup' : 'text');
    }
    return { status: 'UNSUPPORTED', text: '', method: 'none' };
  } catch {
    return { status: 'FAILED', text: '', method: ext || mime };
  }
}

function result(text: string, method: string): Extraction {
  const t = clean(text);
  return { status: t.length ? 'OK' : 'EMPTY', text: t, method };
}
