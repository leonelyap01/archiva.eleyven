import { MailDirection, MailStatus, PhysicalFileStatus } from '@prisma/client';

/**
 * Règles pures des originaux papier (CDC ARCHIVA v2.2 §9.5) et du registre du courrier (§15.3).
 */

export const DAY_MS = 86_400_000;

/** Code imprimé sur l'étiquette QR d'une chemise : OR-NNNNNN. */
export function physicalCode(n: number): string {
  return `OR-${String(n).padStart(6, '0')}`;
}

/** Normalise un code saisi ou lu (minuscules, espaces, URL complète du QR). */
export function normalizePhysicalCode(raw: string): string | null {
  const m = /OR-?\s*(\d{1,9})/i.exec(raw.trim());
  return m ? physicalCode(Number(m[1])) : null;
}

export interface Location {
  room?: string | null;
  cabinet?: string | null;
  shelf?: string | null;
  box?: string | null;
}

export function locationLabel(l: Location): string {
  const parts = [l.room && `Salle ${l.room}`, l.cabinet && `armoire ${l.cabinet}`, l.shelf && `étagère ${l.shelf}`, l.box && `boîte ${l.box}`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Emplacement non renseigné';
}

export const PHYSICAL_STATUS_LABELS: Record<PhysicalFileStatus, string> = {
  EN_PLACE: 'En place',
  PRETE: 'Prêté',
  EGAREE: 'Égaré',
};

export interface LoanReminderState {
  dueAt: Date;
  returnedAt: Date | null;
  reminderCount: number;
  lastReminderAt: Date | null;
  escalatedAt: Date | null;
}

/** Relance d'un prêt échu (EF-PH-02) : tous les `everyDays`, puis escalade après `escalateAfter` relances. */
export function loanReminderAction(l: LoanReminderState, now: Date, everyDays: number, escalateAfter: number): 'REMIND' | 'ESCALATE' | null {
  if (l.returnedAt || l.dueAt > now) return null;
  if (l.lastReminderAt && now.getTime() - l.lastReminderAt.getTime() < Math.max(1, everyDays) * DAY_MS) return null;
  if (l.reminderCount >= escalateAfter && !l.escalatedAt) return 'ESCALATE';
  return 'REMIND';
}

/** Numéro de courrier : CA-AAAA-NNNNN (arrivée) ou CD-AAAA-NNNNN (départ). */
export function mailNumber(direction: MailDirection, year: number, n: number): string {
  return `${direction === 'ARRIVEE' ? 'CA' : 'CD'}-${year}-${String(n).padStart(5, '0')}`;
}

export const MAIL_STATUS_LABELS: Record<MailStatus, string> = {
  A_TRAITER: 'À traiter',
  EN_COURS: 'En cours',
  REPONDU: 'Répondu',
  ENVOYE: 'Envoyé',
  CLASSE: 'Classé',
};

const MAIL_TRANSITIONS: Record<MailDirection, Partial<Record<MailStatus, MailStatus[]>>> = {
  ARRIVEE: { A_TRAITER: ['EN_COURS', 'REPONDU', 'CLASSE'], EN_COURS: ['REPONDU', 'CLASSE'], REPONDU: ['CLASSE'] },
  DEPART: { A_TRAITER: ['ENVOYE', 'CLASSE'], ENVOYE: ['CLASSE'] },
};

export function canMoveMail(direction: MailDirection, from: MailStatus, to: MailStatus): boolean {
  return MAIL_TRANSITIONS[direction][from]?.includes(to) ?? false;
}

export function nextMailStatuses(direction: MailDirection, from: MailStatus): MailStatus[] {
  return MAIL_TRANSITIONS[direction][from] ?? [];
}

/** Courrier arrivé attendant une réponse. */
export const AWAITING_REPLY: MailStatus[] = ['A_TRAITER', 'EN_COURS'];

export interface MailReminderState {
  direction: MailDirection;
  status: MailStatus;
  responseRequired: boolean;
  responseDueAt: Date | null;
  lastReminderAt: Date | null;
}

/**
 * Rappel d'un courrier en attente de réponse : à `soonDays` jours de l'échéance (« bientôt dû »),
 * puis tous les `everyDays` une fois l'échéance dépassée.
 */
export function mailReminderAction(m: MailReminderState, now: Date, soonDays: number, everyDays: number): 'SOON' | 'OVERDUE' | null {
  if (m.direction !== 'ARRIVEE' || !m.responseRequired || !m.responseDueAt || !AWAITING_REPLY.includes(m.status)) return null;
  const left = m.responseDueAt.getTime() - now.getTime();
  if (left > soonDays * DAY_MS) return null;
  if (left > 0) return m.lastReminderAt ? null : 'SOON';
  if (m.lastReminderAt && m.lastReminderAt >= m.responseDueAt && now.getTime() - m.lastReminderAt.getTime() < Math.max(1, everyDays) * DAY_MS) return null;
  return 'OVERDUE';
}

export function isMailOverdue(m: MailReminderState, now = new Date()): boolean {
  return m.direction === 'ARRIVEE' && m.responseRequired && !!m.responseDueAt && AWAITING_REPLY.includes(m.status) && m.responseDueAt < now;
}
