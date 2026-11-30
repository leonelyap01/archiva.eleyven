/* eslint-disable no-console */
/**
 * Initialise la base plateforme : opérateur initial (PLATFORM_ADMIN_EMAIL / PLATFORM_ADMIN_PASSWORD)
 * et, en démonstration, enregistre la base existante comme cabinet « demo » (DEMO_TENANT_SLUG / DEMO_TENANT_DB).
 * Idempotent. Usage : npm run platform:seed -w apps/api
 */
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '.prisma/platform-client';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { loadDotEnv, loadEnv } from '../config/env';
import { COUNTRY } from '../modules/platform/country-profile';
import { PLANS, slugError } from '../modules/platform/tenant-rules';

loadDotEnv(__dirname);
const UUID_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function main() {
  const env = loadEnv();
  const prisma = new PrismaClient({ datasourceUrl: env.PLATFORM_DATABASE_URL });
  try {
    if (env.PLATFORM_ADMIN_EMAIL && env.PLATFORM_ADMIN_PASSWORD) {
      const email = env.PLATFORM_ADMIN_EMAIL.toLowerCase();
      const existing = await prisma.platformUser.findUnique({ where: { email } });
      if (!existing) {
        await prisma.platformUser.create({
          data: { email, firstName: 'Équipe', lastName: 'ARCHIVA', passwordHash: await hash(env.PLATFORM_ADMIN_PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 }) },
        });
        console.log(`→ Opérateur plateforme créé : ${email}`);
      } else {
        console.log(`→ Opérateur plateforme présent : ${email}`);
      }
    } else {
      console.log('→ PLATFORM_ADMIN_EMAIL / PLATFORM_ADMIN_PASSWORD absents : aucun opérateur créé');
    }

    const slug = process.env.DEMO_TENANT_SLUG;
    const dbName = process.env.DEMO_TENANT_DB;
    if (slug && dbName) {
      const err = slugError(slug);
      if (err && slug !== 'demo') throw new Error(`DEMO_TENANT_SLUG invalide : ${err}`);
      const def = PLANS.ENTREPRISE;
      const demo = {
        name: 'Cabinet de démonstration',
        legalName: 'Cabinet Géomètre-Expert Démo SARL',
        orderNumber: 'OGECI-DEMO-0001',
        taxNumber: '0000000 A',
        tradeRegister: 'CI-ABJ-0000-B-00000',
        country: COUNTRY.code,
        city: 'Abidjan',
        address: 'Cocody, Abidjan',
        phone: '+225 27 00 00 00 00',
        dbName,
      };
      await prisma.tenant.upsert({
        where: { slug },
        create: {
          slug,
          ...demo,
          contactEmail: process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local',
          status: 'ACTIVE',
          plan: 'ENTREPRISE',
          maxUsers: def.maxUsers,
          storageQuotaMb: def.storageQuotaMb,
          provisionedAt: new Date(),
          approvedAt: new Date(),
          notes: 'Cabinet de démonstration (données fictives).',
        },
        // Cabinet fictif : sa fiche et sa base suivent la configuration de démonstration.
        update: demo,
      });
      console.log(`→ Cabinet de démonstration « ${slug} » → base ${dbName}`);
      await moveLegacyStorage(path.resolve(process.cwd(), env.STORAGE_DIR), slug);
    }
  } finally {
    await prisma.$disconnect();
  }
}

/** Avant le multi-cabinets, les fichiers GED étaient à la racine du stockage : ils rejoignent le cabinet de démo. */
async function moveLegacyStorage(root: string, slug: string) {
  if (!existsSync(root)) return;
  const entries = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && UUID_DIR.test(e.name));
  if (entries.length === 0) return;
  const target = path.join(root, slug);
  await mkdir(target, { recursive: true });
  for (const e of entries) {
    const dest = path.join(target, e.name);
    if (!existsSync(dest)) await rename(path.join(root, e.name), dest);
  }
  console.log(`→ ${entries.length} dossier(s) GED déplacé(s) vers ${target}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
