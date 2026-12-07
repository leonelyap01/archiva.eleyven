import { CostKind, PrismaClient, Severity } from '@prisma/client';
import { ciDefaultHolidays } from '../settings/calendar-rules';
import { cityCenter, COUNTRY, DEFAULT_MAP_CENTER } from './country-profile';
import { SectorCode, sectorProfile, sectorServiceTemplates } from './sector-profiles';

/**
 * Données de référence d'un cabinet (base « tenant ») : permissions, rôles, workflows, prestations,
 * classes documentaires, checklists de contrôle, catégories de coûts, paramètres et couches cartographiques.
 * Idempotent (upserts) : utilisé par le seed de démonstration et par le provisionnement d'un nouveau cabinet.
 */

export const PERMISSIONS: [string, string, string][] = [
  ['user.read', 'M01', 'Consulter les utilisateurs'],
  ['user.manage', 'M01', 'Créer, modifier, désactiver les utilisateurs'],
  ['role.manage', 'M01', 'Gérer les rôles et permissions'],
  ['org.manage', 'M01', 'Gérer agences et organisation'],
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
  ['dossier.state', 'M03', 'Gérer les états d’exception et la clôture (attente, suspension, attente d’un tiers, litige, clos)'],
  ['dossier.archive', 'M03', 'Archiver les dossiers clos'],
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
  ['reporting.view', 'M12', 'Consulter les tableaux de bord et KPI de son périmètre'],
  ['reporting.export', 'M12', 'Exporter les tableaux de reporting'],
  ['ai.use', 'M13', 'Utiliser l’assistance IA : résumé de dossier, recherche documentaire, suggestions, préparation de contrôle'],
  ['integration.manage', 'M14', 'Gérer les intégrations : clés d’API, webhooks, export comptable'],
  ['ai.insights', 'M13', 'Consulter risques, anomalies, tendances et synthèse quotidienne ; écarter un signal'],
  ['sig.read', 'M10', 'Consulter la carte et les objets fonciers'],
  ['sig.edit', 'M10', 'Créer et modifier les objets fonciers, géométries et liens'],
  ['party.read', 'M03', 'Consulter le référentiel des parties (propriétaires, ayants droit, riverains…)'],
  ['party.manage', 'M03', 'Enregistrer les parties d’un dossier et leurs justificatifs'],
  ['milestone.manage', 'M03', 'Suivre les jalons externes (dépôts, instruction, décisions des organismes)'],
  ['transmittal.manage', 'M03', 'Préparer, émettre et suivre les bordereaux de transmission'],
  ['original.read', 'M08', 'Consulter les originaux papier, emprunter et rendre une chemise'],
  ['original.manage', 'M08', 'Enregistrer les chemises, leur emplacement et les prêts à des tiers'],
  ['mail.read', 'M15', 'Consulter le registre du courrier'],
  ['mail.manage', 'M15', 'Enregistrer le courrier arrivée et départ, l’imputer et suivre les réponses'],
  ['boundary.manage', 'M03', 'Préparer et conduire un bornage contradictoire : convocations, séance, feuille de présence, procès-verbal'],
  ['boundary.sign', 'M03', 'Signer les procès-verbaux de bornage en qualité de géomètre-expert'],
];

const DOC_ALL = ['document.read', 'document.upload', 'document.download', 'document.delete', 'document.validate', 'document.confidential'];
const DOC_BASIC = ['document.read', 'document.upload', 'document.download'];
const FIN_ALL = ['finance.read', 'finance.budget', 'finance.cost', 'finance.time', 'finance.invoice', 'finance.payment', 'finance.report', 'finance.export'];
const SIG_ALL = ['sig.read', 'sig.edit'];
const REPORT_ALL = ['reporting.view', 'reporting.export'];
const AI_ALL = ['ai.use', 'ai.insights'];
const PARTY_ALL = ['party.read', 'party.manage'];
const COORD_ALL = ['milestone.manage', 'transmittal.manage'];
const ORIGINAL_ALL = ['original.read', 'original.manage'];
const MAIL_ALL = ['mail.read', 'mail.manage'];

