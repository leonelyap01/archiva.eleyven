import type { AssignmentRole, AssignmentStatus, Attendance, BoundarySignature, BoundaryStatus, ControlItemResult, ConvocationChannel, CostKind, DossierState, DossierStatus, EscalationTrigger, Flag, InvoiceStatus, LandObjectRole, LandObjectType, MailChannel, MailStatus, NotificationCategory, ObservationStatus, MilestoneStatus, OriginCode, ParcelAlert, ParcelNature, PartyProofKind, PartyRole, PartyType, PaymentMethod, PhysicalFileStatus, Priority, Severity, StepStatus, TransmittalChannel, TransmittalStatus } from './types';

export const costKindLabel: Record<CostKind, string> = { PERSONNEL: 'Personnel', TERRAIN: 'Terrain', TRANSPORT: 'Transport', MATERIEL: 'Matériel', SOUS_TRAITANCE: 'Sous-traitance', ADMINISTRATIF: 'Administratif', AUTRE: 'Autre' };
export const invoiceStatusLabel: Record<InvoiceStatus | 'IMPAYEE', string> = { BROUILLON: 'Brouillon', EMISE: 'Émise', PARTIELLEMENT_PAYEE: 'Partiellement payée', PAYEE: 'Payée', IMPAYEE: 'Impayée (échue)', ANNULEE: 'Annulée' };
export const invoiceStatusClass: Record<InvoiceStatus | 'IMPAYEE', string> = {
  BROUILLON: 'border-slate-200 bg-slate-50 text-slate-600',
  EMISE: 'border-sky-200 bg-sky-50 text-sky-800',
  PARTIELLEMENT_PAYEE: 'border-amber-200 bg-amber-50 text-amber-800',
  PAYEE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  IMPAYEE: 'border-red-200 bg-red-50 text-red-800',
  ANNULEE: 'border-slate-200 bg-slate-100 text-slate-500',
};
export const paymentMethodLabel: Record<PaymentMethod, string> = { ESPECES: 'Espèces', VIREMENT: 'Virement', CHEQUE: 'Chèque', MOBILE_MONEY: 'Mobile money', AUTRE: 'Autre' };
export const fmtPct = (v?: number | null) => (v === null || v === undefined ? '—' : `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`);
export const fmtArea = (v?: number | string | null) => (v === null || v === undefined || v === '' ? '—' : Number(v) >= 10_000 ? `${(Number(v) / 10_000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha` : `${Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} m²`);
export const landTypeLabel: Record<LandObjectType, string> = { PARCELLE: 'Parcelle', LOT: 'Lot', ILOT: 'Îlot', EMPRISE: 'Emprise', POINT: 'Point / borne', AUTRE: 'Autre' };
export const landRoleLabel: Record<LandObjectRole, string> = { PRINCIPAL: 'Objet principal', VOISIN: 'Riverain', RESULTAT: 'Résultat (lot créé)', REFERENCE: 'Référence' };
export const parcelNatureLabel: Record<ParcelNature, string> = { URBAINE: 'Urbaine', PERIURBAINE: 'Périurbaine', RURALE: 'Rurale' };
export const officialRefLabel = { titleNumber: 'Titre foncier', acdNumber: 'ACD', landCertificate: 'Certificat foncier', allocationLetter: 'Lettre d’attribution', blockNumber: 'Îlot', lotNumber: 'Lot', cadastralRef: 'Réf. cadastrale' } as const;
export const parcelAlertLabel: Record<ParcelAlert['code'], string> = { DUPLICATE_REFERENCE: 'Référence en double', CONCURRENT_PROCEDURE: 'Procédures concurrentes', DISPUTE: 'Litige déclaré', INVALID_FORMAT: 'Format invalide', OVERLAP: 'Chevauchement' };
export const alertSeverityClass: Record<ParcelAlert['severity'], string> = { CRITICAL: 'border-red-200 bg-red-50 text-red-800', WARNING: 'border-amber-200 bg-amber-50 text-amber-800', INFO: 'border-sky-200 bg-sky-50 text-sky-800' };
export const partyTypeLabel: Record<PartyType, string> = { PERSONNE_PHYSIQUE: 'Personne physique', PERSONNE_MORALE: 'Personne morale', ADMINISTRATION: 'Administration' };
export const partyRoleLabel: Record<PartyRole, string> = { DEMANDEUR: 'Demandeur', PROPRIETAIRE: 'Propriétaire', COINDIVISAIRE: 'Co-indivisaire', AYANT_DROIT: 'Ayant droit', USUFRUITIER: 'Usufruitier', VENDEUR: 'Vendeur', ACQUEREUR: 'Acquéreur', MANDATAIRE: 'Mandataire', OCCUPANT: 'Occupant', RIVERAIN: 'Riverain' };
export const proofKindLabel: Record<PartyProofKind, string> = { PIECE_IDENTITE: 'Pièce d’identité', ACTE_NOTORIETE: 'Acte de notoriété', JUGEMENT_HEREDITE: 'Jugement d’hérédité', PROCURATION: 'Procuration', STATUTS: 'Statuts', RCCM: 'Extrait RCCM', TITRE_PROPRIETE: 'Titre de propriété', AUTRE: 'Autre justificatif' };
export const milestoneStatusClass: Record<MilestoneStatus, string> = {
  A_DEPOSER: 'border-slate-200 bg-slate-50 text-slate-700',
  DEPOSE: 'border-sky-200 bg-sky-50 text-sky-800',
  EN_INSTRUCTION: 'border-sky-200 bg-sky-50 text-sky-800',
  COMPLEMENT_DEMANDE: 'border-amber-200 bg-amber-50 text-amber-800',
  AVIS_FAVORABLE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  AVIS_DEFAVORABLE: 'border-red-200 bg-red-50 text-red-800',
  DELIVRE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  REJETE: 'border-red-200 bg-red-50 text-red-800',
  EN_RECOURS: 'border-amber-200 bg-amber-50 text-amber-800',
  ABANDONNE: 'border-slate-200 bg-slate-100 text-slate-500',
};
export const milestoneStatusLabel: Record<MilestoneStatus, string> = { A_DEPOSER: 'À déposer', DEPOSE: 'Déposé', EN_INSTRUCTION: 'En instruction', COMPLEMENT_DEMANDE: 'Complément demandé', AVIS_FAVORABLE: 'Avis favorable', AVIS_DEFAVORABLE: 'Avis défavorable', DELIVRE: 'Délivré', REJETE: 'Rejeté', EN_RECOURS: 'En recours', ABANDONNE: 'Abandonné' };
export const transmittalStatusClass: Record<TransmittalStatus, string> = {
  PREPARE: 'border-slate-200 bg-slate-50 text-slate-700',
  EMIS: 'border-sky-200 bg-sky-50 text-sky-800',
  RECU: 'border-sky-200 bg-sky-50 text-sky-800',
  EN_EXAMEN: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  ACCEPTE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  ACCEPTE_RESERVES: 'border-amber-200 bg-amber-50 text-amber-800',
  REFUSE: 'border-red-200 bg-red-50 text-red-800',
  CLOS: 'border-slate-200 bg-slate-100 text-slate-600',
  ANNULE: 'border-slate-200 bg-slate-100 text-slate-500',
};
export const transmittalChannelLabel: Record<TransmittalChannel, string> = { PLATEFORME: 'Plateforme', LIEN_SECURISE: 'Lien sécurisé', DEPOT_PHYSIQUE: 'Dépôt physique', COURRIER: 'Courrier', EMAIL: 'E-mail' };
export const physicalStatusClass: Record<PhysicalFileStatus, string> = { EN_PLACE: 'border-emerald-200 bg-emerald-50 text-emerald-800', PRETE: 'border-sky-200 bg-sky-50 text-sky-800', EGAREE: 'border-red-200 bg-red-50 text-red-800' };
export const mailChannelLabel: Record<MailChannel, string> = { POSTE: 'Poste', RECOMMANDE: 'Recommandé', MAIN_PROPRE: 'Remise en main propre', COURSIER: 'Coursier', EMAIL: 'E-mail', DEPOT_GUICHET: 'Dépôt au guichet', AUTRE: 'Autre' };
export const mailStatusLabel: Record<MailStatus, string> = { A_TRAITER: 'À traiter', EN_COURS: 'En cours', REPONDU: 'Répondu', ENVOYE: 'Envoyé', CLASSE: 'Classé' };
export const mailStatusClass: Record<MailStatus, string> = { A_TRAITER: 'border-amber-200 bg-amber-50 text-amber-800', EN_COURS: 'border-sky-200 bg-sky-50 text-sky-800', REPONDU: 'border-emerald-200 bg-emerald-50 text-emerald-800', ENVOYE: 'border-emerald-200 bg-emerald-50 text-emerald-800', CLASSE: 'border-slate-200 bg-slate-50 text-slate-700' };
export const fmtDuration = (ms?: number | null) => { if (!ms || ms < 60_000) return '—'; const d = Math.floor(ms / 86_400_000); const h = Math.floor((ms % 86_400_000) / 3_600_000); return d ? `${d} j${h ? ` ${h} h` : ''}` : `${h || 1} h`; };
export const partyName = (p?: { name: string; firstName?: string | null } | null) => (p ? (p.firstName ? `${p.name} ${p.firstName}` : p.name) : '—');
export const dossierStatusColor: Record<DossierStatus, string> = { EN_QUALIFICATION: '#d97706', EN_COURS: '#0369a1', TERMINE: '#059669', ANNULE: '#64748b' };

