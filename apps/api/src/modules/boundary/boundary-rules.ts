import { Attendance, BoundarySignature, BoundaryStatus } from '@prisma/client';
import { createHash, randomInt } from 'node:crypto';

/**
 * Règles pures du bornage contradictoire (CDC ARCHIVA v2.2 §30.4, EF-FO-11 à 13).
 */

export const DAY_MS = 86_400_000;

/** Numéro de séance : BN-AAAA-NNNNN. */
export function boundaryNumber(year: number, n: number): string {
  return `BN-${year}-${String(n).padStart(5, '0')}`;
}

export const BOUNDARY_STATUS_LABELS: Record<BoundaryStatus, string> = {
  PREPARATION: 'En préparation',
  CONVOQUE: 'Parties convoquées',
  SEANCE_TENUE: 'Séance tenue',
  PV_EN_SIGNATURE: 'PV en signature',
  PV_SIGNE: 'PV signé',
  CARENCE: 'PV de carence',
  CONTESTE: 'Contesté',
  CLOS: 'Clos',
  ANNULE: 'Annulé',
};

/** Séance encore en cours : elle empêche la clôture du dossier. */
export const BOUNDARY_OPEN: BoundaryStatus[] = ['PREPARATION', 'CONVOQUE', 'SEANCE_TENUE', 'PV_EN_SIGNATURE', 'PV_SIGNE'];

/** Issue qui appelle une suite (nouvelle convocation ou litige) tant qu'aucune nouvelle séance n'est ouverte. */
export const BOUNDARY_NEEDS_FOLLOW_UP: BoundaryStatus[] = ['CARENCE', 'CONTESTE'];

/** Seules les parties présentes ou représentées signent le PV ; les absents y sont mentionnés. */
export function attends(a: Attendance | null | undefined): boolean {
  return a === 'PRESENT' || a === 'REPRESENTE';
}

/** Délai de prévenance respecté (EF-FO-11) : convocation au moins `noticeDays` jours avant la séance. */
export function noticeRespected(convokedAt: Date, scheduledAt: Date, noticeDays: number): boolean {
  return scheduledAt.getTime() - convokedAt.getTime() >= noticeDays * DAY_MS;
}

export interface InviteeOutcomeState {
  name: string;
  attendance: Attendance | null;
  signature: BoundarySignature;
}

export type Outcome =
  | { ok: true; status: 'PV_SIGNE' | 'CARENCE' | 'CONTESTE'; absent: string[]; refused: string[]; contested: string[] }
  | { ok: false; error: 'SURVEYOR_SIGNATURE_REQUIRED' | 'SIGNATURES_PENDING'; pending: string[] };

/**
 * Issue du PV (EF-FO-13) : une contestation l'emporte (litige E22) ; sinon une absence donne un PV de carence
 * et une nouvelle convocation ; sinon le PV est signé, les refus de signer y étant mentionnés.
 * La contestation peut être enregistrée sans attendre la signature du géomètre.
 */
export function boundaryOutcome(invitees: InviteeOutcomeState[], surveyorSigned: boolean): Outcome {
  const present = invitees.filter((i) => attends(i.attendance));
  const contested = present.filter((i) => i.signature === 'CONTESTE').map((i) => i.name);
  const absent = invitees.filter((i) => !attends(i.attendance)).map((i) => i.name);
  const refused = present.filter((i) => i.signature === 'REFUS').map((i) => i.name);
  if (contested.length) return { ok: true, status: 'CONTESTE', absent, refused, contested };
  if (!surveyorSigned) return { ok: false, error: 'SURVEYOR_SIGNATURE_REQUIRED', pending: [] };
  const pending = present.filter((i) => i.signature === 'EN_ATTENTE').map((i) => i.name);
  if (pending.length) return { ok: false, error: 'SIGNATURES_PENDING', pending };
  return { ok: true, status: absent.length ? 'CARENCE' : 'PV_SIGNE', absent, refused, contested };
}

/** Code de signature à usage unique (EF-FO-12), conservé sous forme d'empreinte liée à l'invité. */
export function newOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function otpHash(inviteeId: string, code: string): string {
  return createHash('sha256').update(`${inviteeId}:${code.trim()}`).digest('hex');
}

export function minutesHash(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n').trim()).digest('hex');
}

/** Numéro masqué pour l'affichage : +225 07 •• •• 45 67 → « ••••4567 ». */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `••••${digits.slice(-4)}`;
}

export const MAX_OTP_ATTEMPTS = 5;
