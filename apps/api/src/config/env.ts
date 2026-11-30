import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Base de données du plan de contrôle (registre des cabinets, opérateurs, audit plateforme). */
  PLATFORM_DATABASE_URL: z.string().min(1, 'PLATFORM_DATABASE_URL est obligatoire'),
  /** Connexion utilisée pour créer les bases des cabinets (droit CREATEDB) ; par défaut la base plateforme. */
  PROVISIONING_DATABASE_URL: optionalString,
  /** Modèle d'URL des bases cabinet : `{db}` est remplacé par le nom de base du cabinet. */
  TENANT_DATABASE_URL_TEMPLATE: z.string().includes('{db}', { message: 'TENANT_DATABASE_URL_TEMPLATE doit contenir {db}' }),
  /** Nombre maximal de clients Prisma de cabinet gardés ouverts (LRU). */
  TENANT_CLIENT_CACHE_SIZE: z.coerce.number().int().min(1).default(50),
  /** Schéma Prisma des bases cabinet (migrations appliquées au provisionnement). */
  TENANT_SCHEMA_PATH: z.string().default('prisma/schema.prisma'),
  PLATFORM_SCHEMA_PATH: z.string().default('prisma/platform/schema.prisma'),
  /** Domaine racine des sous-domaines cabinet (ex. archiva.ci → cabinet-x.archiva.ci). */
  ROOT_DOMAIN: z.string().default('localhost'),
  PLATFORM_ADMIN_EMAIL: optionalString,
  PLATFORM_ADMIN_PASSWORD: optionalString,
  API_PORT: z.coerce.number().int().positive().default(4100),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET doit faire au moins 16 caractères'),
  /** Durée de vie du jeton d'accès, en secondes. */
  JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGIN: z.string().default('http://localhost:3100'),
  APP_TIMEZONE: z.string().default('Africa/Abidjan'),
  /** URL publique du web (liens dans les e-mails) ; `{slug}` est remplacé par le code du cabinet s'il est présent. */
  APP_BASE_URL: z.string().default('http://localhost:3100'),
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(25),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_FROM: z.string().default('ARCHIVA <no-reply@archiva.local>'),
  /** Expression cron (5 champs) du job de surveillance SLA / escalades. */
  MONITORING_CRON: z.string().default('*/10 * * * *'),
  /** Expression cron du job IA (signaux, indexation documentaire, synthèse quotidienne). */
  AI_CRON: z.string().default('5 * * * *'),
  /** Modèle de langage externe facultatif (none = aucune donnée transmise hors plateforme). */
  AI_PROVIDER: z.enum(['none', 'anthropic']).default('none'),
  AI_API_KEY: z.string().optional().transform((v) => v || undefined),
  AI_MODEL: z.string().default('claude-sonnet-5'),
  AI_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  /** URL publique de l'API (liens d'agenda, documentation de l'API d'intégration). */
  PUBLIC_API_URL: z.string().url().default('http://localhost:4100'),
  /** Web Push (VAPID) : clés générées par « npm run push:keys ». Sans clés, pas de push. */
  WEB_PUSH_PUBLIC_KEY: optionalString,
  WEB_PUSH_PRIVATE_KEY: optionalString,
  WEB_PUSH_SUBJECT: z.string().default('mailto:exploitation@archiva.ci'),
  /** Passerelle SMS (none = désactivé). */
  SMS_PROVIDER: z.enum(['none', 'http']).default('none'),
  SMS_API_URL: optionalString,
  SMS_API_TOKEN: optionalString,
  SMS_SENDER: z.string().default('ARCHIVA'),
  /** Clé de chiffrement des secrets d'intégration ; à défaut dérivée de JWT_ACCESS_SECRET. */
  DATA_ENCRYPTION_KEY: optionalString,
  INTEGRATIONS_CRON: z.string().default('* * * * *'),
  WEBHOOKS_ALLOW_PRIVATE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  /** Répertoire de stockage des fichiers GED (relatif au cwd de l'API ou absolu) ; un sous-dossier par cabinet. */
  STORAGE_DIR: z.string().default('../../storage'),
  /** Cookies « Secure » (HTTPS obligatoire) — activé automatiquement en production. */
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function loadEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuration invalide (.env) :\n${details}`);
  }
  cached = parsed.data;
  return cached;
}

export function cookieSecure(env: Env): boolean {
  return env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
}

/** Charge le .env de la racine du monorepo (les variables déjà définies priment). */
export function loadDotEnv(fromDir: string): void {
  for (const candidate of [path.resolve(fromDir, '../../../.env'), path.resolve(fromDir, '../../../../.env'), path.resolve(process.cwd(), '../../.env'), path.resolve(process.cwd(), '.env')]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

/** Lien web vers un chemin, dans l'espace du cabinet. */
export function appUrl(env: Env, pathname: string, tenantSlug?: string | null): string {
  const base = tenantSlug ? env.APP_BASE_URL.replace('{slug}', tenantSlug) : env.APP_BASE_URL.replace('{slug}.', '');
  return `${base.replace(/\/$/, '')}${pathname}`;
}
