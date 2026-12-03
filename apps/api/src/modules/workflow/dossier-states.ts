import { AssignmentStatus, DossierState, DossierStatus } from '@prisma/client';

/**
 * Machine à états du dossier, CDC ARCHIVA v2.2 §6.2 et §32 (EF-WF-01 à EF-WF-11) — fonctions pures, testées unitairement.
 *
 * Deux sources de transitions :
 * - le circuit (affectations, contrôle, signature, livraison) fait avancer le dossier : l'état est déduit du moteur
 *   d'étapes par `projectState`, puis atteint par le chemin du tableau (`circuitPath`), chaque passage étant tracé ;
 * - les actions explicites (réception, attente, suspension, litige, clôture, archivage, réouverture…) suivent strictement
 *   le tableau (`canTransition`).
 */

export interface StateInfo {
  code: string;
  label: string;
  /** Famille d'affichage. */
  tone: 'draft' | 'active' | 'review' | 'wait' | 'done' | 'closed' | 'alert';
}

export const STATES: Record<DossierState, StateInfo> = {
  CREE: { code: 'E01', label: 'Créé (brouillon)', tone: 'draft' },
  RECU: { code: 'E02', label: 'Reçu (complet)', tone: 'draft' },
  INCOMPLET: { code: 'E03', label: 'Incomplet', tone: 'wait' },
  EN_AFFECTATION: { code: 'E04', label: 'En cours d’affectation', tone: 'draft' },
  AFFECTE: { code: 'E05', label: 'Affecté', tone: 'active' },
  EN_TRAITEMENT: { code: 'E06', label: 'En traitement', tone: 'active' },
  EN_ATTENTE: { code: 'E07', label: 'En attente', tone: 'wait' },
  CONTROLE_QUALITE: { code: 'E08', label: 'Contrôle qualité', tone: 'review' },
  CORRECTION_DEMANDEE: { code: 'E09', label: 'Correction demandée', tone: 'alert' },
  CORRIGE: { code: 'E10', label: 'Corrigé', tone: 'review' },
  VALIDE: { code: 'E11', label: 'Validé', tone: 'review' },
  ATTENTE_SIGNATURE: { code: 'E12', label: 'En attente de signature', tone: 'review' },
  SIGNE: { code: 'E13', label: 'Signé', tone: 'done' },
  PRET_A_LIVRER: { code: 'E14', label: 'Prêt à être livré', tone: 'done' },
  LIVRE: { code: 'E15', label: 'Livré', tone: 'done' },
  ARCHIVE: { code: 'E16', label: 'Archivé', tone: 'closed' },
  SUSPENDU: { code: 'E17', label: 'Suspendu', tone: 'alert' },
  REJETE: { code: 'E18', label: 'Rejeté', tone: 'alert' },
  ANNULE: { code: 'E19', label: 'Annulé / abandonné', tone: 'closed' },
  REOUVERT: { code: 'E20', label: 'Réouvert', tone: 'active' },
  ATTENTE_TIERS: { code: 'E21', label: 'En attente d’un tiers', tone: 'wait' },
  LITIGE: { code: 'E22', label: 'Opposition / litige', tone: 'alert' },
  ACCOMPAGNEMENT: { code: 'E23', label: 'Livré, accompagnement en cours', tone: 'done' },
  EN_GARANTIE: { code: 'E24', label: 'En garantie', tone: 'done' },
  CLOS: { code: 'E25', label: 'Clos', tone: 'closed' },
};

export const ALL_STATES = Object.keys(STATES) as DossierState[];

/** États actifs E05 à E14 (EF-WF-08) : attente d'un tiers et litige y sont accessibles. */
export const ACTIVE_STATES: DossierState[] = ['AFFECTE', 'EN_TRAITEMENT', 'EN_ATTENTE', 'CONTROLE_QUALITE', 'CORRECTION_DEMANDEE', 'CORRIGE', 'VALIDE', 'ATTENTE_SIGNATURE', 'SIGNE', 'PRET_A_LIVRER'];

