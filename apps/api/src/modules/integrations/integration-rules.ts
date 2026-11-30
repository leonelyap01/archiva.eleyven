import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/** Règles des intégrations (L9) — fonctions pures et testées. */

// --- Clés d'API ------------------------------------------------------------------------

/** Clé d'API : « sgt_<code cabinet>.<secret> » ; seul un hachage SHA-256 est conservé. */
export function generateApiKey(tenantSlug: string): { key: string; prefix: string; hash: string } {
  const secret = randomBytes(32).toString('base64url');
  const key = `sgt_${tenantSlug}.${secret}`;
  return { key, prefix: `sgt_${tenantSlug}.${secret.slice(0, 8)}`, hash: sha256(key) };
}

export function parseApiKey(raw: string | undefined): { tenant: string; hash: string } | null {
  const m = raw?.trim().match(/^sgt_([a-z0-9][a-z0-9-]{1,38})\.([A-Za-z0-9_-]{40,60})$/);
  return m ? { tenant: m[1], hash: sha256(raw!.trim()) } : null;
}

/** Jeton d'agenda : « <code cabinet>.<secret> » (lien personnel, révocable). */
export function generateCalendarToken(tenantSlug: string): { token: string; hash: string } {
  const token = `${tenantSlug}.${randomBytes(24).toString('base64url')}`;
  return { token, hash: sha256(token) };
}

export function parseCalendarToken(raw: string): { tenant: string; hash: string } | null {
  const m = raw.match(/^([a-z0-9][a-z0-9-]{1,38})\.([A-Za-z0-9_-]{30,40})$/);
  return m ? { tenant: m[1], hash: sha256(raw) } : null;
}

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

export const API_SCOPES = {
  'dossiers:read': 'Consulter les dossiers et leur avancement',
  'dossiers:create': 'Déposer des demandes de dossier',
  'accounting:read': 'Exporter le journal comptable',
} as const;
export type ApiScope = keyof typeof API_SCOPES;

// --- Secrets chiffrés ------------------------------------------------------------------

/** Chiffre un secret (AES-256-GCM) avec une clé dérivée de la clé de données de la plateforme. */
export function sealSecret(plain: string, masterKey: string): string {
  const key = createHash('sha256').update(`sigtaf-secret:${masterKey}`).digest();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${enc.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}

export function openSecret(sealed: string, masterKey: string): string {
  const [v, iv, enc, tag] = sealed.split('.');
  if (v !== 'v1' || !iv || !enc || !tag) throw new Error('Secret illisible');
  const key = createHash('sha256').update(`sigtaf-secret:${masterKey}`).digest();
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}

// --- Webhooks --------------------------------------------------------------------------

/** Événements publiables (catalogue restreint : aucune donnée financière détaillée ni personnelle). */
export const WEBHOOK_EVENTS: Record<string, string> = {
  'DOSSIER.CREATED': 'Dossier créé',
  'DOSSIER.QUALIFIED': 'Qualification validée',
  'DOSSIER.CLOSED': 'Dossier clôturé',
  'DOSSIER.CANCELLED': 'Dossier annulé',
  'DOSSIER.REOPENED': 'Dossier réouvert',
  'STEP.ACTIVATED': 'Étape activée',
  'STEP.COMPLETED': 'Étape terminée',
  'DECISION.VALIDATION': 'Décision de validation',
  'DOCUMENT.VALIDATED': 'Document validé',
  'INVOICE.ISSUED': 'Facture émise',
  'PAYMENT.RECORDED': 'Règlement enregistré',
  'ESCALATION.CREATED': 'Escalade déclenchée',
};

/** Champs repris de l'état d'un événement dans la charge utile (liste blanche par type). */
const DATA_FIELDS: Record<string, string[]> = {
  'DOSSIER.CREATED': ['reference', 'title'],
  'DOSSIER.QUALIFIED': ['status'],
  'DOSSIER.CLOSED': ['status'],
  'DOSSIER.CANCELLED': ['status'],
  'DOSSIER.REOPENED': ['status'],
  'STEP.ACTIVATED': ['stepName', 'position', 'dueAt'],
  'STEP.COMPLETED': ['stepName', 'position'],
  'DECISION.VALIDATION': ['result', 'stepName', 'cycle'],
  'DOCUMENT.VALIDATED': ['title', 'version'],
  'INVOICE.ISSUED': ['number', 'total', 'dueAt'],
  'PAYMENT.RECORDED': ['amount', 'paidAt'],
  'ESCALATION.CREATED': ['trigger', 'level', 'stepName'],
};

export function webhookPayload(input: { eventId: string; eventType: string; occurredAt: Date; tenant: string; dossier: { reference: string; status: string } | null; newState: unknown }) {
  const state = input.newState && typeof input.newState === 'object' && !Array.isArray(input.newState) ? (input.newState as Record<string, unknown>) : {};
  const data = Object.fromEntries((DATA_FIELDS[input.eventType] ?? []).filter((f) => state[f] !== undefined).map((f) => [f, state[f]]));
  return { id: input.eventId, type: input.eventType, occurredAt: input.occurredAt.toISOString(), cabinet: input.tenant, dossier: input.dossier, data };
}

/** En-tête de signature « t=<horodatage>,v1=<HMAC-SHA256 hex de "t.corps"> » (anti-rejeu côté récepteur). */
export function signWebhook(body: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** Vérification côté récepteur (fournie aux intégrateurs dans la documentation). */
export function verifyWebhook(body: string, header: string, secret: string, toleranceSeconds = 300, now = Math.floor(Date.now() / 1000)): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now - t) > toleranceSeconds || !parts.v1) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
  const got = Buffer.from(parts.v1);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

