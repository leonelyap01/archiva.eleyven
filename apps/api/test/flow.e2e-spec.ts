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
import { totpAt } from '../src/modules/auth/mfa';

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
  const stateOf = async (id: string) => (await as('chef.topo').get(`/dossiers/${id}`).expect(200)).body.state as string;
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
    // Numérotation CDC v2.2 §7.3 : ARC-[CABINET]-[TYPE]-[AAAA]-[N°].
    expect(res.body.reference).toMatch(/^ARC-[A-Z0-9]+-CDL-\d{4}-\d{5}$/);
    expect(res.body.state).toBe('CREE');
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
    expect(res.body.state).toBe('AFFECTE');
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
    expect(await stateOf(ctx.dossierId)).toBe('EN_TRAITEMENT');

    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'WAIT' }).expect(409); // motif requis
    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'WAIT', reason: 'Attente accès terrain' }).expect(201);
    expect(await stateOf(ctx.dossierId)).toBe('EN_ATTENTE');
    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'START' }).expect(201);

    const submitted = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'SUBMIT' }).expect(201);
    expect(submitted.body.status).toBe('A_CONTROLER');
    expect(submitted.body.submittedAt).toBeTruthy();
    expect(await stateOf(ctx.dossierId)).toBe('CONTROLE_QUALITE');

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
    expect(await stateOf(ctx.dossierId)).toBe('CORRECTION_DEMANDEE');

    await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'START' }).expect(201);
    const resubmitted = await as('agent1').post(`/assignments/${ctx.assignmentId}/transition`).send({ action: 'SUBMIT' }).expect(201);
    expect(resubmitted.body.status).toBe('A_CONTROLER');
    expect(resubmitted.body.correctionCycles).toBe(1);
    expect(resubmitted.body.correctedAt).toBeTruthy();
    expect(await stateOf(ctx.dossierId)).toBe('CONTROLE_QUALITE');

    const ok = await as('controle').post(`/assignments/${ctx.assignmentId}/control`).send({ result: 'CONFORME', comment: 'RAS' }).expect(201);
    expect(ok.body.status).toBe('EN_VALIDATION');
    expect(await stateOf(ctx.dossierId)).toBe('ATTENTE_SIGNATURE');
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
    expect(d.body.state).toBe('PRET_A_LIVRER');
    // Chaque passage est tracé (EF-WF-02), y compris les états de passage (corrigé, validé, signé).
    const st = await as('chef.topo').get(`/dossiers/${ctx.dossierId}/state`).expect(200);
    expect(st.body.history.map((h: { toCode: string }) => h.toCode)).toEqual(['E01', 'E02', 'E04', 'E05', 'E06', 'E07', 'E06', 'E08', 'E09', 'E10', 'E08', 'E11', 'E12', 'E13', 'E14']);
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
    expect(obs.body.code).toMatch(/^NC-[A-Z0-9]+-CDL-\d{4}-\d{5}-001$/);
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
    expect(await stateOf(dossierId)).toBe('LIVRE');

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
    expect(feat.properties.reference).toMatch(/^ARC-[A-Z0-9]+-CDL-/);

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

  it('CDC v2.2 EF-FO-01 / 02 / 03 — fiche parcelle : identifiant ARCHIVA, références officielles, alertes, chronologie', async () => {
    const dossierId = ctx.dossierId;
    const tag = `FP-${Date.now()}`;
    const tf = String(Date.now()).slice(-7);
    const lng = -3.98 + Math.random() * 0.01;
    const lat = 5.36 + Math.random() * 0.01;
    const d = 40 / 111_000;
    const dl = 40 / (111_000 * Math.cos((lat * Math.PI) / 180));
    const square = (dx = 0) => ({ type: 'Polygon', coordinates: [[[lng + dl * dx, lat], [lng + dl * (dx + 1), lat], [lng + dl * (dx + 1), lat + d], [lng + dl * dx, lat + d], [lng + dl * dx, lat]]] });

    const a = await as('agent2').post('/land-objects').send({ reference: `${tag}-A`, titleNumber: `TF n° ${tf}`, acdNumber: `ACD N° 2019/${tf}`, blockNumber: 'Îlot 12', lotNumber: 'Lot 4', nature: 'URBAINE', sourceCrs: 'EPSG:32630', geometry: square(), dossierId }).expect(201);
    const aId = a.body.id;
    expect(a.body.archivaId).toMatch(/^PAR-\d{4}-\d{6}$/);
    expect(a.body).toMatchObject({ titleNumber: tf, acdNumber: `2019/${tf}`, blockNumber: '12', lotNumber: '4', nature: 'URBAINE', sourceCrs: 'EPSG:32630' });
    await as('agent2').post('/land-objects').send({ reference: `${tag}-BAD`, sourceCrs: 'UTM 30' }).expect(400);

    // Même titre foncier saisi autrement, emprise qui chevauche à moitié : doublon et recouvrement signalés.
    const b = await as('agent2').post('/land-objects').send({ reference: `${tag}-B`, titleNumber: `${tf.slice(0, 3)} ${tf.slice(3)}`, geometry: square(0.5) }).expect(201);
    expect(b.body.archivaId).not.toBe(a.body.archivaId);
    const alerts = (await as('agent2').get(`/land-objects/${aId}/alerts`).expect(200)).body as { code: string; severity: string; landObjects?: { id: string }[] }[];
    expect(alerts.find((x) => x.code === 'DUPLICATE_REFERENCE')?.landObjects?.map((o) => o.id)).toEqual([b.body.id]);
    expect(alerts.find((x) => x.code === 'OVERLAP')?.landObjects?.map((o) => o.id)).toEqual([b.body.id]);
    expect(alerts.find((x) => x.code === 'INVALID_FORMAT')).toBeUndefined();
    const c = await as('agent2').post('/land-objects').send({ reference: `${tag}-C`, titleNumber: 'TF douze' }).expect(201);
    expect((await as('agent2').get(`/land-objects/${c.body.id}`).expect(200)).body.alerts.map((x: { code: string }) => x.code)).toContain('INVALID_FORMAT');

    // Recherche par référence officielle ; filiation : un lot issu de la parcelle mère ne compte pas comme recouvrement.
    const found = (await as('agent2').get(`/land-objects?q=${tf}`).expect(200)).body.items.map((o: { id: string }) => o.id);
    expect(found).toEqual(expect.arrayContaining([aId, b.body.id]));
    await as('agent2').patch(`/land-objects/${aId}`).send({ parentId: aId }).expect(400);
    const child = await as('agent2').patch(`/land-objects/${b.body.id}`).send({ parentId: aId }).expect(200);
    expect(child.body.parent.id).toBe(aId);
    expect((await as('agent2').get(`/land-objects/${aId}/alerts`).expect(200)).body.map((x: { code: string }) => x.code)).not.toContain('OVERLAP');
    expect((await as('agent2').get(`/land-objects/${aId}`).expect(200)).body.children.map((o: { id: string }) => o.id)).toEqual([b.body.id]);

    // Chronologie : événements propres à la parcelle et ceux du dossier lié.
    const tl = await as('agent2').get(`/land-objects/${aId}/timeline`).expect(200);
    const tlTypes = tl.body.events.map((e: { eventType: string }) => e.eventType);
    expect(tlTypes).toEqual(expect.arrayContaining(['LAND_OBJECT.CREATED', 'DOSSIER.CREATED']));
    expect(tl.body.events.find((e: { eventType: string }) => e.eventType === 'DOSSIER.CREATED').dossier.id).toBe(dossierId);
    ctx.parcelA = aId;
    ctx.parcelB = b.body.id;
  });

  it('CDC v2.2 EF-FO-04 — parties : référentiel, rôles par dossier et parcelle, mandat, justificatifs, retrait tracé', async () => {
    const dossierId = ctx.dossierId;
    const n = String(Date.now()).slice(-8);
    const kone = { type: 'PERSONNE_PHYSIQUE', name: 'Koné', firstName: 'Aïcha', idType: 'CNI', idNumber: `CI 0${n}`, phone: `+225 07 ${n}` };

    const heir = await as('agent2').post(`/dossiers/${dossierId}/parties`).send({ party: kone, role: 'AYANT_DROIT', landObjectId: ctx.parcelA }).expect(201);
    const koneId = heir.body.party.id;
    expect(heir.body.party.code).toMatch(/^PT-\d{6}$/);
    expect(heir.body.landObject.id).toBe(ctx.parcelA);
    expect(heir.body.missingProofs.map((m: { anyOf: string[] }) => m.anyOf)).toEqual([['PIECE_IDENTITE'], ['ACTE_NOTORIETE', 'JUGEMENT_HEREDITE']]);

    // Doublon détecté sur le numéro de pièce (espaces ignorés) ou sur téléphone + nom.
    const dup = await as('agent2').post('/parties').send({ ...kone, idNumber: `CI0${n}`, phone: null }).expect(409);
    expect(dup.body.error).toBe('DUPLICATE_PARTY');
    expect(dup.body.duplicates.map((p: { id: string }) => p.id)).toEqual([koneId]);
    expect((await as('agent2').post('/parties').send({ type: 'PERSONNE_PHYSIQUE', name: 'KONE', firstName: 'Aicha', phone: `07${n}` }).expect(409)).body.duplicates[0].reason).toBe('PHONE_AND_NAME');

    // Règles : parcelle rattachée au dossier, mandataire avec partie représentée, pas de rôle en double.
    await as('agent2').post(`/dossiers/${dossierId}/parties`).send({ partyId: koneId, role: 'PROPRIETAIRE', landObjectId: ctx.parcelB }).expect(400);
    expect((await as('agent2').post(`/dossiers/${dossierId}/parties`).send({ partyId: koneId, role: 'AYANT_DROIT', landObjectId: ctx.parcelA }).expect(409)).body.error).toBe('ROLE_EXISTS');
    const lawyer = { type: 'PERSONNE_PHYSIQUE', name: 'Bamba', firstName: 'Yao', idNumber: `MD${n}` };
    expect((await as('agent2').post(`/dossiers/${dossierId}/parties`).send({ party: lawyer, role: 'MANDATAIRE' }).expect(400)).body.error).toBe('REPRESENTS_REQUIRED');
    const mandate = await as('agent2').post(`/dossiers/${dossierId}/parties`).send({ party: lawyer, role: 'MANDATAIRE', representsId: koneId }).expect(201);
    expect(mandate.body.represents.id).toBe(koneId);
    expect(mandate.body.missingProofs.map((m: { anyOf: string[] }) => m.anyOf)).toContainEqual(['PROCURATION']);

    // Justificatifs : la pièce saisie par un agent est vérifiée par une autre personne.
    const id1 = await as('agent2').post(`/parties/${koneId}/proofs`).send({ kind: 'PIECE_IDENTITE', reference: `CI 0${n}`, validUntil: '2030-01-01' }).expect(201);
    await as('agent2').post(`/parties/${koneId}/proofs`).send({ kind: 'JUGEMENT_HEREDITE', reference: 'TPI Abidjan n° 1234/2025' }).expect(201);
    await as('agent2').post(`/parties/${koneId}/proofs`).send({ kind: 'AUTRE', issuedAt: '2026-01-10', validUntil: '2025-01-01' }).expect(400);
    expect((await as('agent2').post(`/party-proofs/${id1.body.id}/verify`).send({}).expect(409)).body.error).toBe('FOUR_EYES');
    const verified = await as('chef.topo').post(`/party-proofs/${id1.body.id}/verify`).send({ comment: 'Original présenté' }).expect(201);
    expect(verified.body.verifiedBy.id).toBeTruthy();
    const list = (await as('agent2').get(`/dossiers/${dossierId}/parties`).expect(200)).body as { id: string; missingProofs: unknown[]; party: { id: string } }[];
    expect(list.find((r) => r.id === heir.body.id)?.missingProofs).toEqual([]);
    expect((await as('agent2').get(`/land-objects/${ctx.parcelA}/parties`).expect(200)).body.map((r: { party: { id: string } }) => r.party.id)).toContain(koneId);

    // Périmètre : un agent d'une autre agence voit la fiche de la partie, pas ses rôles dans le dossier.
    await as('agent1').get(`/dossiers/${dossierId}/parties`).expect(404);
    const seen = await as('agent1').get(`/parties/${koneId}`).expect(200);
    expect(seen.body.roles).toEqual([]);
    expect(seen.body.hiddenRoles).toBeGreaterThan(0);

    // Retrait logique : d'abord le mandataire, puis la partie représentée ; l'historique reste consultable.
    expect((await as('agent2').post(`/dossier-parties/${heir.body.id}/remove`).send({ reason: 'Erreur de saisie' }).expect(409)).body.error).toBe('HAS_MANDATARY');
    await as('agent2').post(`/dossier-parties/${mandate.body.id}/remove`).send({ reason: 'Mandat révoqué' }).expect(201);
    const removed = await as('agent2').post(`/dossier-parties/${heir.body.id}/remove`).send({ reason: 'Héritière représentée par un autre ayant droit' }).expect(201);
    expect(removed.body.removedAt).toBeTruthy();
    expect((await as('agent2').get(`/dossiers/${dossierId}/parties`).expect(200)).body.map((r: { id: string }) => r.id)).not.toContain(heir.body.id);
    expect((await as('agent2').get(`/dossiers/${dossierId}/parties?includeRemoved=true`).expect(200)).body.map((r: { id: string }) => r.id)).toContain(heir.body.id);
    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['PARTY.ADDED_TO_DOSSIER', 'PARTY.REMOVED_FROM_DOSSIER']));
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('CDC v2.2 EF-SY-13 / 14 / 15 / 16 — jalon externe : dépôt, E21 automatique, complément, décision reportée sur la fiche parcelle', async () => {
    const dossierId = ctx.dossierId;
    const before = await stateOf(dossierId);
    expect(['AFFECTE', 'EN_TRAITEMENT', 'CONTROLE_QUALITE', 'CORRECTION_DEMANDEE', 'CORRIGE', 'VALIDE', 'ATTENTE_SIGNATURE', 'SIGNE', 'PRET_A_LIVRER']).toContain(before);
    const catalog = await as('agent2').get('/milestones/catalog').expect(200);
    expect(catalog.body.map((m: { code: string }) => m.code)).toEqual(expect.arrayContaining(['J-URB-03', 'J-RUR-04', 'J-CON-03']));
    const doc = await as('agent2').post(`/dossiers/${dossierId}/documents`).field('title', 'Demande d’ACD').field('classCode', 'PLAN_TOPO').attach('file', Buffer.from('demande ACD'), 'demande-acd.pdf').expect(201);
    const vId = doc.body.versions[0].id;
    ctx.coordVersionId = vId;

    const m = await as('agent2').post(`/dossiers/${dossierId}/milestones`).send({ code: 'J-URB-03', landObjectId: ctx.parcelA, legalDelayDays: 60 }).expect(201);
    expect(m.body).toMatchObject({ status: 'A_DEPOSER', object: 'Lettre d’attribution / ACD', blocking: true, atThirdParty: false });
    expect(await stateOf(dossierId)).toBe(before); // à déposer : le dossier reste chez le cabinet
    await as('agent2').post(`/dossiers/${dossierId}/milestones`).send({ code: 'J-XXX-99' }).expect(400);

    // Dépôt avec récépissé : le dossier passe automatiquement en attente d'un tiers (E21).
    const dep = await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'DEPOSE', externalRef: 'REC-2026-0042', depositedVersionIds: [vId] }).expect(201);
    expect(dep.body.depositedAt).toBeTruthy();
    expect(dep.body.dueAt).toBeTruthy();
    expect(dep.body.atThirdParty).toBe(true);
    expect(await stateOf(dossierId)).toBe('ATTENTE_TIERS');
    expect((await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'A_DEPOSER' }).expect(409)).body.error).toBe('INVALID_MILESTONE_TRANSITION');

    // Complément demandé : motif obligatoire, bordereau de réponse préparé automatiquement (EF-SY-16).
    expect((await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'COMPLEMENT_DEMANDE' }).expect(400)).body.error).toBe('COMMENT_REQUIRED');
    await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'COMPLEMENT_DEMANDE', comment: 'Fournir l’attestation villageoise' }).expect(201);
    const answer = (await as('agent2').get(`/dossiers/${dossierId}/transmittals`).expect(200)).body.find((t: { milestone?: { id: string } }) => t.milestone?.id === m.body.id);
    expect(answer).toMatchObject({ status: 'PREPARE', kind: 'ADMINISTRATION' });
    await as('agent2').post(`/transmittals/${answer.id}/cancel`).send({ reason: 'Complément déposé directement au guichet' }).expect(201);
    await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'DEPOSE', comment: 'Complément déposé' }).expect(201);
    expect(await stateOf(dossierId)).toBe('ATTENTE_TIERS');

    // Délivrance : la référence de l'ACD alimente la fiche parcelle ; le dossier reprend son état précédent.
    const done = await as('agent2').post(`/milestones/${m.body.id}/status`).send({ status: 'DELIVRE', decision: 'ACD délivré', decisionRef: 'ACD n° 2026/7777' }).expect(201);
    expect(done.body.closedAt).toBeTruthy();
    expect(done.body.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['A_DEPOSER', 'DEPOSE', 'COMPLEMENT_DEMANDE', 'DEPOSE', 'DELIVRE']);
    expect(done.body.thirdPartyMs).toBeGreaterThan(0);
    expect((await as('agent2').get(`/land-objects/${ctx.parcelA}`).expect(200)).body.acdNumber).toBe('2026/7777');
    expect(await stateOf(dossierId)).toBe(before);
    const ov = await as('chef.topo').get(`/dossiers/${dossierId}/state`).expect(200);
    expect(ov.body.history.some((h: { toState: string; automatic: boolean }) => h.toState === 'ATTENTE_TIERS' && h.automatic)).toBe(true);
    expect(ov.body.durations.thirdPartyMs).toBeGreaterThan(0);
    expect(ov.body.durations.internalMs).toBeGreaterThan(0);
    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['MILESTONE.CREATED', 'MILESTONE.STATUS_CHANGED', 'TRANSMITTAL.CREATED']));
  });

  it('CDC v2.2 EF-SY-09 / 10 / 11 / 12 — bordereaux : émission figée, preuve de dépôt, refus et remplacement, destinataire interne, réserves, relances', async () => {
    const dossierId = ctx.dossierId;
    const vId = ctx.coordVersionId;
    const kinds = (await as('agent2').get('/transmittals/kinds').expect(200)).body as { kind: string; days: number }[];
    expect(kinds.find((k) => k.kind === 'ADMINISTRATION')?.days).toBe(30);

    // Destinataire hors plateforme : preuve de dépôt exigée à la réception.
    const t1 = await as('agent2').post(`/dossiers/${dossierId}/transmittals`).send({ kind: 'ADMINISTRATION', subject: 'Plan de bornage pour visa', recipientName: 'Guichet unique du foncier', recipientOrg: 'Ministère de la Construction', items: [] }).expect(201);
    expect(t1.body).toMatchObject({ status: 'PREPARE', responseDays: 30 });
    expect(t1.body.number).toMatch(/^BT-\d{4}-\d{5}$/);
    expect((await as('agent2').post(`/transmittals/${t1.body.id}/issue`).expect(409)).body.error).toBe('TRANSMITTAL_EMPTY');
    await as('agent2').patch(`/transmittals/${t1.body.id}`).send({ items: [{ documentVersionId: vId, label: 'Demande signée' }] }).expect(200);
    const issued = await as('agent2').post(`/transmittals/${t1.body.id}/issue`).expect(201);
    expect(issued.body.status).toBe('EMIS');
    expect(issued.body.items[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.body.dueAt).toBeTruthy();
    await as('agent2').patch(`/transmittals/${t1.body.id}`).send({ subject: 'Autre objet' }).expect(409);
    expect((await as('agent2').post(`/transmittals/${t1.body.id}/receive`).send({}).expect(400)).body.error).toBe('RECEIPT_PROOF_REQUIRED');
    expect((await as('agent2').post(`/transmittals/${t1.body.id}/receive`).send({ receiptRef: 'GUF-2026-118' }).expect(201)).body.status).toBe('RECU');
    expect((await as('agent2').post(`/transmittals/${t1.body.id}/decide`).send({ decision: 'REFUSE' }).expect(400)).body.error).toBe('COMMENT_REQUIRED');
    await as('agent2').post(`/transmittals/${t1.body.id}/decide`).send({ decision: 'REFUSE', comment: 'Échelle du plan non conforme' }).expect(201);
    const v = await as('auditeur').get(`/transmittals/verify/${issued.body.verificationCode}`).expect(200);
    expect(v.body).toMatchObject({ number: t1.body.number, status: 'REFUSE' });

    // Nouvelle version : l'émission du bordereau de remplacement clôt le bordereau refusé.
    const t2 = await as('agent2').post(`/dossiers/${dossierId}/transmittals`).send({ kind: 'ADMINISTRATION', subject: 'Plan de bornage corrigé', recipientName: 'Guichet unique du foncier', replacesId: t1.body.id, items: [{ documentVersionId: vId }] }).expect(201);
    await as('agent2').post(`/dossiers/${dossierId}/transmittals`).send({ kind: 'ADMINISTRATION', subject: 'Doublon', recipientName: 'X', replacesId: t1.body.id, items: [] }).expect(409);
    await as('agent2').post(`/transmittals/${t2.body.id}/issue`).expect(201);
    expect((await as('agent2').get(`/transmittals/${t1.body.id}`).expect(200)).body).toMatchObject({ status: 'CLOS', replacedBy: { id: t2.body.id } });

    // Destinataire interne : lui seul accuse réception et statue ; réserves numérotées corrigées puis levées.
    const controleId = (await as('controle').get('/auth/me').expect(200)).body.user.id;
    const t3 = await as('agent2').post(`/dossiers/${dossierId}/transmittals`).send({ kind: 'AUTRE', subject: 'Plan pour contrôle', recipientName: 'Contrôle qualité', recipientUserId: controleId, items: [{ documentVersionId: vId }] }).expect(201);
    expect(t3.body).toMatchObject({ kind: 'INTERNE', channel: 'PLATEFORME', responseDays: 3 });
    await as('agent2').post(`/transmittals/${t3.body.id}/issue`).expect(201);
    expect((await as('agent2').post(`/transmittals/${t3.body.id}/receive`).send({ receiptRef: 'x' }).expect(403)).body.error).toBe('NOT_RECIPIENT');
    expect((await as('controle').get('/transmittals/inbox').expect(200)).body.map((t: { id: string }) => t.id)).toContain(t3.body.id);
    await as('controle').post(`/transmittals/${t3.body.id}/receive`).send({}).expect(201);
    await as('controle').post(`/transmittals/${t3.body.id}/review`).expect(201);
    await as('controle').post(`/transmittals/${t3.body.id}/decide`).send({ decision: 'ACCEPTE_RESERVES' }).expect(400);
    const res = await as('controle').post(`/transmittals/${t3.body.id}/decide`).send({ decision: 'ACCEPTE_RESERVES', reserves: ['Cartouche incomplet', 'Échelle absente'] }).expect(201);
    expect(res.body.openReserves).toBe(2);
    const [r1, r2] = res.body.reserves;
    await as('agent2').post(`/transmittal-reserves/${r1.id}/correct`).send({ correction: 'Cartouche complété (indice B)' }).expect(201);
    await as('agent2').post(`/transmittal-reserves/${r1.id}/lift`).expect(403);
    await as('controle').post(`/transmittal-reserves/${r1.id}/lift`).expect(201);
    expect((await as('controle').post(`/transmittal-reserves/${r2.id}/lift`).expect(201)).body.status).toBe('CLOS');

    // Relances à l'échéance puis escalade vers le responsable du dossier (EF-SY-10).
    const t4 = await as('agent2').post(`/dossiers/${dossierId}/transmittals`).send({ kind: 'NOTAIRE', subject: 'Plan pour l’acte', recipientName: 'Étude de Me Kouassi', responseDays: 1, items: [{ documentVersionId: vId }] }).expect(201);
    await as('agent2').post(`/transmittals/${t4.body.id}/issue`).expect(201);
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() + d * day).toISOString();
    await as('admin').post('/admin/transmittals/reminders').send({ at: at(2) }).expect(201);
    await as('admin').post('/admin/transmittals/reminders').send({ at: at(3) }).expect(201); // intervalle non écoulé
    await as('admin').post('/admin/transmittals/reminders').send({ at: at(6) }).expect(201);
    expect((await as('agent2').get(`/transmittals/${t4.body.id}`).expect(200)).body).toMatchObject({ reminderCount: 2, escalatedAt: null });
    await as('admin').post('/admin/transmittals/reminders').send({ at: at(10) }).expect(201);
    expect((await as('agent2').get(`/transmittals/${t4.body.id}`).expect(200)).body.escalatedAt).toBeTruthy();
    const notes = await as('agent2').get('/me/notifications?pageSize=100').expect(200);
    expect(notes.body.items.some((n: { type: string }) => n.type === 'TRANSMITTAL.REMINDER')).toBe(true);
    await as('agent2').post(`/transmittals/${t4.body.id}/receive`).send({ receiptRef: 'Décharge du 12/12' }).expect(201);
    await as('agent2').post(`/transmittals/${t4.body.id}/decide`).send({ decision: 'ACCEPTE' }).expect(201);
    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['TRANSMITTAL.ISSUED', 'TRANSMITTAL.RECEIVED', 'TRANSMITTAL.DECIDED', 'TRANSMITTAL.CLOSED', 'TRANSMITTAL.REMINDED', 'TRANSMITTAL.ESCALATED', 'TRANSMITTAL.RESERVE_LIFTED']));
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
    // Aucune référence d'une autre agence (les références ARC ne portent plus l'agence).
    expect(sgOnly.body.items.some((i: { dossier: { reference: string } }) => /^SIG-(YAM|BKE)-/.test(i.dossier.reference))).toBe(false);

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

    // Dossier créé dans la nouvelle agence : numérotation du cabinet (compteur unique, non par agence).
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'Agence', firstName: code }).expect(201)).body;
    const service = (await as('admin').get('/service-types').expect(200)).body.find((s: { code: string }) => s.code === 'MORCELLEMENT');
    const dossier = await as('admin').post('/dossiers').send({ title: `Morcellement ${code}`, clientId: client.id, serviceTypeId: service.id, branchId: created.body.id, orgUnitId: branch.orgUnits[0].id, ownerId: managerId, origin: { code: 'CLIENT', channel: 'Visite à l’agence' } }).expect(201);
    expect(dossier.body.reference).toMatch(/^ARC-[A-Z0-9]+-MOR-\d{4}-\d{5}$/);
    expect(dossier.body.branchId).toBe(created.body.id);

    // Agence fermée : plus de nouveaux dossiers.
    await as('admin').patch(`/branches/${created.body.id}`).send({ active: false }).expect(200);
    const refused = await as('admin').post('/dossiers').send({ title: `Refusé ${code}`, clientId: client.id, serviceTypeId: service.id, branchId: created.body.id, orgUnitId: branch.orgUnits[0].id, origin: { code: 'CLIENT', channel: 'Téléphone' }, ignoreDuplicates: true }).expect(400);
    expect(refused.body.message).toBe('Agence inexistante ou inactive');
  });

  it('CDC v2.2 §6.2 — réception, incomplet, suspension bloquante, attente motivée, reprise, annulation tracée', async () => {
    const client = (await as('admin').post('/clients').send({ type: 'PERSONNE_PHYSIQUE', name: 'E2E-Etats', firstName: `Run-${Date.now()}` }).expect(201)).body;
    const service = (await as('chef.topo').get('/service-types').expect(200)).body.find((s: { code: string }) => s.code === 'CERT_LOCALISATION');
    const branch = (await as('chef.topo').get('/branches').expect(200)).body.find((b: { code: string }) => b.code === 'SG');
    const created = await as('chef.topo').post('/dossiers').send({ title: 'E2E — états du dossier', clientId: client.id, serviceTypeId: service.id, branchId: branch.id, orgUnitId: ctx.unitId, origin: { code: 'CLIENT', channel: 'Guichet' } }).expect(201);
    const id = created.body.id as string;
    const act = (user: string, body: object) => as(user).post(`/dossiers/${id}/state`).send(body);

    // Accueil : incomplet (motif obligatoire), puis réception refusée tant que les pièces manquent.
    expect((await act('chef.topo', { action: 'MARK_INCOMPLETE' }).expect(400)).body.error).toBe('REASON_REQUIRED');
    expect((await act('chef.topo', { action: 'MARK_INCOMPLETE', reason: 'Plan de situation manquant' }).expect(201)).body.state).toBe('INCOMPLET');
    expect((await act('chef.topo', { action: 'RECEIVE' }).expect(409)).body.error).toBe('CHECKLIST_INCOMPLETE');
    for (const item of created.body.checklist) await as('chef.topo').patch(`/dossiers/${id}/checklist/${item.id}`).send({ checked: true }).expect(200);
    expect((await act('chef.topo', { action: 'RECEIVE' }).expect(201)).body.state).toBe('EN_AFFECTATION');
    expect((await act('chef.topo', { action: 'CLOSE' }).expect(409)).body.error).toBe('INVALID_STATE_TRANSITION');

    const q = await as('chef.topo').post(`/dossiers/${id}/qualify`).send({ executantId: ctx.agent1Id }).expect(201);
    expect(q.body.state).toBe('AFFECTE');
    const exec = q.body.steps[0].assignments[0];

    // Suspension : réservée aux responsables, motif obligatoire, circuit figé jusqu'à la reprise.
    expect((await act('agent1', { action: 'SUSPEND', reason: 'x' }).expect(403)).body.error).toBe('FORBIDDEN');
    await act('chef.topo', { action: 'SUSPEND' }).expect(400);
    const sus = await act('chef.topo', { action: 'SUSPEND', reason: 'Demande du client' }).expect(201);
    expect(sus.body).toMatchObject({ state: 'SUSPENDU', resumeState: 'AFFECTE', status: 'EN_COURS' });
    expect((await as('agent1').post(`/assignments/${exec.id}/transition`).send({ action: 'RECEIVE' }).expect(409)).body.error).toBe('DOSSIER_SUSPENDED');
    const ov = await as('chef.topo').get(`/dossiers/${id}/state`).expect(200);
    expect(ov.body).toMatchObject({ code: 'E17', canCancel: true, cancelVia: ['ANNULE'] });
    expect(ov.body.actions.map((a: { action: string }) => a.action)).toContain('RESUME');
    const suspended = await as('chef.topo').get('/dossiers').query({ state: 'SUSPENDU,LITIGE', pageSize: 100 }).expect(200);
    expect(suspended.body.items.map((d: { id: string }) => d.id)).toContain(id);
    await as('chef.topo').get('/dossiers').query({ state: 'INCONNU' }).expect(400);
    expect((await act('chef.topo', { action: 'RESUME', reason: 'Accord du client' }).expect(201)).body).toMatchObject({ state: 'AFFECTE', resumeState: null });

    for (const action of ['RECEIVE', 'START']) await as('agent1').post(`/assignments/${exec.id}/transition`).send({ action }).expect(201);
    expect(await stateOf(id)).toBe('EN_TRAITEMENT');

    // Mise en attente : motif choisi dans la liste paramétrée (EF-WF-04).
    expect((await act('chef.topo', { action: 'HOLD', reasonCode: 'Motif inventé' }).expect(400)).body.error).toBe('INVALID_REASON_CODE');
    const held = await act('chef.topo', { action: 'HOLD', reasonCode: 'Conditions météo' }).expect(201);
    expect(held.body).toMatchObject({ state: 'EN_ATTENTE', resumeState: 'EN_TRAITEMENT', stateReasonCode: 'Conditions météo' });
    expect((await act('chef.topo', { action: 'RESUME', reason: 'Retour du beau temps' }).expect(201)).body.state).toBe('EN_TRAITEMENT');

    // Annulation depuis un état actif : par une suspension tracée (E06 → E17 → E19).
    const cancelled = await as('chef.topo').post(`/dossiers/${id}/cancel`).send({ reason: 'Abandon du client' }).expect(201);
    expect(cancelled.body).toMatchObject({ state: 'ANNULE', status: 'ANNULE' });
    const hist = (await as('chef.topo').get(`/dossiers/${id}/state`).expect(200)).body.history.map((h: { toCode: string }) => h.toCode);
    expect(hist.slice(-2)).toEqual(['E17', 'E19']);
    expect(hist).toEqual(expect.arrayContaining(['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07']));
  });

  it('CDC v2.2 EF-PH-01 / 02 / 03 — originaux papier : étiquette QR, emplacement, prêt, lecture du code, relances, égarement', async () => {
    const dossierId = ctx.dossierId;
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() + d * day).toISOString();
    await as('agent2').post(`/dossiers/${dossierId}/originals`).send({ label: 'Chemise 1' }).expect(403);
    const f = await as('chef.topo').post(`/dossiers/${dossierId}/originals`).send({ label: 'Chemise 1 — pièces administratives', room: 'Archives', cabinet: 'A2', shelf: '3', box: 'B7' }).expect(201);
    expect(f.body.code).toMatch(/^OR-\d{6}$/);
    expect(f.body).toMatchObject({ status: 'EN_PLACE', location: 'Salle Archives, armoire A2, étagère 3, boîte B7', currentLoan: null });
    expect(f.body.labelUrl).toContain(`/originaux/scan/${f.body.code}`);
    const id = f.body.id;

    // Lecture du QR (EF-PH-03) : l'agent prend l'original en une action.
    const scanned = await as('agent2').get(`/originals/scan/${f.body.code.toLowerCase()}`).expect(200);
    expect(scanned.body.id).toBe(id);
    const lent = await as('agent2').post(`/originals/${id}/lend`).send({}).expect(201);
    expect(lent.body).toMatchObject({ status: 'PRETE', currentLoan: { holder: 'Awa Traoré', overdue: false } });
    expect((await as('agent2').post(`/originals/${id}/lend`).send({}).expect(409)).body.error).toBe('ALREADY_LENT');
    expect((await as('agent2').post(`/originals/${id}/lend`).send({ borrowerName: 'Étude notariale' }).expect(403)).body.error).toBe('FORBIDDEN');
    expect((await as('agent2').get('/originals/mine').expect(200)).body.map((x: { id: string }) => x.id)).toContain(id);
    expect((await as('chef.topo').patch(`/originals/${id}`).send({ box: 'B9' }).expect(409)).body.error).toBe('FILE_NOT_IN_PLACE');
    expect((await as('chef.topo').get(`/originals?overdue=true&dossierId=${dossierId}`).expect(200)).body.items).toHaveLength(0);

    // Retour attendu sous 7 jours : relances tous les 2 jours, escalade après 2 relances (EF-PH-02).
    await as('admin').post('/admin/originals/reminders').send({ at: at(8) }).expect(201);
    await as('admin').post('/admin/originals/reminders').send({ at: at(9) }).expect(201); // intervalle non écoulé
    await as('admin').post('/admin/originals/reminders').send({ at: at(10) }).expect(201);
    expect((await as('chef.topo').get(`/originals/${id}`).expect(200)).body.currentLoan).toMatchObject({ reminderCount: 2, escalatedAt: null });
    await as('admin').post('/admin/originals/reminders').send({ at: at(12) }).expect(201);
    expect((await as('chef.topo').get(`/originals/${id}`).expect(200)).body.currentLoan.escalatedAt).toBeTruthy();
    const notes = await as('agent2').get('/me/notifications?pageSize=100').expect(200);
    expect(notes.body.items.some((n: { type: string }) => n.type === 'ORIGINAL.REMINDER')).toBe(true);

    // Retour avec nouveau rangement ; prêt à un tiers par le gestionnaire ; égarement puis découverte.
    expect((await as('agent2').post(`/originals/${id}/return`).send({ box: 'B12' }).expect(201)).body).toMatchObject({ status: 'EN_PLACE', location: 'Salle Archives, armoire A2, étagère 3, boîte B12', currentLoan: null });
    await as('agent2').post(`/originals/${id}/return`).send({}).expect(409);
    const third = await as('chef.topo').post(`/originals/${id}/lend`).send({ borrowerName: 'Étude de Me Kouassi', purpose: 'Signature de l’acte', dueAt: at(3) }).expect(201);
    expect(third.body.currentLoan).toMatchObject({ holder: 'Étude de Me Kouassi', borrowerId: null });
    await as('chef.topo').post(`/originals/${id}/return`).send({}).expect(201);
    await as('chef.topo').post(`/originals/${id}/lost`).send({ reason: 'Introuvable lors de l’inventaire' }).expect(201);
    expect((await as('agent2').post(`/originals/${id}/lend`).send({}).expect(409)).body.error).toBe('FILE_LOST');
    expect((await as('chef.topo').post(`/originals/${id}/found`).send({ room: 'Archives', box: 'B12' }).expect(201)).body.status).toBe('EN_PLACE');
    expect((await as('chef.topo').get(`/originals/${id}`).expect(200)).body.loans).toHaveLength(2);

    // Un original sorti empêche la clôture du dossier (EF-WF-07).
    const l4 = ctx.l4DossierId;
    const f2 = await as('chef.topo').post(`/dossiers/${l4}/originals`).send({ label: 'Chemise unique', room: 'Archives' }).expect(201);
    await as('chef.topo').post(`/originals/${f2.body.id}/lend`).send({}).expect(201);
    expect((await as('chef.topo').get(`/dossiers/${l4}/state`).expect(200)).body.obligations.map((o: { code: string }) => o.code)).toContain('ORIGINALS_OUT');
    await as('chef.topo').post(`/originals/${f2.body.id}/return`).send({}).expect(201);
    expect((await as('chef.topo').get(`/dossiers/${l4}/originals`).expect(200)).body).toHaveLength(1);

    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['PHYSICAL_FILE.CREATED', 'PHYSICAL_FILE.LENT', 'PHYSICAL_FILE.RETURNED', 'PHYSICAL_LOAN.REMINDED', 'PHYSICAL_LOAN.ESCALATED', 'PHYSICAL_FILE.LOST', 'PHYSICAL_FILE.FOUND']));
  });

  it('CDC v2.2 §15.3 — registre du courrier : arrivée imputée, numérisation, rappels de réponse, départ en réponse avec preuve de dépôt', async () => {
    const dossierId = ctx.dossierId;
    const day = 86_400_000;
    const at = (d: number) => new Date(Date.now() + d * day).toISOString();
    const agent2Id = (await as('agent2').get('/auth/me').expect(200)).body.user.id;
    await as('agent2').post('/mail').send({ direction: 'ARRIVEE', correspondent: 'X', subject: 'Y' }).expect(403);
    const a = await as('chef.topo').post('/mail').send({ direction: 'ARRIVEE', correspondent: 'M. le Directeur', correspondentOrg: 'Direction du Cadastre', subject: 'Demande de pièces complémentaires', channel: 'MAIN_PROPRE', externalRef: 'DC/2026/0451', dossierId, assigneeId: agent2Id, responseRequired: true }).expect(201);
    expect(a.body.number).toMatch(/^CA-\d{4}-\d{5}$/);
    expect(a.body).toMatchObject({ status: 'A_TRAITER', responseRequired: true, overdue: false, next: ['EN_COURS', 'REPONDU', 'CLASSE'] });
    expect(Math.round((new Date(a.body.responseDueAt).getTime() - new Date(a.body.date).getTime()) / day)).toBe(15);
    const mine = await as('agent2').get('/mail?mine=true&pageSize=100').expect(200);
    expect(mine.body.items.map((m: { id: string }) => m.id)).toContain(a.body.id);
    expect((await as('agent2').get('/me/notifications?pageSize=100').expect(200)).body.items.some((n: { type: string }) => n.type === 'MAIL.ASSIGNED')).toBe(true);

    // L'agent imputé prend en charge et numérise ; un passage hors circuit est refusé.
    await as('agent2').post(`/mail/${a.body.id}/status`).send({ status: 'EN_COURS' }).expect(201);
    expect((await as('agent2').post(`/mail/${a.body.id}/status`).send({ status: 'ENVOYE' }).expect(409)).body.error).toBe('INVALID_MAIL_TRANSITION');
    const scan = await as('agent2').post(`/mail/${a.body.id}/attachments`).field('kind', 'SCAN').attach('file', Buffer.from('%PDF-1.4 courrier numérisé'), 'courrier.pdf').expect(201);
    const att = scan.body.attachments[0];
    expect(att).toMatchObject({ kind: 'SCAN', fileName: 'courrier.pdf' });
    expect(att.sha256).toMatch(/^[0-9a-f]{64}$/);
    const dl = await as('agent2').get(`/mail/${a.body.id}/attachments/${att.id}/download`).expect(200);
    expect(dl.headers['content-disposition']).toContain('courrier.pdf');

    // Périmètre : un agent d'une autre agence ne voit ni ce courrier ni un courrier confidentiel.
    await as('agent.yam').get(`/mail/${a.body.id}`).expect(404);
    const conf = await as('chef.topo').post('/mail').send({ direction: 'ARRIVEE', correspondent: 'Avocat', subject: 'Contentieux', confidential: true }).expect(201);
    await as('agent.yam').get(`/mail/${conf.body.id}`).expect(404);
    await as('chef.topo').get(`/mail/${conf.body.id}`).expect(200);

    // Rappels : réponse bientôt due, puis en retard (à l'agent imputé).
    await as('admin').post('/admin/mail/reminders').send({ at: at(14) }).expect(201);
    expect((await as('agent2').get(`/mail/${a.body.id}`).expect(200)).body.reminderCount).toBe(1);
    await as('admin').post('/admin/mail/reminders').send({ at: at(14.5) }).expect(201);
    await as('admin').post('/admin/mail/reminders').send({ at: at(16) }).expect(201);
    await as('admin').post('/admin/mail/reminders').send({ at: at(17) }).expect(201); // intervalle non écoulé
    expect((await as('agent2').get(`/mail/${a.body.id}`).expect(200)).body.reminderCount).toBe(2);
    expect((await as('agent2').get('/me/notifications?pageSize=100').expect(200)).body.items.some((n: { type: string }) => n.type === 'MAIL.RESPONSE_OVERDUE')).toBe(true);
    expect((await as('agent2').get('/mail/summary').expect(200)).body.mine).toBeGreaterThanOrEqual(1);

    // Départ en réponse, déposé au guichet avec décharge : l'arrivée passe à « Répondu ».
    expect((await as('chef.topo').post('/mail').send({ direction: 'ARRIVEE', correspondent: 'X', subject: 'Y', replyToId: a.body.id }).expect(400)).body.error).toBe('REPLY_ON_DEPARTURE_ONLY');
    const d = await as('chef.topo').post('/mail').send({ direction: 'DEPART', correspondent: 'M. le Directeur', correspondentOrg: 'Direction du Cadastre', subject: 'Transmission des pièces demandées', channel: 'DEPOT_GUICHET', dossierId, replyToId: a.body.id, proofRef: 'Décharge n° 45' }).expect(201);
    expect(d.body.number).toMatch(/^CD-\d{4}-\d{5}$/);
    expect(d.body).toMatchObject({ status: 'ENVOYE', replyTo: { id: a.body.id } });
    expect(d.body.proofAt).toBeTruthy();
    expect((await as('agent2').get(`/mail/${a.body.id}`).expect(200)).body).toMatchObject({ status: 'REPONDU', replies: [{ id: d.body.id }] });
    await as('chef.topo').post(`/mail/${d.body.id}/attachments`).field('kind', 'PREUVE').attach('file', Buffer.from('décharge'), 'decharge.jpg').expect(201);
    expect((await as('chef.topo').get(`/mail?dossierId=${dossierId}&direction=DEPART`).expect(200)).body.items.map((m: { id: string }) => m.id)).toContain(d.body.id);

    // Un courrier attendant réponse empêche la clôture ; classé, il ne bloque plus.
    const l4 = ctx.l4DossierId;
    const pending = await as('chef.topo').post('/mail').send({ direction: 'ARRIVEE', correspondent: 'Riverain', subject: 'Réclamation', dossierId: l4, responseRequired: true }).expect(201);
    expect((await as('chef.topo').get(`/dossiers/${l4}/state`).expect(200)).body.obligations.map((o: { code: string }) => o.code)).toContain('MAIL_AWAITING_REPLY');
    await as('chef.topo').post(`/mail/${pending.body.id}/status`).send({ status: 'CLASSE', comment: 'Réponse orale lors du bornage' }).expect(201);

    const types = (await as('chef.topo').get(`/dossiers/${dossierId}/timeline`).expect(200)).body.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual(expect.arrayContaining(['MAIL.REGISTERED', 'MAIL.STATUS_CHANGED', 'MAIL.ATTACHED', 'MAIL.REMINDED']));
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('CDC v2.2 EF-FO-11 / 12 / 13 — bornage contradictoire : convocations, prévenance, carence, reconvocation, contestation (E22) et clôture', async () => {
    const dossierId = ctx.dossierId;
    const day = 86_400_000;
    const p1 = (await as('chef.topo').post('/parties').send({ type: 'PERSONNE_PHYSIQUE', name: 'Kouamé', firstName: 'Aya', phone: '+225 07 01 02 03 04' }).expect(201)).body;
    const p2 = (await as('chef.topo').post('/parties').send({ type: 'PERSONNE_PHYSIQUE', name: 'Bamba', firstName: 'Moussa', phone: '+225 07 05 06 07 08' }).expect(201)).body;
    const dp1 = (await as('chef.topo').post(`/dossiers/${dossierId}/parties`).send({ partyId: p1.id, role: 'PROPRIETAIRE' }).expect(201)).body;
    const dp2 = (await as('chef.topo').post(`/dossiers/${dossierId}/parties`).send({ partyId: p2.id, role: 'RIVERAIN' }).expect(201)).body;

    // Séance 1 : délai de prévenance contrôlé (EF-FO-11), inscription au courrier départ.
    const scheduled = new Date(Date.now() + 10 * day).toISOString();
    const s1 = (await as('chef.topo').post(`/dossiers/${dossierId}/boundary-surveys`).send({ scheduledAt: scheduled, place: 'Parcelle Cocody', noticeDays: 8, dossierPartyIds: [dp1.id, dp2.id] }).expect(201)).body;
    expect(s1.number).toMatch(/^BN-\d{4}-\d{5}$/);
    expect(s1.round).toBe(1);
    expect(s1.invitees).toHaveLength(2);
    const [inv1, inv2] = s1.invitees as { id: string }[];

    // Convocation trop tardive (< 8 j) refusée sans dérogation.
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/invitees/${inv1.id}/convoke`).send({ channel: 'RECOMMANDE', convokedAt: new Date(Date.now() + 5 * day).toISOString(), proof: 'AR-01', registerMail: true }).expect(201);
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/invitees/${inv2.id}/convoke`).send({ channel: 'MAIN_PROPRE', convokedAt: new Date().toISOString(), proof: 'Décharge' }).expect(201);
    expect((await as('chef.topo').post(`/boundary-surveys/${s1.id}/convoke`).send({}).expect(409)).body.error).toBe('NOTICE_PERIOD_NOT_RESPECTED');
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/invitees/${inv1.id}/convoke`).send({ channel: 'RECOMMANDE', convokedAt: new Date().toISOString(), proof: 'AR-01' }).expect(201);
    const convoked = (await as('chef.topo').post(`/boundary-surveys/${s1.id}/convoke`).send({}).expect(201)).body;
    expect(convoked.status).toBe('CONVOQUE');
    expect(convoked.invitees[0].mailItem?.number).toMatch(/^CD-\d{4}-\d{5}$/);

    // Séance tenue avec 1 présent et 1 absent → PV de carence.
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/hold`).send({
      attendance: [
        { inviteeId: inv1.id, attendance: 'PRESENT', identityChecked: true },
        { inviteeId: inv2.id, attendance: 'ABSENT' },
      ],
      markers: [{ label: 'B1', kind: 'POSEE', lat: 5.36, lng: -3.98 }],
    }).expect(201);
    await as('chef.topo').put(`/boundary-surveys/${s1.id}/minutes`).send({ minutes: 'Procès-verbal de bornage contradictoire — séance 1 : riverain Bamba absent.' }).expect(200);
    // Seul un géomètre-expert (boundary.sign) peut signer le PV.
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/sign-surveyor`).expect(403);
    await as('dir.technique').post(`/boundary-surveys/${s1.id}/sign-surveyor`).expect(201);
    await as('chef.topo').post(`/boundary-surveys/${s1.id}/invitees/${inv1.id}/sign`).send({ decision: 'SIGNE', method: 'TABLETTE' }).expect(201);
    const carence = (await as('chef.topo').post(`/boundary-surveys/${s1.id}/outcome`).send({ note: 'Riverain absent' }).expect(201)).body;
    expect(carence.status).toBe('CARENCE');

    // Séance 2 (reconvocation) : contestation du riverain → litige E22 automatique.
    const s2 = (await as('chef.topo').post(`/boundary-surveys/${s1.id}/reconvene`).send({ scheduledAt: new Date(Date.now() + 20 * day).toISOString() }).expect(201)).body;
    expect(s2.round).toBe(2);
    expect(s2.previous.id).toBe(s1.id);
    await as('chef.topo').post(`/boundary-surveys/${s2.id}/convoke`).send({ channel: 'RECOMMANDE', convokedAt: new Date().toISOString() }).expect(201);
    const [r2i1, r2i2] = s2.invitees as { id: string }[];
    await as('chef.topo').post(`/boundary-surveys/${s2.id}/hold`).send({
      attendance: [
        { inviteeId: r2i1.id, attendance: 'PRESENT', identityChecked: true },
        { inviteeId: r2i2.id, attendance: 'PRESENT', identityChecked: true },
      ],
    }).expect(201);
    await as('chef.topo').put(`/boundary-surveys/${s2.id}/minutes`).send({ minutes: 'Procès-verbal séance 2 : contestation sur la limite nord.' }).expect(200);
    await as('chef.topo').post(`/boundary-surveys/${s2.id}/invitees/${r2i2.id}/sign`).send({ decision: 'CONTESTE', reason: 'Empiètement allégué sur la limite nord' }).expect(201);
    const contested = (await as('chef.topo').post(`/boundary-surveys/${s2.id}/outcome`).send({}).expect(201)).body;
    expect(contested.status).toBe('CONTESTE');
    expect(await stateOf(dossierId)).toBe('LITIGE');

    // Une séance ouverte bloque la clôture du dossier (EF-WF-07) ; close après PV signé, elle ne bloque plus.
    const l4 = ctx.l4DossierId;
    const p3 = (await as('chef.topo').post(`/dossiers/${l4}/parties`).send({ partyId: p1.id, role: 'PROPRIETAIRE' }).expect(201)).body;
    const sb = (await as('chef.topo').post(`/dossiers/${l4}/boundary-surveys`).send({ scheduledAt: new Date(Date.now() + 10 * day).toISOString(), dossierPartyIds: [p3.id] }).expect(201)).body;
    expect((await as('chef.topo').get(`/dossiers/${l4}/state`).expect(200)).body.obligations.map((o: { code: string }) => o.code)).toContain('OPEN_BOUNDARY');
    await as('chef.topo').post(`/boundary-surveys/${sb.id}/convoke`).send({ channel: 'MAIN_PROPRE', convokedAt: new Date().toISOString() }).expect(201);
    await as('chef.topo').post(`/boundary-surveys/${sb.id}/hold`).send({ attendance: [{ inviteeId: sb.invitees[0].id, attendance: 'PRESENT', identityChecked: true }] }).expect(201);
    await as('chef.topo').put(`/boundary-surveys/${sb.id}/minutes`).send({ minutes: 'Procès-verbal conforme sans opposition.' }).expect(200);
    await as('dir.technique').post(`/boundary-surveys/${sb.id}/sign-surveyor`).expect(201);
    await as('chef.topo').post(`/boundary-surveys/${sb.id}/invitees/${sb.invitees[0].id}/sign`).send({ decision: 'SIGNE', method: 'PAPIER' }).expect(201);
    expect((await as('chef.topo').post(`/boundary-surveys/${sb.id}/outcome`).send({}).expect(201)).body.status).toBe('PV_SIGNE');
    expect((await as('chef.topo').post(`/boundary-surveys/${sb.id}/close`).send({}).expect(201)).body.status).toBe('CLOS');
    expect((await as('chef.topo').get(`/dossiers/${l4}/state`).expect(200)).body.obligations.map((o: { code: string }) => o.code)).not.toContain('OPEN_BOUNDARY');
  });

  it('CDC v2.2 EF-WF-05 / EF-WF-07 — clôture, archivage par l’archiviste, réouverture en nouvelle instance', async () => {
    const id = ctx.l4DossierId;
    expect(await stateOf(id)).toBe('LIVRE');
    const ov = await as('chef.topo').get(`/dossiers/${id}/state`).expect(200);
    expect(ov.body.actions.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['CLOSE', 'ACCOMPANY', 'WARRANTY']));
    expect(ov.body.obligations).toEqual([]);

    const closed = await as('chef.topo').post(`/dossiers/${id}/state`).send({ action: 'CLOSE' }).expect(201);
    expect(closed.body).toMatchObject({ state: 'CLOS', status: 'TERMINE' });
    expect(closed.body.finalizedAt).toBeTruthy();
    expect((await as('chef.topo').post(`/dossiers/${id}/state`).send({ action: 'ARCHIVE' }).expect(403)).body.error).toBe('FORBIDDEN');
    const archived = await as('admin').post(`/dossiers/${id}/state`).send({ action: 'ARCHIVE' }).expect(201);
    expect(archived.body).toMatchObject({ state: 'ARCHIVE', status: 'TERMINE' });
    expect(archived.body.archivedAt).toBeTruthy();

    // Archivage probant : bordereau de versement BV-AAAA-NNNNN scellé et vérifiable cryptographiquement.
    const pkg = (await as('admin').get(`/dossiers/${id}/archive-package`).expect(200)).body;
    expect(pkg.number).toMatch(/^BV-\d{4}-\d{5}$/);
    expect(pkg.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    const ver = (await as('admin').post(`/dossiers/${id}/archive-package/verify`).expect(201)).body;
    expect(ver).toMatchObject({ ok: true, manifestValid: true, eventChainOk: true });
    expect(ver.filesChecked).toBe(ver.filesValid);

    // Le dossier archivé n'est pas modifié : la réouverture crée une nouvelle instance liée.
    const instance = await as('admin').post(`/dossiers/${id}/reopen`).send({ reason: 'Contestation des limites par un voisin' }).expect(201);
    expect(instance.body.id).not.toBe(id);
    expect(instance.body.reopenedFromId).toBe(id);
    expect(instance.body.reference).toMatch(/^ARC-[A-Z0-9]+-CDL-\d{4}-\d{5}$/);
    expect(instance.body.state).toBe('EN_TRAITEMENT');
    expect(instance.body.steps[0].status).toBe('ACTIVE');
    const orig = await as('admin').get(`/dossiers/${id}/state`).expect(200);
    expect(orig.body).toMatchObject({ state: 'ARCHIVE', canReopen: true, reopenCreatesInstance: true });
    expect(orig.body.reopenings.map((r: { id: string }) => r.id)).toEqual([instance.body.id]);
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });

  it('CDC v2.2 SEC-01 & ADM-CB-06 — MFA TOTP (enrôlement, défi, code de secours, désactivation) et jours fériés ivoiriens', async () => {
    // Calendrier des jours fériés ivoiriens (ADM-CB-06)
    const seeded = (await as('admin').post('/holidays/seed').send({ year: 2027 }).expect(201)).body;
    expect(seeded.items.length).toBeGreaterThanOrEqual(10);
    expect(seeded.items.map((h: { date: string }) => h.date)).toContain('2027-08-07');
    const custom = (await as('admin').post('/holidays').send({ date: '2027-03-10', name: 'Aïd el-Fitr (Korité)', category: 'RELIGIEUX' }).expect(201)).body;
    await as('admin').delete(`/holidays/${custom.id}`).expect(200);

    // Double authentification TOTP sur agent2 (SEC-01)
    const setup = (await as('agent2').post('/auth/mfa/setup').expect(201)).body as { secret: string; otpauthUrl: string; setupToken: string };
    expect(setup.otpauthUrl).toContain('otpauth://totp/');
    const enabled = (await as('agent2').post('/auth/mfa/enable').send({ setupToken: setup.setupToken, code: totpAt(setup.secret), currentPassword: PASSWORD }).expect(201)).body as { enabled: boolean; recoveryCodes: string[] };
    expect(enabled.enabled).toBe(true);
    expect(enabled.recoveryCodes).toHaveLength(8);

    // Connexion : défi MFA exigé, puis validation par TOTP et par code de secours.
    const challenge = (await http.post('/auth/login').send({ tenant: TENANT, email: `agent2@${DOMAIN}`, password: PASSWORD }).expect(200)).body;
    expect(challenge.mfaRequired).toBe(true);
    expect(challenge.mfaToken).toBeTruthy();
    await http.post('/auth/mfa/verify').send({ mfaToken: challenge.mfaToken, code: '000000' }).expect(401);
    const verified = (await http.post('/auth/mfa/verify').send({ mfaToken: challenge.mfaToken, code: totpAt(setup.secret) }).expect(200)).body;
    expect(verified.accessToken).toBeTruthy();

    const ch2 = (await http.post('/auth/login').send({ tenant: TENANT, email: `agent2@${DOMAIN}`, password: PASSWORD }).expect(200)).body;
    await http.post('/auth/mfa/verify').send({ mfaToken: ch2.mfaToken, code: enabled.recoveryCodes[0] }).expect(200);
    expect((await as('agent2').get('/auth/mfa').expect(200)).body.recoveryRemaining).toBe(7);

    // Désactivation propre pour ne pas impacter d'éventuelles exécutions suivantes.
    await as('agent2').post('/auth/mfa/disable').send({ currentPassword: PASSWORD, code: totpAt(setup.secret) }).expect(201);
    expect((await as('agent2').get('/auth/mfa').expect(200)).body.enabled).toBe(false);
    expect((await as('auditeur').get('/audit/verify').expect(200)).body.ok).toBe(true);
  });
});