/** Suspension (E17) : le tableau la prévoit depuis En attente, En attente d'un tiers et Litige ; le §5.2 donne au
 * responsable le pouvoir de suspendre un dossier en cours, d'où son ouverture à tous les états du circuit avant livraison. */
const SUSPENDABLE: DossierState[] = ['RECU', 'EN_AFFECTATION', ...ACTIVE_STATES];

/** Tableau de référence §6.2 et §32.1 (« État précédent » des états d'attente : voir `resumeState`). */
const TABLE: Record<DossierState, DossierState[]> = {
  CREE: ['RECU', 'ANNULE'],
  RECU: ['EN_AFFECTATION', 'INCOMPLET'],
  INCOMPLET: ['RECU', 'ANNULE'],
  EN_AFFECTATION: ['AFFECTE'],
  AFFECTE: ['EN_TRAITEMENT'],
  EN_TRAITEMENT: ['CONTROLE_QUALITE', 'EN_ATTENTE'],
  EN_ATTENTE: ['EN_TRAITEMENT', 'SUSPENDU'],
  CONTROLE_QUALITE: ['VALIDE', 'CORRECTION_DEMANDEE'],
  CORRECTION_DEMANDEE: ['CORRIGE'],
  CORRIGE: ['CONTROLE_QUALITE'],
  VALIDE: ['ATTENTE_SIGNATURE'],
  ATTENTE_SIGNATURE: ['SIGNE', 'CORRECTION_DEMANDEE', 'REJETE'],
  SIGNE: ['PRET_A_LIVRER'],
  PRET_A_LIVRER: ['LIVRE'],
  LIVRE: ['CLOS', 'ACCOMPAGNEMENT', 'EN_GARANTIE'],
  ARCHIVE: ['REOUVERT'],
  SUSPENDU: ['ANNULE'],
  REJETE: ['CLOS', 'REOUVERT'],
  ANNULE: ['CLOS'],
  REOUVERT: ['EN_TRAITEMENT'],
  ATTENTE_TIERS: ['SUSPENDU', 'LITIGE'],
  LITIGE: ['SUSPENDU', 'ANNULE', 'REOUVERT'],
  ACCOMPAGNEMENT: ['CLOS', 'LITIGE'],
  EN_GARANTIE: ['CLOS', 'REOUVERT'],
  CLOS: ['ARCHIVE'],
};

/** Retour au circuit : une correction faite sur une étape de signature sans contrôle qualité y retourne directement. */
const CIRCUIT_ADAPTATIONS: Partial<Record<DossierState, DossierState[]>> = { CORRIGE: ['ATTENTE_SIGNATURE'] };

/** États d'attente dont on sort vers l'« état précédent » (mémorisé dans resumeState). */
export const HOLD_STATES: DossierState[] = ['EN_ATTENTE', 'SUSPENDU', 'ATTENTE_TIERS', 'LITIGE'];

/** Commentaire obligatoire (EF-WF-02), étendu aux autres états d'exception. */
export const REASON_REQUIRED: DossierState[] = ['EN_ATTENTE', 'SUSPENDU', 'CORRECTION_DEMANDEE', 'REJETE', 'ANNULE', 'REOUVERT', 'INCOMPLET', 'ATTENTE_TIERS', 'LITIGE'];

/** États gérés par le circuit (déduits du moteur d'étapes). Les autres ne changent que par une action explicite. */
export const CIRCUIT_STATES: DossierState[] = ['CREE', 'RECU', 'EN_AFFECTATION', 'AFFECTE', 'EN_TRAITEMENT', 'EN_ATTENTE', 'CONTROLE_QUALITE', 'CORRECTION_DEMANDEE', 'CORRIGE', 'VALIDE', 'ATTENTE_SIGNATURE', 'SIGNE', 'PRET_A_LIVRER', 'LIVRE', 'REOUVERT'];

/** États qu'un chemin automatique peut traverser sans qu'une décision humaine soit simulée. */
const PASS_THROUGH: DossierState[] = ['RECU', 'EN_AFFECTATION', 'CORRIGE', 'VALIDE', 'SIGNE', 'PRET_A_LIVRER'];