export const severityLabel: Record<Severity, string> = { MINEURE: 'Mineure', MAJEURE: 'Majeure', CRITIQUE: 'Critique' };
export const severityClass: Record<Severity, string> = {
  MINEURE: 'border-slate-200 bg-slate-50 text-slate-600',
  MAJEURE: 'border-orange-200 bg-orange-50 text-orange-800',
  CRITIQUE: 'border-red-200 bg-red-50 text-red-800',
};
export const observationStatusLabel: Record<ObservationStatus, string> = {
  OUVERTE: 'Ouverte',
  EN_CORRECTION: 'En correction',
  CORRIGEE: 'Corrigée — à contre-contrôler',
  VERIFIEE: 'Vérifiée',
  CLOTUREE: 'Close',
};
export const observationStatusClass: Record<ObservationStatus, string> = {
  OUVERTE: 'border-red-200 bg-red-50 text-red-800',
  EN_CORRECTION: 'border-amber-200 bg-amber-50 text-amber-800',
  CORRIGEE: 'border-violet-200 bg-violet-50 text-violet-800',
  VERIFIEE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  CLOTUREE: 'border-slate-200 bg-slate-100 text-slate-600',
};
export const itemResultLabel: Record<ControlItemResult, string> = { NON_VERIFIE: 'Non vérifié', CONFORME: 'Conforme', NON_CONFORME: 'Non conforme', NON_APPLICABLE: 'N/A' };

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}