/** Délais de relance après échec (minutes) ; au-delà, la livraison est abandonnée. */
export const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720, 1440];

export function nextAttempt(attempts: number, now = new Date()): Date | null {
  const m = RETRY_MINUTES[attempts - 1];
  return m === undefined ? null : new Date(now.getTime() + m * 60_000);
}

/** Adresse interne ou réservée : interdite comme destination de webhook (protection SSRF). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

// --- Export comptable SYSCOHADA --------------------------------------------------------

export interface AccountingPlan {
  clients: string;
  sales: string;
  vat: string;
  bank: string;
  cash: string;
  mobileMoney: string;
  salesJournal: string;
  treasuryJournal: string;
}

export interface JournalLine {
  journal: string;
  date: string;
  piece: string;
  account: string;
  thirdParty: string;
  label: string;
  debit: number;
  credit: number;
  dossier: string;
}

export interface InvoiceForJournal {
  number: string;
  issuedAt: Date;
  cancelledAt: Date | null;
  subtotal: number;
  taxAmount: number;
  total: number;
  clientCode: string;
  clientName: string;
  dossier: string;
  payments: { paidAt: Date; amount: number; method: string; reference: string | null; cancelledAt: Date | null }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const inRange = (d: Date, from: Date, to: Date) => d >= from && d <= to;

/**
 * Écritures SYSCOHADA de la période : facture émise → 411 (TTC) au débit, 706 (HT) et 443 (TVA) au
 * crédit ; facture annulée → extourne ; règlement → trésorerie (banque, caisse, mobile money) au
 * débit, 411 au crédit ; règlement annulé → extourne. Chaque pièce est équilibrée.
 */
