export type HierarchyLevel = 'EMPLOYE' | 'N1' | 'N2' | 'DIRECTION' | 'DG' | 'DGG' | 'PDG';
export type DossierStatus = 'EN_QUALIFICATION' | 'EN_COURS' | 'TERMINE' | 'ANNULE';
/** États du dossier, CDC ARCHIVA v2.2 §6.2 (E01 à E25). */
export type DossierState =
  | 'CREE' | 'RECU' | 'INCOMPLET' | 'EN_AFFECTATION' | 'AFFECTE' | 'EN_TRAITEMENT' | 'EN_ATTENTE' | 'CONTROLE_QUALITE' | 'CORRECTION_DEMANDEE' | 'CORRIGE'
  | 'VALIDE' | 'ATTENTE_SIGNATURE' | 'SIGNE' | 'PRET_A_LIVRER' | 'LIVRE' | 'ARCHIVE' | 'SUSPENDU' | 'REJETE' | 'ANNULE' | 'REOUVERT'
  | 'ATTENTE_TIERS' | 'LITIGE' | 'ACCOMPAGNEMENT' | 'EN_GARANTIE' | 'CLOS';
export type StateAction = 'RECEIVE' | 'MARK_INCOMPLETE' | 'HOLD' | 'SUSPEND' | 'RESUME' | 'WAIT_THIRD_PARTY' | 'DISPUTE' | 'REJECT' | 'ACCOMPANY' | 'WARRANTY' | 'CLOSE' | 'ARCHIVE';
export type Priority = 'BASSE' | 'NORMALE' | 'HAUTE' | 'CRITIQUE';
export type OriginCode = 'SIEGE' | 'SUCCURSALE' | 'CLIENT' | 'RECOMMANDATION' | 'PARTENAIRE' | 'APPORTEUR' | 'INTERNE';
export type StepStatus = 'A_VENIR' | 'ACTIVE' | 'TERMINEE' | 'ANNULEE';
export type AssignmentRole = 'EXECUTANT' | 'CONTROLEUR' | 'VALIDEUR' | 'OBSERVATEUR' | 'SUPPLEANT';
export type AssignmentStatus = 'OUVERT' | 'RECU' | 'EN_COURS' | 'EN_ATTENTE' | 'BLOQUE' | 'A_CONTROLER' | 'A_CORRIGER' | 'EN_VALIDATION' | 'VALIDE' | 'TERMINE' | 'ANNULE';
export type NotificationCategory = 'DOSSIER' | 'WORKFLOW' | 'CONTROLE' | 'VALIDATION' | 'ESCALADE' | 'ATTENTION' | 'FINANCE' | 'SYSTEME' | 'SYNTHESE';
export type CostKind = 'PERSONNEL' | 'TERRAIN' | 'TRANSPORT' | 'MATERIEL' | 'SOUS_TRAITANCE' | 'ADMINISTRATIF' | 'AUTRE';
export type InvoiceStatus = 'BROUILLON' | 'EMISE' | 'PARTIELLEMENT_PAYEE' | 'PAYEE' | 'ANNULEE';
export type PaymentMethod = 'ESPECES' | 'VIREMENT' | 'CHEQUE' | 'MOBILE_MONEY' | 'AUTRE';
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
  tenant: string;
}

export type Plan = 'ESSAI' | 'ESSENTIEL' | 'PROFESSIONNEL' | 'ENTREPRISE';
export type BusinessSector = 'FONCIER' | 'BTP_ARCHITECTURE' | 'NOTARIAT_JURIDIQUE' | 'GENERIQUE';
export type TenantStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED' | 'ARCHIVED';
export type TenantAccess = 'OK' | 'PENDING' | 'SUSPENDED' | 'REJECTED' | 'ARCHIVED' | 'NOT_PROVISIONED' | 'TRIAL_EXPIRED' | 'SUBSCRIPTION_EXPIRED';

export interface SectorModules {
  sig: boolean;
  boundary: boolean;
  field: boolean;
}

/** Organisation de l'utilisateur connecté. */
export interface TenantSummary {
  slug: string;
  name: string;
  sector?: BusinessSector;
  sectorLabel?: string;
  modules?: SectorModules;
  city: string | null;
  plan: Plan;
  planLabel: string;
  maxUsers: number | null;
  storageQuotaMb: number | null;
  trialEndsAt: string | null;
  paidUntil: string | null;
  trialDaysLeft: number | null;
  subscriptionDaysLeft: number | null;
  access: TenantAccess;
}