export const dossierStatusLabel: Record<DossierStatus, string> = {
  EN_QUALIFICATION: 'En qualification',
  EN_COURS: 'En cours',
  TERMINE: 'Terminé',
  ANNULE: 'Annulé',
};
export const dossierStatusClass: Record<DossierStatus, string> = {
  EN_QUALIFICATION: 'border-amber-200 bg-amber-50 text-amber-800',
  EN_COURS: 'border-sky-200 bg-sky-50 text-sky-800',
  TERMINE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  ANNULE: 'border-slate-200 bg-slate-100 text-slate-600',
};

/** États du dossier, CDC v2.2 §6.2 : code E01–E25 et libellé. */
export const dossierStateInfo: Record<DossierState, { code: string; label: string; tone: 'draft' | 'active' | 'review' | 'wait' | 'done' | 'closed' | 'alert' }> = {
  CREE: { code: 'E01', label: 'Créé (brouillon)', tone: 'draft' },
  RECU: { code: 'E02', label: 'Reçu (complet)', tone: 'draft' },
  INCOMPLET: { code: 'E03', label: 'Incomplet', tone: 'wait' },
  EN_AFFECTATION: { code: 'E04', label: 'En cours d’affectation', tone: 'draft' },
  AFFECTE: { code: 'E05', label: 'Affecté', tone: 'active' },
  EN_TRAITEMENT: { code: 'E06', label: 'En traitement', tone: 'active' },
  EN_ATTENTE: { code: 'E07', label: 'En attente', tone: 'wait' },
  CONTROLE_QUALITE: { code: 'E08', label: 'Contrôle qualité', tone: 'review' },
  CORRECTION_DEMANDEE: { code: 'E09', label: 'Correction demandée', tone: 'alert' },
  CORRIGE: { code: 'E10', label: 'Corrigé', tone: 'review' },
  VALIDE: { code: 'E11', label: 'Validé', tone: 'review' },
  ATTENTE_SIGNATURE: { code: 'E12', label: 'En attente de signature', tone: 'review' },
  SIGNE: { code: 'E13', label: 'Signé', tone: 'done' },
  PRET_A_LIVRER: { code: 'E14', label: 'Prêt à être livré', tone: 'done' },
  LIVRE: { code: 'E15', label: 'Livré', tone: 'done' },
  ARCHIVE: { code: 'E16', label: 'Archivé', tone: 'closed' },
  SUSPENDU: { code: 'E17', label: 'Suspendu', tone: 'alert' },
  REJETE: { code: 'E18', label: 'Rejeté', tone: 'alert' },
  ANNULE: { code: 'E19', label: 'Annulé / abandonné', tone: 'closed' },
  REOUVERT: { code: 'E20', label: 'Réouvert', tone: 'active' },
  ATTENTE_TIERS: { code: 'E21', label: 'En attente d’un tiers', tone: 'wait' },
  LITIGE: { code: 'E22', label: 'Opposition / litige', tone: 'alert' },
  ACCOMPAGNEMENT: { code: 'E23', label: 'Livré, accompagnement en cours', tone: 'done' },
  EN_GARANTIE: { code: 'E24', label: 'En garantie', tone: 'done' },
  CLOS: { code: 'E25', label: 'Clos', tone: 'closed' },
};
export const dossierStateToneClass: Record<'draft' | 'active' | 'review' | 'wait' | 'done' | 'closed' | 'alert', string> = {
  draft: 'border-amber-200 bg-amber-50 text-amber-800',
  active: 'border-sky-200 bg-sky-50 text-sky-800',
  review: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  wait: 'border-orange-200 bg-orange-50 text-orange-800',
  done: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  closed: 'border-slate-200 bg-slate-100 text-slate-600',
  alert: 'border-red-200 bg-red-50 text-red-700',
};
export const ALL_DOSSIER_STATES = Object.keys(dossierStateInfo) as DossierState[];
export const stateLabel = (s: DossierState) => `${dossierStateInfo[s].code} ${dossierStateInfo[s].label}`;

