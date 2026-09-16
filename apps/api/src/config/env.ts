import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  API_PORT: z.coerce.number().int().positive().default(4100),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET doit faire au moins 16 caractères'),
  /** Durée de vie du jeton d'accès, en secondes. */
  JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGIN: z.string().default('http://localhost:3100'),
  APP_TIMEZONE: z.string().default('UTC'),
  /** URL publique du web (liens dans les e-mails). */
  APP_BASE_URL: z.string().url().default('http://localhost:3100'),
  SMTP_HOST: z.string().optional().transform((v) => (v ? v : undefined)),
  SMTP_PORT: z.coerce.number().int().positive().default(25),
  SMTP_USER: z.string().optional().transform((v) => (v ? v : undefined)),
  SMTP_PASS: z.string().optional().transform((v) => (v ? v : undefined)),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_FROM: z.string().default('SIGTAF <no-reply@sigtaf.local>'),
  /** Expression cron (5 champs) du job de surveillance SLA / escalades. */
  MONITORING_CRON: z.string().default('*/10 * * * *'),
  /** Répertoire de stockage des fichiers GED (relatif au cwd de l'API ou absolu). */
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
