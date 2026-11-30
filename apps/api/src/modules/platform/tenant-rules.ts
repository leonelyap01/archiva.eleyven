import type { PlanCode, TenantStatusCode } from '../../common/tenancy/tenant-context';

/**
 * Règles SaaS pures : codes cabinet, formules et quotas, état d'accès. Testées unitairement.
 */

export const RESERVED_SLUGS = new Set([
  'www', 'api', 'app', 'admin', 'administration', 'plateforme', 'platform', 'static', 'assets', 'cdn', 'mail', 'smtp', 'imap',
  'support', 'aide', 'help', 'status', 'docs', 'doc', 'blog', 'sigtaf', 'archiva', 'inscription', 'signup', 'login', 'connexion', 'test', 'dev', 'staging',
]);

const SLUG_RE = /^[a-z][a-z0-9-]{2,38}[a-z0-9]$/;

/** Message d'erreur si le code cabinet est invalide, sinon null. */
export function slugError(slug: string): string | null {
  if (!SLUG_RE.test(slug)) return 'Le code cabinet doit faire 4 à 40 caractères : lettres minuscules, chiffres et tirets, commencer par une lettre';
  if (slug.includes('--')) return 'Le code cabinet ne peut pas contenir deux tirets consécutifs';
  if (RESERVED_SLUGS.has(slug)) return 'Ce code est réservé';
  return null;
}

/** Proposition de code à partir du nom du cabinet. */
export function suggestSlug(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^cabinet-/, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  const withLetter = /^[a-z]/.test(base) ? base : `cabinet-${base}`;
  return withLetter.length >= 4 ? withLetter : `${withLetter}-ge`.slice(0, 40);
}

export function dbNameFor(slug: string): string {
  return `sigtaf_t_${slug.replace(/-/g, '_')}`.slice(0, 63);
}

export interface PlanDefinition {
  label: string;
  maxUsers: number | null;
  storageQuotaMb: number | null;
  trialDays?: number;
  description: string;
}

export const PLANS: Record<PlanCode, PlanDefinition> = {
  ESSAI: { label: 'Essai gratuit', maxUsers: 5, storageQuotaMb: 2_048, trialDays: 30, description: '30 jours, 5 utilisateurs, 2 Go' },
  ESSENTIEL: { label: 'Essentiel', maxUsers: 5, storageQuotaMb: 10_240, description: 'Cabinet individuel : 5 utilisateurs, 10 Go' },
  PROFESSIONNEL: { label: 'Professionnel', maxUsers: 25, storageQuotaMb: 102_400, description: 'Cabinet avec équipe et agences : 25 utilisateurs, 100 Go' },
  ENTREPRISE: { label: 'Entreprise', maxUsers: null, storageQuotaMb: null, description: 'Réseau d’agences : utilisateurs et stockage sur mesure' },
};

export type AccessState = 'OK' | 'PENDING' | 'SUSPENDED' | 'REJECTED' | 'ARCHIVED' | 'NOT_PROVISIONED' | 'TRIAL_EXPIRED' | 'SUBSCRIPTION_EXPIRED';

export interface TenantAccessInput {
  status: TenantStatusCode;
  plan: PlanCode;
  dbName: string | null;
  provisionedAt: Date | null;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
}

/** Délai de grâce après l'échéance d'abonnement avant blocage. */
export const SUBSCRIPTION_GRACE_DAYS = 7;

export function accessState(t: TenantAccessInput, now: Date): AccessState {
  if (t.status === 'PENDING') return 'PENDING';
  if (t.status === 'SUSPENDED') return 'SUSPENDED';
  if (t.status === 'REJECTED') return 'REJECTED';
  if (t.status === 'ARCHIVED') return 'ARCHIVED';
  if (!t.dbName || !t.provisionedAt) return 'NOT_PROVISIONED';
  if (t.plan === 'ESSAI') return t.trialEndsAt && t.trialEndsAt < now ? 'TRIAL_EXPIRED' : 'OK';
  if (t.paidUntil && t.paidUntil.getTime() + SUBSCRIPTION_GRACE_DAYS * 86_400_000 < now.getTime()) return 'SUBSCRIPTION_EXPIRED';
  return 'OK';
}

export const ACCESS_MESSAGES: Record<Exclude<AccessState, 'OK'>, { status: number; message: string }> = {
  PENDING: { status: 403, message: 'L’inscription de ce cabinet est en cours de validation par l’équipe ARCHIVA.' },
  SUSPENDED: { status: 403, message: 'L’accès de ce cabinet est suspendu. Contactez le support ARCHIVA.' },
  REJECTED: { status: 403, message: 'L’inscription de ce cabinet n’a pas été acceptée.' },
  ARCHIVED: { status: 403, message: 'Ce cabinet a été résilié.' },
  NOT_PROVISIONED: { status: 503, message: 'L’espace de ce cabinet est en cours de préparation.' },
  TRIAL_EXPIRED: { status: 402, message: 'La période d’essai de ce cabinet est terminée. Choisissez une formule pour continuer.' },
  SUBSCRIPTION_EXPIRED: { status: 402, message: 'L’abonnement de ce cabinet a expiré. Régularisez votre abonnement pour continuer.' },
};

/** Jours restants (arrondis au supérieur) avant une échéance, ou null. */
export function daysLeft(until: Date | null, now: Date): number | null {
  if (!until) return null;
  return Math.ceil((until.getTime() - now.getTime()) / 86_400_000);
}