export const assignmentStatusLabel: Record<AssignmentStatus, string> = {
  OUVERT: 'À recevoir',
  RECU: 'Reçu',
  EN_COURS: 'En cours',
  EN_ATTENTE: 'En attente',
  BLOQUE: 'Bloqué',
  A_CONTROLER: 'À contrôler',
  A_CORRIGER: 'À corriger',
  EN_VALIDATION: 'En validation',
  VALIDE: 'Validé',
  TERMINE: 'Terminé',
  ANNULE: 'Annulé',
};
export const assignmentStatusClass: Record<AssignmentStatus, string> = {
  OUVERT: 'border-slate-200 bg-slate-50 text-slate-600',
  RECU: 'border-sky-200 bg-sky-50 text-sky-800',
  EN_COURS: 'border-blue-200 bg-blue-50 text-blue-800',
  EN_ATTENTE: 'border-amber-200 bg-amber-50 text-amber-800',
  BLOQUE: 'border-red-200 bg-red-50 text-red-800',
  A_CONTROLER: 'border-violet-200 bg-violet-50 text-violet-800',
  A_CORRIGER: 'border-orange-200 bg-orange-50 text-orange-800',
  EN_VALIDATION: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800',
  VALIDE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  TERMINE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  ANNULE: 'border-slate-200 bg-slate-100 text-slate-500',
};

export const stepStatusLabel: Record<StepStatus, string> = { A_VENIR: 'À venir', ACTIVE: 'Active', TERMINEE: 'Terminée', ANNULEE: 'Annulée' };

export const roleLabel: Record<AssignmentRole, string> = {
  EXECUTANT: 'Exécutant',
  CONTROLEUR: 'Contrôleur',
  VALIDEUR: 'Valideur',
  OBSERVATEUR: 'Observateur',
  SUPPLEANT: 'Suppléant',
};

export const priorityLabel: Record<Priority, string> = { BASSE: 'Basse', NORMALE: 'Normale', HAUTE: 'Haute', CRITIQUE: 'Critique' };
export const priorityClass: Record<Priority, string> = {
  BASSE: 'border-slate-200 bg-slate-50 text-slate-500',
  NORMALE: 'border-slate-200 bg-white text-slate-600',
  HAUTE: 'border-orange-200 bg-orange-50 text-orange-800',
  CRITIQUE: 'border-red-200 bg-red-50 text-red-800',
};

