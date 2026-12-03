/**
 * Synchronisation inter-acteurs (CDC ARCHIVA v2.2 §29.3 et §29.4) : statuts des jalons externes, catalogue de jalons
 * normalisés, cycle du bordereau de transmission, relances. Fonctions pures, testées unitairement.
 */

export type MilestoneStatusCode = 'A_DEPOSER' | 'DEPOSE' | 'EN_INSTRUCTION' | 'COMPLEMENT_DEMANDE' | 'AVIS_FAVORABLE' | 'AVIS_DEFAVORABLE' | 'DELIVRE' | 'REJETE' | 'EN_RECOURS' | 'ABANDONNE';

export const MILESTONE_STATUS_LABELS: Record<MilestoneStatusCode, string> = {
  A_DEPOSER: 'À déposer',
  DEPOSE: 'Déposé',
  EN_INSTRUCTION: 'En instruction',
  COMPLEMENT_DEMANDE: 'Complément demandé',
  AVIS_FAVORABLE: 'Avis favorable',
  AVIS_DEFAVORABLE: 'Avis défavorable',
  DELIVRE: 'Délivré',
  REJETE: 'Rejeté',
  EN_RECOURS: 'En recours',
  ABANDONNE: 'Abandonné',
};

const MILESTONE_NEXT: Record<MilestoneStatusCode, MilestoneStatusCode[]> = {
  A_DEPOSER: ['DEPOSE', 'ABANDONNE'],
  DEPOSE: ['EN_INSTRUCTION', 'COMPLEMENT_DEMANDE', 'AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE', 'ABANDONNE'],
  EN_INSTRUCTION: ['COMPLEMENT_DEMANDE', 'AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE', 'ABANDONNE'],
  COMPLEMENT_DEMANDE: ['DEPOSE', 'EN_INSTRUCTION', 'ABANDONNE'],
  AVIS_FAVORABLE: ['DELIVRE'],
  AVIS_DEFAVORABLE: ['EN_RECOURS', 'REJETE'],
  REJETE: ['EN_RECOURS'],
  EN_RECOURS: ['EN_INSTRUCTION', 'AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE', 'ABANDONNE'],
  DELIVRE: [],
  ABANDONNE: [],
};

/** Le dossier est chez le tiers : un jalon bloquant dans l'un de ces statuts met le dossier en E21. */
export const AT_THIRD_PARTY: MilestoneStatusCode[] = ['DEPOSE', 'EN_INSTRUCTION', 'COMPLEMENT_DEMANDE', 'EN_RECOURS'];
/** Démarche terminée (décision rendue ou abandon) : n'empêche plus la clôture. */
export const MILESTONE_DONE: MilestoneStatusCode[] = ['AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE', 'ABANDONNE'];
/** Une décision écrite est exigée. */
export const DECISION_REQUIRED: MilestoneStatusCode[] = ['AVIS_DEFAVORABLE', 'REJETE'];
/** Un commentaire est exigé (motif du complément, du recours ou de l'abandon). */
export const COMMENT_REQUIRED: MilestoneStatusCode[] = ['COMPLEMENT_DEMANDE', 'EN_RECOURS', 'ABANDONNE'];

export function canMoveMilestone(from: MilestoneStatusCode, to: MilestoneStatusCode): boolean {
  return MILESTONE_NEXT[from].includes(to);
}

export function nextMilestoneStatuses(from: MilestoneStatusCode): MilestoneStatusCode[] {
  return MILESTONE_NEXT[from];
}

/** Échéance de réponse de l'organisme : date de dépôt + délai légal ou usuel (jours calendaires). */
export function milestoneDueAt(depositedAt: Date | null, delayDays: number | null | undefined): Date | null {
  if (!depositedAt || !delayDays || delayDays <= 0) return null;
  return new Date(depositedAt.getTime() + delayDays * 86_400_000);
}

export type ParcelRefField = 'titleNumber' | 'acdNumber' | 'landCertificate' | 'allocationLetter';

export interface MilestoneTemplate {
  code: string;
  label: string;
  object: string;
  organization: string;
  /** Parcours (§30, §31). */
  track: 'URBAIN' | 'RURAL' | 'LOTISSEMENT' | 'CONSTRUCTION';
  /** À la délivrance, la référence de la décision alimente ce champ de la fiche parcelle. */
  parcelField?: ParcelRefField;
}