export function nextStates(from: DossierState): DossierState[] {
  const next = [...TABLE[from]];
  if (ACTIVE_STATES.includes(from)) next.push('ATTENTE_TIERS', 'LITIGE');
  if (SUSPENDABLE.includes(from) && !next.includes('SUSPENDU')) next.push('SUSPENDU');
  return [...new Set(next)].filter((s) => s !== from);
}

/** Transition autorisée par le tableau §6.2 (hors retour à l'état précédent d'une attente). */
export function canTransition(from: DossierState, to: DossierState): boolean {
  return nextStates(from).includes(to);
}

/**
 * Chemin du circuit de `from` à `to` (`to` inclus, `from` exclu) en ne traversant que des états de passage
 * (réception, affectation, corrigé, validé, signé, prêt à livrer). `null` si aucun chemin du tableau n'existe.
 */
export function circuitPath(from: DossierState, to: DossierState): DossierState[] | null {
  if (from === to) return [];
  const edges = (s: DossierState) => [...TABLE[s], ...(CIRCUIT_ADAPTATIONS[s] ?? [])].filter((n) => CIRCUIT_STATES.includes(n));
  const queue: DossierState[][] = [[from]];
  const seen = new Set<DossierState>([from]);
  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    for (const n of edges(last)) {
      if (n === to) return [...path.slice(1), n];
      if (!seen.has(n) && PASS_THROUGH.includes(n)) {
        seen.add(n);
        queue.push([...path, n]);
      }
    }
  }
  return null;
}

/** Statut synthétique (pilotage, rapports, filtres historiques) correspondant à un état. */
export function coarseStatus(state: DossierState, resumeState: DossierState | null, current: DossierStatus): DossierStatus {
  if (HOLD_STATES.includes(state) && resumeState) return coarseStatus(resumeState, null, current);
  switch (state) {
    case 'CREE':
    case 'RECU':
    case 'INCOMPLET':
    case 'EN_AFFECTATION':
      return 'EN_QUALIFICATION';
    case 'LIVRE':
    case 'ACCOMPAGNEMENT':
    case 'EN_GARANTIE':
      return 'TERMINE';
    case 'ANNULE':
    case 'REJETE':
      return 'ANNULE';
    case 'CLOS':
    case 'ARCHIVE':
      return current === 'ANNULE' ? 'ANNULE' : 'TERMINE';
    case 'SUSPENDU':
    case 'ATTENTE_TIERS':
    case 'LITIGE':
      return current;
    default:
      return 'EN_COURS';
  }
}

// --- Projection du circuit ----------------------------------------------------------------------

export interface ProjectionStep {
  position: number;
  code: string;
  status: 'A_VENIR' | 'ACTIVE' | 'TERMINEE' | 'ANNULEE';
  requiresControl: boolean;
  requiresValidation: boolean;
}

export interface ProjectionExecutant {
  status: AssignmentStatus;
  returnedAt: Date | null;
  correctedAt: Date | null;
}

export interface ProjectionSnapshot {
  status: DossierStatus;
  steps: ProjectionStep[];
  /** Affectations actives d'exécutant sur l'étape active. */
  executants: ProjectionExecutant[];
  /** Un travail a déjà commencé sur le dossier (affectation démarrée). */
  anyStarted: boolean;
  /** Dossier réouvert (le traitement reprend). */
  reopened: boolean;
}

/** Code de l'étape de remise au client dans les circuits livrés. */
export const DELIVERY_STEP_CODE = 'LIVRAISON';

/**
 * État que le circuit implique, ou `null` quand le circuit ne le détermine pas (qualification, annulation) :
 * l'état est alors piloté par les actions explicites.
 */