export const originLabel: Record<OriginCode, string> = {
  SIEGE: 'Siège',
  SUCCURSALE: 'Agence',
  CLIENT: 'Client direct',
  RECOMMANDATION: 'Recommandation',
  PARTENAIRE: 'Partenaire',
  APPORTEUR: 'Apporteur',
  INTERNE: 'Interne',
};

export const flagLabel: Record<Flag, string> = {
  overdue: 'En retard',
  atRisk: 'SLA à risque',
  inactive: 'Sans activité',
  blocked: 'Blocage prolongé',
  waitingLong: 'Attente longue',
  controlLate: 'Contrôle en retard',
  correctionLate: 'Correction en retard',
  validationLate: 'Validation en retard',
  notReceived: 'Non prise en charge',
  repeatedCorrections: 'Corrections répétées',
};
export const flagClass: Record<Flag, string> = {
  overdue: 'border-red-200 bg-red-50 text-red-800',
  atRisk: 'border-orange-200 bg-orange-50 text-orange-800',
  inactive: 'border-slate-300 bg-slate-100 text-slate-700',
  blocked: 'border-red-200 bg-red-50 text-red-800',
  waitingLong: 'border-amber-200 bg-amber-50 text-amber-800',
  controlLate: 'border-violet-200 bg-violet-50 text-violet-800',
  correctionLate: 'border-orange-200 bg-orange-50 text-orange-800',
  validationLate: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800',
  notReceived: 'border-sky-200 bg-sky-50 text-sky-800',
  repeatedCorrections: 'border-orange-200 bg-orange-50 text-orange-800',
};

export const triggerLabel: Record<EscalationTrigger, string> = {
  NOT_RECEIVED: 'Non prise en charge',
  SLA_NEAR: 'SLA proche',
  SLA_OVERDUE: 'SLA dépassé',
  INACTIVE: 'Sans activité',
  BLOCKED: 'Blocage prolongé',
  WAITING_LONG: 'Attente longue',
  CONTROL_LATE: 'Contrôle en retard',
  CORRECTION_LATE: 'Correction en retard',
  VALIDATION_LATE: 'Validation en retard',
  REPEATED_CORRECTIONS: 'Corrections répétées',
};

export const categoryLabel: Record<NotificationCategory, string> = {
  DOSSIER: 'Dossier',
  WORKFLOW: 'Affectation',
  CONTROLE: 'Contrôle',
  VALIDATION: 'Validation',
  ESCALADE: 'Escalade',
  ATTENTION: 'Attention',
  FINANCE: 'Finance',
  SYSTEME: 'Système',
  SYNTHESE: 'Assistant IA',
};
export const categoryClass: Record<NotificationCategory, string> = {
  DOSSIER: 'bg-sky-100 text-sky-700',
  WORKFLOW: 'bg-brand-100 text-brand-700',
  CONTROLE: 'bg-violet-100 text-violet-700',
  VALIDATION: 'bg-fuchsia-100 text-fuchsia-700',
  ESCALADE: 'bg-red-100 text-red-700',
  ATTENTION: 'bg-amber-100 text-amber-800',
  FINANCE: 'bg-emerald-100 text-emerald-800',
  SYSTEME: 'bg-slate-100 text-slate-600',
  SYNTHESE: 'bg-indigo-50 text-indigo-700',
};