/** Catalogue des jalons externes normalisés (EF-SY-19), partagé par toutes les organisations. */
export const MILESTONE_CATALOG: MilestoneTemplate[] = [
  { code: 'J-URB-03', label: 'Demande de titre administratif déposée', object: 'Lettre d’attribution / ACD', organization: 'Ministère de la Construction, du Logement et de l’Urbanisme', track: 'URBAIN', parcelField: 'acdNumber' },
  { code: 'J-URB-05', label: 'Titre foncier établi', object: 'Immatriculation — titre foncier', organization: 'Conservation de la propriété foncière', track: 'URBAIN', parcelField: 'titleNumber' },
  { code: 'J-URB-07', label: 'Inscription publiée', object: 'Inscription de droit réel', organization: 'Conservation de la propriété foncière', track: 'URBAIN' },
  { code: 'J-RUR-01', label: 'Demande d’enquête officielle enregistrée', object: 'Enquête officielle', organization: 'Agence Foncière Rurale (AFOR)', track: 'RURAL' },
  { code: 'J-RUR-03', label: 'Publicité des résultats de l’enquête', object: 'Publicité et période d’opposition', organization: 'Sous-préfecture', track: 'RURAL' },
  { code: 'J-RUR-04', label: 'Certificat foncier délivré', object: 'Certificat foncier', organization: 'Préfecture / AFOR', track: 'RURAL', parcelField: 'landCertificate' },
  { code: 'J-RUR-05', label: 'Titre foncier établi (immatriculation du certificat)', object: 'Immatriculation — titre foncier', organization: 'Conservation de la propriété foncière', track: 'RURAL', parcelField: 'titleNumber' },
  { code: 'J-LOT-03', label: 'Arrêté d’approbation du lotissement', object: 'Approbation du lotissement', organization: 'Ministère de la Construction / mairie', track: 'LOTISSEMENT' },
  { code: 'J-LOT-05', label: 'Réseaux réceptionnés', object: 'Réception des réseaux', organization: 'Concessionnaires de réseaux', track: 'LOTISSEMENT' },
  { code: 'J-LOT-07', label: 'Titre foncier du lot', object: 'Immatriculation — titre foncier', organization: 'Conservation de la propriété foncière', track: 'LOTISSEMENT', parcelField: 'titleNumber' },
  { code: 'J-CON-03', label: 'Permis de construire délivré', object: 'Permis de construire', organization: 'Ministère de la Construction / mairie', track: 'CONSTRUCTION' },
];

export function catalogEntry(code: string | null | undefined): MilestoneTemplate | null {
  return MILESTONE_CATALOG.find((m) => m.code === code) ?? null;
}

// --- Bordereaux de transmission ------------------------------------------------------------------

export type TransmittalStatusCode = 'PREPARE' | 'EMIS' | 'RECU' | 'EN_EXAMEN' | 'ACCEPTE' | 'ACCEPTE_RESERVES' | 'REFUSE' | 'CLOS' | 'ANNULE';

export const TRANSMITTAL_STATUS_LABELS: Record<TransmittalStatusCode, string> = {
  PREPARE: 'Préparé',
  EMIS: 'Émis',
  RECU: 'Reçu',
  EN_EXAMEN: 'En examen',
  ACCEPTE: 'Accepté',
  ACCEPTE_RESERVES: 'Accepté avec réserves',
  REFUSE: 'Refusé',
  CLOS: 'Clos',
  ANNULE: 'Annulé',
};

const TRANSMITTAL_NEXT: Record<TransmittalStatusCode, TransmittalStatusCode[]> = {
  PREPARE: ['EMIS', 'ANNULE'],
  EMIS: ['RECU', 'ANNULE'],
  RECU: ['EN_EXAMEN', 'ACCEPTE', 'ACCEPTE_RESERVES', 'REFUSE'],
  EN_EXAMEN: ['ACCEPTE', 'ACCEPTE_RESERVES', 'REFUSE'],
  ACCEPTE_RESERVES: ['CLOS'],
  REFUSE: ['CLOS'],
  ACCEPTE: [],
  CLOS: [],
  ANNULE: [],
};

/** En attente d'une réponse du destinataire : le délai de réponse court et les relances s'appliquent. */
export const AWAITING_RESPONSE: TransmittalStatusCode[] = ['EMIS', 'RECU', 'EN_EXAMEN'];
/** Bordereau soldé : n'empêche plus la clôture du dossier. */
export const TRANSMITTAL_DONE: TransmittalStatusCode[] = ['ACCEPTE', 'CLOS', 'ANNULE'];

export function canMoveTransmittal(from: TransmittalStatusCode, to: TransmittalStatusCode): boolean {
  return TRANSMITTAL_NEXT[from].includes(to);
}

/** Délais de réponse par type de destinataire, paramètre « ADMINISTRATION=30;NOTAIRE=15;… ». */
export function parseResponseDays(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof raw !== 'string') return out;
  for (const part of raw.split(/[;\n]/)) {
    const m = part.trim().match(/^([A-Za-z_]+)\s*=\s*(\d+)$/);
    if (m) out[m[1].toUpperCase()] = Number(m[2]);
  }
  return out;
}

export interface ReminderState {
  status: TransmittalStatusCode;
  dueAt: Date | null;
  lastReminderAt: Date | null;
  reminderCount: number;
  escalatedAt: Date | null;
}

/**
 * Relance d'un bordereau sans réponse dans le délai (EF-SY-10) : relance à l'échéance puis à intervalle régulier ;
 * après `escalateAfter` relances, escalade (une seule fois) vers le responsable.
 */
export function reminderAction(t: ReminderState, now: Date, everyDays: number, escalateAfter: number): 'REMIND' | 'ESCALATE' | null {
  if (!AWAITING_RESPONSE.includes(t.status) || !t.dueAt || t.dueAt > now) return null;
  if (t.lastReminderAt && now.getTime() - t.lastReminderAt.getTime() < Math.max(1, everyDays) * 86_400_000) return null;
  if (t.reminderCount >= escalateAfter && !t.escalatedAt) return 'ESCALATE';
  return 'REMIND';
}

/** Numéro de bordereau : BT-AAAA-NNNNN. */
export function transmittalNumber(year: number, n: number): string {
  return `BT-${year}-${String(n).padStart(5, '0')}`;
}