export function projectState(s: ProjectionSnapshot): DossierState | null {
  if (s.status === 'ANNULE' || s.status === 'EN_QUALIFICATION') return null;
  if (s.status === 'TERMINE') return 'LIVRE';
  const active = s.steps.filter((x) => x.status === 'ACTIVE').sort((a, b) => a.position - b.position)[0];
  if (!active) return null;
  if (active.code === DELIVERY_STEP_CODE) return 'PRET_A_LIVRER';

  const done = s.steps.filter((x) => x.status === 'TERMINEE');
  const floor: DossierState | null = done.some((x) => x.requiresValidation) ? 'SIGNE' : done.some((x) => x.requiresControl) ? 'VALIDE' : null;
  const ex = s.executants;
  const correcting = ex.some((a) => a.status === 'A_CORRIGER' || (a.status === 'EN_COURS' && a.returnedAt && (!a.correctedAt || a.correctedAt < a.returnedAt)));
  const signatureStep = active.requiresValidation && !active.requiresControl;

  if (correcting) return 'CORRECTION_DEMANDEE';
  if (ex.some((a) => a.status === 'EN_VALIDATION') || signatureStep) return 'ATTENTE_SIGNATURE';
  if (ex.some((a) => a.status === 'A_CONTROLER')) return 'CONTROLE_QUALITE';
  if (floor && !active.requiresControl) return floor;
  if (ex.some((a) => a.status === 'EN_COURS')) return 'EN_TRAITEMENT';
  if (ex.some((a) => a.status === 'EN_ATTENTE' || a.status === 'BLOQUE')) return 'EN_ATTENTE';
  if (s.anyStarted || done.length > 0 || s.reopened) return 'EN_TRAITEMENT';
  return 'AFFECTE';
}

// --- Actions explicites ------------------------------------------------------------------------

export type StateAction =
  | 'RECEIVE'
  | 'MARK_INCOMPLETE'
  | 'HOLD'
  | 'SUSPEND'
  | 'RESUME'
  | 'WAIT_THIRD_PARTY'
  | 'DISPUTE'
  | 'REJECT'
  | 'ACCOMPANY'
  | 'WARRANTY'
  | 'CLOSE'
  | 'ARCHIVE';

export interface StateActionDef {
  label: string;
  /** Permission exigée. */
  permission: string;
  reasonRequired: boolean;
  /** Choix d'un motif dans la liste paramétrée (EF-WF-04). */
  reasonList: boolean;
  tone: 'primary' | 'secondary' | 'danger';
}

export const STATE_ACTIONS: Record<StateAction, StateActionDef> = {
  RECEIVE: { label: 'Réceptionner (dossier complet)', permission: 'dossier.update', reasonRequired: false, reasonList: false, tone: 'primary' },
  MARK_INCOMPLETE: { label: 'Déclarer incomplet', permission: 'dossier.update', reasonRequired: true, reasonList: false, tone: 'secondary' },
  HOLD: { label: 'Mettre en attente', permission: 'dossier.state', reasonRequired: true, reasonList: true, tone: 'secondary' },
  SUSPEND: { label: 'Suspendre', permission: 'dossier.state', reasonRequired: true, reasonList: false, tone: 'secondary' },
  RESUME: { label: 'Reprendre', permission: 'dossier.state', reasonRequired: true, reasonList: false, tone: 'primary' },
  WAIT_THIRD_PARTY: { label: 'En attente d’un tiers', permission: 'dossier.state', reasonRequired: true, reasonList: false, tone: 'secondary' },
  DISPUTE: { label: 'Déclarer une opposition / un litige', permission: 'dossier.state', reasonRequired: true, reasonList: false, tone: 'danger' },
  REJECT: { label: 'Rejeter (refus du signataire)', permission: 'workflow.validate', reasonRequired: true, reasonList: false, tone: 'danger' },
  ACCOMPANY: { label: 'Mission d’accompagnement en cours', permission: 'dossier.state', reasonRequired: false, reasonList: false, tone: 'secondary' },
  WARRANTY: { label: 'Placer en garantie', permission: 'dossier.state', reasonRequired: false, reasonList: false, tone: 'secondary' },
  CLOSE: { label: 'Clore le dossier', permission: 'dossier.state', reasonRequired: false, reasonList: false, tone: 'primary' },
  ARCHIVE: { label: 'Archiver', permission: 'dossier.archive', reasonRequired: false, reasonList: false, tone: 'secondary' },
};

export interface ActionContext {
  state: DossierState;
  resumeState: DossierState | null;
}

