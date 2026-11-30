/**
 * Cabinet (tenant) courant côté web : déduit du sous-domaine (`<code>.<domaine racine>`),
 * sinon saisi à la connexion (et mémorisé par l'API dans le cookie `sigtaf_tn`).
 */
export const ROOT_DOMAIN = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'localhost').toLowerCase();
export const TENANT_COOKIE = 'sigtaf_tn';
const NOT_TENANTS = new Set(['www', 'app', 'api', 'plateforme', 'platform', 'admin']);

export function tenantFromHost(host: string | null | undefined): string | null {
  if (!host) return null;
  const hostname = host.split(':')[0].toLowerCase();
  if (!hostname.endsWith(`.${ROOT_DOMAIN}`)) return null;
  const sub = hostname.slice(0, -(ROOT_DOMAIN.length + 1));
  if (!sub || sub.includes('.') || NOT_TENANTS.has(sub)) return null;
  return /^[a-z][a-z0-9-]{2,39}$/.test(sub) ? sub : null;
}

export function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

export const TENANT_ERRORS: Record<string, string> = {
  TENANT_PENDING: 'L’inscription de votre cabinet est en cours de validation par l’équipe ARCHIVA. Vous recevrez un e-mail dès son activation.',
  TENANT_SUSPENDED: 'L’accès de votre cabinet est suspendu. Contactez le support ARCHIVA.',
  TENANT_REJECTED: 'L’inscription de ce cabinet n’a pas été acceptée.',
  TENANT_ARCHIVED: 'Ce cabinet a été résilié.',
  TENANT_NOT_PROVISIONED: 'L’espace de votre cabinet est en cours de préparation. Réessayez dans quelques minutes.',
  TENANT_MISMATCH: 'Votre session concerne un autre cabinet : reconnectez-vous.',
  TENANT_UNKNOWN: 'Cabinet inconnu : vérifiez le code cabinet.',
  TENANT_REQUIRED: 'Indiquez le code de votre cabinet.',
};
