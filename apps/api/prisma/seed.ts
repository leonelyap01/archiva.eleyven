/* eslint-disable no-console */
/**
 * Seed SIGTAF — référentiels, rôles/permissions, organisation de démonstration et jeu de
 * dossiers représentatif (siège, succursales, client direct, recommandation, partenaire, apporteur).
 * Idempotent : ré-exécutable sans doublon (upserts par code / email ; dossiers créés une seule fois).
 */
import { AssignmentStatus, OriginCode, Prisma, PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';

const prisma = new PrismaClient();
const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? 'ChangeMoi!2026';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@sigtaf.local';
const DOMAIN = ADMIN_EMAIL.split('@')[1] ?? 'sigtaf.local';
const H = 3_600_000;
const D = 24 * H;

// --- Permissions (codes stables, référencés par @RequirePermission) ---------
const PERMISSIONS: [string, string, string][] = [
  ['user.read', 'M01', 'Consulter les utilisateurs'],
  ['user.manage', 'M01', 'Créer, modifier, désactiver les utilisateurs'],
  ['role.manage', 'M01', 'Gérer les rôles et permissions'],
  ['org.manage', 'M01', 'Gérer succursales et organisation'],
  ['referential.read', 'M01', 'Consulter clients, partenaires, prestations'],
  ['referential.manage', 'M01', 'Gérer clients, partenaires, prestations, workflows'],
  ['setting.manage', 'M01', 'Modifier les paramètres et seuils'],
  ['dossier.create', 'M03', 'Créer un dossier'],
  ['dossier.read', 'M03', 'Consulter les dossiers de son périmètre'],
  ['dossier.read_all', 'M03', 'Consulter tous les dossiers (vision globale)'],
  ['dossier.update', 'M03', 'Modifier les données métier d’un dossier'],
  ['dossier.qualify', 'M03', 'Valider la qualification'],
  ['dossier.cancel', 'M03', 'Annuler un dossier'],
  ['dossier.reopen', 'M03', 'Réouvrir un dossier'],
  ['workflow.assign', 'M04', 'Affecter des tâches et responsables d’étape'],
  ['workflow.reassign', 'M04', 'Réaffecter ou annuler une affectation'],
  ['workflow.execute', 'M04', 'Traiter ses affectations'],
  ['workflow.control', 'M07', 'Contrôler un travail soumis'],
  ['workflow.validate', 'M07', 'Valider ou rejeter une étape'],
  ['supervision.view', 'M05', 'Consulter la Control Tower de son périmètre'],
  ['supervision.attention', 'M05', 'Attirer l’attention d’un collaborateur'],
  ['audit.read', 'M06', 'Consulter le journal d’événements'],
  ['audit.verify', 'M06', 'Vérifier l’intégrité du journal'],
  ['document.read', 'M08', 'Consulter les documents du dossier'],
  ['document.upload', 'M08', 'Déposer des documents et versions'],
  ['document.download', 'M08', 'Télécharger les fichiers'],
  ['document.delete', 'M08', 'Supprimer logiquement un document'],
  ['document.validate', 'M08', 'Valider / signer une version de document'],
  ['document.confidential', 'M08', 'Accéder aux documents confidentiels'],
  ['finance.read', 'M09', 'Consulter budget, coûts, factures et marge'],
  ['finance.budget', 'M09', 'Définir et réviser le budget d’un dossier'],
  ['finance.cost', 'M09', 'Saisir engagements et dépenses'],
  ['finance.time', 'M09', 'Imputer du temps pour d’autres collaborateurs'],
  ['finance.invoice', 'M09', 'Préparer, émettre et annuler des factures'],
  ['finance.payment', 'M09', 'Enregistrer les règlements'],
  ['finance.report', 'M09', 'Reporting financier et rentabilité'],
  ['finance.export', 'M09', 'Export comptable'],
  ['sig.read', 'M10', 'Consulter la carte et les objets fonciers'],
  ['sig.edit', 'M10', 'Créer et modifier les objets fonciers, géométries et liens'],
];
const DOC_ALL = ['document.read', 'document.upload', 'document.download', 'document.delete', 'document.validate', 'document.confidential'];
const DOC_BASIC = ['document.read', 'document.upload', 'document.download'];
const FIN_ALL = ['finance.read', 'finance.budget', 'finance.cost', 'finance.time', 'finance.invoice', 'finance.payment', 'finance.report', 'finance.export'];
const SIG_ALL = ['sig.read', 'sig.edit'];

const ROLES: Record<string, { name: string; description: string; permissions: string[] }> = {
  ADMIN: { name: 'Administrateur fonctionnel', description: 'Toutes les permissions', permissions: PERMISSIONS.map((p) => p[0]) },
  DIRECTION: {
    name: 'Direction',
    description: 'Pilotage, arbitrage, validation',
    permissions: ['user.read', 'referential.read', 'dossier.create', 'dossier.read', 'dossier.update', 'dossier.qualify', 'dossier.cancel', 'dossier.reopen', 'workflow.assign', 'workflow.reassign', 'workflow.execute', 'workflow.control', 'workflow.validate', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, ...FIN_ALL, ...SIG_ALL],
  },
  MANAGER: {
    name: 'Responsable d’équipe (N+1 / N+2)',
    description: 'Supervise, affecte, contrôle',
    permissions: ['user.read', 'referential.read', 'dossier.create', 'dossier.read', 'dossier.update', 'dossier.qualify', 'dossier.cancel', 'workflow.assign', 'workflow.reassign', 'workflow.execute', 'workflow.control', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, 'finance.read', 'finance.budget', 'finance.cost', 'finance.time', 'finance.report', ...SIG_ALL],
  },
  GEOMETRE_EXPERT: {
    name: 'Géomètre-Expert',
    description: 'Valide les livrables réglementés',
    permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.update', 'dossier.qualify', 'workflow.assign', 'workflow.execute', 'workflow.control', 'workflow.validate', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, 'finance.read', 'finance.cost', 'finance.time', ...SIG_ALL],
  },
  CONTROLEUR: { name: 'Contrôleur qualité', description: 'Contrôle les travaux soumis', permissions: ['user.read', 'referential.read', 'dossier.read', 'workflow.execute', 'workflow.control', 'audit.read', ...DOC_BASIC, 'sig.read'] },
  AGENT: { name: 'Agent / technicien', description: 'Traite ses affectations', permissions: ['user.read', 'referential.read', 'dossier.read', 'workflow.execute', ...DOC_BASIC, ...SIG_ALL] },
  COMMERCIAL: { name: 'Commercial', description: 'Crée dossiers, clients, origines, factures', permissions: ['user.read', 'referential.read', 'referential.manage', 'dossier.create', 'dossier.read', 'dossier.update', ...DOC_BASIC, 'finance.read', 'finance.invoice', 'sig.read'] },
  COMPTABLE: { name: 'Comptable', description: 'Facturation, encaissements, export comptable', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', 'document.read', 'document.download', 'finance.read', 'finance.cost', 'finance.invoice', 'finance.payment', 'finance.report', 'finance.export', 'sig.read'] },
  AUDITEUR: { name: 'Auditeur', description: 'Lecture globale et audit', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', 'audit.read', 'audit.verify', 'document.read', 'document.download', 'document.confidential', 'finance.read', 'finance.report', 'finance.export', 'sig.read'] },
};

async function main() {
  console.log('→ Permissions & rôles');
  for (const [code, module, description] of PERMISSIONS) {
    await prisma.permission.upsert({ where: { code }, create: { code, module, description }, update: { module, description } });
  }
  const roleIds: Record<string, string> = {};
  for (const [code, r] of Object.entries(ROLES)) {
    const role = await prisma.role.upsert({ where: { code }, create: { code, name: r.name, description: r.description, system: code === 'ADMIN' }, update: { name: r.name, description: r.description } });
    roleIds[code] = role.id;
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({ data: r.permissions.map((permissionCode) => ({ roleId: role.id, permissionCode })) });
  }

  console.log('→ Succursales & organisation');
  const branch = async (code: string, name: string, city: string, isHeadOffice = false) =>
    prisma.branch.upsert({ where: { code }, create: { code, name, city, isHeadOffice }, update: { name, city, isHeadOffice } });
  const SG = await branch('SG', 'Siège', 'Douala', true);
  const YDE = await branch('YDE', 'Succursale de Yaoundé', 'Yaoundé');
  const BAF = await branch('BAF', 'Succursale de Bafoussam', 'Bafoussam');

  const unit = async (code: string, name: string, type: Prisma.OrgUnitCreateInput['type'], parentId: string | null, branchId: string) =>
    prisma.orgUnit.upsert({ where: { code }, create: { code, name, type, parentId, branchId }, update: { name, type, parentId, branchId } });
  const uDG = await unit('DG', 'Direction Générale', 'SIEGE', null, SG.id);
  const uDT = await unit('DT', 'Direction Technique', 'DIRECTION', uDG.id, SG.id);
  const uTOPO = await unit('SRV-TOPO', 'Service Topographie', 'SERVICE', uDT.id, SG.id);
  const uFONC = await unit('SRV-FONC', 'Service Foncier', 'SERVICE', uDT.id, SG.id);
  const uDC = await unit('DC', 'Direction Commerciale', 'DIRECTION', uDG.id, SG.id);
  const uDAF = await unit('DAF', 'Direction Administrative et Financière', 'DIRECTION', uDG.id, SG.id);
  const uYDE = await unit('SUC-YDE', 'Succursale Yaoundé', 'SUCCURSALE', uDG.id, YDE.id);
  const uBAF = await unit('SUC-BAF', 'Succursale Bafoussam', 'SUCCURSALE', uDG.id, BAF.id);

  console.log('→ Utilisateurs');
  const passwordHash = await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  type U = { email: string; firstName: string; lastName: string; jobTitle: string; level: Prisma.UserCreateInput['hierarchyLevel']; unit: string; branch: string; manager?: string; roles: string[]; hourlyCost?: number };
  const USERS: U[] = [
    { email: ADMIN_EMAIL, firstName: 'Admin', lastName: 'SIGTAF', jobTitle: 'Administrateur fonctionnel', level: 'DG', unit: uDG.id, branch: SG.id, roles: ['ADMIN'] },
    { email: `pdg@${DOMAIN}`, firstName: 'Paul', lastName: 'Nkeng', jobTitle: 'Président-Directeur Général', level: 'PDG', unit: uDG.id, branch: SG.id, roles: ['DIRECTION'] },
    { email: `dg@${DOMAIN}`, firstName: 'Aïcha', lastName: 'Moussa', jobTitle: 'Directrice Générale', level: 'DG', unit: uDG.id, branch: SG.id, manager: `pdg@${DOMAIN}`, roles: ['DIRECTION'] },
    { email: `dir.technique@${DOMAIN}`, firstName: 'Jean-Marc', lastName: 'Essomba', jobTitle: 'Directeur Technique, Géomètre-Expert', level: 'DIRECTION', unit: uDT.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'GEOMETRE_EXPERT'], hourlyCost: 25000 },
    { email: `expert@${DOMAIN}`, firstName: 'Clarisse', lastName: 'Tchoumi', jobTitle: 'Géomètre-Expert', level: 'N2', unit: uDT.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['GEOMETRE_EXPERT'], hourlyCost: 20000 },
    { email: `controle@${DOMAIN}`, firstName: 'Samuel', lastName: 'Biya', jobTitle: 'Contrôleur qualité', level: 'N1', unit: uDT.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['CONTROLEUR'], hourlyCost: 12000 },
    { email: `chef.topo@${DOMAIN}`, firstName: 'Marie', lastName: 'Fotso', jobTitle: 'Chef du service Topographie', level: 'N1', unit: uTOPO.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['MANAGER'], hourlyCost: 15000 },
    { email: `chef.foncier@${DOMAIN}`, firstName: 'Pierre', lastName: 'Kamga', jobTitle: 'Chef du service Foncier', level: 'N1', unit: uFONC.id, branch: SG.id, manager: `dir.technique@${DOMAIN}`, roles: ['MANAGER'], hourlyCost: 15000 },
    { email: `agent1@${DOMAIN}`, firstName: 'Brice', lastName: 'Ngono', jobTitle: 'Technicien topographe', level: 'EMPLOYE', unit: uTOPO.id, branch: SG.id, manager: `chef.topo@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `agent2@${DOMAIN}`, firstName: 'Léa', lastName: 'Abena', jobTitle: 'Technicienne topographe', level: 'EMPLOYE', unit: uTOPO.id, branch: SG.id, manager: `chef.topo@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `agent3@${DOMAIN}`, firstName: 'Hervé', lastName: 'Mbarga', jobTitle: 'Chargé des formalités foncières', level: 'EMPLOYE', unit: uFONC.id, branch: SG.id, manager: `chef.foncier@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `commercial@${DOMAIN}`, firstName: 'Nadia', lastName: 'Ewane', jobTitle: 'Chargée de clientèle', level: 'EMPLOYE', unit: uDC.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['COMMERCIAL'], hourlyCost: 9000 },
    { email: `resp.yde@${DOMAIN}`, firstName: 'Olivier', lastName: 'Tamba', jobTitle: 'Responsable de la succursale de Yaoundé', level: 'DIRECTION', unit: uYDE.id, branch: YDE.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'MANAGER'], hourlyCost: 15000 },
    { email: `agent.yde@${DOMAIN}`, firstName: 'Sandrine', lastName: 'Nana', jobTitle: 'Technicienne, Yaoundé', level: 'EMPLOYE', unit: uYDE.id, branch: YDE.id, manager: `resp.yde@${DOMAIN}`, roles: ['AGENT'], hourlyCost: 8000 },
    { email: `resp.baf@${DOMAIN}`, firstName: 'Christian', lastName: 'Djoumessi', jobTitle: 'Responsable de la succursale de Bafoussam', level: 'DIRECTION', unit: uBAF.id, branch: BAF.id, manager: `dg@${DOMAIN}`, roles: ['DIRECTION', 'MANAGER'], hourlyCost: 15000 },
    { email: `auditeur@${DOMAIN}`, firstName: 'Fanny', lastName: 'Ngo Bell', jobTitle: 'Auditrice interne', level: 'N2', unit: uDG.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['AUDITEUR'] },
    { email: `compta@${DOMAIN}`, firstName: 'Élise', lastName: 'Mvondo', jobTitle: 'Comptable', level: 'N1', unit: uDAF.id, branch: SG.id, manager: `dg@${DOMAIN}`, roles: ['COMPTABLE'], hourlyCost: 10000 },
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
  const managers: [string, string][] = [[uDG.id, `dg@${DOMAIN}`], [uDT.id, `dir.technique@${DOMAIN}`], [uTOPO.id, `chef.topo@${DOMAIN}`], [uFONC.id, `chef.foncier@${DOMAIN}`], [uDC.id, `commercial@${DOMAIN}`], [uDAF.id, `compta@${DOMAIN}`], [uYDE.id, `resp.yde@${DOMAIN}`], [uBAF.id, `resp.baf@${DOMAIN}`]];
  for (const [unitId, email] of managers) await prisma.orgUnit.update({ where: { id: unitId }, data: { managerId: ids[email] } });

  console.log('→ Workflows & prestations');
  const wfStandard = await prisma.workflowTemplate.upsert({
    where: { code: 'STANDARD' },
    create: {
      code: 'STANDARD',
      name: 'Parcours standard (5 étapes)',
      description: 'Préparation → Terrain → Bureau (contrôlé) → Expertise (validée) → Livraison',
      steps: {
        create: [
          { position: 1, code: 'PREPARATION', name: 'Préparation & pièces', slaHours: 48, requiresControl: false, requiresValidation: false },
          { position: 2, code: 'TERRAIN', name: 'Travaux de terrain', slaHours: 120, requiresControl: false, requiresValidation: false },
          { position: 3, code: 'BUREAU', name: 'Calculs & plans', slaHours: 96, requiresControl: true, requiresValidation: false },
          { position: 4, code: 'EXPERTISE', name: 'Validation Géomètre-Expert', slaHours: 48, requiresControl: false, requiresValidation: true },
          { position: 5, code: 'LIVRAISON', name: 'Livraison au client', slaHours: 24, requiresControl: false, requiresValidation: false },
        ],
      },
    },
    update: {},
  });
  const wfSimple = await prisma.workflowTemplate.upsert({
    where: { code: 'SIMPLE' },
    create: {
      code: 'SIMPLE',
      name: 'Parcours court (2 étapes)',
      description: 'Réalisation (contrôlée et validée) → Livraison',
      steps: {
        create: [
          { position: 1, code: 'REALISATION', name: 'Réalisation', slaHours: 72, requiresControl: true, requiresValidation: true },
          { position: 2, code: 'LIVRAISON', name: 'Livraison au client', slaHours: 24 },
        ],
      },
    },
    update: {},
  });

  const service = async (code: string, name: string, defaultSlaDays: number, wf: string, checklist: [string, boolean][], requiredDocumentClassCodes: string[]) => {
    const st = await prisma.serviceType.upsert({ where: { code }, create: { code, name, defaultSlaDays, workflowTemplateId: wf, requiredDocumentClassCodes }, update: { name, defaultSlaDays, workflowTemplateId: wf, requiredDocumentClassCodes } });
    await prisma.serviceChecklistItem.deleteMany({ where: { serviceTypeId: st.id } });
    await prisma.serviceChecklistItem.createMany({ data: checklist.map(([label, mandatory], i) => ({ serviceTypeId: st.id, label, mandatory, position: i + 1 })) });
    return st;
  };
  const common: [string, boolean][] = [['Pièce d’identité du demandeur', true], ['Titre de propriété ou acte de vente', true], ['Plan de situation', false]];
  const sBORNAGE = await service('BORNAGE', 'Bornage', 30, wfStandard.id, [...common, ['Accord des riverains (procès-verbal)', true]], ['PV_BORNAGE', 'PLAN_TOPO']);
  const sMORCEL = await service('MORCELLEMENT', 'Morcellement', 45, wfStandard.id, [...common, ['Autorisation de morcellement', true], ['Certificat de propriété', true]], ['PLAN_TOPO', 'CALCULS']);
  const sLOTIS = await service('LOTISSEMENT', 'Lotissement', 90, wfStandard.id, [...common, ['Arrêté de lotir', true], ['Étude d’impact (si requise)', false]], ['PLAN_TOPO']);
  const sLEVE = await service('LEVE_TOPO', 'Levé topographique', 15, wfSimple.id, [['Pièce d’identité du demandeur', true], ['Localisation du site', true]], ['PLAN_TOPO']);
  await service('IMMATRICULATION', 'Immatriculation foncière', 120, wfStandard.id, [...common, ['Certificat de non-litige', true], ['Quittances de droits', true]], ['PLAN_TOPO', 'PV_BORNAGE']);

  console.log('→ Classes documentaires & checklists de contrôle');
  const DOC_CLASSES: [string, string, number | null, boolean][] = [
    ['PIECE_IDENTITE', 'Pièce d’identité', 10, true],
    ['TITRE_PROPRIETE', 'Titre de propriété / acte', null, true],
    ['PLAN_SITUATION', 'Plan de situation', null, false],
    ['PV_BORNAGE', 'Procès-verbal de bornage', null, false],
    ['PLAN_TOPO', 'Plan topographique / de bornage', null, false],
    ['CALCULS', 'Notes de calcul et coordonnées', null, false],
    ['RAPPORT_CONTROLE', 'Rapport de contrôle qualité', null, false],
    ['CORRESPONDANCE', 'Correspondance', 5, false],
    ['AUTRE', 'Autre document', null, false],
  ];
  for (const [code, name, retentionYears, confidentialByDefault] of DOC_CLASSES) {
    await prisma.documentClass.upsert({ where: { code }, create: { code, name, retentionYears, confidentialByDefault }, update: { name, retentionYears, confidentialByDefault } });
  }
  const checklist = async (code: string, name: string, stepCode: string, items: [string, boolean, 'MINEURE' | 'MAJEURE' | 'CRITIQUE'][]) => {
    const row = await prisma.controlChecklist.upsert({ where: { code }, create: { code, name, stepCode }, update: { name, stepCode } });
    await prisma.controlChecklistItem.deleteMany({ where: { checklistId: row.id } });
    await prisma.controlChecklistItem.createMany({ data: items.map(([label, mandatory, severity], i) => ({ checklistId: row.id, position: i + 1, label, mandatory, severity })) });
  };
  await checklist('CTRL-BUREAU', 'Contrôle des calculs et plans', 'BUREAU', [
    ['Coordonnées des bornes cohérentes avec le levé de terrain', true, 'CRITIQUE'],
    ['Superficie calculée conforme au titre (tolérance réglementaire)', true, 'MAJEURE'],
    ['Plan coté, orienté, avec échelle et légende', true, 'MAJEURE'],
    ['Numérotation des bornes conforme au procès-verbal', true, 'MAJEURE'],
    ['Cartouche et mentions légales complets', false, 'MINEURE'],
  ]);
  await checklist('CTRL-REALISATION', 'Contrôle du levé topographique', 'REALISATION', [
    ['Emprise levée en totalité', true, 'CRITIQUE'],
    ['Rattachement au système de référence géodésique', true, 'MAJEURE'],
    ['Plan lisible, daté et signé', false, 'MINEURE'],
  ]);

  console.log('→ Clients, partenaires, apporteurs');
  const client = (code: string, data: Omit<Prisma.ClientCreateInput, 'code'>) => prisma.client.upsert({ where: { code }, create: { code, ...data }, update: data });
  const c1 = await client('CL-000001', { type: 'PERSONNE_PHYSIQUE', name: 'Mballa', firstName: 'Joseph', phone: '+237 690 00 00 01', city: 'Douala' });
  const c2 = await client('CL-000002', { type: 'PERSONNE_MORALE', name: 'SCI Les Palmiers', taxNumber: 'M0123456789X', phone: '+237 690 00 00 02', city: 'Douala' });
  const c3 = await client('CL-000003', { type: 'PERSONNE_PHYSIQUE', name: 'Onana', firstName: 'Rosalie', phone: '+237 690 00 00 03', city: 'Yaoundé' });
  const c4 = await client('CL-000004', { type: 'ADMINISTRATION', name: 'Commune de Bafoussam Ier', city: 'Bafoussam' });
  const c5 = await client('CL-000005', { type: 'PERSONNE_MORALE', name: 'Coopérative Agricole du Moungo', city: 'Nkongsamba' });
  const c6 = await client('CL-000006', { type: 'PERSONNE_PHYSIQUE', name: 'Etoundi', firstName: 'Martin', phone: '+237 690 00 00 06', city: 'Yaoundé' });
  const partner = await prisma.partner.upsert({ where: { code: 'PA-000001' }, create: { code: 'PA-000001', name: 'Coopérative Foncière du Littoral', conventionRef: 'CONV-2025-07', contactName: 'M. Fouda' }, update: {} });
  const referrer = await prisma.referrer.upsert({ where: { code: 'AP-000001' }, create: { code: 'AP-000001', name: 'Étude notariale Nguele & Associés', remunerationRules: '3 % du montant HT facturé, payable à l’encaissement' }, update: {} });

  console.log('→ Catégories de coûts');
  const COST_CATEGORIES: [string, string, 'PERSONNEL' | 'TERRAIN' | 'TRANSPORT' | 'MATERIEL' | 'SOUS_TRAITANCE' | 'ADMINISTRATIF' | 'AUTRE'][] = [
    ['PERSONNEL', 'Personnel (temps imputé)', 'PERSONNEL'],
    ['TERRAIN', 'Missions et déplacements terrain', 'TERRAIN'],
    ['TRANSPORT', 'Transport, véhicules et carburant', 'TRANSPORT'],
    ['MATERIEL', 'Matériel, location et consommables', 'MATERIEL'],
    ['SOUS_TRAITANCE', 'Sous-traitance et prestataires', 'SOUS_TRAITANCE'],
    ['ADMINISTRATIF', 'Droits, formalités et frais administratifs', 'ADMINISTRATIF'],
    ['AUTRE', 'Autres frais', 'AUTRE'],
  ];
  for (const [i, [code, name, kind]] of COST_CATEGORIES.entries()) {
    await prisma.costCategory.upsert({ where: { code }, create: { code, name, kind, position: i + 1 }, update: { name, kind, position: i + 1 } });
  }

  console.log('→ Paramètres');
  const settings: [string, unknown, string][] = [
    ['security.max_failed_logins', 5, 'Tentatives de connexion avant verrouillage'],
    ['security.lock_minutes', 15, 'Durée de verrouillage du compte (minutes)'],
    ['monitoring.inactivity_hours', 48, 'Seuil « sans activité » (heures)'],
    ['monitoring.sla_risk_percent', 80, '% du SLA consommé déclenchant « à risque »'],
    ['monitoring.blocked_hours', 24, 'Seuil de blocage prolongé (heures)'],
    ['monitoring.waiting_hours', 72, 'Seuil d’attente longue (heures)'],
    ['monitoring.control_delay_hours', 24, 'Délai de contrôle après soumission (heures)'],
    ['monitoring.max_correction_cycles', 2, 'Cycles de correction avant alerte'],
    ['workflow.default_step_sla_hours', 72, 'SLA par défaut d’une étape (heures)'],
    ['finance.budget_alert_percent', 90, '% du budget consommé déclenchant l’alerte'],
    ['finance.default_hourly_cost', 5000, 'Coût horaire par défaut (FCFA)'],
    ['billing.default_tax_rate', 19.25, 'Taux de TVA par défaut (%)'],
    ['billing.default_due_days', 30, 'Délai de paiement par défaut (jours)'],
    ['billing.currency', 'XAF', 'Devise des factures'],
    ['sig.default_lat', 4.05, 'Latitude du centre de carte par défaut'],
    ['sig.default_lng', 9.7, 'Longitude du centre de carte par défaut'],
    ['sig.default_zoom', 12, 'Niveau de zoom initial de la carte'],
    ['sig.import_max_features', 500, 'Entités max par import GeoJSON'],
  ];
  for (const [key, value, description] of settings) {
    await prisma.setting.upsert({ where: { key }, create: { key, value: value as never, description }, update: {} });
  }

  console.log('→ Couches cartographiques');
  const LAYERS: [string, string, string, string, boolean, number][] = [
    ['OSM', 'OpenStreetMap', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© les contributeurs OpenStreetMap', true, 1],
    ['ESRI_SAT', 'Imagerie satellite (Esri)', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Tiles © Esri — Source : Esri, Maxar, Earthstar Geographics', true, 2],
    ['OPENTOPO', 'OpenTopoMap (relief)', 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', '© OpenStreetMap, SRTM · style © OpenTopoMap (CC-BY-SA)', true, 3],
  ];
  for (const [code, name, url, attribution, isBaseLayer, position] of LAYERS) {
    await prisma.mapLayer.upsert({ where: { code }, create: { code, name, type: 'XYZ', url, attribution, isBaseLayer, position, maxZoom: 19 }, update: { name, url, attribution, isBaseLayer, position } });
  }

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
      ['SIG-SG-2026-00001', 'TF 12345/W', 'Parcelle Bonamoussadi', 'Bonamoussadi', square(9.7412, 4.0891, 29.2)],
      ['SIG-SG-2026-00002', 'TF 22871/W — lot A', 'Lot A Logpom', 'Logpom', square(9.7681, 4.0952, 64.8)],
      ['SIG-YDE-2026-00001', 'TF 5510/M', 'Terrain Nkolbisson', 'Nkolbisson', square(11.4512, 3.8687, 75)],
    ];
    for (const [ref, reference, name, locality, geometry] of DEMO) {
      const dossier = await prisma.dossier.findUnique({ where: { reference: ref } });
      if (!dossier) continue;
      const json = JSON.stringify(geometry);
      const [m] = await prisma.$queryRaw<{ area: number; perimeter: number; lat: number; lng: number; geojson: unknown }[]>`SELECT ST_Area(g::geography)::float8 AS area, ST_Perimeter(g::geography)::float8 AS perimeter, ST_Y(ST_Centroid(g))::float8 AS lat, ST_X(ST_Centroid(g))::float8 AS lng, ST_AsGeoJSON(g, 7)::json AS geojson FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) AS g) t`;
      const obj = await prisma.landObject.create({ data: { reference, type: 'PARCELLE', name, locality, region: dossier.region, department: dossier.department, declaredAreaSqm: dossier.areaSqm, computedAreaSqm: Math.round(m.area * 100) / 100, perimeterM: Math.round(m.perimeter * 100) / 100, centroidLat: m.lat, centroidLng: m.lng, currentVersion: 1, createdById: adminId } });
      const v = await prisma.landGeometryVersion.create({ data: { landObjectId: obj.id, version: 1, geojson: m.geojson as never, geometryType: 'Polygon', areaSqm: Math.round(m.area * 100) / 100, perimeterM: Math.round(m.perimeter * 100) / 100, source: 'Levé GNSS (démonstration)', createdById: adminId } });
      await prisma.$executeRaw`UPDATE land_geometry_versions SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) WHERE id = ${v.id}::uuid`;
      await prisma.$executeRaw`UPDATE land_objects SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) WHERE id = ${obj.id}::uuid`;
      await prisma.dossierLandObject.create({ data: { dossierId: dossier.id, landObjectId: obj.id, role: 'PRINCIPAL', linkedById: adminId } });
      await prisma.dossier.update({ where: { id: dossier.id }, data: { latitude: m.lat, longitude: m.lng } });
      console.log(`   ${reference} → ${ref} (${Math.round(m.area)} m²)`);
    }
  };

  if ((await prisma.dossier.count()) > 0) {
    console.log('→ Dossiers de démonstration déjà présents, aucun ajout.');
    await seedLandObjects();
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
    land?: Partial<Pick<Prisma.DossierCreateInput, 'landReference' | 'region' | 'department' | 'locality' | 'latitude' | 'longitude' | 'areaSqm'>>;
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
    { branch: SG, unit: uTOPO.id, client: c1.id, service: sBORNAGE, steps: stdSteps, title: 'Bornage parcelle Bonamoussadi', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.CLIENT, channel: 'Visite au cabinet' }, createdDaysAgo: 1, activeStep: 0, land: { landReference: 'TF 12345/W', region: 'Littoral', department: 'Wouri', locality: 'Bonamoussadi', latitude: 4.0891, longitude: 9.7412, areaSqm: 850 } },
    { branch: SG, unit: uTOPO.id, client: c2.id, service: sMORCEL, steps: stdSteps, title: 'Morcellement SCI Les Palmiers — lot A', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.SIEGE, originOrgUnitId: uDC.id, initiatorUserId: ids[`commercial@${DOMAIN}`], channel: 'Prospection commerciale' }, createdDaysAgo: 12, activeStep: 2, executant: `agent1@${DOMAIN}`, executantStatus: 'EN_COURS', lastActivityDaysAgo: 4, priority: 'HAUTE', land: { landReference: 'TF 22871/W', region: 'Littoral', department: 'Wouri', locality: 'Logpom', areaSqm: 4200 } },
    { branch: YDE, unit: uYDE.id, client: c3.id, service: sBORNAGE, steps: stdSteps, title: 'Bornage terrain Mme Onana — Nkolbisson', owner: `resp.yde@${DOMAIN}`, origin: { code: OriginCode.SUCCURSALE, originBranchId: YDE.id, initiatorUserId: ids[`resp.yde@${DOMAIN}`] }, createdDaysAgo: 9, activeStep: 2, executant: `agent.yde@${DOMAIN}`, executantStatus: 'BLOQUE', lastActivityDaysAgo: 3, land: { landReference: 'TF 5510/M', region: 'Centre', department: 'Mfoundi', locality: 'Nkolbisson' } },
    { branch: SG, unit: uTOPO.id, client: c5.id, service: sLOTIS, steps: stdSteps, title: 'Lotissement coopérative du Moungo — phase 1', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.PARTENAIRE, partnerId: partner.id, partnerReference: 'CONV-2025-07/D3' }, createdDaysAgo: 40, activeStep: 3, executant: `agent2@${DOMAIN}`, executantStatus: 'A_CONTROLER', checker: { email: `controle@${DOMAIN}`, role: 'CONTROLEUR' }, lastActivityDaysAgo: 2, dueDaysFromNow: -1, priority: 'CRITIQUE', urgent: true, land: { region: 'Littoral', department: 'Moungo', locality: 'Nkongsamba', areaSqm: 62000 } },
    { branch: SG, unit: uFONC.id, client: c6.id, service: sLEVE, steps: simpleSteps, title: 'Levé topographique — terrain Etoundi, Odza', owner: `chef.foncier@${DOMAIN}`, origin: { code: OriginCode.APPORTEUR, referrerId: referrer.id, referrerReference: 'NG-2026-114' }, createdDaysAgo: 6, activeStep: 1, executant: `agent3@${DOMAIN}`, executantStatus: 'EN_VALIDATION', checker: { email: `expert@${DOMAIN}`, role: 'VALIDEUR' }, lastActivityDaysAgo: 1, land: { region: 'Centre', department: 'Mfoundi', locality: 'Odza', areaSqm: 1200 } },
    { branch: SG, unit: uTOPO.id, client: c1.id, service: sLEVE, steps: simpleSteps, title: 'Levé topographique — verger Mballa, Yassa', owner: `chef.topo@${DOMAIN}`, origin: { code: OriginCode.RECOMMANDATION, recommendedByName: 'M. Tagne (ancien client)', relationship: 'Voisin' }, createdDaysAgo: 30, activeStep: -1, executant: `agent1@${DOMAIN}`, land: { region: 'Littoral', department: 'Wouri', locality: 'Yassa', areaSqm: 3000 } },
    { branch: SG, unit: uFONC.id, client: c2.id, service: sMORCEL, steps: stdSteps, title: 'Morcellement SCI Les Palmiers — lot B', owner: `chef.foncier@${DOMAIN}`, origin: { code: OriginCode.INTERNE, originOrgUnitId: uDT.id, initiatorUserId: ids[`dir.technique@${DOMAIN}`], notes: 'Suite du lot A' }, createdDaysAgo: 3, activeStep: 1, executant: `agent3@${DOMAIN}`, executantStatus: 'RECU', lastActivityDaysAgo: 0, land: { landReference: 'TF 22871/W', locality: 'Logpom' } },
    { branch: BAF, unit: uBAF.id, client: c4.id, service: sBORNAGE, steps: stdSteps, title: 'Bornage domaine communal — Bafoussam Ier', owner: `resp.baf@${DOMAIN}`, origin: { code: OriginCode.CLIENT, channel: 'Courrier officiel' }, createdDaysAgo: 20, activeStep: -2, land: { region: 'Ouest', department: 'Mifi', locality: 'Bafoussam' } },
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