/** Cible d'une action depuis l'état courant, ou `null` si l'action n'y est pas possible. */
export function actionTarget(action: StateAction, ctx: ActionContext): DossierState | null {
  const { state, resumeState } = ctx;
  const held = resumeState !== null;
  const target: Record<StateAction, DossierState | null> = {
    RECEIVE: state === 'CREE' || state === 'INCOMPLET' ? 'RECU' : null,
    MARK_INCOMPLETE: state === 'CREE' || state === 'RECU' ? 'INCOMPLET' : null,
    HOLD: state === 'EN_TRAITEMENT' && !held ? 'EN_ATTENTE' : null,
    SUSPEND: canTransition(state, 'SUSPENDU') && state !== 'SUSPENDU' ? 'SUSPENDU' : null,
    RESUME: held && HOLD_STATES.includes(state) ? resumeState : null,
    WAIT_THIRD_PARTY: canTransition(state, 'ATTENTE_TIERS') ? 'ATTENTE_TIERS' : null,
    DISPUTE: canTransition(state, 'LITIGE') ? 'LITIGE' : null,
    REJECT: state === 'ATTENTE_SIGNATURE' ? 'REJETE' : null,
    ACCOMPANY: state === 'LIVRE' ? 'ACCOMPAGNEMENT' : null,
    WARRANTY: state === 'LIVRE' ? 'EN_GARANTIE' : null,
    CLOSE: canTransition(state, 'CLOS') ? 'CLOS' : null,
    ARCHIVE: state === 'CLOS' ? 'ARCHIVE' : null,
  };
  return target[action];
}

/** Annulation (E19) : directe depuis Créé, Incomplet, Suspendu et Litige ; ailleurs, par une suspension préalable. */
export function cancelPath(state: DossierState): DossierState[] | null {
  if (canTransition(state, 'ANNULE')) return ['ANNULE'];
  if (canTransition(state, 'SUSPENDU')) return ['SUSPENDU', 'ANNULE'];
  return null;
}

/** Réouverture (E20) : depuis Archivé (nouvelle instance liée), Rejeté, Litige ou En garantie (sinistre). */
export function canReopen(state: DossierState): boolean {
  return canTransition(state, 'REOUVERT');
}

/** Liste paramétrée des motifs (« motif1;motif2;… »). */
export function parseReasonList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).map((s) => s.trim()).filter(Boolean);
  return String(raw ?? '')
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** États dont la durée n'entre plus dans les délais du cabinet (dossier livré, clos ou abandonné). */
const OUT_OF_PRODUCTION: DossierState[] = ['LIVRE', 'ACCOMPAGNEMENT', 'EN_GARANTIE', 'CLOS', 'ARCHIVE', 'ANNULE', 'REJETE'];

export interface StateDurations {
  /** Temps imputable au cabinet. */
  internalMs: number;
  /** En attente d'un tiers (E21), décompté à part (EF-SY-15, EF-WF-08). */
  thirdPartyMs: number;
  /** Opposition / litige (E22), décompté à part. */
  disputeMs: number;
  /** Suspendu (E17). */
  suspendedMs: number;
}

/**
 * Répartition de la vie du dossier à partir de l'historique des états : chaque passage dure jusqu'au suivant
 * (ou jusqu'à `now`). Le temps chez un tiers et en litige est exclu du délai interne.
 */
export function stateDurations(history: { toState: DossierState; occurredAt: Date }[], now = new Date()): StateDurations {
  const out: StateDurations = { internalMs: 0, thirdPartyMs: 0, disputeMs: 0, suspendedMs: 0 };
  const sorted = [...history].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  sorted.forEach((h, i) => {
    const end = i + 1 < sorted.length ? sorted[i + 1].occurredAt : now;
    const ms = Math.max(0, end.getTime() - h.occurredAt.getTime());
    if (h.toState === 'ATTENTE_TIERS') out.thirdPartyMs += ms;
    else if (h.toState === 'LITIGE') out.disputeMs += ms;
    else if (h.toState === 'SUSPENDU') out.suspendedMs += ms;
    else if (!OUT_OF_PRODUCTION.includes(h.toState)) out.internalMs += ms;
  });
  return out;
}
