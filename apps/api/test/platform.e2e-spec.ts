/**
 * Recette de la plateforme multi-cabinets : inscription → validation → provisionnement d'une base
 * dédiée → connexion au nouveau cabinet → cloisonnement → quotas → suspension / expiration.
 * Nécessite la base plateforme seedée (`npm run platform:seed`) et un utilisateur PostgreSQL CREATEDB.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient as PlatformClient } from '.prisma/platform-client';
import cookieParser from 'cookie-parser';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { requestContextMiddleware } from '../src/common/context/request-context';
import { AllExceptionsFilter } from '../src/common/errors/http-exception.filter';
import { TenantDatabases } from '../src/common/tenancy/tenant-databases.service';

const skip = process.env.E2E_SKIP === '1' || !process.env.PLATFORM_DATABASE_URL || !process.env.PLATFORM_ADMIN_EMAIL;
const DEMO = process.env.DEMO_TENANT_SLUG ?? 'demo';
const DEMO_DOMAIN = (process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local').split('@')[1];
const PASSWORD = 'Cabinet-Test-2026';
const run = Date.now().toString(36);
const SLUG = `e2e-${run}`;
const ORDER = `OGECI-E2E-${run}`;
const ADMIN = `gerant@${SLUG}.ci`;

(skip ? describe.skip : describe)('Plateforme multi-cabinets (SaaS)', () => {
  jest.setTimeout(240_000);
  let app: INestApplication;
  let http: request.Agent;
  let platformToken = '';
  let tenantId = '';
  let tenantToken = '';
  let demoToken = '';
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    app.use(cookieParser());
    app.use(requestContextMiddleware);
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    // Nettoyage : base du cabinet de test, fichiers et fiche plateforme (le journal plateforme reste intact).
    const dbs = app?.get(TenantDatabases);
    await app?.close();
    await dbs?.onModuleDestroy();
    const platform = new PlatformClient({ datasourceUrl: process.env.PLATFORM_DATABASE_URL });
    try {
      const t = await platform.tenant.findUnique({ where: { slug: SLUG } });
      if (t?.dbName) await platform.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${t.dbName}" WITH (FORCE)`);
      if (t) await platform.tenant.delete({ where: { id: t.id } });
    } finally {
      await platform.$disconnect();
    }
    await rm(path.resolve(process.cwd(), process.env.STORAGE_DIR ?? '../../storage', SLUG), { recursive: true, force: true });
  });

  it('inscrit un cabinet (code vérifié, n° d’Ordre obligatoire et unique)', async () => {
    const plans = await http.get('/platform/plans').expect(200);
    expect(plans.body.map((p: { code: string }) => p.code)).toEqual(['ESSAI', 'ESSENTIEL', 'PROFESSIONNEL', 'ENTREPRISE']);

    const reserved = await http.get('/platform/signup/check-slug').query({ slug: 'admin', name: 'Cabinet Test' }).expect(200);
    expect(reserved.body.available).toBe(false);
    expect(reserved.body.suggestion).toBeTruthy();
    const free = await http.get('/platform/signup/check-slug').query({ slug: SLUG }).expect(200);
    expect(free.body.available).toBe(true);

    const body = {
      slug: SLUG,
      plan: 'ESSENTIEL',
      cabinet: { name: `Cabinet E2E ${run}`, orderNumber: ORDER, city: 'Bouaké', phone: '+225 07 07 00 00 00', taxNumber: '7654321 B', tradeRegister: 'CI-BKE-2026-B-00001', email: `contact@${SLUG}.ci` },
      admin: { firstName: 'Awa', lastName: 'Testeur', email: ADMIN, password: PASSWORD },
      acceptTerms: true,
    };
    await http.post('/platform/signup').send({ ...body, acceptTerms: false }).expect(400);
    await http.post('/platform/signup').send({ ...body, slug: 'admin' }).expect(400);
    await http.post('/platform/signup').send({ ...body, admin: { ...body.admin, password: 'court' } }).expect(400);
    const res = await http.post('/platform/signup').send(body).expect(201);
    expect(res.body).toMatchObject({ slug: SLUG, status: 'PENDING' });
    tenantId = res.body.id;
    // Même n° d'Ordre ou même code : refusés.
    await http.post('/platform/signup').send({ ...body, slug: `${SLUG}-bis` }).expect(409);
    await http.post('/platform/signup').send({ ...body, cabinet: { ...body.cabinet, orderNumber: `${ORDER}-2` } }).expect(409);

    // Tant que l'inscription n'est pas validée, aucune connexion.
    const pending = await http.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(403);
    expect(pending.body.error).toBe('TENANT_PENDING');
  });

  it('protège la console plateforme par une session opérateur distincte', async () => {
    await http.get('/platform/tenants').expect(401);
    const demo = await http.post('/auth/login').send({ tenant: DEMO, email: `admin@${DEMO_DOMAIN}`, password: process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026' }).expect(200);
    demoToken = demo.body.accessToken;
    // Un jeton de cabinet n'ouvre pas la console, et inversement.
    await http.get('/platform/tenants').set(bearer(demoToken)).expect(401);
    await http.post('/platform/auth/login').send({ email: process.env.PLATFORM_ADMIN_EMAIL, password: 'mauvais-mot-de-passe' }).expect(401);
    const op = await http.post('/platform/auth/login').send({ email: process.env.PLATFORM_ADMIN_EMAIL, password: process.env.PLATFORM_ADMIN_PASSWORD }).expect(200);
    platformToken = op.body.accessToken;
    await http.get('/dossiers').set(bearer(platformToken)).expect(401);

    const list = await http.get('/platform/tenants').query({ status: 'PENDING' }).set(bearer(platformToken)).expect(200);
    const row = list.body.find((t: { id: string }) => t.id === tenantId);
    expect(row).toMatchObject({ slug: SLUG, orderNumber: ORDER, adminEmail: ADMIN, access: 'PENDING' });
    expect(row.signup).toBeUndefined();
    const detail = await http.get(`/platform/tenants/${tenantId}`).set(bearer(platformToken)).expect(200);
    expect(JSON.stringify(detail.body)).not.toContain('argon2');
  });

  it('valide l’inscription : base dédiée créée, migrée, initialisée avec le compte gérant', async () => {
    const res = await http.post(`/platform/tenants/${tenantId}/approve`).set(bearer(platformToken)).send({}).expect(200);
    expect(res.body).toMatchObject({ status: 'ACTIVE', plan: 'ESSENTIEL', maxUsers: 5, access: 'OK', country: 'CI', tradeRegister: 'CI-BKE-2026-B-00001', dbName: `sigtaf_t_${SLUG.replace(/-/g, '_')}` });
    expect(res.body.provisionedAt).toBeTruthy();
    expect(res.body.provisioningError).toBeNull();
    expect(res.body.usage).toMatchObject({ users: 1, activeUsers: 1, dossiers: 0 });
    await http.post(`/platform/tenants/${tenantId}/approve`).set(bearer(platformToken)).send({}).expect(409);

    const login = await http.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(200);
    tenantToken = login.body.accessToken;
    expect(login.body.user).toMatchObject({ tenant: SLUG, roles: expect.arrayContaining(['ADMIN', 'GEOMETRE_EXPERT']) });
    const me = await http.get('/auth/me').set(bearer(tenantToken)).expect(200);
    expect(me.body.tenant).toMatchObject({ slug: SLUG, plan: 'ESSENTIEL', access: 'OK' });
    const info = await http.get('/auth/tenant').set(bearer(tenantToken)).expect(200);
    expect(info.body.usage.users).toEqual({ used: 1, limit: 5 });

    // Référentiels prêts à l'emploi : prestations, rôles, siège.
    const services = await http.get('/service-types').set(bearer(tenantToken)).expect(200);
    expect(services.body.map((s: { code: string }) => s.code)).toEqual(expect.arrayContaining(['MORCELLEMENT', 'FUSION', 'IMMATRICULATION', 'COPROPRIETE', 'CERT_LOCALISATION']));
    const branches = await http.get('/branches').set(bearer(tenantToken)).expect(200);
    expect(branches.body.map((b: { code: string }) => b.code)).toEqual(['SG']);

    // La connexion par cookie se renouvelle sur le bon cabinet.
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(200);
    const refreshed = await agent.post('/auth/refresh').send({}).expect(200);
    expect(refreshed.body.refreshToken.startsWith(`${SLUG}~`)).toBe(true);
  });

  it('empêche le gérant de se bloquer et permet au support de rétablir son accès', async () => {
    const me = await http.get('/auth/me').set(bearer(tenantToken)).expect(200);
    const self = await http.post(`/users/${me.body.user.id}/reset-password`).set(bearer(tenantToken)).expect(400);
    expect(self.body.error).toBe('SELF_RESET');
    await http.post(`/users/${me.body.user.id}/deactivate`).set(bearer(tenantToken)).send({}).expect(400);

    // Mot de passe perdu : le support génère un mot de passe provisoire.
    await http.post(`/platform/tenants/${tenantId}/reset-admin-access`).set(bearer(platformToken)).send({ reason: 'x' }).expect(400);
    const reset = await http.post(`/platform/tenants/${tenantId}/reset-admin-access`).set(bearer(platformToken)).send({ reason: 'Demande téléphonique du gérant' }).expect(200);
    expect(reset.body.email).toBe(ADMIN);
    // Les sessions du gérant sont fermées ; l'ancien mot de passe ne fonctionne plus.
    await http.get('/dossiers').set(bearer(tenantToken)).expect(401);
    await http.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(401);
    const relog = await http.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: reset.body.temporaryPassword }).expect(200);
    expect(relog.body.user.mustChangePassword).toBe(true);
    await http.post('/auth/change-password').set(bearer(relog.body.accessToken)).send({ currentPassword: reset.body.temporaryPassword, newPassword: PASSWORD }).expect(204);
    tenantToken = relog.body.accessToken;
    const audit = await http.get('/audit/events').query({ pageSize: 50 }).set(bearer(tenantToken)).expect(200);
    expect(audit.body.items.some((e: { eventType: string; reason: string | null }) => e.eventType === 'ADMIN.PASSWORD_RESET' && e.reason === 'Demande téléphonique du gérant')).toBe(true);
  });

  it('cloisonne strictement les cabinets', async () => {
    const own = await http.get('/dossiers').set(bearer(tenantToken)).expect(200);
    expect(own.body.total).toBe(0);
    const demoDossiers = await http.get('/dossiers').set(bearer(demoToken)).expect(200);
    expect(demoDossiers.body.total).toBeGreaterThan(0);
    // Un identifiant de dossier d'un autre cabinet n'existe tout simplement pas ici.
    await http.get(`/dossiers/${demoDossiers.body.items[0].id}`).set(bearer(tenantToken)).expect(404);
    // Les comptes du cabinet de démo n'existent pas dans le nouveau cabinet.
    await http.post('/auth/login').send({ tenant: SLUG, email: `admin@${DEMO_DOMAIN}`, password: process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026' }).expect(401);
    // Un jeton présenté sur le sous-domaine d'un autre cabinet est refusé.
    const mismatch = await http.get('/dossiers').set(bearer(demoToken)).set('x-tenant', SLUG).expect(401);
    expect(mismatch.body.error).toBe('TENANT_MISMATCH');
    await http.post('/auth/login').set('x-tenant', DEMO).send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(400);
    // Journaux d'audit distincts : le nouveau cabinet ne voit que ses propres événements.
    const audit = await http.get('/audit/events').query({ pageSize: 200 }).set(bearer(tenantToken)).expect(200);
    const users = await http.get('/users').query({ pageSize: 200 }).set(bearer(tenantToken)).expect(200);
    const ownIds = new Set(users.body.items.map((u: { id: string }) => u.id));
    expect(audit.body.items.map((e: { eventType: string }) => e.eventType)).toContain('CABINET.PROVISIONED');
    expect(audit.body.items.every((e: { actorId: string | null }) => !e.actorId || ownIds.has(e.actorId))).toBe(true);
  });

  it('applique le quota d’utilisateurs de la formule', async () => {
    const units = await http.get('/org-units').set(bearer(tenantToken)).expect(200);
    const unitId = units.body[0].id;
    const create = (i: number) =>
      http
        .post('/users')
        .set(bearer(tenantToken))
        .send({ email: `collab${i}@${SLUG}.ci`, firstName: 'Collab', lastName: `N${i}`, hierarchyLevel: 'EMPLOYE', orgUnitId: unitId, roleCodes: ['AGENT'] });
    for (let i = 1; i <= 4; i++) await create(i).expect(201);
    const over = await create(5).expect(402);
    expect(over.body.error).toBe('QUOTA_USERS');

    // Changement de quota depuis la console : effet immédiat.
    await http.patch(`/platform/tenants/${tenantId}`).set(bearer(platformToken)).send({ maxUsers: 6 }).expect(200);
    await create(5).expect(201);
    const upgraded = await http.patch(`/platform/tenants/${tenantId}`).set(bearer(platformToken)).send({ plan: 'PROFESSIONNEL' }).expect(200);
    expect(upgraded.body).toMatchObject({ plan: 'PROFESSIONNEL', maxUsers: 25 });
  });

  it('bloque un cabinet suspendu et met un abonnement échu en lecture seule', async () => {
    await http.post(`/platform/tenants/${tenantId}/suspend`).set(bearer(platformToken)).send({ reason: 'Impayé' }).expect(200);
    const blocked = await http.get('/dossiers').set(bearer(tenantToken)).expect(403);
    expect(blocked.body.error).toBe('TENANT_SUSPENDED');
    await http.post('/auth/login').send({ tenant: SLUG, email: ADMIN, password: PASSWORD }).expect(403);
    await http.post(`/platform/tenants/${tenantId}/reactivate`).set(bearer(platformToken)).send({}).expect(200);
    await http.get('/dossiers').set(bearer(tenantToken)).expect(200);

    const past = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const expired = await http.patch(`/platform/tenants/${tenantId}`).set(bearer(platformToken)).send({ paidUntil: past }).expect(200);
    expect(expired.body.access).toBe('SUBSCRIPTION_EXPIRED');
    await http.get('/dossiers').set(bearer(tenantToken)).expect(200);
    const readOnly = await http.post('/clients').set(bearer(tenantToken)).send({ type: 'PERSONNE_PHYSIQUE', name: 'Bloqué' }).expect(402);
    expect(readOnly.body.error).toBe('TENANT_SUBSCRIPTION_EXPIRED');
    await http.patch(`/platform/tenants/${tenantId}`).set(bearer(platformToken)).send({ paidUntil: new Date(Date.now() + 365 * 86_400_000).toISOString() }).expect(200);
    await http.post('/clients').set(bearer(tenantToken)).send({ type: 'PERSONNE_PHYSIQUE', name: 'Client', firstName: 'Premier' }).expect(201);
  });

  it('trace toutes les décisions dans un journal plateforme chaîné', async () => {
    const events = await http.get('/platform/events').query({ tenantId, pageSize: 50 }).set(bearer(platformToken)).expect(200);
    const types = events.body.items.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['TENANT.SIGNUP', 'TENANT.APPROVED', 'TENANT.PROVISIONED', 'TENANT.ADMIN_ACCESS_RESET', 'TENANT.SUSPENDED', 'TENANT.REACTIVATED', 'TENANT.UPDATED']));
    const verify = await http.get('/platform/events/verify').set(bearer(platformToken)).expect(200);
    expect(verify.body.valid).toBe(true);
    const stats = await http.get('/platform/stats').set(bearer(platformToken)).expect(200);
    expect(stats.body.byStatus.ACTIVE).toBeGreaterThanOrEqual(2);
  });
});