export const ROLES: Record<string, { name: string; description: string; permissions: string[] }> = {
  ADMIN: { name: 'Administrateur fonctionnel', description: 'Toutes les permissions', permissions: PERMISSIONS.map((p) => p[0]) },
  DIRECTION: {
    name: 'Direction',
    description: 'Pilotage, arbitrage, validation',
    permissions: ['user.read', 'referential.read', 'dossier.create', 'dossier.read', 'dossier.update', 'dossier.qualify', 'dossier.cancel', 'dossier.reopen', 'dossier.state', 'dossier.archive', 'workflow.assign', 'workflow.reassign', 'workflow.execute', 'workflow.control', 'workflow.validate', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, ...FIN_ALL, ...SIG_ALL, ...REPORT_ALL, ...AI_ALL, ...PARTY_ALL, ...COORD_ALL, ...ORIGINAL_ALL, ...MAIL_ALL, 'boundary.manage'],
  },
  MANAGER: {
    name: 'Responsable d’équipe (N+1 / N+2)',
    description: 'Supervise, affecte, contrôle',
    permissions: ['user.read', 'referential.read', 'dossier.create', 'dossier.read', 'dossier.update', 'dossier.qualify', 'dossier.cancel', 'dossier.state', 'workflow.assign', 'workflow.reassign', 'workflow.execute', 'workflow.control', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, 'finance.read', 'finance.budget', 'finance.cost', 'finance.time', 'finance.report', ...SIG_ALL, ...REPORT_ALL, ...AI_ALL, ...PARTY_ALL, ...COORD_ALL, ...ORIGINAL_ALL, ...MAIL_ALL, 'boundary.manage'],
  },
  GEOMETRE_EXPERT: {
    name: 'Géomètre-Expert',
    description: 'Valide les livrables réglementés',
    permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.update', 'dossier.qualify', 'dossier.state', 'workflow.assign', 'workflow.execute', 'workflow.control', 'workflow.validate', 'supervision.view', 'supervision.attention', 'audit.read', ...DOC_ALL, 'finance.read', 'finance.cost', 'finance.time', ...SIG_ALL, 'reporting.view', ...AI_ALL, ...PARTY_ALL, ...COORD_ALL, ...ORIGINAL_ALL, 'mail.read', 'boundary.manage', 'boundary.sign'],
  },
  CONTROLEUR: { name: 'Contrôleur qualité', description: 'Contrôle les travaux soumis', permissions: ['user.read', 'referential.read', 'dossier.read', 'workflow.execute', 'workflow.control', 'audit.read', ...DOC_BASIC, 'sig.read', 'reporting.view', 'ai.use', 'party.read', 'original.read', 'mail.read'] },
  AGENT: { name: 'Agent / technicien', description: 'Traite ses affectations', permissions: ['user.read', 'referential.read', 'dossier.read', 'workflow.execute', ...DOC_BASIC, ...SIG_ALL, 'reporting.view', 'ai.use', ...PARTY_ALL, ...COORD_ALL, 'original.read', 'mail.read', 'boundary.manage'] },
  COMMERCIAL: { name: 'Commercial', description: 'Crée dossiers, clients, origines, factures', permissions: ['user.read', 'referential.read', 'referential.manage', 'dossier.create', 'dossier.read', 'dossier.update', ...DOC_BASIC, 'finance.read', 'finance.invoice', 'sig.read', 'reporting.view', 'ai.use', ...PARTY_ALL, 'transmittal.manage', ...ORIGINAL_ALL, ...MAIL_ALL] },
  COMPTABLE: { name: 'Comptable', description: 'Facturation, encaissements, export comptable', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', 'document.read', 'document.download', 'finance.read', 'finance.cost', 'finance.invoice', 'finance.payment', 'finance.report', 'finance.export', 'sig.read', ...REPORT_ALL, ...AI_ALL] },
  INTEGRATION: { name: 'Intégration (compte technique)', description: 'Compte de service d’une clé d’API : droits limités ensuite par les portées de la clé', permissions: ['referential.read', 'referential.manage', 'dossier.read', 'dossier.read_all', 'dossier.create', 'finance.read', 'finance.export'] },
  ARCHIVISTE: { name: 'Archiviste', description: 'Clôture, archivage et communication des dossiers', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', 'dossier.archive', 'audit.read', 'document.read', 'document.download', 'sig.read', 'party.read', ...ORIGINAL_ALL, 'mail.read'] },
  ASSISTANT_ADMIN: { name: 'Assistant(e) administratif(ve)', description: 'Courrier, originaux papier, bordereaux et convocations ; ne modifie pas le contenu technique et ne signe pas', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', ...DOC_BASIC, 'sig.read', 'party.read', 'transmittal.manage', ...ORIGINAL_ALL, ...MAIL_ALL, 'boundary.manage'] },
  AUDITEUR: { name: 'Auditeur', description: 'Lecture globale et audit', permissions: ['user.read', 'referential.read', 'dossier.read', 'dossier.read_all', 'audit.read', 'audit.verify', 'document.read', 'document.download', 'document.confidential', 'finance.read', 'finance.report', 'finance.export', 'sig.read', ...REPORT_ALL, ...AI_ALL, 'party.read', 'original.read', 'mail.read'] },
};

export const DEFAULT_SETTING_VALUES: [string, unknown, string][] = [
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
  ['billing.default_tax_rate', COUNTRY.vatRate, 'Taux de TVA par défaut (%)'],
  ['billing.default_due_days', 30, 'Délai de paiement par défaut (jours)'],
  ['billing.currency', COUNTRY.currency, 'Devise des factures (code ISO : XOF = franc CFA BCEAO)'],
  ['sig.default_lat', DEFAULT_MAP_CENTER[0], 'Latitude du centre de carte par défaut'],
  ['sig.default_lng', DEFAULT_MAP_CENTER[1], 'Longitude du centre de carte par défaut'],
  ['sig.default_zoom', 12, 'Niveau de zoom initial de la carte'],
  ['sig.import_max_features', 500, 'Entités max par import GeoJSON'],
  ['ia.delay_risk_alert_percent', 70, 'IA : probabilité de retard (%) déclenchant une alerte préventive'],
  ['ia.cost_overrun_alert_percent', 100, 'IA : coût final projeté (% du budget) déclenchant une alerte'],
  ['ia.daily_brief_enabled', true, 'IA : envoyer la synthèse managériale quotidienne'],
  ['ia.daily_brief_hour', 7, 'IA : heure d’envoi de la synthèse quotidienne (heure d’Abidjan)'],
  ['ia.llm_enabled', false, 'IA : autoriser la reformulation par un modèle de langage externe'],
  ['compta.compte_clients', '411100', 'Comptabilité : compte clients (SYSCOHADA)'],
  ['compta.compte_ventes', '706100', 'Comptabilité : compte de ventes de prestations de services'],
  ['compta.compte_tva', '443100', 'Comptabilité : compte de TVA facturée'],
  ['compta.compte_banque', '521100', 'Comptabilité : compte bancaire (virements, chèques)'],
  ['compta.compte_caisse', '571100', 'Comptabilité : compte de caisse (espèces)'],
  ['compta.compte_mobile_money', '521500', 'Comptabilité : compte de monnaie électronique (mobile money)'],
  ['compta.journal_ventes', 'VT', 'Comptabilité : code du journal des ventes'],
  ['compta.journal_tresorerie', 'BQ', 'Comptabilité : code du journal de trésorerie'],
];

export interface ReferenceData {
  roleIds: Record<string, string>;
  workflows: { standard: string; simple: string; foncierTechnique: string };
  services: Record<string, { id: string; defaultSlaDays: number | null }>;
}

export async function bootstrapReferenceData(prisma: PrismaClient, opts: { city?: string | null; sector?: SectorCode | null; log?: (msg: string) => void } = {}): Promise<ReferenceData> {
  const log = opts.log ?? (() => undefined);
  const profile = sectorProfile(opts.sector);

  log('Permissions & rôles');
  for (const [code, module, description] of PERMISSIONS) {
    await prisma.permission.upsert({ where: { code }, create: { code, module, description }, update: { module, description } });
  }
  const roleIds: Record<string, string> = {};
  for (const [code, r] of Object.entries(ROLES)) {
    const roleName = code === 'GEOMETRE_EXPERT' ? profile.signerRoleName : r.name;
    const role = await prisma.role.upsert({ where: { code }, create: { code, name: roleName, description: r.description, system: code === 'ADMIN' }, update: { name: roleName, description: r.description } });
    roleIds[code] = role.id;
    // Les rôles standards sont réalignés à chaque version ; un cabinet peut créer ses propres rôles à côté.
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({ data: r.permissions.map((permissionCode) => ({ roleId: role.id, permissionCode })) });
  }

  log('Workflows & prestations');
  const standard = await prisma.workflowTemplate.upsert({
    where: { code: 'STANDARD' },
    create: {
      code: 'STANDARD',
      name: 'Parcours standard (5 étapes)',
      description: 'Préparation → Terrain → Bureau (contrôlé) → Expertise (validée) → Livraison',
      steps: {
        create: [
          { position: 1, code: 'PREPARATION', name: 'Préparation & pièces', slaHours: 48 },
          { position: 2, code: 'TERRAIN', name: 'Travaux de terrain', slaHours: 120 },
          { position: 3, code: 'BUREAU', name: 'Calculs & plans', slaHours: 96, requiresControl: true },
          { position: 4, code: 'EXPERTISE', name: 'Validation Géomètre-Expert', slaHours: 48, requiresValidation: true },
          { position: 5, code: 'LIVRAISON', name: 'Livraison au client', slaHours: 24 },
        ],
      },
    },
    update: {},
  });
  const simple = await prisma.workflowTemplate.upsert({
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
  const foncierTechnique = await prisma.workflowTemplate.upsert({
    where: { code: 'FONCIER_TECHNIQUE' },
    create: {
      code: 'FONCIER_TECHNIQUE',
      name: 'Parcours dossier technique foncier (7 étapes)',
      description: 'Documents → Reconnaissance du terrain → Levé topographique → Contrôle et traitement des données → Élaboration du plan → Montage & validation → Livraison',
      steps: {
        create: [
          { position: 1, code: 'DOCUMENTS', name: 'Documents & préparation', slaHours: 24 },
          { position: 2, code: 'RECONNAISSANCE', name: 'Reconnaissance du terrain', slaHours: 48, requiresControl: true, segregationOfDuties: false },
          { position: 3, code: 'LEVE', name: 'Levé topographique (bornes & limites)', slaHours: 72, requiresControl: true, segregationOfDuties: false },
          { position: 4, code: 'TRAITEMENT', name: 'Contrôle et traitement des données', slaHours: 48, requiresControl: true, segregationOfDuties: true },
          { position: 5, code: 'PLAN', name: 'Élaboration du plan', slaHours: 48 },
          { position: 6, code: 'MONTAGE', name: 'Montage & validation du dossier technique', slaHours: 48, requiresValidation: true, segregationOfDuties: true },
          { position: 7, code: 'LIVRAISON', name: 'Livraison au client', slaHours: 24 },
        ],
      },
    },
    update: {},
  });

  const wfId = (kind: 'standard' | 'simple' | 'foncier_technique') =>
    kind === 'foncier_technique' ? foncierTechnique.id : kind === 'standard' ? standard.id : simple.id;

  const services: ReferenceData['services'] = {};
  const service = async (code: string, refCode: string, name: string, defaultSlaDays: number, wf: string, checklist: [string, boolean][], requiredDocumentClassCodes: string[], previousNames: string[] = []) => {
    const existing = await prisma.serviceType.findUnique({ where: { code } });
    const st = existing ?? (await prisma.serviceType.create({ data: { code, refCode, name, defaultSlaDays, workflowTemplateId: wf, requiredDocumentClassCodes } }));
    // Code court de numérotation : renseigné s'il manque, jamais modifié ensuite (références déjà émises).
    if (existing && !existing.refCode) await prisma.serviceType.update({ where: { id: st.id }, data: { refCode } });
    // Un cabinet peut avoir adapté sa checklist : on ne l'écrase que lors de la création.
    if (!existing) await prisma.serviceChecklistItem.createMany({ data: checklist.map(([label, mandatory], i) => ({ serviceTypeId: st.id, label, mandatory, position: i + 1 })) });
    // Libellé renommé dans le catalogue : suivi seulement si le cabinet ne l'avait pas personnalisé.
    else if (existing.name !== name && previousNames.includes(existing.name)) await prisma.serviceType.update({ where: { id: st.id }, data: { name } });
    services[code] = { id: st.id, defaultSlaDays: st.defaultSlaDays };
  };
  // Catalogue de types de dossiers adapté au profil métier (Foncier, BTP/Archi, Juridique, Générique).
  for (const tpl of sectorServiceTemplates(profile.code)) {
    await service(tpl.code, tpl.refCode, tpl.name, tpl.defaultSlaDays, wfId(tpl.workflow), tpl.checklist, tpl.requiredDocumentClassCodes, tpl.previousNames ?? []);
  }

  // Mises à jour versionnées du catalogue Foncier (appliquées une seule fois aux cabinets existants).
  const CATALOGUE_KEY = 'referentiels.catalogue_version';
  const CATALOGUE_VERSION = 3;
  const catalogue = await prisma.setting.findUnique({ where: { key: CATALOGUE_KEY } });
  const currentCatVersion = Number(catalogue?.value ?? 1);
  if (profile.code === 'FONCIER' && currentCatVersion < 2) {
    await prisma.serviceType.updateMany({ where: { code: { in: ['BORNAGE', 'LOTISSEMENT', 'LEVE_TOPO', 'ACD', 'CERTIFICAT_FONCIER'] } }, data: { active: false } });
  }
  if (profile.code === 'FONCIER' && currentCatVersion < 3) {
    // Aligne les 5 types de dossiers techniques fonciers sur la procédure préalable terrain (Reconnaissance → Levé → Traitement → Plan → Montage).
    await prisma.serviceType.updateMany({
      where: {
        code: { in: ['MORCELLEMENT', 'FUSION', 'IMMATRICULATION', 'COPROPRIETE', 'CERT_LOCALISATION'] },
        workflowTemplateId: { in: [standard.id, simple.id] },
      },
      data: { workflowTemplateId: foncierTechnique.id },
    });
  }
  if (profile.code === 'FONCIER' && currentCatVersion < CATALOGUE_VERSION) {
    await prisma.setting.upsert({
      where: { key: CATALOGUE_KEY },
      create: { key: CATALOGUE_KEY, value: CATALOGUE_VERSION, description: 'Référentiels : version du catalogue de prestations appliquée par la plateforme (interne)' },
      update: { value: CATALOGUE_VERSION },
    });
  }

  log('Classes documentaires & checklists de contrôle');
  const DOC_CLASSES: [string, string, number | null, boolean][] = [
    ['PIECE_IDENTITE', 'Pièce d’identité', 10, true],
    ['TITRE_PROPRIETE', 'Titre de propriété (TF, ACD, certificat foncier, lettre d’attribution) / acte', null, true],
    ['CONTRAT_ACTE', 'Contrat, acte ou pièce juridique', 30, true],
    ['PLAN_SITUATION', 'Extrait topographique / plan de situation', null, false],
    ['PLAN_ETUDE', 'Plan architectural / d’étude technique', 30, false],
    ['DOSSIER_TECHNIQUE', 'Dossier technique / mémoire / étude', 30, false],
    ['PROCES_VERBAL', 'Procès-verbal / constat / réception', 30, false],
    ['PV_BORNAGE', 'Procès-verbal de bornage', null, false],
    ['PLAN_TOPO', 'Plan topographique / de bornage', null, false],
    ['CALCULS', 'Notes de calcul et coordonnées', null, false],
    ['TABLEAU_LOTS', 'Tableau des lots et quotes-parts (copropriété)', null, false],
    ['CERTIFICAT', 'Certificat de localisation / attestation délivrée', null, false],
    ['RAPPORT_CONTROLE', 'Rapport de contrôle qualité', null, false],
    ['PHOTO_TERRAIN', 'Photo de terrain (géolocalisée)', null, false],
    ['CORRESPONDANCE', 'Correspondance', 5, false],
    ['AUTRE', 'Autre document', null, false],
  ];
  for (const [code, name, retentionYears, confidentialByDefault] of DOC_CLASSES) {
    await prisma.documentClass.upsert({ where: { code }, create: { code, name, retentionYears, confidentialByDefault }, update: {} });
  }
  const checklist = async (code: string, name: string, stepCode: string, items: [string, boolean, Severity][], serviceTypeId?: string | null, description?: string | null) => {
    if (await prisma.controlChecklist.findUnique({ where: { code } })) return;
    await prisma.controlChecklist.create({
      data: {
        code,
        name,
        description: description ?? null,
        serviceTypeId: serviceTypeId ?? null,
        stepCode,
        items: { create: items.map(([label, mandatory, severity], i) => ({ position: i + 1, label, mandatory, severity })) },
      },
    });
  };
  await checklist('CTRL-RECONNAISSANCE', 'Reconnaissance du site (préalable terrain)', 'RECONNAISSANCE', [
    ['Existence réelle du lot ou de la parcelle vérifiée sur site', true, 'CRITIQUE'],
    ['Localisation exacte du bien confirmée', true, 'CRITIQUE'],
    ['Limites apparentes de la propriété identifiées', true, 'MAJEURE'],
    ['Existence des bornes vérifiée', true, 'CRITIQUE'],
    ['État et position des bornes existantes relevés', true, 'MAJEURE'],
    ['Constructions présentes sur le terrain recensées', true, 'MAJEURE'],
    ['Éventuelles occupations ou emprises constatées et notées', true, 'CRITIQUE'],
    ['Concordance entre les documents fournis et la réalité du terrain vérifiée', true, 'CRITIQUE'],
  ], null, 'Vérifications préalables obligatoires sur le terrain avant le levé et le montage du dossier technique.');
  await checklist('CTRL-LEVE', 'Levé des bornes et des limites', 'LEVE', [
    ['Bornes existantes recherchées, identifiées et levées', true, 'CRITIQUE'],
    ['Géométrie du terrain contrôlée', true, 'CRITIQUE'],
    ['Dimensions et superficie vérifiées', true, 'MAJEURE'],
    ['Coordonnées des points déterminées et rattachées', true, 'CRITIQUE'],
    ['Écarts éventuels entre les documents et la situation physique détectés et notés', true, 'MAJEURE'],
    ['En cas d’absence de certaines bornes, situation analysée et documentée avant poursuite du dossier', true, 'CRITIQUE'],
  ], null, 'Contrôle du levé topographique et documentation obligatoire en cas de bornes manquantes.');
  if (services.CERT_LOCALISATION) {
    await checklist('CTRL-LEVE-CDL', 'Mesures terrain — Certificat de localisation', 'LEVE', [
      ['Mesures du terrain effectuées', true, 'CRITIQUE'],
      ['Limites et dimensions de la parcelle relevées', true, 'CRITIQUE'],
      ['Constructions existantes mesurées et positionnées', true, 'CRITIQUE'],
      ['Différentes parties de la maison mesurées et décrites', true, 'MAJEURE'],
      ['Pièces et compartiments nécessaires à la description du bâtiment relevés', true, 'MAJEURE'],
      ['Accès et autres éléments physiques utiles à la localisation relevés', true, 'MAJEURE'],
      ['En cas d’absence de certaines bornes, situation analysée et documentée avant poursuite', true, 'CRITIQUE'],
    ], services.CERT_LOCALISATION.id, 'Mesures terrain spécifiques permettant de représenter fidèlement le terrain et les constructions existantes.');
  }
  await checklist('CTRL-TRAITEMENT', 'Contrôle et traitement des données', 'TRAITEMENT', [
    ['Coordonnées des bornes cohérentes avec le levé de terrain', true, 'CRITIQUE'],
    ['Superficie calculée conforme au titre (tolérance réglementaire)', true, 'MAJEURE'],
    ['Écarts documents / réalité physique et bornes manquantes dûment analysés', true, 'CRITIQUE'],
    ['Plan coté, orienté, avec échelle et légende prêt pour élaboration', true, 'MAJEURE'],
    ['Numérotation des bornes conforme aux constats terrain', true, 'MAJEURE'],
  ]);
  await checklist('CTRL-BUREAU', 'Contrôle des calculs et plans', 'BUREAU', [
    ['Coordonnées des bornes cohérentes avec le levé de terrain', true, 'CRITIQUE'],
    ['Superficie calculée conforme au titre (tolérance réglementaire)', true, 'MAJEURE'],
    ['Plan coté, orienté, avec échelle et légende', true, 'MAJEURE'],
    ['Numérotation des bornes conforme au procès-verbal', true, 'MAJEURE'],
    ['Cartouche et mentions légales complets', false, 'MINEURE'],
  ]);
  await checklist('CTRL-REALISATION', 'Contrôle de la réalisation (levé, certificat de localisation)', 'REALISATION', [
    ['Emprise levée en totalité', true, 'CRITIQUE'],
    ['Rattachement au système de référence géodésique', true, 'MAJEURE'],
    ['Plan lisible, daté et signé', false, 'MINEURE'],
  ]);

  log('Catégories de coûts');
  const COST_CATEGORIES: [string, string, CostKind][] = [
    ['PERSONNEL', 'Personnel (temps imputé)', 'PERSONNEL'],
    ['TERRAIN', 'Missions et déplacements terrain', 'TERRAIN'],
    ['TRANSPORT', 'Transport, véhicules et carburant', 'TRANSPORT'],
    ['MATERIEL', 'Matériel, location et consommables', 'MATERIEL'],
    ['SOUS_TRAITANCE', 'Sous-traitance et prestataires', 'SOUS_TRAITANCE'],
    ['ADMINISTRATIF', 'Droits, formalités et frais administratifs', 'ADMINISTRATIF'],
    ['AUTRE', 'Autres frais', 'AUTRE'],
  ];
  for (const [i, [code, name, kind]] of COST_CATEGORIES.entries()) {
    await prisma.costCategory.upsert({ where: { code }, create: { code, name, kind, position: i + 1 }, update: {} });
  }

  log('Paramètres');
  const center = cityCenter(opts.city);
  for (const [key, value, description] of DEFAULT_SETTING_VALUES) {
    const v = key === 'sig.default_lat' ? center[0] : key === 'sig.default_lng' ? center[1] : value;
    await prisma.setting.upsert({ where: { key }, create: { key, value: v as never, description }, update: {} });
  }

  log('Couches cartographiques');
  const LAYERS: [string, string, string, string, number][] = [
    ['OSM', 'OpenStreetMap', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© les contributeurs OpenStreetMap', 1],
    ['ESRI_SAT', 'Imagerie satellite (Esri)', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Tiles © Esri — Source : Esri, Maxar, Earthstar Geographics', 2],
    ['OPENTOPO', 'OpenTopoMap (relief)', 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', '© OpenStreetMap, SRTM · style © OpenTopoMap (CC-BY-SA)', 3],
  ];
  for (const [code, name, url, attribution, position] of LAYERS) {
    await prisma.mapLayer.upsert({ where: { code }, create: { code, name, type: 'XYZ', url, attribution, isBaseLayer: true, position, maxZoom: 19 }, update: {} });
  }

  log('Jours fériés ivoiriens (ADM-CB-06)');
  const currentYear = new Date().getUTCFullYear();
  for (const y of [currentYear, currentYear + 1]) {
    for (const h of ciDefaultHolidays(y)) {
      const dt = new Date(`${h.date}T00:00:00Z`);
      await prisma.holiday.upsert({ where: { date: dt }, create: { date: dt, name: h.name, category: h.category, active: true }, update: {} });
    }
  }

  return { roleIds, workflows: { standard: standard.id, simple: simple.id, foncierTechnique: foncierTechnique.id }, services };
}

export interface CabinetStructure {
  branchId: string;
  branchCode: string;
  orgUnitId: string;
}

/** Siège et Direction générale d'un nouveau cabinet (le cabinet complète ensuite son organigramme). */
export async function ensureCabinetStructure(prisma: PrismaClient, input: { city?: string | null; address?: string | null; phone?: string | null }): Promise<CabinetStructure> {
  const branch = await prisma.branch.upsert({ where: { code: 'SG' }, create: { code: 'SG', name: 'Siège', city: input.city ?? null, address: input.address ?? null, phone: input.phone ?? null, isHeadOffice: true }, update: {} });
  const unit = await prisma.orgUnit.upsert({ where: { code: 'DG' }, create: { code: 'DG', name: 'Direction Générale', type: 'SIEGE', branchId: branch.id }, update: {} });
  return { branchId: branch.id, branchCode: branch.code, orgUnitId: unit.id };
}

/** Compte administrateur du cabinet (le Géomètre-Expert titulaire en général) : rôles ADMIN + GEOMETRE_EXPERT. */
export async function ensureCabinetAdmin(
  prisma: PrismaClient,
  input: { email: string; firstName: string; lastName: string; passwordHash: string; jobTitle?: string | null; phone?: string | null; mustChangePassword: boolean },
  structure: CabinetStructure,
  roleIds: Record<string, string>,
): Promise<string> {
  const email = input.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });
  const user =
    existing ??
    (await prisma.user.create({
      data: {
        email,
        passwordHash: input.passwordHash,
        firstName: input.firstName,
        lastName: input.lastName,
        jobTitle: input.jobTitle ?? 'Géomètre-Expert, gérant du cabinet',
        phone: input.phone ?? null,
        hierarchyLevel: 'DG',
        orgUnitId: structure.orgUnitId,
        branchId: structure.branchId,
        mustChangePassword: input.mustChangePassword,
        roles: { create: [{ roleId: roleIds.ADMIN }, { roleId: roleIds.GEOMETRE_EXPERT }] },
      },
    }));
  await prisma.orgUnit.updateMany({ where: { id: structure.orgUnitId, managerId: null }, data: { managerId: user.id } });
  return user.id;
}
