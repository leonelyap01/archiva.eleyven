export type HierarchyLevel = 'EMPLOYE' | 'N1' | 'N2' | 'DIRECTION' | 'DG' | 'DGG' | 'PDG';
export type DossierStatus = 'EN_QUALIFICATION' | 'EN_COURS' | 'TERMINE' | 'ANNULE';
export type Priority = 'BASSE' | 'NORMALE' | 'HAUTE' | 'CRITIQUE';
export type OriginCode = 'SIEGE' | 'SUCCURSALE' | 'CLIENT' | 'RECOMMANDATION' | 'PARTENAIRE' | 'APPORTEUR' | 'INTERNE';
export type StepStatus = 'A_VENIR' | 'ACTIVE' | 'TERMINEE' | 'ANNULEE';
export type AssignmentRole = 'EXECUTANT' | 'CONTROLEUR' | 'VALIDEUR' | 'OBSERVATEUR' | 'SUPPLEANT';
export type AssignmentStatus = 'OUVERT' | 'RECU' | 'EN_COURS' | 'EN_ATTENTE' | 'BLOQUE' | 'A_CONTROLER' | 'A_CORRIGER' | 'EN_VALIDATION' | 'VALIDE' | 'TERMINE' | 'ANNULE';
export type NotificationCategory = 'DOSSIER' | 'WORKFLOW' | 'CONTROLE' | 'VALIDATION' | 'ESCALADE' | 'ATTENTION' | 'SYSTEME';
export type EscalationTrigger = 'NOT_RECEIVED' | 'SLA_NEAR' | 'SLA_OVERDUE' | 'INACTIVE' | 'BLOCKED' | 'WAITING_LONG' | 'CONTROL_LATE' | 'CORRECTION_LATE' | 'VALIDATION_LATE' | 'REPEATED_CORRECTIONS';
export type Flag = 'overdue' | 'atRisk' | 'inactive' | 'blocked' | 'waitingLong' | 'controlLate' | 'correctionLate' | 'validationLate' | 'notReceived' | 'repeatedCorrections';

export interface UserPublic {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  jobTitle?: string | null;
  hierarchyLevel?: HierarchyLevel;
}

export interface AuthUser extends UserPublic {
  hierarchyLevel: HierarchyLevel;
  orgUnitId: string | null;
  branchId: string | null;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
}