export const eventTypeLabel: Record<string, string> = {
  'DOSSIER.CREATED': 'Dossier créé',
  'DOSSIER.UPDATED': 'Dossier modifié',
  'DOSSIER.CHECKLIST_UPDATED': 'Checklist mise à jour',
  'DOSSIER.QUALIFIED': 'Qualification validée',
  'DOSSIER.OWNER_CHANGED': 'Propriétaire modifié',
  'DOSSIER.CLOSED': 'Dossier terminé',
  'DOSSIER.CANCELLED': 'Dossier annulé',
  'DOSSIER.REOPENED': 'Dossier réouvert',
  'DOSSIER.STATE_CHANGED': 'Changement d’état',
  'STEP.ACTIVATED': 'Étape activée',
  'STEP.COMPLETED': 'Étape terminée',
  'STEP.RESPONSIBLE_CHANGED': 'Responsable d’étape modifié',
  'ASSIGNMENT.CREATED': 'Affectation créée',
  'ASSIGNMENT.REASSIGNED': 'Réaffectation',
  'ASSIGNMENT.STATUS_CHANGED': 'Changement de statut',
  'DECISION.CONTROL': 'Décision de contrôle',
  'DECISION.VALIDATION': 'Décision de validation',
  'SUPERVISION.ATTENTION_REQUESTED': 'Attention demandée',
  'ESCALATION.CREATED': 'Escalade déclenchée',
  'ESCALATION.RAISED': 'Escalade remontée',
  'ESCALATION.REMINDED': 'Relance d’escalade',
  'ESCALATION.ACKNOWLEDGED': 'Escalade prise en charge',
  'ESCALATION.RESOLVED': 'Escalade résolue',
  'DOCUMENT.CREATED': 'Document déposé',
  'DOCUMENT.VERSION_ADDED': 'Nouvelle version de document',
  'DOCUMENT.UPDATED': 'Document modifié',
  'DOCUMENT.DELETED': 'Document supprimé (logique)',
  'DOCUMENT.DOWNLOADED': 'Document téléchargé',
  'DOCUMENT.VALIDATED': 'Version de document validée',
  'CONTROL.STARTED': 'Contrôle démarré',
  'CONTROL.COMPLETED': 'Contrôle terminé',
  'CONTROL.CANCELLED': 'Contrôle annulé',
  'OBSERVATION.CREATED': 'Observation émise',
  'OBSERVATION.CORRECTED': 'Correction déclarée',
  'OBSERVATION.VERIFIED': 'Correction vérifiée',
  'OBSERVATION.REOPENED': 'Observation rouverte',
  'OBSERVATION.CLOSED': 'Observation close',
  'BUDGET.UPDATED': 'Budget modifié',
  'BUDGET.ALERT': 'Alerte budgétaire',
  'COST.CREATED': 'Coût enregistré',
  'COST.CANCELLED': 'Coût annulé',
  'TIME.CREATED': 'Temps imputé',
  'TIME.CANCELLED': 'Imputation annulée',
  'INVOICE.CREATED': 'Facture préparée',
  'INVOICE.UPDATED': 'Facture modifiée',
  'INVOICE.ISSUED': 'Facture émise',
  'INVOICE.CANCELLED': 'Facture annulée',
  'PAYMENT.RECORDED': 'Règlement enregistré',
  'PAYMENT.CANCELLED': 'Règlement annulé',
  'LAND_OBJECT.CREATED': 'Objet foncier créé',
  'LAND_OBJECT.UPDATED': 'Objet foncier modifié',
  'LAND_OBJECT.ARCHIVED': 'Objet foncier archivé',
  'LAND_OBJECT.LINKED': 'Objet foncier rattaché',
  'LAND_OBJECT.UNLINKED': 'Objet foncier détaché',
  'LAND_OBJECT.IMPORTED': 'Import géographique',
  'LAND_GEOMETRY.VERSION_ADDED': 'Nouvelle géométrie',
  'PARTY.CREATED': 'Partie enregistrée au référentiel',
  'PARTY.UPDATED': 'Fiche de la partie modifiée',
  'PARTY.DEACTIVATED': 'Partie désactivée',
  'PARTY.ADDED_TO_DOSSIER': 'Partie ajoutée au dossier',
  'PARTY.REMOVED_FROM_DOSSIER': 'Partie retirée du dossier',
  'PARTY.PROOF_ADDED': 'Justificatif enregistré',
  'PARTY.PROOF_VERIFIED': 'Justificatif vérifié',
  'MILESTONE.CREATED': 'Jalon externe ouvert',
  'MILESTONE.UPDATED': 'Jalon externe modifié',
  'MILESTONE.STATUS_CHANGED': 'Jalon externe : nouveau statut',
  'TRANSMITTAL.CREATED': 'Bordereau préparé',
  'TRANSMITTAL.UPDATED': 'Bordereau modifié',
  'TRANSMITTAL.ISSUED': 'Bordereau émis',
  'TRANSMITTAL.RECEIVED': 'Bordereau reçu',
  'TRANSMITTAL.REVIEW_STARTED': 'Bordereau en examen',
  'TRANSMITTAL.DECIDED': 'Réponse au bordereau',
  'TRANSMITTAL.CLOSED': 'Bordereau clos',
  'TRANSMITTAL.CANCELLED': 'Bordereau annulé',
  'TRANSMITTAL.REMINDED': 'Relance de bordereau',
  'TRANSMITTAL.ESCALATED': 'Escalade de bordereau',
  'TRANSMITTAL.RESERVE_CORRECTED': 'Réserve corrigée',
  'TRANSMITTAL.RESERVE_LIFTED': 'Réserve levée',
  'PHYSICAL_FILE.CREATED': 'Chemise papier enregistrée',
  'PHYSICAL_FILE.UPDATED': 'Chemise papier modifiée',
  'PHYSICAL_FILE.MOVED': 'Original déplacé',
  'PHYSICAL_FILE.LENT': 'Original sorti',
  'PHYSICAL_FILE.RETURNED': 'Original rendu',
  'PHYSICAL_FILE.LOST': 'Original déclaré égaré',
  'PHYSICAL_FILE.FOUND': 'Original retrouvé',
  'PHYSICAL_LOAN.REMINDED': 'Relance : original à rendre',
  'PHYSICAL_LOAN.ESCALATED': 'Escalade : original non rendu',
  'MAIL.REGISTERED': 'Courrier enregistré',
  'MAIL.UPDATED': 'Courrier modifié',
  'MAIL.STATUS_CHANGED': 'Courrier : changement de statut',
  'MAIL.ATTACHED': 'Courrier numérisé',
  'MAIL.REMINDED': 'Rappel de réponse au courrier',
  'BOUNDARY.CREATED': 'Séance de bornage préparée',
  'BOUNDARY.UPDATED': 'Séance de bornage modifiée',
  'BOUNDARY.INVITEE_ADDED': 'Partie ajoutée au bornage',
  'BOUNDARY.INVITEE_REMOVED': 'Partie retirée du bornage',
  'BOUNDARY.CONVOCATION_SENT': 'Convocation au bornage envoyée',
  'BOUNDARY.CONVOKED': 'Parties convoquées au bornage',
  'BOUNDARY.SESSION_HELD': 'Séance de bornage tenue',
  'BOUNDARY.ATTACHED': 'Pièce rattachée au bornage',
  'BOUNDARY.MINUTES_WRITTEN': 'Procès-verbal de bornage rédigé',
  'BOUNDARY.SURVEYOR_SIGNED': 'PV de bornage signé (géomètre)',
  'BOUNDARY.OTP_SENT': 'Code OTP envoyé pour signature du PV',
  'BOUNDARY.PARTY_SIGNED': 'PV de bornage signé par une partie',
  'BOUNDARY.PARTY_REFUSED': 'Refus de signer le PV de bornage',
  'BOUNDARY.PARTY_CONTESTED': 'Opposition / contestation au bornage',
  'BOUNDARY.OUTCOME': 'Issue du procès-verbal constatée',
  'BOUNDARY.RECONVENED': 'Nouvelle convocation de bornage ouverte',
  'BOUNDARY.CLOSED': 'Bornage contradictoire clos',
  'BOUNDARY.CANCELLED': 'Séance de bornage annulée',
  'AI.SIGNAL_RAISED': 'Alerte préventive de l’assistant IA',
  'AI.SIGNAL_DISMISSED': 'Signal IA écarté',
  'AI.DAILY_BRIEF_SENT': 'Synthèse quotidienne envoyée',
  'AI.LLM_REQUEST': 'Appel au modèle de langage externe',
  'AUTH.LOGIN_SUCCESS': 'Connexion',
  'AUTH.LOGIN_FAILED': 'Échec de connexion',
  'AUTH.LOGOUT': 'Déconnexion',
  'AUTH.PASSWORD_CHANGED': 'Mot de passe modifié',
  'AUTH.MFA_ENABLED': 'Double authentification (MFA) activée',
  'AUTH.MFA_DISABLED': 'Double authentification (MFA) désactivée',
  'AUTH.MFA_FAILED': 'Échec de vérification MFA',
  'AUTH.MFA_RECOVERY_USED': 'Code de secours MFA utilisé',
  'AUTH.MFA_RESET': 'MFA réinitialisée par l’administrateur',
  'ARCHIVE.PACKAGE_SEALED': 'Bordereau de versement probant scellé',
  'ARCHIVE.VERIFIED': 'Intégrité de l’archive probante vérifiée',
  'ADMIN.CREATED': 'Création (administration)',
  'ADMIN.UPDATED': 'Modification (administration)',
};

