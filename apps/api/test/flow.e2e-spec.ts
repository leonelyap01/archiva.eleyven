/**
 * Recette de bout en bout (critères CA-01 → CA-10 du CDC), sur la base seedée.
 * Nécessite la base plateforme (PLATFORM_DATABASE_URL) avec le cabinet de démonstration
 * (`npm run platform:seed`) et sa base seedée (`npm run seed`). Ignoré si E2E_SKIP=1.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer, IncomingMessage } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { requestContextMiddleware } from '../src/common/context/request-context';
import { AllExceptionsFilter } from '../src/common/errors/http-exception.filter';
import { verifyWebhook } from '../src/modules/integrations/integration-rules';

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026';
const DOMAIN = (process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local').split('@')[1];
const TENANT = process.env.DEMO_TENANT_SLUG ?? 'demo';
const skip = process.env.E2E_SKIP === '1' || !process.env.PLATFORM_DATABASE_URL;

(skip ? describe.skip : describe)('Parcours de vie du dossier (CDC §7)', () => {
  // Base neuve ou code fraîchement recompilé : le délai Jest par défaut (5 s) est trop court.
  jest.setTimeout(60_000);
  let app: INestApplication;
  let http: request.Agent;
  const tokens: Record<string, string> = {};
  const ctx: Record<string, string> = {};

  const login = async (user: string) => {
    const res = await http.post('/auth/login').send({ tenant: TENANT, email: `${user}@${DOMAIN}`, password: PASSWORD }).expect(200);
    tokens[user] = res.body.accessToken;
    return res.body;
  };
  const as = (user: string) => ({
    get: (url: string) => http.get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) => http.post(url).set('Authorization', `Bearer ${tokens[user]}`),
    patch: (url: string) => http.patch(url).set('Authorization', `Bearer ${tokens[user]}`),
    put: (url: string) => http.put(url).set('Authorization', `Bearer ${tokens[user]}`),
    delete: (url: string) => http.delete(url).set('Authorization', `Bearer ${tokens[user]}`),
  });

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
    await app?.close();
  });

  it('authentifie, refuse un mauvais mot de passe et journalise', async () => {
    await http.post('/auth/login').send({ tenant: TENANT, email: `admin@${DOMAIN}`, password: 'mauvais' }).expect(401);
    // Sans cabinet, ou avec un cabinet inconnu : refus explicite.
    await http.post('/auth/login').send({ email: `admin@${DOMAIN}`, password: PASSWORD }).expect(404);
    await http.post('/auth/login').send({ tenant: 'cabinet-inexistant', email: `admin@${DOMAIN}`, password: PASSWORD }).expect(404);
    const me = await login('chef.topo');
    expect(me.user.roles).toContain('MANAGER');
    await login('agent1');
    await login('agent2');
    await login('controle');
    await login('expert');
    await login('agent.yam');
    await login('auditeur');
    await http.get('/dossiers').expect(401);
  });

  it('CA-01 : crée un dossier avec identifiant unique, origine et timestamp serveur', async () => {
    const [clients, services, branches, units] = await Promise.all([
      as('chef.topo').get('/clients').expect(200),
      as('chef.topo').get('/service-types').expect(200),
      as('chef.topo').get('/branches').expect(200),
      as('chef.topo').get('/org-units').expect(200),
    ]);
    // Client dédié à cette exécution : la détection de doublons (client + prestation ouverts) est ainsi reproductible.
    await login('admin');
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'E2E', firstName: `Run-${Date.now()}` }).expect(201)).body;
    expect(clients.body.total).toBeGreaterThan(0);
    const service = services.body.find((s: { code: string }) => s.code === 'CERT_LOCALISATION');
    const branch = branches.body.find((b: { code: string }) => b.code === 'SG');
    const unit = units.body.find((u: { code: string }) => u.code === 'SRV-TOPO');
    ctx.unitId = unit.id;

    // Origine obligatoire (RM-001) et cohérente avec son code.
    await as('chef.topo').post('/dossiers').send({ title: 'Sans origine', clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: unit.id }).expect(400);
    await as('chef.topo').post('/dossiers').send({ title: 'Origine incomplète', clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: unit.id, origin: { code: 'PARTENAIRE' } }).expect(400);

    const before = Date.now();
    const res = await as('chef.topo')
      .post('/dossiers')
      .send({
        title: 'E2E — Certificat de localisation parcelle test',
        clientId: client.id,
        serviceTypeId: service.id,
        branchId: branch.id,
        orgUnitId: unit.id,
        priority: 'HAUTE',
        origin: { code: 'CLIENT', channel: 'Téléphone' },
        landReference: `E2E-${Date.now()}`,
        estimatedCost: 150000,
        estimatedDelayDays: 10,
      })
      .expect(201);
    ctx.dossierId = res.body.id;
    expect(res.body.reference).toMatch(/^SIG-SG-\d{4}-\d{5}$/);
    expect(res.body.origin.code).toBe('CLIENT');
    expect(new Date(res.body.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(res.body.status).toBe('EN_QUALIFICATION');
    expect(res.body.steps).toHaveLength(2);
    expect(res.body.checklist.length).toBeGreaterThan(0);

    // Doublon détecté (même client + prestation ouverts) sauf dérogation explicite.
    await as('chef.topo').post('/dossiers').send({ title: 'Doublon', clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: unit.id, origin: { code: 'CLIENT', channel: 'Tél' } }).expect(409);
  });

  it('bloque la qualification tant que la checklist obligatoire est incomplète', async () => {
    const r = await as('chef.topo').post(`/dossiers/${ctx.dossierId}/qualify`).send({}).expect(409);
    expect(r.body.error).toBe('CHECKLIST_INCOMPLETE');
    const d = await as('chef.topo').get(`/dossiers/${ctx.dossierId}`).expect(200);
    for (const item of d.body.checklist) {
      await as('chef.topo').patch(`/dossiers/${ctx.dossierId}/checklist/${item.id}`).send({ checked: true }).expect(200);
    }
  });

  it('CA-02 : qualifie, active l’étape 1 et affecte un exécutant avec échéance', async () => {
    const agent1 = (await as('chef.topo').get('/users?q=agent1').expect(200)).body.items[0];
    ctx.agent1Id = agent1.id;
    const res = await as('chef.topo').post(`/dossiers/${ctx.dossierId}/qualify`).send({ executantId: agent1.id }).expect(201);
    expect(res.body.status).toBe('EN_COURS');
    const step1 = res.body.steps[0];
    expect(step1.status).toBe('ACTIVE');
    expect(step1.responsible.email).toBe(`chef.topo@${DOMAIN}`);
    expect(step1.dueAt).toBeTruthy();
    const a = step1.assignments[0];
    expect(a.user.id).toBe(agent1.id);
    expect(a.status).toBe('OUVERT');
    expect(a.dueAt).toBeTruthy();
    ctx.stepId = step1.id;
    ctx.assignmentId = a.id;
  });

  it('PN-04 : refuse que l’exécutant soit aussi contrôleur ; désigne contrôleur et valideur', async () => {
    const r = await as('chef.topo').post(`/dossiers/${ctx.dossierId}/steps/${ctx.stepId}/assignments`).send({ userId: ctx.agent1Id, role: 'CONTROLEUR' }).expect(409);
    expect(r.body.error).toBe('SEGREGATION_OF_DUTIES');

    const controle = (await as('chef.topo').get('/users?q=controle').expect(200)).body.items[0];
    const expert = (await as('chef.topo').get('/users?q=expert').expect(200)).body.items[0];
    await as('chef.topo').post(`/dossiers/${ctx.dossierId}/steps/${ctx.stepId}/assignments`).send({ userId: controle.id, role: 'CONTROLEUR' }).expect(201);
    await as('chef.topo').post(`/dossiers/${ctx.dossierId}/steps/${ctx.stepId}/assignments`).send({ userId: expert.id, role: 'VALIDEUR' }).expect(201);
    // Le contrôleur désigné voit désormais le dossier (périmètre par affectation).
    await as('controle').get(`/dossiers/${ctx.dossierId}`).expect(200);
  });

  it('US-001 : l’agent reçoit, démarre et soumet ; chaque statut est horodaté (CA-03)', async () => {
    const mine = await as('agent1').get('/me/assignments').expect(200);
    expect(mine.body.some((a: { id: string }) => a.id === ctx.assignmentId)).toBe(true);

    // Un autre agent ne peut pas agir sur cette affectation.
    await as('agent2').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'RECEIVE' }).expect(404);

    const received = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'RECEIVE' }).expect(201);
    expect(received.body.status).toBe('RECU');
    expect(received.body.receivedAt).toBeTruthy();

    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'SUBMIT' }).expect(409);
    const started = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'START' }).expect(201);
    expect(started.body.status).toBe('EN_COURS');

    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'WAIT' }).expect(409); // motif requis
    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'WAIT', reason: 'Attente accès terrain' }).expect(201);
    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'START' }).expect(201);

    const submitted = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'SUBMIT' }).expect(201);
    expect(submitted.body.status).toBe('A_CONTROLER');
    expect(submitted.body.submittedAt).toBeTruthy();

    const detail = await as('agent1').get(`/assignments/${ctx.assignmentId}`).expect(200);
    const chain = detail.body.statusHistory.map((h: { fromStatus: string | null; toStatus: string }) => `${h.fromStatus ?? '∅'}→${h.toStatus}`);
    expect(chain).toEqual(['∅→OUVERT', 'OUVERT→RECU', 'RECU→EN_COURS', 'EN_COURS→EN_ATTENTE', 'EN_ATTENTE→EN_COURS', 'EN_COURS→A_CONTROLER']);
  });

  it('CA-05 / CA-06 : contrôle non conforme → correction → nouveau cycle → contrôle conforme', async () => {
    // L'exécutant ne peut pas se contrôler lui-même, et un agent sans permission non plus.
    await as('agent1').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'CONFORME' }).expect(403);
    await as('agent2').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'CONFORME' }).expect(403);

    await as('controle').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'NON_CONFORME' }).expect(409); // commentaire requis
    const back = await as('controle').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'NON_CONFORME', comment: 'Coordonnées de la borne B3 incohérentes' }).expect(201);
    expect(back.body.status).toBe('A_CORRIGER');
    expect(back.body.returnedAt).toBeTruthy();

    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'START' }).expect(201);
    const resubmitted = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'SUBMIT' }).expect(201);
    expect(resubmitted.body.status).toBe('A_CONTROLER');
    expect(resubmitted.body.correctionCycles).toBe(1);
    expect(resubmitted.body.correctedAt).toBeTruthy();

    const ok = await as('controle').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'CONFORME', comment: 'RAS' }).expect(201);
    expect(ok.body.status).toBe('EN_VALIDATION');
  });

  it('US-007 / RM-014 : l’Expert valide avec trace horodatée ; l’étape se clôt et la suivante s’active', async () => {
    await as('controle').post(`/assignments/${ctx.assignmentId}/validate`).send({ result: 'VALIDE' }).expect(403); // pas la permission
    const validated = await as('expert').post(`/assignments/${ctx.assignmentId}/validate`).send({ result: 'VALIDE', comment: 'Livrable conforme' }).expect(201);
    expect(validated.body.status).toBe('TERMINE');
    expect(validated.body.validatedAt).toBeTruthy();
    expect(validated.body.completedAt).toBeTruthy();

    const d = await as('chef.topo').get(`/dossiers/${ctx.dossierId}`).expect(200);
    expect(d.body.steps[0].status).toBe('TERMINEE');
    expect(d.body.steps[1].status).toBe('ACTIVE');
    expect(d.body.steps[1].responsible.id).toBe(d.body.owner.id);
    expect(d.body.decisions.map((x: { type: string; result: string }) => `${x.type}:${x.result}`)).toEqual(['VALIDATION:VALIDE', 'CONTROLE:CONFORME', 'CONTROLE:NON_CONFORME']);
  });

  it('RM-005 : la réaffectation conserve l’ancienne affectation et son historique', async () => {
    const d = await as('chef.topo').get(`/dossiers/${ctx.dossierId}`).expect(200);
    const step2 = d.body.steps[1];
    const created = await as('chef.topo').post(`/dossiers/${ctx.dossierId}/steps/${step2.id}/assignments`).send({ userId: ctx.agent1Id, role: 'EXECUTANT' }).expect(201);
    const agent2 = (await as('chef.topo').get('/users?q=agent2').expect(200)).body.items[0];
    const re = await as('chef.topo').post(`/assignments/${created.body.id}/reassign`).send({ toUserId: agent2.id, reason: 'Agent 1 en congé' }).expect(201);
    expect(re.body.user.id).toBe(agent2.id);
    expect(re.body.replacesId).toBe(created.body.id);
    const old = await as('chef.topo').get(`/assignments/${created.body.id}`).expect(200);
    expect(old.body.active).toBe(false);
    expect(old.body.endedAt).toBeTruthy();
    expect(old.body.endReason).toBe('Agent 1 en congé');
  });

  it('CA-04 / RM-010 : périmètre — un agent d’une autre agence ne voit pas le dossier, le N+1 le supervise', async () => {
    await as('agent.yam').get(`/dossiers/${ctx.dossierId}`).expect(404);
    const list = await as('agent.yam').get('/dossiers').expect(200);
    expect(list.body.items.some((x: { id: string }) => x.id === ctx.dossierId)).toBe(false);

    const overview = await as('chef.topo').get('/supervision/overview').expect(200);
    expect(overview.body.scope.global).toBe(false);
    expect(overview.body.indicators).toHaveProperty('overdue');
    expect(overview.body.needsAttention).toBeInstanceOf(Array);
    const team = await as('chef.topo').get('/supervision/team').expect(200);
    expect(team.body.some((t: { user: { id: string } }) => t.user.id === ctx.agent1Id)).toBe(true);

    await as('chef.topo').post('/supervision/attention').send({ targetUserId: ctx.agent1Id, dossierId: ctx.dossierId, message: 'Merci de finaliser le plan avant vendredi', priority: 'HAUTE' }).expect(201);
    const attentions = await as('agent1').get('/me/attentions').expect(200);
    expect(attentions.body[0].message).toContain('vendredi');
  });

  it('CA-10 : la chronologie complète est reconstituable et la chaîne d’audit est intègre', async () => {
    const timeline = await as('chef.topo').get(`/dossiers/${ctx.dossierId}/timeline`).expect(200);
    const types = timeline.body.map((e: { eventType: string }) => e.eventType);
    expect(types[0]).toBe('DOSSIER.CREATED');
    for (const t of ['DOSSIER.QUALIFIED', 'STEP.ACTIVATED', 'ASSIGNMENT.CREATED', 'ASSIGNMENT.STATUS_CHANGED', 'DECISION.CONTROL', 'DECISION.VALIDATION', 'STEP.COMPLETED', 'ASSIGNMENT.REASSIGNED', 'SUPERVISION.ATTENTION_REQUESTED']) {
      expect(types).toContain(t);
    }
    for (const e of timeline.body) {
      expect(e.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(e.requestId).toBeTruthy();
    }
    const statusChange = timeline.body.find((e: { eventType: string; oldState: { status: string } }) => e.eventType === 'ASSIGNMENT.STATUS_CHANGED' && e.oldState?.status === 'OUVERT');
    expect(statusChange.newState.status).toBe('RECU');

    await as('agent1').get('/audit/verify').expect(403);
    const verify = await as('auditeur').get('/audit/verify').expect(200);
    expect(verify.body.ok).toBe(true);
    expect(verify.body.checked).toBeGreaterThan(10);

    const search = await as('auditeur').get(`/audit/events?dossierId=${ctx.dossierId}&eventType=DECISION`).expect(200);
    expect(search.body.total).toBe(3);
  });

  it('L3 — matrice §17 : chaque acteur a reçu les notifications de son rôle', async () => {
    const types = async (user: string, category?: string) =>
      (await as(user).get(`/me/notifications?pageSize=100${category ? `&category=${category}` : ''}`).expect(200)).body.items
        .filter((n: { dossierId: string | null }) => n.dossierId === ctx.dossierId)
        .map((n: { type: string }) => n.type);

    expect(await types('agent1')).toEqual(expect.arrayContaining(['ASSIGNMENT.CREATED', 'CORRECTION.REQUESTED', 'VALIDATION.APPROVED', 'ASSIGNMENT.REMOVED']));
    expect(await types('controle', 'CONTROLE')).toContain('CONTROL.REQUESTED');
    expect(await types('expert', 'VALIDATION')).toContain('VALIDATION.REQUESTED');
    expect(await types('agent1', 'ATTENTION')).toContain('SUPERVISION.ATTENTION');
    // L'acteur n'est jamais notifié de sa propre action.
    expect(await types('chef.topo')).not.toContain('ASSIGNMENT.CREATED');

    const count = await as('agent1').get('/me/notifications/count').expect(200);
    expect(count.body.unread).toBeGreaterThan(0);
    const first = (await as('agent1').get('/me/notifications?unread=true').expect(200)).body.items[0];
    await as('agent1').post(`/me/notifications/${first.id}/read`).expect(201);
    await as('agent1').post('/me/notifications/read-all').expect(201);
    expect((await as('agent1').get('/me/notifications/count').expect(200)).body.unread).toBe(0);

    const prefs = await as('agent1').get('/me/notification-preferences').expect(200);
    expect(prefs.body).toHaveLength(9);
    const updated = await as('agent1').put('/me/notification-preferences').send([{ category: 'ESCALADE', internal: true, email: false }]).expect(200);
    expect(updated.body.find((p: { category: string }) => p.category === 'ESCALADE').email).toBe(false);
  });

  it('L3 / CA-09 : le job de surveillance crée des escalades tracées et notifie la hiérarchie', async () => {
    const run = await as('admin').post('/admin/monitoring/run').expect(201);
    expect(run.body.scanned).toBeGreaterThan(0);
    // Relance immédiate : les notifications déjà émises (même dedupKey) sont ignorées sans annuler la transaction.
    await as('admin').post('/admin/monitoring/run').expect(201);

    const list = await as('chef.topo').get('/supervision/escalations?active=true').expect(200);
    expect(list.body.total).toBeGreaterThan(0);
    const overdue = list.body.items.find((e: { trigger: string }) => e.trigger === 'SLA_OVERDUE');
    expect(overdue).toBeTruthy();
    expect(overdue.triggerLabel).toBe('SLA dépassé');
    expect(overdue.targets.length).toBeGreaterThan(0);

    // Le N+1 de l'exécutant en retard est destinataire (niveau 1 = affectataire + N+1).
    const esc = await as('chef.topo').get('/me/notifications?category=ESCALADE&pageSize=100').expect(200);
    expect(esc.body.items.some((n: { type: string }) => n.type === 'ESCALATION.SLA_OVERDUE')).toBe(true);

    const events = await as('auditeur').get('/audit/events?eventType=ESCALATION&pageSize=5').expect(200);
    expect(events.body.total).toBeGreaterThan(0);

    const ack = await as('chef.topo').post(`/supervision/escalations/${overdue.id}/acknowledge`).send({ comment: 'Pris en charge, point avec l’agent demain' }).expect(201);
    expect(ack.body.acknowledgedAt).toBeTruthy();

    const status = await as('admin').get('/admin/monitoring/status').expect(200);
    expect(status.body.lastRun.scanned).toBe(run.body.scanned);
    expect(status.body.email).toHaveProperty('configured');
  });

  it('L4 / CA-06 — GED : dépôt, versions immuables, empreinte, téléchargement journalisé, validation', async () => {
    const classes = await as('agent2').get('/document-classes').expect(200);
    expect(classes.body.map((c: { code: string }) => c.code)).toContain('PLAN_TOPO');

    const up = await as('agent2').post(`/dossiers/${ctx.dossierId}/documents`).field('title', 'Plan topographique').field('classCode', 'PLAN_TOPO').attach('file', Buffer.from('v1 content'), 'plan.txt').expect(201);
    ctx.docId = up.body.id;
    expect(up.body.versionCount).toBe(1);
    expect(up.body.versions[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(up.body.versions[0].size).toBe(10);

    const v2 = await as('agent2').post(`/documents/${ctx.docId}/versions`).field('comment', 'Cartouche corrigé').attach('file', Buffer.from('v2 content'), 'plan-v2.txt').expect(201);
    expect(v2.body.versionCount).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(v2.body.versions[0].sha256).not.toBe(v2.body.versions[1].sha256);

    // La version 1 reste téléchargeable telle quelle (aucun écrasement) et l'accès est journalisé.
    const dl = await as('agent2').get(`/documents/${ctx.docId}/versions/1/download`).expect(200);
    expect(dl.text).toBe('v1 content');
    expect(dl.headers['content-disposition']).toContain('plan.txt');
    const timeline = await as('chef.topo').get(`/dossiers/${ctx.dossierId}/timeline`).expect(200);
    expect(timeline.body.map((e: { eventType: string }) => e.eventType)).toEqual(expect.arrayContaining(['DOCUMENT.CREATED', 'DOCUMENT.VERSION_ADDED', 'DOCUMENT.DOWNLOADED']));

    await as('agent.yam').get(`/documents/${ctx.docId}`).expect(404); // hors périmètre
    await as('agent1').post(`/documents/${ctx.docId}/delete`).send({ reason: 'x' }).expect(403); // pas la permission

    // L'expert n'est plus désigné sur une étape active : hors périmètre. Le propriétaire (chef de service) valide.
    await as('expert').post(`/documents/${ctx.docId}/versions/2/validate`).send({}).expect(404);
    const val = await as('chef.topo').post(`/documents/${ctx.docId}/versions/2/validate`).send({ comment: 'Conforme' }).expect(201);
    expect(val.body.versions[0].validatedAt).toBeTruthy();
    expect(val.body.versions[0].validatedBy.email).toBe(`chef.topo@${DOMAIN}`);
    await as('chef.topo').post(`/documents/${ctx.docId}/delete`).send({ reason: 'Doublon' }).expect(409); // version validée : suppression interdite
  });

  it('L4 / CA-05 / RM-007 / RM-012 — contrôle structuré, observation, correction rattachée, contre-contrôle, prérequis de clôture', async () => {
    // Nouveau dossier CERT_LOCALISATION (étape 1 : contrôle + validation requis) avec un client dédié.
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'E2E-L4', firstName: `Run-${Date.now()}` }).expect(201)).body;
    const service = (await as('chef.topo').get('/service-types').expect(200)).body.find((s: { code: string }) => s.code === 'CERT_LOCALISATION');
    const branch = (await as('chef.topo').get('/branches').expect(200)).body.find((b: { code: string }) => b.code === 'SG');
    const created = await as('chef.topo').post('/dossiers').send({ title: 'E2E L4 — contrôle qualité', clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: ctx.unitId, origin: { code: 'CLIENT', channel: 'E-mail' } }).expect(201);
    const dossierId = (ctx.l4DossierId = created.body.id);
    for (const item of created.body.checklist) await as('chef.topo').patch(`/dossiers/${dossierId}/checklist/${item.id}`).send({ checked: true }).expect(200);
    const q = await as('chef.topo').post(`/dossiers/${dossierId}/qualify`).send({ executantId: ctx.agent1Id }).expect(201);
    const step1 = q.body.steps[0];
    const execA = step1.assignments[0];
    const controle = (await as('chef.topo').get('/users?q=controle').expect(200)).body.items[0];
    const expert = (await as('chef.topo').get('/users?q=expert').expect(200)).body.items[0];
    await as('chef.topo').post(`/dossiers/${dossierId}/steps/${step1.id}/assignments`).send({ userId: controle.id, role: 'CONTROLEUR' }).expect(201);
    await as('chef.topo').post(`/dossiers/${dossierId}/steps/${step1.id}/assignments`).send({ userId: expert.id, role: 'VALIDEUR' }).expect(201);
    for (const action of ['RECEIVE', 'START', 'SUBMIT']) await as('agent1').post(`/assignments/${execA.id}/transition`).send({ action }).expect(201);

    // Cycle 1 : session de contrôle avec la checklist de l'étape REALISATION.
    const c1 = await as('controle').post(`/assignments/${execA.id}/controls`).send({}).expect(201);
    expect(c1.body.cycle).toBe(1);
    expect(c1.body.checklist.code).toBe('CTRL-REALISATION');
    expect(c1.body.items).toHaveLength(3);
    await as('controle').post(`/controls/${c1.body.id}/complete`).send({}).expect(409); // critères obligatoires non vérifiés
    const [i1, i2, i3] = c1.body.items;
    await as('controle').put(`/controls/${c1.body.id}/items`).send([{ id: i1.id, result: 'CONFORME' }, { id: i2.id, result: 'NON_CONFORME', comment: 'Rattachement absent' }, { id: i3.id, result: 'NON_APPLICABLE' }]).expect(200);

    // Observation critique : preuve documentaire obligatoire.
    await as('controle').post(`/controls/${c1.body.id}/observations`).send({ description: 'Pas de rattachement géodésique', severity: 'CRITIQUE', itemId: i2.id }).expect(400);
    const proof = await as('controle').post(`/dossiers/${dossierId}/documents`).field('title', 'Capture GNSS').field('classCode', 'RAPPORT_CONTROLE').attach('file', Buffer.from('preuve'), 'preuve.txt').expect(201);
    const obs = await as('controle').post(`/controls/${c1.body.id}/observations`).send({ description: 'Pas de rattachement géodésique', severity: 'CRITIQUE', itemId: i2.id, proofVersionId: proof.body.versions[0].id }).expect(201);
    expect(obs.body.code).toMatch(/^NC-SG-\d{4}-\d{5}-001$/);
    expect(obs.body.status).toBe('OUVERTE');
    expect(obs.body.correctionResponsible.id).toBe(ctx.agent1Id);

    const done1 = await as('controle').post(`/controls/${c1.body.id}/complete`).send({}).expect(201);
    expect(done1.body.status).toBe('TERMINE');
    expect(done1.body.result).toBe('NON_CONFORME');
    expect(done1.body.decisionId).toBeTruthy();
    expect((await as('agent1').get(`/assignments/${execA.id}`).expect(200)).body.status).toBe('A_CORRIGER');

    // Correction : re-soumission bloquée tant que l'observation critique n'est pas corrigée (RM-007).
    await as('agent1').post(`/assignments/${execA.id}/transition`).send({ action: 'START' }).expect(201);
    const blocked = await as('agent1').post(`/assignments/${execA.id}/transition`).send({ action: 'SUBMIT' }).expect(409);
    expect(blocked.body.error).toBe('OBSERVATIONS_OPEN');
    const fix = await as('agent1').post(`/dossiers/${dossierId}/documents`).field('title', 'Notes de calcul rattachées').field('classCode', 'CALCULS').field('correctionOfObservationId', obs.body.id).attach('file', Buffer.from('calculs v1'), 'calculs.txt').expect(201);
    expect(fix.body.versions[0].correctionOf.code).toBe(obs.body.code);
    expect((await as('agent1').get(`/dossiers/${dossierId}/observations`).expect(200)).body[0].status).toBe('EN_CORRECTION');
    const corrected = await as('agent1').post(`/observations/${obs.body.id}/correct`).send({ action: 'Rattachement recalculé sur le point géodésique de référence', documentVersionId: fix.body.versions[0].id }).expect(201);
    expect(corrected.body.status).toBe('CORRIGEE');
    expect(corrected.body.correctionVersion.document.title).toBe('Notes de calcul rattachées');
    expect((await as('agent1').post(`/assignments/${execA.id}/transition`).send({ action: 'SUBMIT' }).expect(201)).body.status).toBe('A_CONTROLER');

    // Cycle 2 : contre-contrôle obligatoire avant clôture du contrôle ; PN-04 sur la vérification.
    const c2 = await as('controle').post(`/assignments/${execA.id}/controls`).send({}).expect(201);
    expect(c2.body.cycle).toBe(2);
    expect(c2.body.pendingVerifications.map((o: { code: string }) => o.code)).toEqual([obs.body.code]);
    await as('controle').put(`/controls/${c2.body.id}/items`).send(c2.body.items.map((i: { id: string }) => ({ id: i.id, result: 'CONFORME' }))).expect(200);
    expect((await as('controle').post(`/controls/${c2.body.id}/complete`).send({}).expect(409)).body.error).toBe('VERIFICATIONS_PENDING');
    await as('agent1').post(`/observations/${obs.body.id}/verify`).send({ result: 'CONFORME' }).expect(403);
    const verified = await as('controle').post(`/observations/${obs.body.id}/verify`).send({ result: 'CONFORME', controlId: c2.body.id }).expect(201);
    expect(verified.body.status).toBe('VERIFIEE');
    const done2 = await as('controle').post(`/controls/${c2.body.id}/complete`).send({ comment: 'Corrections vérifiées' }).expect(201);
    expect(done2.body.result).toBe('CONFORME');
    expect((await as('agent1').get(`/assignments/${execA.id}`).expect(200)).body.status).toBe('EN_VALIDATION');
    await as('expert').post(`/assignments/${execA.id}/validate`).send({ result: 'VALIDE' }).expect(201);

    // RM-012 : la dernière étape ne peut pas clore le dossier sans le plan et le certificat exigés par le type de dossier.
    const d = await as('chef.topo').get(`/dossiers/${dossierId}`).expect(200);
    const step2 = d.body.steps[1];
    expect(step2.status).toBe('ACTIVE');
    const check = await as('chef.topo').get(`/dossiers/${dossierId}/closure-check`).expect(200);
    expect(check.body.ready).toBe(false);
    expect(check.body.missingDocuments.map((m: { code: string }) => m.code).sort()).toEqual(['CERTIFICAT', 'PLAN_TOPO']);
    const exec2 = await as('chef.topo').post(`/dossiers/${dossierId}/steps/${step2.id}/assignments`).send({ userId: ctx.agent1Id, role: 'EXECUTANT' }).expect(201);
    for (const action of ['RECEIVE', 'START']) await as('agent1').post(`/assignments/${exec2.body.id}/transition`).send({ action }).expect(201);
    const refused = await as('agent1').post(`/assignments/${exec2.body.id}/transition`).send({ action: 'SUBMIT' }).expect(409);
    expect(refused.body.error).toBe('CLOSURE_PREREQUISITES');
    expect((await as('agent1').get(`/assignments/${exec2.body.id}`).expect(200)).body.status).toBe('EN_COURS'); // rien n'a été enregistré
    await as('agent1').post(`/dossiers/${dossierId}/documents`).field('title', 'Plan de localisation définitif').field('classCode', 'PLAN_TOPO').attach('file', Buffer.from('plan final'), 'plan.txt').expect(201);
    expect((await as('chef.topo').get(`/dossiers/${dossierId}/closure-check`).expect(200)).body.missingDocuments.map((m: { code: string }) => m.code)).toEqual(['CERTIFICAT']);
    await as('agent1').post(`/dossiers/${dossierId}/documents`).field('title', 'Certificat de localisation signé').field('classCode', 'CERTIFICAT').attach('file', Buffer.from('certificat'), 'certificat.txt').expect(201);
    expect((await as('chef.topo').get(`/dossiers/${dossierId}/closure-check`).expect(200)).body.ready).toBe(true);
    await as('agent1').post(`/assignments/${exec2.body.id}/transition`).send({ action: 'SUBMIT' }).expect(201);
    expect((await as('chef.topo').get(`/dossiers/${dossierId}`).expect(200)).body.status).toBe('TERMINE');

    const controls = await as('chef.topo').get(`/dossiers/${dossierId}/controls`).expect(200);
    expect(controls.body.map((c: { cycle: number; result: string }) => `${c.cycle}:${c.result}`).sort()).toEqual(['1:NON_CONFORME', '2:CONFORME']);
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('L5 / CA-07 / CA-08 / RM-011 — budget, engagements, dépenses, temps, alerte, facturation, encaissement, marge, reporting', async () => {
    // Dossier encore en cours (agent2 y est affecté ; agent1 n'y est plus actif → hors périmètre).
    const dossierId = ctx.dossierId;
    await login('compta');
    const now = new Date().toISOString();
    expect((await as('chef.topo').get('/cost-categories').expect(200)).body.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['TERRAIN', 'SOUS_TRAITANCE', 'PERSONNEL']));

    // Budget prévisionnel puis révisé (RM-011 : audité).
    const budget = await as('chef.topo').put(`/dossiers/${dossierId}/budget`).send({ lines: [{ categoryCode: 'TERRAIN', initialAmount: 100000 }, { categoryCode: 'SOUS_TRAITANCE', initialAmount: 200000, revisedAmount: 150000 }], reason: 'Budget initial et révision sous-traitance' }).expect(200);
    expect(budget.body).toHaveLength(2);
    await as('agent1').get(`/dossiers/${dossierId}/finance`).expect(403); // pas de vision financière pour un agent

    // Engagement soldé partiellement par une dépense, plus une dépense terrain.
    const eng = await as('chef.topo').post(`/dossiers/${dossierId}/costs`).send({ type: 'ENGAGEMENT', categoryCode: 'SOUS_TRAITANCE', label: 'Sous-traitant GNSS', amount: 120000, incurredAt: now, supplier: 'GeoSat SARL' }).expect(201);
    await as('chef.topo').post(`/dossiers/${dossierId}/costs`).send({ type: 'DEPENSE', categoryCode: 'SOUS_TRAITANCE', label: 'Facture GeoSat n°1', amount: 80000, incurredAt: now, engagementId: eng.body.id }).expect(201);
    await as('chef.topo').post(`/dossiers/${dossierId}/costs`).send({ type: 'DEPENSE', categoryCode: 'TERRAIN', label: 'Carburant mission', amount: 30000, incurredAt: now }).expect(201);

    // Temps imputé par l'agent affecté (coût figé au coût horaire 8 000, masqué pour lui) ; pas pour un tiers ; pas hors périmètre.
    const t = await as('agent2').post(`/dossiers/${dossierId}/time`).send({ workDate: '2026-09-15', hours: 8, description: 'Levé de terrain' }).expect(201);
    expect(Number(t.body.hours)).toBe(8);
    expect(t.body.cost).toBeUndefined();
    await as('agent2').post(`/dossiers/${dossierId}/time`).send({ userId: ctx.agent1Id, workDate: '2026-09-15', hours: 2 }).expect(403);
    await as('agent1').post(`/dossiers/${dossierId}/time`).send({ workDate: '2026-09-15', hours: 2 }).expect(404);
    expect((await as('agent2').get('/me/time').expect(200)).body.totalHours).toBeGreaterThanOrEqual(8);

    let f = await as('chef.topo').get(`/dossiers/${dossierId}/finance`).expect(200);
    expect(f.body.summary).toMatchObject({ budgetInitial: 300000, budgetRevised: 250000, committed: 120000, committedOutstanding: 40000, spent: 110000, laborCost: 64000, totalCost: 174000, projectedCost: 214000, consumptionPercent: 85.6 });
    expect(f.body.summary.alertBand).toBe(0);

    // Dépassement du seuil (90 %) → alerte tracée et notifiée au propriétaire + N+1.
    await as('chef.topo').post(`/dossiers/${dossierId}/costs`).send({ type: 'DEPENSE', categoryCode: 'TERRAIN', label: 'Hébergement équipe', amount: 20000, incurredAt: now }).expect(201);
    f = await as('chef.topo').get(`/dossiers/${dossierId}/finance`).expect(200);
    expect(f.body.summary.consumptionPercent).toBe(93.6);
    expect(f.body.summary.alertBand).toBe(1);
    const dirNotif = await login('dir.technique').then(() => as('dir.technique').get('/me/notifications?category=FINANCE&pageSize=50').expect(200));
    expect(dirNotif.body.items.some((n: { type: string; dossierId: string }) => n.type === 'BUDGET.WARNING' && n.dossierId === dossierId)).toBe(true);

    // Facturation (CDC §15) : brouillon → émission numérotée → règlements → soldée ; marge (CA-08).
    const inv = await as('compta').post(`/dossiers/${dossierId}/invoices`).send({ lines: [{ label: 'Certificat de localisation — forfait', quantity: 1, unitPrice: 400000 }], taxRate: 18 }).expect(201);
    expect(inv.body.status).toBe('BROUILLON');
    expect(Number(inv.body.total)).toBe(472000);
    expect(inv.body.currency).toBe('XOF');
    await as('compta').post(`/invoices/${inv.body.id}/payments`).send({ amount: 1000, paidAt: now, method: 'ESPECES' }).expect(409); // brouillon
    const issued = await as('compta').post(`/invoices/${inv.body.id}/issue`).expect(201);
    expect(issued.body.number).toMatch(/^FAC-\d{4}-\d{5}$/);
    expect(issued.body.status).toBe('EMISE');
    expect(issued.body.dueAt).toBeTruthy();
    const p1 = await as('compta').post(`/invoices/${inv.body.id}/payments`).send({ amount: 200000, paidAt: now, method: 'VIREMENT', reference: 'VIR-2026-118' }).expect(201);
    expect(p1.body.status).toBe('PARTIELLEMENT_PAYEE');
    expect(Number(p1.body.paidAmount)).toBe(200000);
    expect((await as('compta').post(`/invoices/${inv.body.id}/payments`).send({ amount: 400000, paidAt: now, method: 'ESPECES' }).expect(409)).body.error).toBe('OVERPAYMENT');
    const p2 = await as('compta').post(`/invoices/${inv.body.id}/payments`).send({ amount: 272000, paidAt: now, method: 'MOBILE_MONEY' }).expect(201);
    expect(p2.body.status).toBe('PAYEE');
    expect(p2.body.payments).toHaveLength(2);
    expect((await as('compta').post(`/invoices/${inv.body.id}/cancel`).send({ reason: 'x' }).expect(409)).body.error).toBe('HAS_PAYMENTS');

    f = await as('chef.topo').get(`/dossiers/${dossierId}/finance`).expect(200);
    expect(f.body.summary).toMatchObject({ invoiced: 472000, collected: 472000, outstanding: 0, totalCost: 194000, grossMargin: 278000, marginRate: 58.9 });
    expect(f.body.billing).toEqual({ taxRate: 18, currency: 'XOF' });

    // Reporting multi-axes, KPI et export comptable (§14, §15, §18).
    expect((await as('compta').get('/invoices?status=PAYEE').expect(200)).body.total).toBeGreaterThanOrEqual(1);
    const ov = await as('compta').get('/finance/overview').expect(200);
    expect(ov.body.invoiced).toBeGreaterThanOrEqual(472000);
    expect(ov.body.averageCollectionDays).not.toBeNull();
    const rep = await as('compta').get('/finance/report?groupBy=serviceType').expect(200);
    const leve = rep.body.find((r: { label: string }) => r.label === 'Certificat de localisation');
    expect(leve.invoiced).toBeGreaterThanOrEqual(472000);
    expect(leve.marginRate).not.toBeNull();
    const csv = await as('compta').get('/finance/export/invoices.csv').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(issued.body.number);
    expect(csv.text).toContain('VIR-2026-118');
    await as('agent1').get('/finance/overview').expect(403);

    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['BUDGET.UPDATED', 'COST.CREATED', 'TIME.CREATED', 'BUDGET.ALERT', 'INVOICE.CREATED', 'INVOICE.ISSUED', 'PAYMENT.RECORDED']));
  });

  it('L6 — SIG : objet foncier PostGIS, versions de géométrie, carte, recherche par zone, import/export GeoJSON, plans rattachés', async () => {
    const dossierId = ctx.dossierId;
    const tag = `E2E-${Date.now()}`;
    // Carré d'environ 50 m × 50 m à Abidjan (WGS 84, longitude puis latitude).
    const lng = -4.02 + Math.random() * 0.01;
    const lat = 5.34 + Math.random() * 0.01;
    const d = 50 / 111_000;
    const dl = 50 / (111_000 * Math.cos((lat * Math.PI) / 180));
    const square = (s = 1) => ({ type: 'Polygon', coordinates: [[[lng, lat], [lng + dl * s, lat], [lng + dl * s, lat + d * s], [lng, lat + d * s], [lng, lat]]] });

    const cfg = await as('agent2').get('/map/config').expect(200);
    expect(cfg.body.layers.map((l: { code: string }) => l.code)).toContain('OSM');

    // Géométrie invalide (polygone auto-intersecté) refusée ; coordonnées inversées hors WGS 84 refusées.
    const bowtie = { type: 'Polygon', coordinates: [[[lng, lat], [lng + dl, lat + d], [lng + dl, lat], [lng, lat + d], [lng, lat]]] };
    expect((await as('agent2').post('/land-objects').send({ reference: `${tag}-BAD`, geometry: bowtie, dossierId }).expect(400)).body.error).toBe('INVALID_GEOMETRY');
    await as('agent1').post('/land-objects').send({ reference: `${tag}-X`, dossierId }).expect(404); // hors périmètre

    const created = await as('agent2').post('/land-objects').send({ reference: `${tag}-TF`, name: 'Parcelle test', declaredAreaSqm: 2500, geometry: square(), source: 'Levé GNSS', dossierId, role: 'PRINCIPAL' }).expect(201);
    const objId = created.body.id;
    expect(created.body.type).toBe('PARCELLE');
    expect(created.body.currentVersion).toBe(1);
    expect(created.body.computedAreaSqm).toBeGreaterThan(2400);
    expect(created.body.computedAreaSqm).toBeLessThan(2600);
    expect(created.body.perimeterM).toBeGreaterThan(190);
    expect(created.body.dossiers[0].dossier.id).toBe(dossierId);

    // Nouvelle version : l'historique est conservé et la surface recalculée.
    const v2 = await as('agent2').post(`/land-objects/${objId}/versions`).send({ geometry: square(2), source: 'Bornage contradictoire', comment: 'Extension après accord des riverains' }).expect(201);
    expect(v2.body.currentVersion).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(v2.body.computedAreaSqm).toBeGreaterThan(9500);
    expect(v2.body.geometry.type).toBe('Polygon');

    // Recherche par identifiant foncier et par zone (index GiST).
    const byRef = await as('agent2').get(`/land-objects?q=${encodeURIComponent(tag)}`).expect(200);
    expect(byRef.body.items.map((o: { id: string }) => o.id)).toEqual([objId]);
    const inside = `${lng - 0.001},${lat - 0.001},${lng + 0.001},${lat + 0.001}`;
    const farAway = `${lng + 1},${lat + 1},${lng + 1.01},${lat + 1.01}`;
    expect((await as('agent2').get(`/land-objects?bbox=${inside}`).expect(200)).body.items.some((o: { id: string }) => o.id === objId)).toBe(true);
    expect((await as('agent2').get(`/land-objects?bbox=${farAway}&q=${tag}`).expect(200)).body.total).toBe(0);
    await as('agent2').get('/land-objects?bbox=1,2,3').expect(400);
    await as('agent.yam').get(`/land-objects/${objId}`).expect(404); // objet lié à un dossier invisible

    // Carte des dossiers : la parcelle apparaît avec les propriétés du dossier.
    const map = await as('chef.topo').get(`/map/dossiers?bbox=${inside}`).expect(200);
    const feat = map.body.features.find((f: { properties: { landObjectId?: string } }) => f.properties.landObjectId === objId);
    expect(feat.geometry.type).toBe('Polygon');
    expect(feat.properties.dossierId).toBe(dossierId);
    expect(feat.properties.reference).toMatch(/^SIG-SG-/);

    // Plan rattaché à l'objet foncier ; détachement impossible tant qu'un plan y est lié.
    const plan = await as('agent2').post(`/dossiers/${dossierId}/documents`).field('title', 'Plan de bornage').field('classCode', 'PLAN_TOPO').field('landObjectId', objId).attach('file', Buffer.from('plan'), 'plan.txt').expect(201);
    expect(plan.body.landObject.reference).toBe(`${tag}-TF`);
    expect((await as('agent2').get(`/land-objects/${objId}`).expect(200)).body.documents).toHaveLength(1);
    expect((await as('chef.topo').post(`/dossiers/${dossierId}/land-objects/${objId}/unlink`).send({ reason: 'test' }).expect(409)).body.error).toBe('HAS_DOCUMENTS');

    // Import GeoJSON (2 entités valides + 1 invalide) puis export.
    const fc = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { lot: `${tag}-L1` }, geometry: { type: 'Point', coordinates: [lng + 0.0001, lat + 0.0001] } },
      { type: 'Feature', properties: { reference: `${tag}-L2`, name: 'Lot 2' }, geometry: square(0.5) },
      { type: 'Feature', properties: { reference: `${tag}-L3` }, geometry: null },
    ] };
    const imp = await as('agent2').post(`/dossiers/${dossierId}/land-objects/import`).attach('file', Buffer.from(JSON.stringify(fc)), 'lots.geojson').expect(201);
    expect(imp.body.created.map((c: { reference: string }) => c.reference).sort()).toEqual([`${tag}-L1`, `${tag}-L2`]);
    expect(imp.body.errors).toHaveLength(1);
    const links = await as('agent2').get(`/dossiers/${dossierId}/land-objects`).expect(200);
    expect(links.body.find((l: { landObject: { reference: string } }) => l.landObject.reference === `${tag}-L1`).landObject.type).toBe('POINT');

    const exp = await as('agent2').get(`/dossiers/${dossierId}/land-objects/export.geojson`).expect(200);
    expect(exp.headers['content-type']).toContain('application/geo+json');
    const exported = JSON.parse(exp.text);
    expect(exported.type).toBe('FeatureCollection');
    expect(exported.features.map((f: { properties: { reference: string } }) => f.properties.reference)).toEqual(expect.arrayContaining([`${tag}-TF`, `${tag}-L1`, `${tag}-L2`]));
    const history = JSON.parse((await as('agent2').get(`/land-objects/${objId}/export.geojson`).expect(200)).text);
    expect(history.features).toHaveLength(2);

    // Détacher un objet sans plan : lien retiré, objet conservé.
    const l2 = links.body.find((l: { landObject: { reference: string } }) => l.landObject.reference === `${tag}-L2`).landObject.id;
    await as('chef.topo').post(`/dossiers/${dossierId}/land-objects/${l2}/unlink`).send({ reason: 'Lot hors périmètre du bornage' }).expect(201);
    expect((await as('chef.topo').get(`/land-objects/${l2}`).expect(200)).body.dossiers).toHaveLength(0);

    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['LAND_OBJECT.CREATED', 'LAND_OBJECT.LINKED', 'LAND_GEOMETRY.VERSION_ADDED', 'LAND_OBJECT.IMPORTED', 'LAND_OBJECT.UNLINKED']));
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('L7 / §18 — reporting : KPI par périmètre, tendances, comparatif, drill-down, export', async () => {
    const today = new Date().toISOString().slice(0, 10);
    type Row = { key: string; label: string; slaRate: number | null; dossiersActive: number };

    // Vision consolidée (administrateur) : tous les indicateurs, finances comprises.
    const s = await as('admin').get('/reporting/summary').expect(200);
    expect(s.body.scope.level).toBe('CABINET');
    expect(s.body.finance).toBe(true);
    expect(s.body.indicators.dossiersCreated).toBeGreaterThan(0);
    expect(s.body.indicators.controls).toBeGreaterThan(0);
    expect(s.body.indicators.correctionRate).toBeGreaterThan(0);
    expect(s.body.indicators.revenue).toBeGreaterThan(0);
    expect(s.body.trend.length).toBeGreaterThanOrEqual(12);
    expect(s.body.previous).toHaveProperty('slaRate');
    expect(s.body.backlog.dossiers.length).toBeGreaterThan(0);

    // Drill-down : le contrôle non conforme du parcours L4 et le dossier clôturé sont retrouvés.
    const nc = await as('admin').get('/reporting/drilldown').query({ metric: 'non-conforming', from: today }).expect(200);
    expect(nc.body.items.map((i: { dossier: { id: string } }) => i.dossier.id)).toContain(ctx.l4DossierId);
    const closed = await as('admin').get('/reporting/drilldown').query({ metric: 'closed', from: today }).expect(200);
    expect(closed.body.items.find((i: { dossier: { id: string } }) => i.dossier.id === ctx.l4DossierId)?.amounts).toBeDefined();

    // Comparatif des agences et filtre par ligne.
    const branches = await as('admin').get('/reporting/breakdown').query({ dimension: 'branch' }).expect(200);
    expect(branches.body.rows.length).toBeGreaterThanOrEqual(2);
    const sg = branches.body.rows.find((r: Row) => r.label.includes('(SG)'));
    expect(sg.dossiersActive).toBeGreaterThan(0);
    const sgOnly = await as('admin').get('/reporting/drilldown').query({ metric: 'closed', dimension: 'branch', key: sg.key }).expect(200);
    expect(sgOnly.body.items.every((i: { dossier: { reference: string } }) => i.dossier.reference.startsWith('SIG-SG-'))).toBe(true);

    // Registre : dossiers actifs sur la période (cible du drill-down).
    const reg = await as('admin').get('/dossiers').query({ periodFrom: today, pageSize: 100 }).expect(200);
    expect(reg.body.items.map((d: { id: string }) => d.id)).toContain(ctx.dossierId);

    // Périmètres : le N+1 ne voit que son équipe ; l'agent ne voit que son activité, sans montants ni export.
    const team = await as('chef.topo').get('/reporting/breakdown').query({ dimension: 'employee' }).expect(200);
    const names = team.body.rows.map((r: Row) => r.label);
    expect(names).toEqual(expect.arrayContaining(['Franck Tanoh']));
    expect(names).not.toContain('Christelle Brou');
    const mine = await as('agent1').get('/reporting/summary').expect(200);
    expect(mine.body.scope.level).toBe('PERSONNEL');
    expect(mine.body.finance).toBe(false);
    expect(mine.body.indicators.revenue).toBeNull();
    expect(mine.body.revenueByOrigin).toEqual([]);
    expect(mine.body.indicators.dossiersActive).toBeLessThan(s.body.indicators.dossiersActive);
    await as('agent1').get('/reporting/export.csv').expect(403);

    // Export CSV (auditeur) et contrôles de saisie.
    const csv = await as('auditeur').get('/reporting/export.csv').query({ dimension: 'serviceType' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('taux_respect_sla');
    expect(csv.text).toContain('ca_ht');
    const bad = await as('admin').get('/reporting/summary').query({ from: '2026-09-10', to: '2026-09-01' }).expect(400);
    expect(bad.body.error).toBe('PERIOD_INVERTED');
    await as('admin').get('/reporting/breakdown').query({ dimension: 'inconnu' }).expect(400);
    await as('admin').get('/reporting/drilldown').query({ metric: 'closed', key: 'x' }).expect(400);
  });

  it('L8 / §19 — IA assistive : résumé, suggestions, recherche, anomalies, risques, contrôle, synthèse quotidienne', async () => {
    const tag = `IA-${Date.now()}`;
    type Anomaly = { key: string; code: string; dossiers: { id: string }[] };
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'E2E-IA', firstName: tag }).expect(201)).body;
    const service = (await as('chef.topo').get('/service-types').expect(200)).body.find((s: { code: string }) => s.code === 'CERT_LOCALISATION');
    const branch = (await as('chef.topo').get('/branches').expect(200)).body.find((b: { code: string }) => b.code === 'SG');
    const create = async (ignoreDuplicates = false) => {
      const d = await as('chef.topo').post('/dossiers').send({ title: `Levé ${tag}`, clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: ctx.unitId, origin: { code: 'CLIENT', channel: 'E-mail' }, ignoreDuplicates }).expect(201);
      for (const item of d.body.checklist) await as('chef.topo').patch(`/dossiers/${d.body.id}/checklist/${item.id}`).send({ checked: true }).expect(200);
      return d.body.id as string;
    };
    const dossierId = await create();
    const q = await as('chef.topo').post(`/dossiers/${dossierId}/qualify`).send({ executantId: ctx.agent1Id }).expect(201);
    const step = q.body.steps[0];
    const exec = step.assignments[0];

    // Suggestions d'affectation : explicables, séparation des fonctions respectée, choix tracé.
    await as('agent1').get(`/ai/dossiers/${dossierId}/steps/${step.id}/suggestions`).expect(403);
    const again = await as('chef.topo').get(`/ai/dossiers/${dossierId}/steps/${step.id}/suggestions`).query({ role: 'EXECUTANT' }).expect(200);
    expect(again.body.excluded.find((e: { user: { id: string } }) => e.user.id === ctx.agent1Id).reason).toContain('Déjà affecté');
    const ctrl = await as('chef.topo').get(`/ai/dossiers/${dossierId}/steps/${step.id}/suggestions`).query({ role: 'CONTROLEUR' }).expect(200);
    const controle = (await as('chef.topo').get('/users?q=controle').expect(200)).body.items[0];
    const pick = ctrl.body.suggestions.find((s: { user: { id: string } }) => s.user.id === controle.id);
    expect(pick).toBeDefined();
    expect(pick.reasons.length).toBeGreaterThan(0);
    expect(pick.score).toBeGreaterThan(0);
    expect(ctrl.body.suggestions.every((s: { user: { id: string } }) => s.user.id !== ctx.agent1Id)).toBe(true);
    await as('chef.topo').post(`/dossiers/${dossierId}/steps/${step.id}/assignments`).send({ userId: controle.id, role: 'CONTROLEUR', suggestion: { rank: pick.rank, score: pick.score } }).expect(201);
    const timeline = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body;
    expect(timeline.find((e: { eventType: string; newState: { role?: string } }) => e.eventType === 'ASSIGNMENT.CREATED' && e.newState.role === 'CONTROLEUR').newState.aiSuggestion).toEqual({ rank: pick.rank, score: pick.score });

    // Recherche documentaire : texte extrait, thésaurus (TF = titre foncier), droits sur les pièces confidentielles.
    await as('agent1').post(`/dossiers/${dossierId}/documents`).field('title', 'PV de bornage').field('classCode', 'PV_BORNAGE').attach('file', Buffer.from(`Procès-verbal ${tag}\nTF 4471 de Bingerville, bornes B1 à B4.`), 'pv.txt').expect(201);
    await as('chef.topo').post(`/dossiers/${dossierId}/documents`).field('title', 'Note interne').field('classCode', 'CALCULS').field('confidential', 'true').attach('file', Buffer.from(`Titre foncier 4471 ${tag} : honoraires négociés`), 'note.txt').expect(201);
    const found = await as('chef.topo').get('/ai/search').query({ q: `titre foncier 4471 ${tag}` }).expect(200);
    expect(found.body.items.map((i: { title: string }) => i.title).sort()).toEqual(['Note interne', 'PV de bornage']);
    expect(found.body.expansions[0].synonyms).toContain('tf');
    expect(found.body.items[0].snippet).toContain('⟦');
    const agentFound = await as('agent1').get('/ai/search').query({ q: `titre foncier 4471 ${tag}` }).expect(200);
    expect(agentFound.body.items.map((i: { title: string }) => i.title)).toEqual(['PV de bornage']);
    await as('agent1').get('/ai/search').query({ q: 'x' }).expect(400);

    // Résumé de dossier : données autorisées uniquement (pas de finances pour l'agent), sans modèle externe.
    const summary = await as('chef.topo').get(`/ai/dossiers/${dossierId}/summary`).query({ narrative: 'true' }).expect(200);
    expect(summary.body.sections.map((s: { title: string }) => s.title)).toEqual(expect.arrayContaining(['Situation', 'Points d’attention', 'Finances', 'Prochaine action suggérée']));
    expect(summary.body.text).toContain(tag);
    expect(summary.body.narrative).toBeNull();
    expect(summary.body.llm.available).toBe(false);
    const agentSummary = await as('agent1').get(`/ai/dossiers/${dossierId}/summary`).expect(200);
    expect(agentSummary.body.sections.map((s: { title: string }) => s.title)).not.toContain('Finances');
    await as('agent.yam').get(`/ai/dossiers/${dossierId}/summary`).expect(404);

    // Risque de retard : probabilité, niveau, base historique et facteurs explicatifs.
    await as('agent1').get('/ai/risks').expect(403);
    const risks = await as('chef.topo').get('/ai/risks').query({ dossierId }).expect(200);
    expect(risks.body).toHaveLength(1);
    expect(risks.body[0]).toMatchObject({ assignmentId: exec.id, overdue: false });
    expect(risks.body[0].probability).toBeGreaterThanOrEqual(0);
    expect(risks.body[0].factors[0].label).toBe('Base historique');
    expect(['PRESTATION_ETAPE', 'ETAPE', 'TOUTES_ETAPES', 'AUCUN']).toContain(risks.body[0].basis.scope);

    // Doublon probable (même client, même prestation), créé en passant outre l'avertissement : détecté, puis écarté avec motif tracé.
    const twin = await create(true);
    const anomalies = (await as('chef.topo').get('/ai/anomalies').expect(200)).body as Anomaly[];
    const dup = anomalies.find((a) => a.code === 'DUP_CLIENT_SERVICE' && a.dossiers.some((d) => d.id === twin));
    expect(dup).toBeDefined();
    expect(dup!.dossiers.map((d) => d.id).sort()).toEqual([dossierId, twin].sort());
    await as('chef.topo').post('/ai/signals/dismiss').send({ key: dup!.key, reason: 'Deux parcelles distinctes' }).expect(404); // pas encore enregistré
    const run = await as('admin').post('/ai/run').send({}).expect(200);
    expect(run.body.indexed).toBeGreaterThanOrEqual(0);
    await as('chef.topo').post('/ai/signals/dismiss').send({ key: dup!.key, reason: 'x' }).expect(400);
    await as('chef.topo').post('/ai/signals/dismiss').send({ key: dup!.key, reason: 'Deux parcelles distinctes' }).expect(200);
    expect(((await as('chef.topo').get('/ai/anomalies').expect(200)).body as Anomaly[]).some((a) => a.key === dup!.key)).toBe(false);
    const withDismissed = (await as('chef.topo').get('/ai/anomalies').query({ includeDismissed: 'true' }).expect(200)).body;
    expect(withDismissed.find((a: Anomaly & { dismissed: { reason: string } }) => a.key === dup!.key).dismissed.reason).toBe('Deux parcelles distinctes');
    const audit = await as('auditeur').get('/audit/events').query({ eventType: 'AI.SIGNAL_DISMISSED', pageSize: 5 }).expect(200);
    expect(audit.body.items[0].reason).toBe('Deux parcelles distinctes');

    // Assistant de préparation de contrôle.
    for (const action of ['RECEIVE', 'START', 'SUBMIT']) await as('agent1').post(`/assignments/${exec.id}/transition`).send({ action }).expect(201);
    const control = await as('controle').post(`/assignments/${exec.id}/controls`).send({}).expect(201);
    const assist = await as('controle').get(`/ai/controls/${control.body.id}/assist`).expect(200);
    expect(assist.body.executor.name).toBe('Franck Tanoh');
    expect(Array.isArray(assist.body.frequentFailures)).toBe(true);
    expect(assist.body.documents.step.length + assist.body.documents.missingClasses.length).toBeGreaterThanOrEqual(0);
    expect(assist.body.disclaimer).toContain('contrôleur');

    // Tendances, prévisions de coût (profil financier), état de l'assistant.
    const trends = await as('chef.topo').get('/ai/trends').expect(200);
    expect(trends.body.weeks).toHaveLength(12);
    await as('controle').get('/ai/cost-forecasts').expect(403);
    expect(Array.isArray((await as('chef.topo').get('/ai/cost-forecasts').expect(200)).body)).toBe(true);
    const status = await as('agent1').get('/ai/status').expect(200);
    expect(status.body.llm).toEqual({ configured: false, enabled: false });

    // Synthèse managériale quotidienne : consultable, envoyée une seule fois par jour.
    const brief = await as('chef.topo').get('/ai/daily-brief').expect(200);
    expect(brief.body.text).toContain('Synthèse du');
    expect(brief.body.counts).toHaveProperty('overdue');
    await as('agent1').post('/ai/run').send({ forceBrief: true }).expect(403);
    await as('admin').post('/ai/run').send({ forceBrief: true }).expect(200);
    const count = async () => (await as('chef.topo').get('/me/notifications').query({ category: 'SYNTHESE', pageSize: 100 }).expect(200)).body.items.filter((n: { type: string }) => n.type === 'IA.SYNTHESE_QUOTIDIENNE').length;
    const first = await count();
    expect(first).toBeGreaterThanOrEqual(1);
    await as('admin').post('/ai/run').send({ forceBrief: true }).expect(200);
    expect(await count()).toBe(first);
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('L9 — intégrations : clé d’API, demande de dossier idempotente, webhooks signés, journal SYSCOHADA, agenda', async () => {
    const tag = `L9-${Date.now()}`;
    await as('agent1').get('/integrations/status').expect(403);
    const status = await as('admin').get('/integrations/status').expect(200);
    expect(Object.keys(status.body.scopes)).toEqual(['dossiers:read', 'dossiers:create', 'accounting:read']);
    const chef = (await as('chef.topo').get('/auth/me').expect(200)).body.user;
    const sg = (await as('admin').get('/branches').expect(200)).body.find((b: { code: string }) => b.code === 'SG');

    // Clé d'API : affichée une seule fois, jamais relisible.
    const created = await as('admin').post('/integrations/api-clients').send({ name: `Site web ${tag}`, scopes: ['dossiers:read', 'dossiers:create', 'accounting:read'], defaultOwnerId: chef.id, defaultBranchId: sg.id }).expect(201);
    const key = created.body.key as string;
    expect(key).toMatch(/^sgt_demo\./);
    const listed = (await as('admin').get('/integrations/api-clients').expect(200)).body.find((c: { id: string }) => c.id === created.body.id);
    expect(JSON.stringify(listed)).not.toContain(key);
    const readOnly = (await as('admin').post('/integrations/api-clients').send({ name: `Lecture ${tag}`, scopes: ['dossiers:read'], defaultOwnerId: chef.id, defaultBranchId: sg.id }).expect(201)).body.key as string;
    const api = (k: string) => ({ get: (u: string) => http.get(u).set('Authorization', `Bearer ${k}`), post: (u: string) => http.post(u).set('Authorization', `Bearer ${k}`) });
    expect((await api(key).get('/v1/ping').expect(200)).body).toMatchObject({ cabinet: TENANT, scopes: ['dossiers:read', 'dossiers:create', 'accounting:read'] });
    await http.get('/v1/ping').expect(401);

    // Demande de dossier (canal intégré) : idempotente, portée contrôlée.
    const demand = { externalReference: `WEB-${tag}`, title: `Morcellement demandé en ligne ${tag}`, serviceCode: 'MORCELLEMENT', client: { name: 'Diallo', firstName: tag, phone: '+225 07 12 34 56 78', email: `${tag.toLowerCase()}@exemple.ci` }, land: { landReference: `TF ${tag}`, locality: 'Riviera 3', latitude: 5.37, longitude: -3.96 } };
    await api(readOnly).post('/v1/dossier-requests').set('Idempotency-Key', `req-${tag}-ro`).send(demand).expect(403);
    await api(key).post('/v1/dossier-requests').send(demand).expect(400);
    const first = await api(key).post('/v1/dossier-requests').set('Idempotency-Key', `req-${tag}`).send(demand).expect(201);
    const again = await api(key).post('/v1/dossier-requests').set('Idempotency-Key', `req-${tag}`).send(demand).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.reference).toBe(first.body.reference);
    await api(key).post('/v1/dossier-requests').set('Idempotency-Key', `req-${tag}`).send({ ...demand, title: 'Autre' }).expect(422);
    await api(key).post('/v1/dossier-requests').set('Idempotency-Key', `req-${tag}-bad`).send({ ...demand, serviceCode: 'INCONNU' }).expect(422);
    const ref = first.body.reference as string;
    const tracked = await api(readOnly).get(`/v1/dossiers/${ref}`).expect(200);
    expect(tracked.body).toMatchObject({ reference: ref, status: 'EN_QUALIFICATION', externalReference: `WEB-${tag}`, service: { code: 'MORCELLEMENT' } });
    expect(JSON.stringify(tracked.body)).not.toContain('Kouamé'); // aucun nom de collaborateur
    expect((await api(readOnly).get('/v1/dossiers').query({ updatedSince: new Date(Date.now() - 60_000).toISOString() }).expect(200)).body.items.map((d: { reference: string }) => d.reference)).toContain(ref);
    const inside = (await as('chef.topo').get('/dossiers').query({ q: ref }).expect(200)).body.items[0];
    expect(inside.owner.id).toBe(chef.id);
    const dossierId = inside.id as string;
    const creation = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.find((e: { eventType: string }) => e.eventType === 'DOSSIER.CREATED');
    expect(creation.actor.jobTitle).toBe('Compte technique (API)');

    // Webhooks : réception signée, relance après échec, test.
    const received: { headers: IncomingMessage['headers']; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
      await as('admin').post('/integrations/webhooks').send({ name: 'x', url, events: ['DOSSIER.INCONNU'] }).expect(400);
      const hook = await as('admin').post('/integrations/webhooks').send({ name: `ERP ${tag}`, url, events: ['DOSSIER.QUALIFIED', 'STEP.ACTIVATED'] }).expect(201);
      const dead = await as('admin').post('/integrations/webhooks').send({ name: `Hors ligne ${tag}`, url: 'http://127.0.0.1:1/hook', events: ['DOSSIER.QUALIFIED'] }).expect(201);
      const d = (await as('chef.topo').get(`/dossiers/${dossierId}`).expect(200)).body;
      for (const item of d.checklist) await as('chef.topo').patch(`/dossiers/${dossierId}/checklist/${item.id}`).send({ checked: true }).expect(200);
      const q = await as('chef.topo').post(`/dossiers/${dossierId}/qualify`).send({ executantId: ctx.agent1Id }).expect(201);
      await as('admin').post('/integrations/webhooks/run').expect(200);
      const qualified = received.find((r) => r.headers['x-sigtaf-event'] === 'DOSSIER.QUALIFIED');
      expect(qualified).toBeDefined();
      expect(verifyWebhook(qualified!.body, String(qualified!.headers['x-sigtaf-signature']), hook.body.secret)).toBe(true);
      expect(verifyWebhook(qualified!.body, String(qualified!.headers['x-sigtaf-signature']), 'mauvais-secret')).toBe(false);
      expect(JSON.parse(qualified!.body)).toMatchObject({ type: 'DOSSIER.QUALIFIED', cabinet: TENANT, dossier: { reference: ref } });
      expect(received.some((r) => r.headers['x-sigtaf-event'] === 'STEP.ACTIVATED')).toBe(true);
      const failed = (await as('admin').get('/integrations/webhook-deliveries').query({ endpointId: dead.body.id }).expect(200)).body.items[0];
      expect(failed).toMatchObject({ status: 'FAILED', attempts: 1 });
      expect(new Date(failed.nextAttemptAt).getTime()).toBeGreaterThan(Date.now());
      const ping = await as('admin').post(`/integrations/webhooks/${hook.body.id}/test`).expect(200);
      expect(ping.body).toMatchObject({ status: 'SUCCESS', eventType: 'PING' });
      const rotated = await as('admin').post(`/integrations/webhooks/${hook.body.id}/rotate-secret`).expect(200);
      expect(rotated.body.secret).not.toBe(hook.body.secret);
      await as('admin').delete(`/integrations/webhooks/${dead.body.id}`).expect(204);
      await as('admin').delete(`/integrations/webhooks/${hook.body.id}`).expect(204);

      // Terrain : tâche avec position du dossier ; transition rejouable ; photo géolocalisée.
      const exec = q.body.steps[0].assignments[0];
      const field = await as('agent1').get('/me/field').expect(200);
      const task = field.body.tasks.find((t: { id: string }) => t.id === exec.id);
      expect(task.dossier.position).toEqual({ lat: 5.37, lng: -3.96 });
      expect(task.dossier.client.phone).toBe('+225 07 12 34 56 78');
      const idem = `sync-${tag}`;
      await as('agent1').post(`/assignments/${exec.id}/transition`).set('Idempotency-Key', idem).send({ action: 'RECEIVE' }).expect(201);
      const replay = await as('agent1').post(`/assignments/${exec.id}/transition`).set('Idempotency-Key', idem).send({ action: 'RECEIVE' }).expect(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      await as('agent1').post(`/assignments/${exec.id}/transition`).send({ action: 'RECEIVE' }).expect(409); // sans clé : transition déjà faite
      const photo = await as('agent1').post(`/dossiers/${dossierId}/documents`).field('title', 'Borne B1').field('classCode', 'PHOTO_TERRAIN').field('captureLat', '5.3701').field('captureLng', '-3.9602').field('captureAccuracyM', '4.5').field('capturedAt', new Date().toISOString()).attach('file', Buffer.from('jpeg'), 'b1.jpg').expect(201);
      expect(Number(photo.body.versions[0].captureLat)).toBeCloseTo(5.3701);
      expect(Number(photo.body.versions[0].captureAccuracyM)).toBe(4.5);
    } finally {
      server.close();
    }

    // Journal comptable SYSCOHADA (API et écran), équilibré pièce par pièce.
    const journal = await api(key).get('/v1/accounting/journal').query({ from: '2025-01-01', to: '2026-12-31' }).expect(200);
    expect(journal.body.lines.length).toBeGreaterThan(0);
    const byPiece = new Map<string, number>();
    for (const l of journal.body.lines as { piece: string; debit: number; credit: number }[]) byPiece.set(l.piece, Math.round(((byPiece.get(l.piece) ?? 0) + l.debit - l.credit) * 100) / 100);
    expect([...byPiece.values()].every((v) => v === 0)).toBe(true);
    const csv = await api(key).get('/v1/accounting/journal').query({ from: '2026-01-01', to: '2026-12-31', format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('journal;date;piece;compte');
    await api(readOnly).get('/v1/accounting/journal').query({ from: '2026-01-01', to: '2026-12-31' }).expect(403);
    await login('compta');
    expect((await as('compta').get('/integrations/accounting/journal.csv').query({ from: '2026-01-01', to: '2026-12-31' }).expect(200)).text).toContain('411100');
    await as('agent1').get('/integrations/accounting/journal.csv').query({ from: '2026-01-01', to: '2026-12-31' }).expect(403);

    // Agenda personnel (ICS) : lien secret révocable.
    const cal = await as('agent1').post('/me/calendar').expect(201);
    const path = new URL(cal.body.url).pathname;
    const ics = await http.get(path).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('BEGIN:VCALENDAR');
    expect(ics.text).toContain(ref);
    await as('agent1').delete('/me/calendar').expect(204);
    await http.get(path).expect(404);

    // Notifications push : abonnement d'un appareil, préférences par canal.
    const push = await as('agent1').get('/me/push').expect(200);
    expect(push.body).toHaveProperty('configured');
    if (push.body.configured) {
      const ua = createECDH('prime256v1');
      ua.generateKeys();
      const endpoint = `https://push.sigtaf.invalid/${tag}`;
      await as('agent1').post('/me/push/subscriptions').send({ endpoint, keys: { p256dh: ua.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }).expect(201);
      expect((await as('agent1').get('/me/push').expect(200)).body.devices.some((x: { endpointHost: string }) => x.endpointHost === 'push.sigtaf.invalid')).toBe(true);
      const t = await as('agent1').post('/me/push/test').expect(200);
      expect(t.body.failed).toBeGreaterThanOrEqual(1); // service push fictif injoignable : échec consigné, sans erreur
      await as('agent1').post('/me/push/subscriptions/remove').send({ endpoint }).expect(200);
    }
    await as('agent1').post('/me/push/subscriptions').send({ endpoint: 'http://insecure.example/x', keys: { p256dh: 'x'.repeat(87), auth: 'y'.repeat(22) } }).expect(400);
    const prefs = (await as('agent1').get('/me/notification-preferences').expect(200)).body;
    expect(prefs[0]).toMatchObject({ push: true, sms: false });
    await as('agent1').put('/me/notification-preferences').send([{ category: 'WORKFLOW', internal: true, email: true, push: false, sms: true }]).expect(200);
    expect((await as('agent1').get('/me/notification-preferences').expect(200)).body.find((p: { category: string }) => p.category === 'WORKFLOW')).toMatchObject({ push: false, sms: true });
    await as('agent1').put('/me/notification-preferences').send([{ category: 'WORKFLOW', internal: true, email: true, push: true, sms: false }]).expect(200);

    // Révocation : la clé cesse immédiatement de fonctionner.
    await as('admin').post(`/integrations/api-clients/${created.body.id}/revoke`).send({ reason: 'Fin du partenariat' }).expect(200);
    await api(key).get('/v1/ping').expect(401);
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('Agences : création avec unité et responsable, dossiers rattachés, fermeture', async () => {
    const code = `T${Date.now().toString(36).toUpperCase().slice(-6)}`;
    await as('chef.topo').post('/branches').send({ code, name: `Agence test ${code}` }).expect(403);
    const manager = (await as('admin').post('/users').send({ email: `resp.${code.toLowerCase()}@sigtaf.local`, firstName: 'Responsable', lastName: code, jobTitle: 'Responsable d’agence', hierarchyLevel: 'N1', roleCodes: ['MANAGER'] }).expect(201)).body.user ?? null;
    const managerId = manager?.id ?? (await as('admin').get('/users').query({ q: `resp.${code.toLowerCase()}` }).expect(200)).body.items[0].id;
    await as('admin').post('/branches').send({ code: 'x', name: 'Mauvais code' }).expect(400);
    const created = await as('admin').post('/branches').send({ code, name: `Agence de San-Pédro ${code}`, city: 'San-Pédro', phone: '+225 27 34 00 00 00', unit: { managerId } }).expect(201);
    await as('admin').post('/branches').send({ code, name: 'Doublon' }).expect(409);
    const branch = (await as('admin').get('/branches').expect(200)).body.find((b: { id: string }) => b.id === created.body.id);
    expect(branch.orgUnits[0]).toMatchObject({ code: `AG-${code}`, type: 'SUCCURSALE', manager: { id: managerId } });
    const resp = (await as('admin').get(`/users/${managerId}`).expect(200)).body;
    expect(resp).toMatchObject({ branchId: created.body.id, hierarchyLevel: 'DIRECTION' });

    // Dossier créé dans la nouvelle agence : référence préfixée par son code.
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'Agence', firstName: code }).expect(201)).body;
    const service = (await as('admin').get('/service-types').expect(200)).body.find((s: { code: string }) => s.code === 'MORCELLEMENT');
    const dossier = await as('admin').post('/dossiers').send({ title: `Morcellement ${code}`, clientId: client.id, serviceTypeId: service.id, branchId: created.body.id, orgUnitId: branch.orgUnits[0].id, ownerId: managerId, origin: { code: 'CLIENT', channel: 'Visite à l’agence' } }).expect(201);
    expect(dossier.body.reference).toMatch(new RegExp(`^SIG-${code}-\\d{4}-00001$`));

    // Agence fermée : plus de nouveaux dossiers.
    await as('admin').patch(`/branches/${created.body.id}`).send({ active: false }).expect(200);
    const refused = await as('admin').post('/dossiers').send({ title: `Refusé ${code}`, clientId: client.id, serviceTypeId: service.id, branchId: created.body.id, orgUnitId: branch.orgUnits[0].id, origin: { code: 'CLIENT', channel: 'Téléphone' }, ignoreDuplicates: true }).expect(400);
    expect(refused.body.message).toBe('Agence inexistante ou inactive');
  });
});