export interface Ref {
  id: string;
  code: string;
  name: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface Assignment {
  id: string;
  dossierId: string;
  stepId: string;
  userId: string;
  role: AssignmentRole;
  status: AssignmentStatus;
  active: boolean;
  instructions?: string | null;
  statusReason?: string | null;
  correctionCycles: number;
  replacesId?: string | null;
  createdAt: string;
  receivedAt?: string | null;
  startedAt?: string | null;
  submittedAt?: string | null;
  controlledAt?: string | null;
  returnedAt?: string | null;
  validatedAt?: string | null;
  completedAt?: string | null;
  dueAt?: string | null;
  lastActivityAt: string;
  user: UserPublic;
  assignedBy?: UserPublic;
  step?: { id: string; position: number; code: string; name: string; status: StepStatus; requiresControl: boolean; requiresValidation: boolean; dueAt?: string | null; responsibleId?: string | null };
  dossier?: { id: string; reference: string; title: string; status: DossierStatus; priority: Priority; urgent: boolean; ownerId: string; dueAt?: string | null };
  statusHistory?: { id: string; fromStatus: AssignmentStatus | null; toStatus: AssignmentStatus; reason?: string | null; occurredAt: string }[];
}

export interface Step {
  id: string;
  position: number;
  code: string;
  name: string;
  status: StepStatus;
  requiresControl: boolean;
  requiresValidation: boolean;
  segregationOfDuties: boolean;
  slaHours?: number | null;
  dueAt?: string | null;
  activatedAt?: string | null;
  completedAt?: string | null;
  responsible?: UserPublic | null;
  assignments: Assignment[];
}

export interface DossierListItem {
  id: string;
  reference: string;
  title: string;
  status: DossierStatus;
  priority: Priority;
  urgent: boolean;
  dueAt?: string | null;
  lastActivityAt: string;
  createdAt: string;
  landReference?: string | null;
  locality?: string | null;
  client: { id: string; code: string; name: string; firstName?: string | null };
  serviceType: Ref;
  branch: Ref;
  orgUnit: Ref;
  owner: UserPublic;
  origin?: { code: OriginCode } | null;
  steps: { id: string; position: number; name: string; dueAt?: string | null; responsible?: UserPublic | null }[];
}

export interface Dossier360 extends Omit<DossierListItem, 'steps' | 'origin'> {
  description?: string | null;
  version: number;
  region?: string | null;
  department?: string | null;
  district?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  areaSqm?: string | number | null;
  estimatedCost?: string | number | null;
  estimatedDelayDays?: number | null;
  quotedPrice?: string | number | null;
  qualifiedAt?: string | null;
  closedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  reopenCount: number;
  createdBy: UserPublic;
  qualifiedBy?: UserPublic | null;
  origin: {
    code: OriginCode;
    channel?: string | null;
    campaign?: string | null;
    recommendedByName?: string | null;
    relationship?: string | null;
    partnerReference?: string | null;
    referrerReference?: string | null;
    notes?: string | null;
    occurredAt: string;
    partner?: Ref | null;
    referrer?: Ref | null;
    originBranch?: Ref | null;
    originOrgUnit?: Ref | null;
    initiator?: UserPublic | null;
  };
  checklist: { id: string; label: string; mandatory: boolean; checked: boolean; comment?: string | null; checkedAt?: string | null; checkedBy?: UserPublic | null }[];
  steps: Step[];
  decisions: { id: string; type: 'CONTROLE' | 'VALIDATION'; result: string; comment?: string | null; cycle: number; decidedAt: string; actor: UserPublic; stepId: string }[];
}

export interface TimelineEvent {
  id: string;
  seq: number;
  eventType: string;
  entityType: string;
  entityId: string;
  dossierId?: string | null;
  actor: UserPublic | { id: string } | null;
  occurredAt: string;
  oldState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  reason?: string | null;
  hash: string;
}

export interface SupervisionItem {
  assignmentId: string;
  dossierId: string;
  reference: string;
  title: string;
  branch: string;
  priority: Priority;
  urgent: boolean;
  step: { id: string; name: string; position: number };
  user: UserPublic;
  role: AssignmentRole;
  status: AssignmentStatus;
  dueAt?: string | null;
  lastActivityAt: string;
  correctionCycles: number;
  flags: Flag[];
}

export interface Overview {
  generatedAt: string;
  scope: { global: boolean; userCount: number; orgUnitCount: number; branchCount: number };
  thresholds: Record<string, number>;
  dossiersByStatus: Partial<Record<DossierStatus, number>>;
  assignmentsByStatus: Partial<Record<AssignmentStatus, number>>;
  activeAssignments: number;
  escalations: { open: number; byLevel: Record<string, number> };
  indicators: Record<Flag, number>;
  lists: Record<Flag, SupervisionItem[]>;
  needsAttention: SupervisionItem[];
}

export interface TeamRow {
  user: UserPublic;
  orgUnit?: { code: string; name: string } | null;
  lastLoginAt?: string | null;
  open: number;
  byStatus: Record<string, number>;
  overdue: number;
  inactive: number;
  notReceived: number;
  lastActivityAt?: string | null;
}

export interface Notification {
  id: string;
  category: NotificationCategory;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  priority: Priority;
  dossierId?: string | null;
  assignmentId?: string | null;
  escalationId?: string | null;
  readAt?: string | null;
  emailStatus: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  createdAt: string;
}

export interface NotificationPreference {
  category: NotificationCategory;
  label: string;
  internal: boolean;
  email: boolean;
}

export interface Escalation {
  id: string;
  dossierId: string;
  assignmentId?: string | null;
  trigger: EscalationTrigger;
  triggerLabel: string;
  level: number;
  maxLevel: number;
  targets: (UserPublic | { id: string })[];
  detail?: Record<string, unknown> | null;
  firstDetectedAt: string;
  lastNotifiedAt: string;
  nextActionAt?: string | null;
  notificationCount: number;
  acknowledgedAt?: string | null;
  acknowledgedBy?: UserPublic | null;
  acknowledgeComment?: string | null;
  resolvedAt?: string | null;
  dossier: { id: string; reference: string; title: string; priority: Priority; urgent: boolean };
  assignment?: { id: string; status: AssignmentStatus; role: AssignmentRole; dueAt?: string | null; user: UserPublic; step: { id: string; name: string; position: number } } | null;
}