export const boundaryStatusLabel: Record<BoundaryStatus, string> = {
  PREPARATION: 'En préparation',
  CONVOQUE: 'Parties convoquées',
  SEANCE_TENUE: 'Séance tenue',
  PV_EN_SIGNATURE: 'PV en signature',
  PV_SIGNE: 'PV signé',
  CARENCE: 'PV de carence',
  CONTESTE: 'Contesté',
  CLOS: 'Clos',
  ANNULE: 'Annulé',
};

export const boundaryStatusClass: Record<BoundaryStatus, string> = {
  PREPARATION: 'border-slate-200 bg-slate-50 text-slate-700',
  CONVOQUE: 'border-sky-200 bg-sky-50 text-sky-800',
  SEANCE_TENUE: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  PV_EN_SIGNATURE: 'border-amber-200 bg-amber-50 text-amber-800',
  PV_SIGNE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  CARENCE: 'border-orange-200 bg-orange-50 text-orange-800',
  CONTESTE: 'border-red-200 bg-red-50 text-red-800',
  CLOS: 'border-emerald-300 bg-emerald-100 text-emerald-900',
  ANNULE: 'border-slate-300 bg-slate-100 text-slate-600',
};

export const convocationChannelLabel: Record<ConvocationChannel, string> = {
  COURRIER: 'Courrier',
  RECOMMANDE: 'Recommandé AR',
  MAIN_PROPRE: 'Main propre (décharge)',
  SMS: 'SMS',
  EMAIL: 'E-mail',
};

