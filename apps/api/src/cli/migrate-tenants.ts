/* eslint-disable no-console */
/**
 * Mise à jour de toutes les bases cabinet : migrations Prisma (`migrate deploy`) puis
 * réalignement des référentiels (nouvelles permissions, rôles, paramètres…). Idempotent.
 * À lancer à chaque déploiement d'une nouvelle version : npm run tenants:migrate -w apps/api
 */
import { PrismaClient as PlatformClient } from '.prisma/platform-client';
import { PrismaClient } from '@prisma/client';
import { loadDotEnv, loadEnv } from '../config/env';
import { tenantDatabaseUrl } from '../common/tenancy/tenant-databases.service';
import { bootstrapReferenceData } from '../modules/platform/tenant-bootstrap';
import { migrateTenantDatabase } from '../modules/platform/tenant-migrator';

loadDotEnv(__dirname);

async function main() {
  const env = loadEnv();
  const only = process.argv.slice(2);
  const platform = new PlatformClient({ datasourceUrl: env.PLATFORM_DATABASE_URL });
  let failures = 0;
  try {
    const tenants = await platform.tenant.findMany({
      where: { dbName: { not: null }, provisionedAt: { not: null }, status: { in: ['ACTIVE', 'SUSPENDED'] }, ...(only.length ? { slug: { in: only } } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    console.log(`${tenants.length} cabinet(s) à mettre à jour`);
    for (const t of tenants) {
      const url = tenantDatabaseUrl(env.TENANT_DATABASE_URL_TEMPLATE, t.dbName!);
      const started = Date.now();
      try {
        await migrateTenantDatabase(url, env.TENANT_SCHEMA_PATH);
        const client = new PrismaClient({ datasourceUrl: url });
        try {
          await bootstrapReferenceData(client, { city: t.city, sector: t.sector });
        } finally {
          await client.$disconnect();
        }
        console.log(`✓ ${t.slug} (${t.dbName}) — ${Date.now() - started} ms`);
      } catch (err) {
        failures++;
        console.error(`✗ ${t.slug} (${t.dbName}) : ${(err as Error).message}`);
      }
    }
  } finally {
    await platform.$disconnect();
  }
  if (failures) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
