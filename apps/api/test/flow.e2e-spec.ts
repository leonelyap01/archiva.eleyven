/**
 * Recette de bout en bout (critères CA-01 → CA-10 du CDC), sur la base seedée.
 * Nécessite DATABASE_URL joignable + `npm run seed`. Ignoré si E2E_SKIP=1.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { requestContextMiddleware } from '../src/common/context/request-context';
import { AllExceptionsFilter } from '../src/common/errors/http-exception.filter';

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026';
const DOMAIN = (process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local').split('@')[1];
const skip = process.env.E2E_SKIP === '1' || !process.env.DATABASE_URL || process.env.DATABASE_URL === 'postgresql://invalid';

(skip ? describe.skip : describe)('Parcours de vie du dossier (CDC §7)', () => {
  let app: INestApplication;
  let http: request.Agent;
  const tokens: Record<string, string> = {};
  const ctx: Record<string, string> = {};

  const login = async (user: string) => {
    const res = await http.post('/auth/login').send({ email: `${user}@${DOMAIN}`, password: PASSWORD }).expect(200);
    tokens[user] = res.body.accessToken;
    return res.body;
  };
  const as = (user: string) => ({
    get: (url: string) => http.get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) => http.post(url).set('Authorization', `Bearer ${tokens[user]}`),
    patch: (url: string) => http.patch(url).set('Authorization', `Bearer ${tokens[user]}`),
    put: (url: string) => http.put(url).set('Authorization', `Bearer ${tokens[user]}`),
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
    await http.post('/auth/login').send({ email: `admin@${DOMAIN}`, password: 'mauvais' }).expect(401);
    const me = await login('chef.topo');
    expect(me.user.roles).toContain('MANAGER');
    await login('agent1');
    await login('agent2');
    await login('controle');
    await login('expert');
    await login('agent.yde');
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
    const service = services.body.find((s: { code: string }) => s.code === 'LEVE_TOPO');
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
        title: 'E2E — Levé topographique parcelle test',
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

  it('CA-04 / RM-010 : périmètre — un agent d’une autre succursale ne voit pas le dossier, le N+1 le supervise', async () => {
    await as('agent.yde').get(`/dossiers/${ctx.dossierId}`).expect(404);
    const list = await as('agent.yde').get('/dossiers').expect(200);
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
    expect(prefs.body).toHaveLength(7);
    const updated = await as('agent1').put('/me/notification-preferences').send([{ category: 'ESCALADE', internal: true, email: false }]).expect(200);
    expect(updated.body.find((p: { category: string }) => p.category === 'ESCALADE').email).toBe(false);
  });

  it('L3 / CA-09 : le job de surveillance crée des escalades tracées et notifie la hiérarchie', async () => {
    const run = await as('admin').post('/admin/monitoring/run').expect(201);
    expect(run.body.scanned).toBeGreaterThan(0);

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
});
