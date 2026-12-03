/* eslint-disable no-console */
/**
 * Seed ARCHIVA — référentiels, rôles/permissions, organisation de démonstration et jeu de
 * dossiers représentatif (siège, agences, client direct, recommandation, partenaire, apporteur).
 * Idempotent : ré-exécutable sans doublon (upserts par code / email ; dossiers créés une seule fois).
 */
import { AssignmentStatus, OriginCode, Prisma, PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { bootstrapReferenceData } from '../src/modules/platform/tenant-bootstrap';
import path from 'node:path';
import { seedHistory, seedHistoryDocuments } from './seed-history';
import { STATE_BACKFILL_SQL } from './state-backfill';

const prisma = new PrismaClient();
const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local';
const DOMAIN = ADMIN_EMAIL.split('@')[1] ?? 'sigtaf.local';
const H = 3_600_000;
const D = 24 * H;

async function main() {
  const ref = await bootstrapReferenceData(prisma, { city: 'Abidjan', log: (m) => console.log(`→ ${m}`) });
  const roleIds = ref.roleIds;

  console.log('→ Agences & organisation');
  const branch = async (code: string, name: string, city: string, isHeadOffice = false) =>
    prisma.branch.upsert({ where: { code }, create: { code, name, city, isHeadOffice }, update: { name, city, isHeadOffice } });
  const SG = await branch('SG', 'Siège — Abidjan Cocody', 'Abidjan', true);
  const YAM = await branch('YAM', 'Agence de Yamoussoukro', 'Yamoussoukro');
  const BKE = await branch('BKE', 'Agence de Bouaké', 'Bouaké');

  const unit = async (code: string, name: string, type: Prisma.OrgUnitCreateInput['type'], parentId: string | null, branchId: string) =>
    prisma.orgUnit.upsert({ where: { code }, create: { code, name, type, parentId, branchId }, update: { name, type, parentId, branchId } });
  const uDG = await unit('DG', 'Direction Générale', 'SIEGE', null, SG.id);
  const uDT = await unit('DT', 'Direction Technique', 'DIRECTION', uDG.id, SG.id);
  const uTOPO = await unit('SRV-TOPO', 'Service Topographie', 'SERVICE', uDT.id, SG.id);
  const uFONC = await unit('SRV-FONC', 'Service Foncier', 'SERVICE', uDT.id, SG.id);
  const uDC = await unit('DC', 'Direction Commerciale', 'DIRECTION', uDG.id, SG.id);
  const uDAF = await unit('DAF', 'Direction Administrative et Financière', 'DIRECTION', uDG.id, SG.id);
  const uYAM = await unit('SUC-YAM', 'Agence Yamoussoukro', 'SUCCURSALE', uDG.id, YAM.id);
  const uBKE = await unit('SUC-BKE', 'Agence Bouaké', 'SUCCURSALE', uDG.id, BKE.id);

  console.log('→ Utilisateurs');
  const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  type U = { email: string; firstName: string; lastName: string; jobTitle: string; level: Prisma.UserCreateInput['hierarchyLevel']; unit: string; branch: string; manager?: string; roles: string[]; hourlyCost?: number };
  const USERS: U[] = [
    { email: ADMIN_EMAIL, firstName: 'Admin', lastName: 'ARCHIVA', jobTitle: 'Administrateur fonctionnel', level: 'DG', unit: uDG.id, branch: SG.id, roles: ['ADMIN'] },
    { email: `pdg@${DOMAIN}`, firstName: 'Jean-Baptiste', lastName: 'Kouassi', jobTitle: 'Président-Directeur Général', level: 'PDG', unit: uDG.id, branch: SG.id, roles: ['DIRECTION'] },
    { email: `dg@${DOMAIN}`, firstName: 'Aminata', lastName: 'Koné', jobTitle: 'Directrice Générale', level: 'DG', unit: uDG.id, branch: SG.id, manager: `pdg@${DOMAIN}`, roles: ['DIRECTION'] },
    { email: `dir.technique@${DOMAIN}`, firstName: 'Serge', lastName: 'N’Guessan', jobTitle: 'Directeur Technique, Géomètre-Expert', level: 'DIRECTION', unit: uDT.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'GEOMETRE_EXPERT'], hourlyCost: 25000 },
    { email: `expert@${DOMAIN}`, firstName: 'Mariam', lastName: 'Ouattara', jobTitle: 'Géomètre-Expert', level: 'N2', unit: uDT.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['GEOMETRE_EXPERT'], hourlyCost: 20000 },
    { email: `controle@${DOMAIN}`, firstName: 'Ibrahim', lastName: 'Bamba', jobTitle: 'Contrôleur qualité', level: 'N1', unit: uDT.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['CONTROLEUR'], hourlyCost: 12000 },
    { email: `chef.topo@${DOMAIN}`, firstName: 'Adjoua', lastName: 'Kouamé', jobTitle: 'Chef du service Topographie', level: 'N1', unit: uTOPO.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['MANAGER'], hourlyCost: 15000 },
    { email: `chef.foncier@${DOMAIN}`, firstName: 'Didier', lastName: 'Aka', jobTitle: 'Chef du service Foncier', level: 'N1', unit: uFONC.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['MANAGER'], hourlyCost: 15000 },
    { email: `agent1@${DOMAIN}`, firstName: 'Franck', lastName: 'Tanoh', jobTitle: 'Technicien topographe', level: 'EMPLOYE', unit: uTOPO.id, branch: SG.id, manager: `chef.topo@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `agent2@${DOMAIN}`, firstName: 'Awa', lastName: 'Traoré', jobTitle: 'Technicienne topographe', level: 'EMPLOYE', unit: uTOPO.id, branch: SG.id, manager: `chef.topo@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `agent3@${DOMAIN}`, firstName: 'Jean-Paul', lastName: 'Gnahoré', jobTitle: 'Chargé des formalités foncières', level: 'EMPLOYE', unit: uFONC.id, branch: SG.id, manager: `chef.foncier@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `commercial@${DOMAIN}`, firstName: 'Fatou', lastName: 'Diabaté', jobTitle: 'Chargée de clientèle', level: 'EMPLOYE', unit: uDC.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['COMMERCIAL'], hourlyCost: 9000 },
    { email: `resp.yam@${DOMAIN}`, firstName: 'Emmanuel', lastName: 'Konan', jobTitle: 'Responsable de l’agence de Yamoussoukro', level: 'DIRECTION', unit: uYAM.id, branch: YAM.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'MANAGER'], hourlyCost: 15000 },
    { email: `agent.yam@${DOMAIN}`, firstName: 'Christelle', lastName: 'Brou', jobTitle: 'Technicienne, Yamoussoukro', level: 'EMPLOYE', unit: uYAM.id, branch: YAM.id, manager: `resp.yam@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `resp.bke@${DOMAIN}`, firstName: 'Moussa', lastName: 'Coulibaly', jobTitle: 'Responsable de l’agence de Bouaké', level: 'DIRECTION', unit: uBKE.id, branch: BKE.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'MANAGER'], hourlyCost: 15000 },
    { email: `auditeur@${DOMAIN}`, firstName: 'Nathalie', lastName: 'Assi', jobTitle: 'Auditrice interne', level: 'N2', unit: uDG.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['AUDITEUR'] },
    { email: `compta@${DOMAIN}`, firstName: 'Rita', lastName: 'Yapo', jobTitle: 'Comptable', level: 'N1', unit: uDAF.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['COMPTABLE'], hourlyCost: 10000 },
  ];
  const ids: Record<string, string> = {};
  for (const u of USERS) {
    const row = await prisma.user.upsert({
      where: { email: u.email },
      create: { email: u.email, passwordHash, firstName: u.firstName, lastName: u.lastName, jobTitle: u.jobTitle, hierarchyLevel: u.level, orgUnitId: u.unit, branchId: u.branch, hourlyCost: u.hourlyCost, mustChangePassword: false },
      update: { firstName: u.firstName, lastName: u.lastName, jobTitle: u.jobTitle, hierarchyLevel: u.level, orgUnitId: u.unit, branchId: u.branch, hourlyCost: u.hourlyCost, deactivatedAt: null },
    });
    ids[u.email] = row.id;
    await prisma.userRole.deleteMany({ where: { userId: row.id } });
    await prisma.userRole.createMany({ data: u.roles.map((code) => ({ userId: row.id, roleId: roleIds[code] })) });
  }
  for (const u of USERS) if (u.manager) await prisma.user.update({ where: { id: ids[u.email] }, data: { managerId: ids[u.manager] } });
  const managers: [string, string][] = [[uDG.id, `dg@${DOMAIN}`], [uDT.id, `dir.technique@${DOMAIN}`], [uTOPO.id, `chef.topo@${DOMAIN}`], [uFONC.id, `chef.foncier@${DOMAIN}`], [uDC.id, `commercial@${DOMAIN}`], [uDAF.id, `compta@${DOMAIN}`], [uYAM.id, `resp.yam@${DOMAIN}`], [uBKE.id, `resp.bke@${DOMAIN}`]];
  for (const [unitId, email] of managers) await prisma.orgUnit.update({ where: { id: unitId }, data: { managerId: ids[email] } });

  const wfStandard = { id: ref.workflows.standard };
  const wfSimple = { id: ref.workflows.simple };
  const sMORCEL = ref.services.MORCELLEMENT;
  const sFUSION = ref.services.FUSION;
  const sIMMAT = ref.services.IMMATRICULATION;
  const sCOPRO = ref.services.COPROPRIETE;
  const sCERT = ref.services.CERT_LOCALISATION;

  console.log('→ Clients, partenaires, apporteurs');
  const client = (code: string, data: Omit<Prisma.ClientCreateInput, 'code'>) => prisma.client.upsert({ where: { code }, create: { code, ...data }, update: data });
  const c1 = await client('CL-000001', { type: 'PERSONNE_PHYSIQUE', name: 'Kouakou', firstName: 'Joseph', phone: '+225 07 00 00 00 01', city: 'Abidjan' });
  const c2 = await client('CL-000002', { type: 'PERSONNE_MORALE', name: 'SCI Les Palmiers', taxNumber: '1234567 A', phone: '+225 27 22 00 00 02', city: 'Abidjan' });
  const c3 = await client('CL-000003', { type: 'PERSONNE_PHYSIQUE', name: 'Yao', firstName: 'Rosalie', phone: '+225 05 00 00 00 03', city: 'Yamoussoukro' });
  const c4 = await client('CL-000004', { type: 'ADMINISTRATION', name: 'Mairie de Bouaké', city: 'Bouaké' });
  const c5 = await client('CL-000005', { type: 'PERSONNE_MORALE', name: 'Coopérative agricole de Tiassalé', city: 'Tiassalé' });
  const c6 = await client('CL-000006', { type: 'PERSONNE_PHYSIQUE', name: 'Kacou', firstName: 'Martin', phone: '+225 01 00 00 00 06', city: 'Abidjan' });
  const partner = await prisma.partner.upsert({ where: { code: 'PA-000001' }, create: { code: 'PA-000001', name: 'Coopérative foncière des Lagunes', conventionRef: 'CONV-2025-07', contactName: 'M. Assoumou' }, update: {} });
  const referrer = await prisma.referrer.upsert({ where: { code: 'AP-000001' }, create: { code: 'AP-000001', name: 'Étude notariale Koffi & Associés', remunerationRules: '3 % du montant HT facturé, payable à l’encaissement' }, update: {} });

  const seedLandObjects = async () => {
    if ((await prisma.landObject.count()) > 0) return;
    console.log('→ Objets fonciers de démonstration');
    const adminId = (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } })).id;
    const square = (lng: number, lat: number, m = 100) => {
      const dLat = m / 111_000;
      const dLng = m / (111_000 * Math.cos((lat * Math.PI) / 180));
      return { type: 'Polygon', coordinates: [[[lng, lat], [lng + dLng, lat], [lng + dLng, lat + dLat], [lng, lat + dLat], [lng, lat]]] };
    };
    const DEMO: [string, string, string, string, object][] = [
      ['SIG-SG-2026-00001', 'TF 12345 de Bingerville', 'Parcelle Angré', 'Angré', square(-3.9876, 5.3955, 29.2)],
      ['SIG-SG-2026-00002', 'TF 22871 de Bingerville — lot A', 'Lot A Riviera Palmeraie', 'Riviera Palmeraie', square(-3.9602, 5.3702, 64.8)],
      ['SIG-YAM-2026-00001', 'TF 5510 de Yamoussoukro', 'Terrain Morofé', 'Morofé', square(-5.2771, 6.8201, 75)],
    ];
    for (const [ref, reference, name, locality, geometry] of DEMO) {
      const dossier = await prisma.dossier.findUnique({ where: { reference: ref } });
      if (!dossier) continue;
      const json = JSON.stringify(geometry);
      const [m] = await prisma.$queryRaw<{ area: number; perimeter: number; lat: number; lng: number; geojson: unknown }[]>`SELECT ST_Area(g::geography)::float8 AS area, ST_Perimeter(g::geography)::float8 AS perimeter, ST_Y(ST_Centroid(g))::float8 AS lat, ST_X(ST_Centroid(g))::float8 AS lng, ST_AsGeoJSON(g, 7)::json AS geojson FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) AS g) t`;
      const obj = await prisma.landObject.create({ data: { reference, type: 'PARCELLE', name, locality, region: dossier.region, department: dossier.department, district: dossier.district, declaredAreaSqm: dossier.areaSqm, computedAreaSqm: Math.round(m.area * 100) / 100, perimeterM: Math.round(m.perimeter * 100) / 100, centroidLat: m.lat, centroidLng: m.lng, currentVersion: 1, createdById: adminId } });
      const v = await prisma.landGeometryVersion.create({ data: { landObjectId: obj.id, version: 1, geojson: m.geojson as never, geometryType: 'Polygon', areaSqm: Math.round(m.area * 100) / 100, perimeterM: Math.round(m.perimeter * 100) / 100, source: 'Levé GNSS (démonstration)', createdById: adminId } });
      await prisma.$executeRaw`UPDATE land_geometry_versions SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) WHERE id = ${v.id}::uuid`;
      await prisma.$executeRaw`UPDATE land_objects SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) WHERE id = ${obj.id}::uuid`;
      await prisma.dossierLandObject.create({ data: { dossierId: dossier.id, landObjectId: obj.id, role: 'PRINCIPAL', linkedById: adminId } });
      await prisma.dossier.update({ where: { id: dossier.id }, data: { latitude: m.lat, longitude: m.lng } });
      console.log(`   ${reference} → ${ref} (${Math.round(m.area)} m²)`);
    }
  };

  const historyContext = {
    domain: DOMAIN,
    ids,
    branches: { SG: SG.id, YAM: YAM.id, BKE: BKE.id },
    units: { TOPO: uTOPO.id, FONC: uFONC.id, DC: uDC.id, YAM: uYAM.id, BKE: uBKE.id },
    clients: [c1.id, c2.id, c3.id, c4.id, c5.id, c6.id],
    partnerId: partner.id,
    referrerId: referrer.id,
  };
  // Fichiers GED du cabinet de démonstration : STORAGE_DIR/<code cabinet>/…
  const storageRoot = path.resolve(process.cwd(), process.env.STORAGE_DIR ?? '../../storage', process.env.DEMO_TENANT_SLUG ?? 'demo');
  const history = async () => {
    await seedHistory(prisma, historyContext);
    await seedHistoryDocuments(prisma, { ...historyContext, storageRoot });
  };

  if ((await prisma.dossier.count()) > 0) {
    console.log('→ Dossiers de démonstration déjà présents, aucun ajout.');
    await seedLandObjects();
    await history();
    return;
  }
  console.log('→ Dossiers de démonstration');
  const admin = ids[ADMIN_EMAIL];
  const now = Date.now();
  const stdSteps = await prisma.workflowStepTemplate.findMany({ where: { templateId: wfStandard.id }, orderBy: { position: 'asc' } });
  const simpleSteps = await prisma.workflowStepTemplate.findMany({ where: { templateId: wfSimple.id }, orderBy: { position: 'asc' } });

  interface Demo {
    branch: { id: string; code: string };
    unit: string;
    client: string;
    service: { id: string; defaultSlaDays: number | null };
    steps: typeof stdSteps;
    title: string;
    owner: string;
    origin: Prisma.DossierOriginUncheckedCreateWithoutDossierInput;
    createdDaysAgo: number;
    priority?: Prisma.DossierCreateInput['priority'];
    urgent?: boolean;
    land?: Partial<Pick<Prisma.DossierCreateInput, 'landReference' | 'region' | 'department' | 'district' | 'locality' | 'latitude' | 'longitude' | 'areaSqm'>>;
    /** Étape active (1-based) ; 0 = en qualification ; -1 = terminé ; -2 = annulé. */
    activeStep: number;
    executant?: string;
    executantStatus?: AssignmentStatus;
    checker?: { email: string; role: 'CONTROLEUR' | 'VALIDEUR' };
    lastActivityDaysAgo?: number;
    dueDaysFromNow?: number;
    checklistChecked?: boolean;
  }

  const demos: Demo[] = [
    { branch: SG, unit: uTOPO.id, client: c1.id, service: sCOPRO, steps: stdSteps, title: 'Copropriété immeuble Kouakou — Cocody Angré', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.CLIENT, channel: 'Visite au cabinet' }, createdDaysAgo: 1, activeStep: 0, land: { landReference: 'TF 12345 de Bingerville', region: 'District autonome d’Abidjan', department: 'Abidjan', district: 'Cocody', locality: 'Angré', latitude: 5.3955, longitude: -3.9876, areaSqm: 850 } },
    { branch: SG, unit: uTOPO.id, client: c2.id, service: sMORCEL, steps: stdSteps, title: 'Morcellement SCI Les Palmiers — lot A', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.SIEGE, originOrgUnitId: uDC.id, initiatorUserId: ids[`commercial@${DOMAIN}`], channel: 'Prospection commerciale' }, createdDaysAgo: 12, activeStep: 2, executant: `agent1@${DOMAIN}`, executantStatus: 'EN_COURS', lastActivityDaysAgo: 4, priority: 'HAUTE', land: { landReference: 'TF 22871 de Bingerville', region: 'District autonome d’Abidjan', department: 'Abidjan', district: 'Cocody', locality: 'Riviera Palmeraie', areaSqm: 4200 } },
    { branch: YAM, unit: uYAM.id, client: c3.id, service: sFUSION, steps: stdSteps, title: 'Fusion de parcelles Mme Yao — Morofé', owner: `resp.yam@${DOMAIN}`, origin: { code: OriginCode.SUCCURSALE, originBranchId: YAM.id, initiatorUserId: ids[`resp.yam@${DOMAIN}`] }, createdDaysAgo: 9, activeStep: 2, executant: `agent.yam@${DOMAIN}`, executantStatus: 'BLOQUE', lastActivityDaysAgo: 3, land: { landReference: 'TF 5510 de Yamoussoukro', region: 'District autonome de Yamoussoukro', department: 'Yamoussoukro', district: 'Yamoussoukro', locality: 'Morofé' } },
    { branch: SG, unit: uTOPO.id, client: c5.id, service: sMORCEL, steps: stdSteps, title: 'Morcellement coopérative de Tiassalé — phase 1', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.PARTENAIRE, partnerId: partner.id, partnerReference: 'CONV-2025-07/D3' }, createdDaysAgo: 40, activeStep: 3, executant: `agent2@${DOMAIN}`, executantStatus: 'A_CONTROLER', checker: { email: `controle@${DOMAIN}`, role: 'CONTROLEUR' }, lastActivityDaysAgo: 2, dueDaysFromNow: -1, priority: 'CRITIQUE', urgent: true, land: { region: 'Agnéby-Tiassa', department: 'Tiassalé', district: 'Tiassalé', locality: 'Tiassalé', areaSqm: 62000 } },
    { branch: SG, unit: uFONC.id, client: c6.id, service: sCERT, steps: simpleSteps, title: 'Certificat de localisation — terrain Kacou, Yopougon', owner: `chef.foncier@${DOMAIN}`, origin: { code: OriginCode.APPORTEUR, referrerId: referrer.id, referrerReference: 'NG-2026-114' }, createdDaysAgo: 6, activeStep: 1, executant: `agent3@${DOMAIN}`, executantStatus: 'EN_VALIDATION', checker: { email: `expert@${DOMAIN}`, role: 'VALIDEUR' }, lastActivityDaysAgo: 1, land: { region: 'District autonome d’Abidjan', department: 'Abidjan', district: 'Yopougon', locality: 'Niangon', areaSqm: 1200 } },
    { branch: SG, unit: uTOPO.id, client: c1.id, service: sCERT, steps: simpleSteps, title: 'Certificat de localisation — verger Kouakou, Songon', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.RECOMMANDATION, recommendedByName: 'M. Aké Kouadio (ancien client)', relationship: 'Voisin' }, createdDaysAgo: 30, activeStep: -1, executant: `agent1@${DOMAIN}`, land: { region: 'District autonome d’Abidjan', department: 'Abidjan', district: 'Songon', locality: 'Songon-Agban', areaSqm: 3000 } },
    { branch: SG, unit: uFONC.id, client: c2.id, service: sMORCEL, steps: stdSteps, title: 'Morcellement SCI Les Palmiers — lot B', owner: `chef.foncier@${DOMAIN}`, origin: { code: OriginCode.INTERNE, originOrgUnitId: uDT.id, initiatorUserId: ids[`dir.technique@${DOMAIN}`], notes: 'Suite du lot A' }, createdDaysAgo: 3, activeStep: 1, executant: `agent3@${DOMAIN}`, executantStatus: 'RECU', lastActivityDaysAgo: 0, land: { landReference: 'TF 22871 de Bingerville', district: 'Cocody', locality: 'Riviera Palmeraie' } },
    { branch: BKE, unit: uBKE.id, client: c4.id, service: sIMMAT, steps: stdSteps, title: 'Immatriculation domaine communal — Bouaké', owner: `resp.bke@${DOMAIN}`, origin: { code: OriginCode.CLIENT, channel: 'Courrier officiel' }, createdDaysAgo: 20, activeStep: -2, land: { region: 'Gbêkê', department: 'Bouaké', district: 'Bouaké', locality: 'Air France 1' } },
  ];

  for (const d of demos) {
    const created = new Date(now - d.createdDaysAgo * D);
    const year = created.getUTCFullYear();
    const seq = await prisma.dossierSequence.upsert({ where: { branchId_year: { branchId: d.branch.id, year } }, create: { branchId: d.branch.id, year, lastValue: 1 }, update: { lastValue: { increment: 1 } } });
    const reference = `SIG-${d.branch.code}-${year}-${String(seq.lastValue).padStart(5, '0')}`;
    const checklist = await prisma.serviceChecklistItem.findMany({ where: { serviceTypeId: d.service.id }, orderBy: { position: 'asc' } });
    const qualified = d.activeStep !== 0;
    const status = d.activeStep === 0 ? 'EN_QUALIFICATION' : d.activeStep === -1 ? 'TERMINE' : d.activeStep === -2 ? 'ANNULE' : 'EN_COURS';
    const lastActivity = new Date(now - (d.lastActivityDaysAgo ?? 0) * D);

    const dossier = await prisma.dossier.create({
      data: {
        reference,
        title: d.title,
        status,
        priority: d.priority ?? 'NORMALE',
        urgent: d.urgent ?? false,
        clientId: d.client,
        serviceTypeId: d.service.id,
        branchId: d.branch.id,
        orgUnitId: d.unit,
        ownerId: ids[d.owner],
        createdById: admin,
        ...d.land,
        dueAt: d.dueDaysFromNow !== undefined ? new Date(now + d.dueDaysFromNow * D) : new Date(created.getTime() + (d.service.defaultSlaDays ?? 30) * D),
        createdAt: created,
        lastActivityAt: lastActivity,
        qualifiedAt: qualified ? new Date(created.getTime() + 2 * H) : null,
        qualifiedById: qualified ? ids[d.owner] : null,
        closedAt: status === 'TERMINE' ? new Date(now - 2 * D) : null,
        cancelledAt: status === 'ANNULE' ? new Date(now - 5 * D) : null,
        cancelReason: status === 'ANNULE' ? 'Demande retirée par la commune (délibération reportée)' : null,
        origin: { create: { ...d.origin, occurredAt: created } },
        checklist: { create: checklist.map((c) => ({ label: c.label, mandatory: c.mandatory, position: c.position, checked: qualified || (d.checklistChecked ?? false), checkedById: qualified ? ids[d.owner] : null, checkedAt: qualified ? created : null })) },
        steps: {
          create: d.steps.map((s) => {
            const stepStatus = status === 'ANNULE' ? 'ANNULEE' : status === 'TERMINE' || s.position < d.activeStep ? 'TERMINEE' : s.position === d.activeStep ? 'ACTIVE' : 'A_VENIR';
            const activatedAt = stepStatus === 'A_VENIR' ? null : new Date(created.getTime() + (2 + (s.position - 1) * 24) * H);
            return {
              templateStepId: s.id,
              position: s.position,
              code: s.code,
              name: s.name,
              slaHours: s.slaHours,
              requiresControl: s.requiresControl,
              requiresValidation: s.requiresValidation,
              segregationOfDuties: s.segregationOfDuties,
              status: stepStatus,
              responsibleId: stepStatus === 'A_VENIR' ? null : ids[d.owner],
              activatedAt,
              dueAt: activatedAt ? new Date((d.dueDaysFromNow !== undefined && stepStatus === 'ACTIVE' ? now + d.dueDaysFromNow * D : activatedAt.getTime() + (s.slaHours ?? 72) * H)) : null,
              completedAt: stepStatus === 'TERMINEE' ? new Date(activatedAt!.getTime() + 20 * H) : null,
            };
          }),
        },
      },
      include: { steps: true },
    });

    await prisma.event.create({
      data: { eventType: 'DOSSIER.CREATED', entityType: 'DOSSIER', entityId: dossier.id, dossierId: dossier.id, actorId: admin, newState: { reference, title: d.title, origin: d.origin as object, seed: true } },
    });

    if (d.executant && d.activeStep > 0) {
      const step = dossier.steps.find((s) => s.position === d.activeStep)!;
      const st = d.executantStatus ?? 'OUVERT';
      const t0 = step.activatedAt!.getTime();
      const stamps = {
        receivedAt: st === 'OUVERT' ? null : new Date(t0 + H),
        acknowledgedAt: st === 'OUVERT' ? null : new Date(t0 + H),
        startedAt: ['OUVERT', 'RECU'].includes(st) ? null : new Date(t0 + 2 * H),
        submittedAt: ['A_CONTROLER', 'EN_VALIDATION'].includes(st) ? new Date(lastActivity.getTime() - 6 * H) : null,
        controlledAt: st === 'EN_VALIDATION' && step.requiresControl ? new Date(lastActivity.getTime() - 3 * H) : null,
      };
      const a = await prisma.assignment.create({
        data: {
          dossierId: dossier.id,
          stepId: step.id,
          userId: ids[d.executant],
          role: 'EXECUTANT',
          status: st,
          assignedById: ids[d.owner],
          dueAt: step.dueAt,
          createdAt: step.activatedAt!,
          lastActivityAt: lastActivity,
          statusReason: st === 'BLOQUE' ? 'Accès au terrain refusé par le voisin ; médiation en cours' : null,
          ...stamps,
          statusHistory: { create: [{ toStatus: 'OUVERT', actorId: ids[d.owner], occurredAt: step.activatedAt! }, ...(st !== 'OUVERT' ? [{ fromStatus: 'OUVERT' as const, toStatus: st, actorId: ids[d.executant], occurredAt: lastActivity, reason: st === 'BLOQUE' ? 'Accès au terrain refusé par le voisin' : null }] : [])] },
        },
      });
      await prisma.event.create({ data: { eventType: 'ASSIGNMENT.CREATED', entityType: 'ASSIGNMENT', entityId: a.id, dossierId: dossier.id, actorId: ids[d.owner], newState: { userId: ids[d.executant], role: 'EXECUTANT', stepName: step.name, status: 'OUVERT' } } });
      if (st !== 'OUVERT') {
        await prisma.event.create({ data: { eventType: 'ASSIGNMENT.STATUS_CHANGED', entityType: 'ASSIGNMENT', entityId: a.id, dossierId: dossier.id, actorId: ids[d.executant], oldState: { status: 'OUVERT' }, newState: { status: st, stepName: step.name }, reason: a.statusReason } });
      }
      if (d.checker) {
        await prisma.assignment.create({
          data: { dossierId: dossier.id, stepId: step.id, userId: ids[d.checker.email], role: d.checker.role, status: 'RECU', assignedById: ids[d.owner], dueAt: step.dueAt, receivedAt: lastActivity, acknowledgedAt: lastActivity, lastActivityAt: lastActivity, statusHistory: { create: [{ toStatus: 'OUVERT', actorId: ids[d.owner] }, { fromStatus: 'OUVERT', toStatus: 'RECU', actorId: ids[d.checker.email] }] } },
        });
      }
    }
    if (d.activeStep === -1 && d.executant) {
      for (const step of dossier.steps) {
        await prisma.assignment.create({
          data: { dossierId: dossier.id, stepId: step.id, userId: ids[d.executant], role: 'EXECUTANT', status: 'TERMINE', active: false, assignedById: ids[d.owner], createdAt: step.activatedAt!, receivedAt: step.activatedAt!, acknowledgedAt: step.activatedAt!, startedAt: step.activatedAt!, submittedAt: step.completedAt!, completedAt: step.completedAt!, endedAt: step.completedAt!, lastActivityAt: step.completedAt!, statusHistory: { create: [{ toStatus: 'OUVERT', actorId: ids[d.owner], occurredAt: step.activatedAt! }, { fromStatus: 'OUVERT', toStatus: 'TERMINE', actorId: ids[d.executant], occurredAt: step.completedAt! }] } },
        });
      }
    }
    console.log(`   ${reference} — ${d.title} [${status}]`);
  }
  await seedLandObjects();
  await history();
  // États du CDC v2.2 (E01–E25) : les dossiers de démonstration sont créés directement en base,
  // leur état est calculé comme lors de la reprise des dossiers existants. Les références SIG-…
  // illustrent des dossiers antérieurs à la numérotation ARC ; les nouveaux dossiers sont numérotés ARC-….
  for (const sql of STATE_BACKFILL_SQL) await prisma.$executeRawUnsafe(sql);
}

main()
  .then(async () => {
    await prisma.$disconnect();
    console.log(`✔ Seed terminé. Connexion : ${ADMIN_EMAIL} / ${PASSWORD} (même mot de passe pour tous les comptes de démonstration).`);
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