export const attendanceLabel: Record<Attendance, string> = {
  PRESENT: 'Présent',
  REPRESENTE: 'Représenté',
  ABSENT: 'Absent',
};

export const boundarySignatureLabel: Record<BoundarySignature, string> = {
  EN_ATTENTE: 'En attente',
  SIGNE: 'Signé',
  REFUS: 'Refus de signer',
  CONTESTE: 'Contestation',
};

export const boundarySignatureClass: Record<BoundarySignature, string> = {
  EN_ATTENTE: 'border-slate-200 bg-slate-50 text-slate-600',
  SIGNE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  REFUS: 'border-amber-200 bg-amber-50 text-amber-800',
  CONTESTE: 'border-red-200 bg-red-50 text-red-800',
};

export const markerKindLabel: Record<string, string> = {
  POSEE: 'Borne posée',
  EXISTANTE: 'Borne existante',
  RETROUVEE: 'Borne retrouvée',
  DISPARUE: 'Borne disparue',
};

export const boundaryAttachmentKindLabel: Record<string, string> = {
  CONVOCATION: 'Convocation',
  PHOTO: 'Photo terrain',
  FEUILLE_PRESENCE: 'Feuille de présence',
  PV: 'Procès-verbal',
  PV_CARENCE: 'PV de carence',
  PLAN: 'Plan de bornage',
  AUTRE: 'Autre pièce',
};

export const fullName = (u?: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}` : '—');
export const initials = (u?: { firstName: string; lastName: string } | null) => (u ? `${u.firstName[0] ?? ''}${u.lastName[0] ?? ''}`.toUpperCase() : '?');

const dtf = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const df = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' });
export const fmtDateTime = (v?: string | null) => (v ? dtf.format(new Date(v)) : '—');
export const fmtDate = (v?: string | null) => (v ? df.format(new Date(v)) : '—');
export const fmtMoney = (v?: string | number | null) => (v === null || v === undefined || v === '' ? '—' : `${Number(v).toLocaleString('fr-FR')} FCFA`);

export function relativeTime(v?: string | null): string {
  if (!v) return '—';
  const diff = Date.now() - new Date(v).getTime();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  const sign = diff > 0 ? -1 : 1;
  if (abs < 60_000) return 'à l’instant';
  if (abs < 3_600_000) return rtf.format(sign * Math.round(abs / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(sign * Math.round(abs / 3_600_000), 'hour');
  return rtf.format(sign * Math.round(abs / 86_400_000), 'day');
}
