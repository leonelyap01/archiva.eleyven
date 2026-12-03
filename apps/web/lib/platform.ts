import type { BusinessSector, Plan, SectorModules, TenantAccess, TenantStatus } from './types';

export interface Operator {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  active?: boolean;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  sector: BusinessSector;
  sectorLabel?: string;
  modules?: SectorModules;
  orderNumber: string | null;
  taxNumber: string | null;
  tradeRegister: string | null;
  country: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  contactEmail: string;
  status: TenantStatus;
  plan: Plan;
  planLabel: string;
  maxUsers: number | null;
  storageQuotaMb: number | null;
  trialEndsAt: string | null;
  paidUntil: string | null;
  dbName: string | null;
  provisionedAt: string | null;
  provisioningError: string | null;
  approvedAt: string | null;
  rejectedReason: string | null;
  suspendedAt: string | null;
  suspendReason: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  adminEmail: string | null;
  adminName: string | null;
  access: TenantAccess;
  trialDaysLeft: number | null;
  subscriptionDaysLeft: number | null;
}

export interface TenantDetail extends TenantRow {
  signup: { requestedPlan?: Plan; acceptedTermsAt?: string; admin?: { email: string; firstName: string; lastName: string; phone?: string | null }; adminUserId?: string } | null;
  usage: { users: number; activeUsers: number; dossiers: number; openDossiers: number; documentVersions: number; storageMb: number; lastActivityAt: string | null } | { error: string } | null;
}

export interface PlatformEvent {
  id: string;
  seq: string;
  eventType: string;
  entityType: string;
  entityId: string;
  tenantId: string | null;
  occurredAt: string;
  oldState: unknown;
  newState: unknown;
  reason: string | null;
  ip: string | null;
  hash: string;
  actor: { id: string; firstName: string; lastName: string; email: string } | null;
  tenant: { id: string; slug: string; name: string } | null;
}

export const PLAN_OPTIONS: { code: Plan; label: string }[] = [
  { code: 'ESSAI', label: 'Essai gratuit' },
  { code: 'ESSENTIEL', label: 'Essentiel' },
  { code: 'PROFESSIONNEL', label: 'Professionnel' },
  { code: 'ENTREPRISE', label: 'Entreprise' },
];

export const SECTOR_OPTIONS: { code: BusinessSector; label: string }[] = [
  { code: 'FONCIER', label: 'Foncier & Géomètre-Expert' },
  { code: 'BTP_ARCHITECTURE', label: 'Architecture, Urbanisme & BTP' },
  { code: 'NOTARIAT_JURIDIQUE', label: 'Notariat, Droit & Conseil' },
  { code: 'GENERIQUE', label: 'Entreprise, Cabinet ou Administration' },
];

export const tenantStatusLabel: Record<TenantStatus, string> = {
  PENDING: 'À valider',
  ACTIVE: 'Actif',
  SUSPENDED: 'Suspendu',
  REJECTED: 'Refusé',
  ARCHIVED: 'Résilié',
};

export const tenantStatusClass: Record<TenantStatus, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-800',
  ACTIVE: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  SUSPENDED: 'border-red-200 bg-red-50 text-red-700',
  REJECTED: 'border-slate-200 bg-slate-100 text-slate-600',
  ARCHIVED: 'border-slate-200 bg-slate-100 text-slate-500',
};

export const accessLabel: Record<TenantAccess, string> = {
  OK: 'Accès ouvert',
  PENDING: 'En attente',
  SUSPENDED: 'Suspendu',
  REJECTED: 'Refusé',
  ARCHIVED: 'Résilié',
  NOT_PROVISIONED: 'Base à provisionner',
  TRIAL_EXPIRED: 'Essai expiré (lecture seule)',
  SUBSCRIPTION_EXPIRED: 'Abonnement expiré (lecture seule)',
};

export const platformEventLabel: Record<string, string> = {
  'PLATFORM.LOGIN_SUCCESS': 'Connexion opérateur',
  'PLATFORM.LOGIN_FAILED': 'Échec de connexion opérateur',
  'PLATFORM.ACCOUNT_LOCKED': 'Compte opérateur verrouillé',
  'PLATFORM.OPERATOR_CREATED': 'Opérateur créé',
  'PLATFORM.OPERATOR_UPDATED': 'Opérateur modifié',
  'TENANT.SIGNUP': 'Inscription reçue',
  'TENANT.APPROVED': 'Inscription validée',
  'TENANT.REJECTED': 'Inscription refusée',
  'TENANT.PROVISIONED': 'Base provisionnée',
  'TENANT.PROVISIONING_FAILED': 'Échec du provisionnement',
  'TENANT.SUSPENDED': 'Cabinet suspendu',
  'TENANT.REACTIVATED': 'Cabinet réactivé',
  'TENANT.ARCHIVED': 'Cabinet résilié',
  'TENANT.UPDATED': 'Fiche / formule modifiée',
  'TENANT.ADMIN_ACCESS_RESET': 'Accès du gérant réinitialisé',
};

export const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const toDateInput = (v?: string | null) => (v ? v.slice(0, 10) : '');
