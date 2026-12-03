import { archiveSlipNumber, canonicalJson, computeArchiveManifestHash, inspectPdfA } from './archive-rules';

describe('archivage probant (PDF/A et bordereau de versement)', () => {
  it('numérote les bordereaux de versement BV-AAAA-NNNNN', () => {
    expect(archiveSlipNumber(2026, 7)).toBe('BV-2026-00007');
  });

  it('détecte les fichiers non-PDF, PDF simples et PDF/A (élément et attribut XMP)', () => {
    expect(inspectPdfA(Buffer.from('hello'), 'text/plain')).toEqual({ isPdf: false, pdfA: null, part: null, conformance: null, label: null });

    const plainPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'latin1');
    expect(inspectPdfA(plainPdf, 'application/pdf')).toEqual({ isPdf: true, pdfA: false, part: null, conformance: null, label: null });

    const pdfA1b = Buffer.from(
      '%PDF-1.4\n<x:xmpmeta><rdf:Description xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>1</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description></x:xmpmeta>\n%%EOF',
      'latin1',
    );
    expect(inspectPdfA(pdfA1b, 'application/pdf')).toEqual({ isPdf: true, pdfA: true, part: '1', conformance: 'B', label: 'PDF/A-1B' });

    const pdfA2u = Buffer.from(
      '%PDF-1.7\n<rdf:Description pdfaid:part="2" pdfaid:conformance="u"/>\n%%EOF',
      'latin1',
    );
    expect(inspectPdfA(pdfA2u, 'application/pdf')).toEqual({ isPdf: true, pdfA: true, part: '2', conformance: 'U', label: 'PDF/A-2U' });
  });

  it('calcule une empreinte SHA-256 déterministe indépendante de l’ordre des clés', () => {
    const a = { b: 1, a: { y: 2, x: [3, 4] } };
    const b = { a: { x: [3, 4], y: 2 }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(computeArchiveManifestHash(a)).toBe(computeArchiveManifestHash(b));
    expect(computeArchiveManifestHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});