export interface TenantUsage {
  users: { used: number; limit: number | null };
  storage: { usedMb: number; limitMb: number | null };
  dossiers: number;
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
  state: DossierState;
  resumeState?: DossierState | null;
  stateChangedAt?: string;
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
  stateReason?: string | null;
  stateReasonCode?: string | null;
  finalizedAt?: string | null;
  archivedAt?: string | null;
  reopenedFromId?: string | null;
  reopenedFrom?: { id: string; reference: string } | null;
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

export interface DossierStateOverview {
  id: string;
  state: DossierState;
  resumeState: DossierState | null;
  status: DossierStatus;
  code: string;
  label: string;
  stateChangedAt: string;
  stateReason: string | null;
  stateReasonCode: string | null;
  finalizedAt: string | null;
  archivedAt: string | null;
  reopenedFrom: { id: string; reference: string } | null;
  reopenings: { id: string; reference: string; createdAt: string }[];
  history: {
    id: string;
    fromState: DossierState | null;
    toState: DossierState;
    fromCode: string | null;
    toCode: string;
    reason: string | null;
    reasonCode: string | null;
    automatic: boolean;
    outOfTable: boolean;
    occurredAt: string;
    actor: UserPublic | null;
  }[];
  actions: { action: StateAction; label: string; tone: 'primary' | 'secondary' | 'danger'; target: DossierState; targetCode: string; reasonRequired: boolean; reasonList: boolean }[];
  canCancel: boolean;
  cancelVia: DossierState[] | null;
  canReopen: boolean;
  reopenCreatesInstance: boolean;
  reasons: string[];
  obligations: { code: string; label: string; count: number }[];
  durations?: { internalMs: number; thirdPartyMs: number; disputeMs: number; suspendedMs: number };
}

export type MilestoneStatus = 'A_DEPOSER' | 'DEPOSE' | 'EN_INSTRUCTION' | 'COMPLEMENT_DEMANDE' | 'AVIS_FAVORABLE' | 'AVIS_DEFAVORABLE' | 'DELIVRE' | 'REJETE' | 'EN_RECOURS' | 'ABANDONNE';

export interface MilestoneTemplate {
  code: string;
  label: string;
  object: string;
  organization: string;
  track: 'URBAIN' | 'RURAL' | 'LOTISSEMENT' | 'CONSTRUCTION';
  parcelField?: 'titleNumber' | 'acdNumber' | 'landCertificate' | 'allocationLetter';
}

export interface ExternalMilestone {
  id: string;
  dossierId: string;
  code: string | null;
  object: string;
  organization: string;
  service: string | null;
  externalRef: string | null;
  status: MilestoneStatus;
  label: string;
  next: MilestoneStatus[];
  blocking: boolean;
  depositedAt: string | null;
  legalDelayDays: number | null;
  dueAt: string | null;
  decision: string | null;
  decisionRef: string | null;
  decisionAt: string | null;
  notes: string | null;
  closedAt: string | null;
  createdAt: string;
  createdBy: UserPublic;
  landObject: { id: string; reference: string; archivaId: string | null } | null;
  decisionVersion: { id: string; version: number; fileName: string; document: { id: string; title: string } } | null;
  history: { id: string; fromStatus: MilestoneStatus | null; toStatus: MilestoneStatus; comment: string | null; occurredAt: string; actor: UserPublic | null }[];
  transmittals: { id: string; number: string; status: TransmittalStatus; subject: string }[];
  template: MilestoneTemplate | null;
  atThirdParty: boolean;
  overdue: boolean;
  thirdPartyMs: number;
}

export type TransmittalStatus = 'PREPARE' | 'EMIS' | 'RECU' | 'EN_EXAMEN' | 'ACCEPTE' | 'ACCEPTE_RESERVES' | 'REFUSE' | 'CLOS' | 'ANNULE';
export type TransmittalChannel = 'PLATEFORME' | 'LIEN_SECURISE' | 'DEPOT_PHYSIQUE' | 'COURRIER' | 'EMAIL';

export interface Transmittal {
  id: string;
  number: string;
  dossierId: string;
  kind: string;
  subject: string;
  recipientName: string;
  recipientOrg: string | null;
  recipientEmail: string | null;
  recipientUser: UserPublic | null;
  channel: TransmittalChannel;
  status: TransmittalStatus;
  label: string;
  responseDays: number | null;
  dueAt: string | null;
  issuedAt: string | null;
  issuedBy: UserPublic | null;
  receivedAt: string | null;
  receiptRef: string | null;
  receiptVersion: { id: string; version: number; fileName: string; document: { id: string; title: string } } | null;
  decidedAt: string | null;
  decisionComment: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  reminderCount: number;
  lastReminderAt: string | null;
  escalatedAt: string | null;
  verificationCode: string;
  createdAt: string;
  createdBy: UserPublic;
  milestone: { id: string; code: string | null; object: string; organization: string; status: MilestoneStatus } | null;
  replaces: { id: string; number: string; status: TransmittalStatus } | null;
  replacedBy: { id: string; number: string; status: TransmittalStatus } | null;
  items: { id: string; label: string | null; sha256: string | null; documentVersion: { id: string; version: number; fileName: string; sha256: string; document: { id: string; title: string } } }[];
  reserves: { id: string; number: number; description: string; status: 'OUVERTE' | 'CORRIGEE' | 'LEVEE'; correction: string | null; correctedAt: string | null; liftedAt: string | null; liftedBy: UserPublic | null }[];
  overdue: boolean;
  openReserves: number;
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
  budgetAtRisk: BudgetRisk[];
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
  push: boolean;
  sms: boolean;
}

export type Severity = 'MINEURE' | 'MAJEURE' | 'CRITIQUE';
export type ObservationStatus = 'OUVERTE' | 'EN_CORRECTION' | 'CORRIGEE' | 'VERIFIEE' | 'CLOTUREE';
export type ControlItemResult = 'NON_VERIFIE' | 'CONFORME' | 'NON_CONFORME' | 'NON_APPLICABLE';

export interface DocumentClass {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  retentionYears?: number | null;
  confidentialByDefault: boolean;
  active: boolean;
  _count?: { documents: number };
}

export interface VersionRef {
  id: string;
  version: number;
  fileName: string;
  sha256: string;
  documentId: string;
  document: { id: string; title: string };
}

export interface DocumentVersion {
  id: string;
  version: number;
  fileName: string;
  mimeType: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  comment?: string | null;
  uploadedBy: UserPublic;
  validatedAt?: string | null;
  validatedBy?: UserPublic | null;
  validationComment?: string | null;
  correctionOf?: { id: string; code: string; severity: Severity; status: ObservationStatus } | null;
  /** Photo de terrain : position GNSS et date de prise de vue. */
  captureLat?: string | number | null;
  captureLng?: string | number | null;
  captureAccuracyM?: string | number | null;
  capturedAt?: string | null;
}

export interface DocumentItem {
  id: string;
  dossierId: string;
  stepId?: string | null;
  title: string;
  description?: string | null;
  confidential: boolean;
  versionCount: number;
  createdAt: string;
  deletedAt?: string | null;
  deleteReason?: string | null;
  class: Ref;
  step?: { id: string; position: number; name: string } | null;
  createdBy: UserPublic;
  deletedBy?: UserPublic | null;
  currentVersion?: DocumentVersion | null;
  versions?: DocumentVersion[];
}

export interface Observation {
  id: string;
  code: string;
  description: string;
  severity: Severity;
  location?: string | null;
  status: ObservationStatus;
  raisedAt: string;
  raisedBy: UserPublic;
  correctionResponsible?: UserPublic | null;
  correctionDueAt?: string | null;
  correctionAction?: string | null;
  correctedAt?: string | null;
  correctedBy?: UserPublic | null;
  correctionVersion?: VersionRef | null;
  proof?: VersionRef | null;
  verifiedAt?: string | null;
  verifiedBy?: UserPublic | null;
  verificationResult?: string | null;
  verificationComment?: string | null;
  closedAt?: string | null;
  closedBy?: UserPublic | null;
  closeReason?: string | null;
  reopenCount: number;
  step: { id: string; position: number; name: string };
  control: { id: string; cycle: number };
}

export interface ControlItem {
  id: string;
  position: number;
  label: string;
  mandatory: boolean;
  severity: Severity;
  result: ControlItemResult;
  comment?: string | null;
  checkedAt?: string | null;
}

export interface Control {
  id: string;
  dossierId: string;
  stepId: string;
  assignmentId: string;
  cycle: number;
  status: 'EN_COURS' | 'TERMINE' | 'ANNULE';
  result?: string | null;
  comment?: string | null;
  startedAt: string;
  completedAt?: string | null;
  controller: UserPublic;
  checklist?: { id: string; code: string; name: string; requiresReport: boolean } | null;
  report?: VersionRef | null;
  items: ControlItem[];
  observations: Observation[];
  assignment: { id: string; status: AssignmentStatus; correctionCycles: number; user: UserPublic };
  step: { id: string; position: number; name: string; code: string };
  dossier: { id: string; reference: string; title: string };
  pendingVerifications?: Observation[];
  openPrevious?: Observation[];
  previewResult?: string | null;
  blockingSeverity?: Severity;
}

export interface ControlSummary {
  id: string;
  cycle: number;
  status: 'EN_COURS' | 'TERMINE' | 'ANNULE';
  result?: string | null;
  startedAt: string;
  completedAt?: string | null;
  controller: UserPublic;
  checklist?: { code: string; name: string } | null;
  step: { id: string; position: number; name: string };
  assignment: { id: string; user: UserPublic };
  items: { result: ControlItemResult }[];
  _count: { observations: number };
}

export interface ClosureCheck {
  ready: boolean;
  missingDocuments: { code: string; name: string }[];
  blockingObservations: { code: string; severity: Severity; status: ObservationStatus }[];
  rules: { requireDocuments: boolean; blockOnOpenObservations: boolean; blockingSeverity: Severity };
}

export interface ControlChecklist {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  stepCode?: string | null;
  requiresReport: boolean;
  active: boolean;
  serviceType?: Ref | null;
  items: { id: string; position: number; label: string; mandatory: boolean; severity: Severity; guidance?: string | null }[];
  _count?: { controls: number };
}

export interface CostCategory {
  id: string;
  code: string;
  name: string;
  kind: CostKind;
  position: number;
  active: boolean;
}

export interface BudgetLine {
  id: string;
  categoryId: string;
  initialAmount: string | number;
  revisedAmount?: string | number | null;
  comment?: string | null;
  updatedAt: string;
  category: CostCategory;
  updatedBy: UserPublic;
}

export interface CostEntry {
  id: string;
  type: 'ENGAGEMENT' | 'DEPENSE';
  label: string;
  amount: string | number;
  incurredAt: string;
  supplier?: string | null;
  reference?: string | null;
  engagementId?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  category: { id: string; code: string; name: string; kind: CostKind };
  step?: { id: string; position: number; name: string } | null;
  createdBy: UserPublic;
  cancelledBy?: UserPublic | null;
  documentVersion?: { id: string; version: number; fileName: string; documentId: string; document: { id: string; title: string } } | null;
  engagement?: { id: string; label: string; amount: string | number } | null;
}

export interface TimeEntry {
  id: string;
  workDate: string;
  hours: string | number;
  hourlyCost?: string | number;
  cost?: string | number;
  description?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  user: UserPublic;
  createdBy: UserPublic;
  step?: { id: string; position: number; name: string } | null;
  dossier?: { id: string; reference: string; title: string };
}

export interface Payment {
  id: string;
  amount: string | number;
  paidAt: string;
  method: PaymentMethod;
  reference?: string | null;
  notes?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  recordedBy: UserPublic;
}

export interface Invoice {
  id: string;
  number?: string | null;
  status: InvoiceStatus;
  effectiveStatus: InvoiceStatus | 'IMPAYEE';
  overdue: boolean;
  currency: string;
  subtotal: string | number;
  taxRate: string | number;
  taxAmount: string | number;
  total: string | number;
  paidAmount: string | number;
  remaining: number;
  issuedAt?: string | null;
  dueAt?: string | null;
  notes?: string | null;
  createdAt: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  client: { id: string; code: string; name: string; firstName?: string | null };
  dossier: { id: string; reference: string; title: string };
  createdBy: UserPublic;
  lines: { id: string; position: number; label: string; quantity: string | number; unitPrice: string | number; amount: string | number }[];
  payments: Payment[];
}

export interface FinancialSummary {
  budgetInitial: number;
  budgetRevised: number;
  committed: number;
  committedOutstanding: number;
  spent: number;
  laborHours: number;
  laborCost: number;
  totalCost: number;
  projectedCost: number;
  variance: number;
  consumptionPercent: number | null;
  invoiced: number;
  collected: number;
  outstanding: number;
  overdueInvoices: number;
  grossMargin: number;
  marginRate: number | null;
  projectedMargin: number;
  alertPercent: number;
  alertBand: 0 | 1 | 2;
  byCategory: { categoryId: string; code: string; name: string; kind: string; budgetInitial: number; budgetRevised: number; committed: number; spent: number; variance: number }[];
}

export interface DossierFinance {
  billing: { taxRate: number; currency: string };
  summary: FinancialSummary;
  budgetLines: BudgetLine[];
  costEntries: CostEntry[];
  timeEntries: TimeEntry[];
  invoices: Invoice[];
}

export interface FinanceOverview {
  dossiers: number;
  budget: number;
  committed: number;
  spent: number;
  laborCost: number;
  totalCost: number;
  invoiced: number;
  collected: number;
  outstanding: number;
  grossMargin: number;
  overdueInvoices: number;
  overdueAmount: number;
  averageCollectionDays: number | null;
  dossiersOverBudget: number;
  alertPercent: number;
}

export interface ReportRow {
  key: string;
  label: string;
  dossiers: number;
  budget: number;
  committed: number;
  spent: number;
  laborCost: number;
  totalCost: number;
  invoiced: number;
  collected: number;
  grossMargin: number;
  marginRate: number | null;
  averageCostPerDossier: number;
}

export interface BudgetRisk {
  dossierId: string;
  reference: string;
  title: string;
  budget: number;
  projectedCost: number;
  consumptionPercent: number;
}

export type LandObjectType = 'PARCELLE' | 'LOT' | 'ILOT' | 'EMPRISE' | 'POINT' | 'AUTRE';
export type LandObjectRole = 'PRINCIPAL' | 'VOISIN' | 'RESULTAT' | 'REFERENCE';

export interface GeoGeometry {
  type: string;
  coordinates: unknown;
}
export interface GeoFeature {
  type: 'Feature';
  id?: string | number;
  geometry: GeoGeometry | null;
  properties: Record<string, unknown>;
}
export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface MapLayer {
  id: string;
  code: string;
  name: string;
  type: 'XYZ' | 'WMS' | 'WMTS' | 'GEOJSON';
  url: string;
  attribution?: string | null;
  isBaseLayer: boolean;
  opacity: string | number;
  position: number;
  minZoom?: number | null;
  maxZoom?: number | null;
  active: boolean;
}

export interface MapConfig {
  center: { lat: number; lng: number };
  zoom: number;
  layers: MapLayer[];
}

export interface LandGeometryVersion {
  id: string;
  version: number;
  geojson: GeoGeometry;
  geometryType: string;
  areaSqm?: number | null;
  perimeterM?: number | null;
  source?: string | null;
  comment?: string | null;
  createdAt: string;
  createdBy: UserPublic;
}

export interface LandObject {
  id: string;
  reference: string;
  type: LandObjectType;
  name?: string | null;
  region?: string | null;
  department?: string | null;
  district?: string | null;
  locality?: string | null;
  declaredAreaSqm?: number | null;
  computedAreaSqm?: number | null;
  perimeterM?: number | null;
  centroidLat?: number | null;
  centroidLng?: number | null;
  currentVersion: number;
  notes?: string | null;
  archivedAt?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  createdBy: UserPublic;
  geometry: GeoGeometry | null;
  versions: LandGeometryVersion[];
  dossiers: { role: LandObjectRole; linkedAt: string; dossier: { id: string; reference: string; title: string; status: DossierStatus } }[];
  documents: { id: string; title: string; versionCount: number; class: Ref }[];
  archivaId?: string | null;
  titleNumber?: string | null;
  acdNumber?: string | null;
  landCertificate?: string | null;
  allocationLetter?: string | null;
  blockNumber?: string | null;
  lotNumber?: string | null;
  cadastralRef?: string | null;
  nature?: ParcelNature | null;
  legalStatus?: string | null;
  sourceCrs?: string | null;
  parentId?: string | null;
  parent?: { id: string; reference: string; archivaId: string | null } | null;
  children?: { id: string; reference: string; archivaId: string | null; type: LandObjectType }[];
  alerts?: ParcelAlert[];
}

export type ParcelNature = 'URBAINE' | 'PERIURBAINE' | 'RURALE';
export type ParcelAlertCode = 'DUPLICATE_REFERENCE' | 'CONCURRENT_PROCEDURE' | 'DISPUTE' | 'INVALID_FORMAT' | 'OVERLAP';

export interface ParcelAlert {
  code: ParcelAlertCode;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  dossiers?: { id: string; reference: string; title?: string; state?: string }[];
  landObjects?: { id: string; reference: string; archivaId: string | null; overlapSqm?: number }[];
}

export interface LandTimelineEvent {
  id: string;
  seq: number;
  eventType: string;
  entityType: string;
  occurredAt: string;
  actor: UserPublic | null;
  oldState: Record<string, unknown> | null;
  newState: Record<string, unknown> | null;
  reason: string | null;
  dossier: { id: string; reference: string; title: string } | null;
}

export type PartyType = 'PERSONNE_PHYSIQUE' | 'PERSONNE_MORALE' | 'ADMINISTRATION';
export type PartyRole = 'DEMANDEUR' | 'PROPRIETAIRE' | 'COINDIVISAIRE' | 'AYANT_DROIT' | 'USUFRUITIER' | 'VENDEUR' | 'ACQUEREUR' | 'MANDATAIRE' | 'OCCUPANT' | 'RIVERAIN';
export type PartyProofKind = 'PIECE_IDENTITE' | 'ACTE_NOTORIETE' | 'JUGEMENT_HEREDITE' | 'PROCURATION' | 'STATUTS' | 'RCCM' | 'TITRE_PROPRIETE' | 'AUTRE';

export interface PartySummary {
  id: string;
  code: string;
  type: PartyType;
  name: string;
  firstName: string | null;
  phone: string | null;
  idType: string | null;
  idNumber: string | null;
  deactivatedAt: string | null;
}

export interface PartyProof {
  id: string;
  partyId: string;
  dossierPartyId: string | null;
  kind: PartyProofKind;
  reference: string | null;
  issuedAt: string | null;
  validUntil: string | null;
  verifiedAt: string | null;
  verifiedBy: UserPublic | null;
  comment: string | null;
  createdAt: string;
  createdBy: UserPublic;
  documentVersion: { id: string; version: number; fileName: string; document: { id: string; title: string; dossierId: string } } | null;
}

export interface DossierPartyRow {
  id: string;
  dossierId: string;
  role: PartyRole;
  share: string | null;
  notes: string | null;
  addedAt: string;
  addedBy: UserPublic;
  removedAt: string | null;
  removedBy: UserPublic | null;
  removeReason: string | null;
  party: PartySummary;
  represents: PartySummary | null;
  landObject: { id: string; reference: string; archivaId: string | null } | null;
  proofs: PartyProof[];
  missingProofs: { anyOf: PartyProofKind[]; label: string }[];
  dossier?: { id: string; reference: string; title: string; state: DossierState };
}

export interface PartyListRow extends PartySummary {
  email: string | null;
  activeRoles: number;
}

export interface PartyDetail extends PartySummary {
  email: string | null;
  address: string | null;
  birthDate: string | null;
  birthPlace: string | null;
  notes: string | null;
  createdAt: string;
  createdBy: UserPublic;
  client: { id: string; name: string } | null;
  proofs: PartyProof[];
  roles: { id: string; role: PartyRole; addedAt: string; removedAt: string | null; party: PartySummary; represents: PartySummary | null; landObject: { id: string; reference: string; archivaId: string | null } | null; dossier: { id: string; reference: string; title: string; state: DossierState } }[];
  hiddenRoles: number;
}

export interface DossierLandLink {
  role: LandObjectRole;
  linkedAt: string;
  linkedBy: UserPublic;
  landObject: LandObject;
}

export interface LandSearchRow {
  id: string;
  reference: string;
  type: LandObjectType;
  name?: string | null;
  locality?: string | null;
  district?: string | null;
  computedAreaSqm?: number | null;
  centroidLat?: number | null;
  centroidLng?: number | null;
  currentVersion: number;
  archivedAt?: string | null;
  geojson: GeoGeometry | null;
  dossiers: { id: string; reference: string; title: string; status: DossierStatus; role: LandObjectRole }[];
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

// --- L7 : reporting / Control Tower consolidée (CDC §18) -----------------------------

export type ReportDimension = 'branch' | 'orgUnit' | 'serviceType' | 'employee' | 'controller' | 'origin' | 'client' | 'priority';
export type DrillMetric = 'closed' | 'late-steps' | 'blocked' | 'non-conforming' | 'inactive';
export type ScopeLevel = 'CABINET' | 'SUCCURSALE' | 'EQUIPE' | 'PERSONNEL';

export interface Indicators {
  dossiersCreated: number;
  dossiersClosed: number;
  dossiersActive: number;
  backlog: number;
  averageLeadDays: number | null;
  stepsClosed: number;
  slaRate: number | null;
  openTasks: number;
  averageIdleHours: number | null;
  inactiveTasks: number;
  controls: number;
  correctionRate: number | null;
  tasksCompleted: number;
  averageCorrectionCycles: number | null;
  hoursLogged: number;
  contributors: number;
  tasksPerContributor: number | null;
  blockedDossiers: number;
  blockedRate: number | null;
  averageCost: number | null;
  averageMargin: number | null;
  marginRate: number | null;
  revenue: number | null;
}

export interface TrendPoint {
  key: string;
  created: number;
  closed: number;
  stepsClosed: number;
  slaRate: number | null;
  controls: number;
  correctionRate: number | null;
  revenue: number;
  collected: number;
}

export interface ReportingSummary {
  generatedAt: string;
  period: { from: string; to: string; previous: { from: string; to: string }; granularity: 'week' | 'month' };
  scope: { level: ScopeLevel; global: boolean; users: number; orgUnits: number; branches: number };
  finance: boolean;
  truncated: boolean;
  thresholds: { inactivityHours: number };
  indicators: Indicators;
  previous: Indicators;
  deltas: Record<keyof Indicators, number | null>;
  trend: TrendPoint[];
  backlog: { dossiers: { status: DossierStatus; priority: Priority; count: number }[]; tasks: Partial<Record<AssignmentStatus, number>> };
  revenueByOrigin: { key: string; label: string; amount: number; dossiers: number }[];
}

export type BreakdownRow = Indicators & { key: string; label: string };

export interface ReportingBreakdown {
  period: { from: string; to: string };
  dimension: ReportDimension;
  finance: boolean;
  truncated: boolean;
  rows: BreakdownRow[];
}

export interface DrillItem {
  dossier: { id: string; reference: string; title: string; status: DossierStatus };
  step: string | null;
  user: string | null;
  at: string;
  value: number | null;
  detail: string;
  amounts?: { cost: number; billed: number; margin: number } | null;
}

// --- L8 : IA assistive (CDC §19) -------------------------------------------------------

export type RiskLevel = 'FAIBLE' | 'MODERE' | 'ELEVE' | 'CRITIQUE';
export interface AiFactor { label: string; impact: number; detail?: string }
export interface DossierRef { id: string; reference: string; title: string }

export interface DelayRisk {
  assignmentId: string;
  dossier: DossierRef & { dueAt: string | null };
  step: { id: string; name: string; position: number };
  user: { id: string; name: string };
  status: AssignmentStatus;
  dueAt: string;
  overdue: boolean;
  probability: number;
  level: RiskLevel;
  expectedEnd: string;
  basis: { sample: number; scope: 'PRESTATION_ETAPE' | 'ETAPE' | 'TOUTES_ETAPES' | 'AUCUN' };
  factors: AiFactor[];
  projectedDossierEnd: string | null;
  dossierSlipDays: number | null;
}

export interface CostForecast {
  dossier: DossierRef;
  budget: number;
  costSoFar: number;
  committedOutstanding: number;
  progress: number;
  projected: number;
  percent: number;
  method: 'EXTRAPOLATION' | 'HISTORIQUE' | 'REEL';
  historicalMedian: number | null;
  level: RiskLevel;
  explanation: string;
}

export interface InactivityAnomaly {
  assignmentId: string;
  dossier: DossierRef;
  step: string;
  user: { id: string; name: string };
  status: AssignmentStatus;
  idleHours: number;
  typicalHours: number | null;
  thresholdHours: number;
  sample: number;
  severity: 'MODEREE' | 'ELEVEE';
  explanation: string;
}

export interface AiAnomaly {
  key: string;
  kind: 'DOUBLON' | 'INCOHERENCE';
  code: string;
  severity: 'INFO' | 'MODEREE' | 'ELEVEE';
  title: string;
  detail: string;
  dossiers: DossierRef[];
  clients?: { id: string; code: string; name: string }[];
  firstSeenAt?: string | null;
  dismissed?: { at: string; reason: string | null } | null;
}

export interface AiTrend {
  dimension: 'branch' | 'serviceType' | 'orgUnit';
  key: string;
  label: string;
  metric: 'slaRate' | 'leadDays' | 'correctionRate' | 'volume';
  direction: 'DEGRADATION' | 'AMELIORATION' | 'HAUSSE' | 'BAISSE';
  change: number;
  unit: 'pts' | '%';
  series: (number | null)[];
  r2: number;
  sample: number;
  explanation: string;
}

export type BriefKind = 'RETARD' | 'RISQUE' | 'BLOCAGE' | 'ESCALADE' | 'CONTROLE' | 'COUT' | 'INACTIVITE' | 'ANOMALIE';
export interface DailyBrief {
  generatedAt: string;
  alertPercent: number;
  counts: { overdue: number; highRisk: number; blocked: number; escalations: number; controlsWaiting: number; costOverruns: number | null; inactive: number; anomalies: number };
  items: { kind: BriefKind; score: number; dossier: DossierRef; step?: string | null; user?: string | null; reason: string; action: string }[];
  yesterday: { created: number; closed: number; controls: number; nonConforming: number };
  text: string;
}

export interface AiSummary {
  dossierId: string;
  reference: string;
  generatedAt: string;
  sections: { title: string; lines: string[]; tone?: 'info' | 'warning' | 'danger' | 'success' }[];
  text: string;
  narrative: string | null;
  llm: { available: boolean };
  disclaimer: string;
  risk: DelayRisk | null;
}

export interface AssigneeSuggestion {
  rank: number;
  user: { id: string; firstName: string; lastName: string; jobTitle: string | null };
  score: number;
  competence: number;
  workload: number;
  availability: number;
  proximity: number;
  reasons: string[];
}
export interface AssigneeSuggestions {
  step: { id: string; name: string };
  role: AssignmentRole;
  teamLoad: number;
  suggestions: AssigneeSuggestion[];
  excluded: { user: { id: string; firstName: string; lastName: string }; reason: string }[];
  method: string;
  disclaimer: string;
}

export interface ControlAssist {
  controlId: string;
  cycle: number;
  executor: { name: string; controls: number; nonConformRate: number | null; recentObservations: { code: string; severity: Severity; description: string; raisedAt: string }[] };
  submittedAt: string | null;
  waitingHours: number | null;
  frequentFailures: { label: string; failures: number; checks: number; rate: number }[];
  openObservations: { id: string; code: string; severity: Severity; status: ObservationStatus; description: string }[];
  documents: { step: { title: string; className: string; version: number; validated: boolean }[]; newSincePrevious: string[]; missingClasses: string[] };
  focus: { point: string; reason: string }[];
  disclaimer: string;
}

export interface SearchHit {
  documentId: string;
  title: string;
  description: string | null;
  className: string;
  confidential: boolean;
  version: number;
  fileName: string;
  dossier: DossierRef;
  score: number;
  snippet: string;
  matchedIn: ('TITRE' | 'CONTENU')[];
}
export interface SearchResult {
  query: string;
  expansions: { term: string; synonyms: string[] }[];
  total: number;
  items: SearchHit[];
  coverage: { documents: number; byStatus: Record<string, number> };
}

export interface AiStatus {
  engine: string;
  llm: { configured: boolean; enabled: boolean };
  search: { documents: number; byStatus: Record<string, number> };
  thresholds: { delayRiskPercent: number; costOverrunPercent: number };
  dailyBrief: { enabled: boolean; hour: number };
  lastRun: { startedAt: string; durationMs: number; indexed: number; signals: number; raised: number; resolved: number; briefs: number } | null;
}

export type PhysicalFileStatus = 'EN_PLACE' | 'PRETE' | 'EGAREE';
export interface PhysicalLoan {
  id: string;
  borrowerId: string | null;
  borrowerName: string | null;
  borrower: UserPublic | null;
  purpose: string | null;
  lentAt: string;
  dueAt: string;
  lentBy: UserPublic;
  returnedAt: string | null;
  returnedBy: UserPublic | null;
  reminderCount: number;
  escalatedAt: string | null;
}
export interface PhysicalFile {
  id: string;
  code: string;
  dossierId: string;
  dossier: { id: string; reference: string; title: string };
  label: string;
  room: string | null;
  cabinet: string | null;
  shelf: string | null;
  box: string | null;
  status: PhysicalFileStatus;
  statusLabel: string;
  location: string;
  notes: string | null;
  lostAt: string | null;
  createdAt: string;
  createdBy: UserPublic;
  loans: PhysicalLoan[];
  currentLoan: (PhysicalLoan & { holder: string; overdue: boolean }) | null;
  labelUrl: string;
}

export type MailDirection = 'ARRIVEE' | 'DEPART';
export type MailChannel = 'POSTE' | 'RECOMMANDE' | 'MAIN_PROPRE' | 'COURSIER' | 'EMAIL' | 'DEPOT_GUICHET' | 'AUTRE';
export type MailStatus = 'A_TRAITER' | 'EN_COURS' | 'REPONDU' | 'ENVOYE' | 'CLASSE';
export interface MailAttachment { id: string; kind: 'SCAN' | 'PREUVE' | 'AUTRE'; fileName: string; mimeType: string; size: number; sha256: string; createdAt: string; uploadedBy: UserPublic }
export interface MailItem {
  id: string;
  number: string;
  direction: MailDirection;
  date: string;
  correspondent: string;
  correspondentOrg: string | null;
  subject: string;
  channel: MailChannel;
  externalRef: string | null;
  dossier: { id: string; reference: string; title: string } | null;
  assignee: UserPublic | null;
  createdBy: UserPublic;
  responseRequired: boolean;
  responseDueAt: string | null;
  status: MailStatus;
  statusLabel: string;
  next: MailStatus[];
  overdue: boolean;
  replyTo: { id: string; number: string; subject: string; correspondent: string } | null;
  replies: { id: string; number: string; date: string; status: MailStatus }[];
  transmittal: { id: string; number: string; status: TransmittalStatus } | null;
  proofRef: string | null;
  proofAt: string | null;
  notes: string | null;
  confidential: boolean;
  reminderCount: number;
  closedAt: string | null;
  createdAt: string;
  attachments: MailAttachment[];
}
export interface MailSummary { toProcess: number; mine: number; dueSoon: number; overdue: number }

export type BoundaryStatus = 'PREPARATION' | 'CONVOQUE' | 'SEANCE_TENUE' | 'PV_EN_SIGNATURE' | 'PV_SIGNE' | 'CARENCE' | 'CONTESTE' | 'CLOS' | 'ANNULE';
export type ConvocationChannel = 'COURRIER' | 'RECOMMANDE' | 'MAIN_PROPRE' | 'SMS' | 'EMAIL';
export type Attendance = 'PRESENT' | 'REPRESENTE' | 'ABSENT';
export type BoundarySignature = 'EN_ATTENTE' | 'SIGNE' | 'REFUS' | 'CONTESTE';

export interface BoundaryInvitee {
  id: string;
  dossierPartyId: string;
  convocationChannel: ConvocationChannel | null;
  convokedAt: string | null;
  convocationProof: string | null;
  mailItemId: string | null;
  mailItem: { id: string; number: string; status: MailStatus; date: string } | null;
  attendance: Attendance | null;
  representativeName: string | null;
  identityChecked: boolean;
  signature: BoundarySignature;
  signMethod: string | null;
  signedAt: string | null;
  signatureImage: string | null;
  signedMinutesSha256: string | null;
  refusalReason: string | null;
  otpExpiresAt: string | null;
  otpAttempts: number;
  otpActive: boolean;
  maskedPhone: string | null;
  dossierParty: {
    id: string;
    role: PartyRole;
    share: string | null;
    party: { id: string; code: string; type: PartyType; name: string; firstName: string | null; phone: string | null; email: string | null; idType: string | null; idNumber: string | null };
  };
}

export interface BoundaryMarker {
  id: string;
  label: string;
  kind: string;
  lat: number | null;
  lng: number | null;
  notes: string | null;
}

export interface BoundaryAttachment {
  id: string;
  documentVersionId: string;
  kind: string;
  createdAt: string;
  addedBy: UserPublic;
  documentVersion: { id: string; version: number; fileName: string; sha256: string; document: { id: string; title: string } };
}

export type BoundaryOutcomePreview =
  | { ok: true; status: 'PV_SIGNE' | 'CARENCE' | 'CONTESTE'; absent: string[]; refused: string[]; contested: string[] }
  | { ok: false; error: 'SURVEYOR_SIGNATURE_REQUIRED' | 'SIGNATURES_PENDING'; pending: string[] };

export interface BoundarySurvey {
  id: string;
  number: string;
  dossierId: string;
  landObjectId: string | null;
  landObject: { id: string; reference: string; archivaId: string | null; locality: string | null; district: string | null; department: string | null } | null;
  round: number;
  previous: { id: string; number: string; round: number; status: BoundaryStatus } | null;
  next: { id: string; number: string; round: number; status: BoundaryStatus } | null;
  status: BoundaryStatus;
  statusLabel: string;
  scheduledAt: string | null;
  place: string | null;
  noticeDays: number;
  noticeOk: boolean | null;
  smsConfigured: boolean;
  surveyor: UserPublic | null;
  createdBy: UserPublic;
  convokedAt: string | null;
  heldAt: string | null;
  sessionNotes: string | null;
  minutes: string | null;
  minutesAt: string | null;
  surveyorSignedAt: string | null;
  minutesSha256: string | null;
  outcomeAt: string | null;
  outcomeNote: string | null;
  outcomePreview: BoundaryOutcomePreview | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  invitees: BoundaryInvitee[];
  markers: BoundaryMarker[];
  attachments: BoundaryAttachment[];
}

export interface HolidayRow {
  id: string;
  date: string;
  name: string;
  category: 'NATIONAL' | 'RELIGIEUX' | 'CABINET';
  active: boolean;
}

export interface ArchiveReadiness {
  requirePdfA: boolean;
  retentionYears: number;
  documentCount: number;
  versionCount: number;
  pdfCount: number;
  pdfACompliantCount: number;
  nonCompliant: { documentId: string; title: string; version: number; fileName: string }[];
  ready: boolean;
}

export interface ArchivePackage {
  id: string;
  number: string;
  dossierId: string;
  sealedAt: string;
  sealedBy: UserPublic | null;
  retentionYears: number;
  retentionUntil: string | null;
  documentCount: number;
  pdfCount: number;
  pdfACompliantCount: number;
  lastEventSeq: number | null;
  lastEventHash: string | null;
  manifest: Record<string, unknown>;
  manifestSha256: string;
  notes: string | null;
}

export interface ArchiveVerifyResult {
  number: string;
  ok: boolean;
  manifestValid: boolean;
  filesChecked: number;
  filesValid: number;
  mismatches: { title: string; version: number; fileName: string; reason: string }[];
  eventChainOk: boolean;
  verifiedAt: string;
}
