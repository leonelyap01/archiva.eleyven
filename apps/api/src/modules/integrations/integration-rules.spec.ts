import { buildIcs, buildJournal, generateApiKey, generateCalendarToken, InvoiceForJournal, isPrivateAddress, journalCsv, nextAttempt, openSecret, parseApiKey, parseCalendarToken, sealSecret, signWebhook, verifyWebhook, webhookPayload } from './integration-rules';

const plan = { clients: '411100', sales: '706100', vat: '443100', bank: '521100', cash: '571100', mobileMoney: '521500', salesJournal: 'VT', treasuryJournal: 'BQ' };
const d = (s: string) => new Date(s);

describe('intégrations — clés, secrets, signatures', () => {
  it('génère et reconnaît une clé d’API sans la conserver', () => {
    const k = generateApiKey('ngono-topographie');
    expect(k.key).toMatch(/^sgt_ngono-topographie\./);
    expect(k.prefix.length).toBeLessThan(k.key.length);
    expect(parseApiKey(k.key)).toEqual({ tenant: 'ngono-topographie', hash: k.hash });
    expect(parseApiKey(`${k.key}x`)?.hash).not.toBe(k.hash);
    expect(parseApiKey('Bearer n-importe-quoi')).toBeNull();
    const c = generateCalendarToken('demo');
    expect(parseCalendarToken(c.token)).toEqual({ tenant: 'demo', hash: c.hash });
    expect(parseCalendarToken('demo./../../etc')).toBeNull();
  });

  it('chiffre les secrets de webhook et refuse une clé erronée', () => {
    const sealed = sealSecret('whsec_abc', 'cle-plateforme');
    expect(sealed).not.toContain('whsec_abc');
    expect(openSecret(sealed, 'cle-plateforme')).toBe('whsec_abc');
    expect(() => openSecret(sealed, 'autre-cle')).toThrow();
  });

  it('signe les webhooks (HMAC horodaté) et rejette rejeu et falsification', () => {
    const body = JSON.stringify({ id: 'e1', type: 'DOSSIER.CLOSED' });
    const header = signWebhook(body, 'secret', 1_800_000_000);
    expect(verifyWebhook(body, header, 'secret', 300, 1_800_000_100)).toBe(true);
    expect(verifyWebhook(body, header, 'secret', 300, 1_800_000_400)).toBe(false);
    expect(verifyWebhook(body.replace('CLOSED', 'CREATED'), header, 'secret', 300, 1_800_000_000)).toBe(false);
    expect(verifyWebhook(body, header, 'autre', 300, 1_800_000_000)).toBe(false);
  });

  it('ne publie que les champs autorisés de l’événement', () => {
    const p = webhookPayload({ eventId: 'e1', eventType: 'INVOICE.ISSUED', occurredAt: d('2026-09-18T08:00:00Z'), tenant: 'demo', dossier: { reference: 'SIG-SG-2026-00001', status: 'EN_COURS' }, newState: { number: 'FAC-2026-00001', total: 590000, status: 'EMISE', clientPhone: '+225 07' } });
    expect(p.data).toEqual({ number: 'FAC-2026-00001', total: 590000 });
    expect(JSON.stringify(p)).not.toContain('+225');
  });

  it('espace les relances puis abandonne', () => {
    const now = d('2026-09-18T08:00:00Z');
    expect(nextAttempt(1, now)).toEqual(d('2026-09-18T08:01:00Z'));
    expect(nextAttempt(8, now)).toEqual(d('2026-09-19T08:00:00Z'));
    expect(nextAttempt(9, now)).toBeNull();
  });

  it('interdit les adresses internes comme destination (SSRF)', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.10', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ['41.66.10.2', '8.8.8.8', '2001:4860::8888']) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('export comptable SYSCOHADA', () => {
  const invoice = (over: Partial<InvoiceForJournal> = {}): InvoiceForJournal => ({ number: 'FAC-2026-00012', issuedAt: d('2026-09-02T10:00:00Z'), cancelledAt: null, subtotal: 500000, taxAmount: 90000, total: 590000, clientCode: 'CL-000001', clientName: 'Kouakou Joseph', dossier: 'SIG-SG-2026-00012', payments: [], ...over });
  const from = d('2026-09-01T00:00:00Z');
  const to = d('2026-09-30T23:59:59Z');
  const balanced = (lines: ReturnType<typeof buildJournal>) => {
    const byPiece = new Map<string, number>();
    for (const l of lines) byPiece.set(l.piece, Math.round(((byPiece.get(l.piece) ?? 0) + l.debit - l.credit) * 100) / 100);
    return [...byPiece.values()].every((v) => v === 0);
  };

  it('passe la vente et les règlements selon le moyen de paiement', () => {
    const lines = buildJournal([invoice({ payments: [{ paidAt: d('2026-09-10T00:00:00Z'), amount: 300000, method: 'MOBILE_MONEY', reference: 'OM-77', cancelledAt: null }, { paidAt: d('2026-09-20T00:00:00Z'), amount: 290000, method: 'ESPECES', reference: null, cancelledAt: null }] })], plan, from, to);
    expect(lines.filter((l) => l.journal === 'VT').map((l) => [l.account, l.debit, l.credit])).toEqual([['411100', 590000, 0], ['706100', 0, 500000], ['443100', 0, 90000]]);
    expect(lines.filter((l) => l.journal === 'BQ').map((l) => [l.account, l.debit, l.credit])).toEqual([['521500', 300000, 0], ['411100', 0, 300000], ['571100', 290000, 0], ['411100', 0, 290000]]);
    expect(balanced(lines)).toBe(true);
  });

  it('extourne une facture ou un règlement annulés, et respecte la période', () => {
    const lines = buildJournal([invoice({ issuedAt: d('2026-08-28T00:00:00Z'), cancelledAt: d('2026-09-05T00:00:00Z') }), invoice({ number: 'FAC-2026-00013', payments: [{ paidAt: d('2026-09-03T00:00:00Z'), amount: 100000, method: 'VIREMENT', reference: null, cancelledAt: d('2026-09-04T00:00:00Z') }] })], plan, from, to);
    expect(lines.some((l) => l.piece === 'FAC-2026-00012')).toBe(false);
    expect(lines.filter((l) => l.piece === 'FAC-2026-00012-AN').map((l) => [l.account, l.debit, l.credit])).toEqual([['411100', 0, 590000], ['706100', 500000, 0], ['443100', 90000, 0]]);
    expect(lines.filter((l) => l.piece === 'FAC-2026-00013-R1-AN').map((l) => [l.account, l.debit, l.credit])).toEqual([['521100', 0, 100000], ['411100', 100000, 0]]);
    expect(balanced(lines)).toBe(true);
    const csv = journalCsv(lines);
    expect(csv.split('\r\n')[0]).toBe('\uFEFFjournal;date;piece;compte;compte_tiers;libelle;debit;credit;dossier');
    expect(csv).toContain('VT;2026-09-05;"FAC-2026-00012-AN";411100;CL-000001;"Annulation facture FAC-2026-00012";;590000,00;SIG-SG-2026-00012');
  });
});

describe('agenda ICS', () => {
  it('produit un calendrier conforme (échappement, repli des lignes, rappel)', () => {
    const ics = buildIcs('SIGTAF — Awa', [{ uid: 'a1', title: 'Échéance : Bornage, lot A; Angré', description: 'Ligne 1\nLigne 2 avec un texte suffisamment long pour dépasser la limite de soixante-quinze octets par ligne', due: d('2026-09-20T17:00:00Z'), url: 'https://demo.sigtaf.ci/dossiers/x' }], d('2026-09-18T08:00:00Z'));
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20260920T160000Z');
    expect(ics).toContain('SUMMARY:Échéance : Bornage\\, lot A\\; Angré');
    expect(ics).toContain('TRIGGER:-PT24H');
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});