export function buildJournal(invoices: InvoiceForJournal[], plan: AccountingPlan, from: Date, to: Date): JournalLine[] {
  const lines: JournalLine[] = [];
  const treasury = (method: string) => (method === 'ESPECES' ? plan.cash : method === 'MOBILE_MONEY' ? plan.mobileMoney : plan.bank);
  for (const inv of invoices) {
    const client = `${inv.clientCode}`;
    const sale = (date: Date, piece: string, label: string, sign: 1 | -1) => {
      const e = (account: string, thirdParty: string, debit: number, credit: number) => lines.push({ journal: plan.salesJournal, date: day(date), piece, account, thirdParty, label, debit: r2(debit), credit: r2(credit), dossier: inv.dossier });
      if (sign === 1) {
        e(plan.clients, client, inv.total, 0);
        e(plan.sales, '', 0, inv.subtotal);
        if (inv.taxAmount) e(plan.vat, '', 0, inv.taxAmount);
      } else {
        e(plan.clients, client, 0, inv.total);
        e(plan.sales, '', inv.subtotal, 0);
        if (inv.taxAmount) e(plan.vat, '', inv.taxAmount, 0);
      }
    };
    if (inRange(inv.issuedAt, from, to)) sale(inv.issuedAt, inv.number, `Facture ${inv.number} — ${inv.clientName}`, 1);
    if (inv.cancelledAt && inRange(inv.cancelledAt, from, to)) sale(inv.cancelledAt, `${inv.number}-AN`, `Annulation facture ${inv.number}`, -1);
    inv.payments.forEach((p, i) => {
      const piece = `${inv.number}-R${i + 1}`;
      const e = (date: Date, pc: string, account: string, thirdParty: string, debit: number, credit: number, label: string) => lines.push({ journal: plan.treasuryJournal, date: day(date), piece: pc, account, thirdParty, label, debit: r2(debit), credit: r2(credit), dossier: inv.dossier });
      const label = `Règlement ${inv.number}${p.reference ? ` (${p.reference})` : ''}`;
      if (inRange(p.paidAt, from, to)) {
        e(p.paidAt, piece, treasury(p.method), '', p.amount, 0, label);
        e(p.paidAt, piece, plan.clients, client, 0, p.amount, label);
      }
      if (p.cancelledAt && inRange(p.cancelledAt, from, to)) {
        e(p.cancelledAt, `${piece}-AN`, treasury(p.method), '', 0, p.amount, `Annulation ${label}`);
        e(p.cancelledAt, `${piece}-AN`, plan.clients, client, p.amount, 0, `Annulation ${label}`);
      }
    });
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.journal.localeCompare(b.journal) || a.piece.localeCompare(b.piece));
}

export function journalCsv(lines: JournalLine[]): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const amount = (n: number) => (n ? n.toFixed(2).replace('.', ',') : '');
  const rows = ['journal;date;piece;compte;compte_tiers;libelle;debit;credit;dossier', ...lines.map((l) => [l.journal, l.date, esc(l.piece), l.account, l.thirdParty, esc(l.label), amount(l.debit), amount(l.credit), l.dossier].join(';'))];
  return '\uFEFF' + rows.join('\r\n');
}

// --- Agenda ICS ------------------------------------------------------------------------

export interface CalendarItem {
  uid: string;
  title: string;
  description: string;
  due: Date;
  url: string;
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Plie les lignes à 75 octets (RFC 5545 §3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let n = 75;
    while (Buffer.byteLength(rest.slice(0, n)) > 75) n--;
    out.push(rest.slice(0, n));
    rest = ` ${rest.slice(n)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

/** Calendrier des échéances (une heure avant l'échéance, rappel 24 h avant). */
export function buildIcs(name: string, items: CalendarItem[], now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ARCHIVA//Échéances//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(name)}`, 'X-WR-TIMEZONE:Africa/Abidjan'];
  for (const i of items) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${i.uid}@sigtaf`,
      `DTSTAMP:${icsDate(now)}`,
      `DTSTART:${icsDate(new Date(i.due.getTime() - 3_600_000))}`,
      `DTEND:${icsDate(i.due)}`,
      `SUMMARY:${icsText(i.title)}`,
      `DESCRIPTION:${icsText(i.description)}`,
      `URL:${i.url}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT24H',
      `DESCRIPTION:${icsText(i.title)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
