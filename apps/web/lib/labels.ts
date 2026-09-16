import type { AssignmentRole, AssignmentStatus, ControlItemResult, CostKind, DossierStatus, EscalationTrigger, Flag, InvoiceStatus, LandObjectRole, LandObjectType, NotificationCategory, ObservationStatus, OriginCode, PaymentMethod, Priority, Severity, StepStatus } from './types';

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
  SUCCURSALE: 'Succursale',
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
  'AI.SIGNAL_RAISED': 'Alerte préventive de l’assistant IA',
  'AI.SIGNAL_DISMISSED': 'Signal IA écarté',
  'AI.DAILY_BRIEF_SENT': 'Synthèse quotidienne envoyée',
  'AI.LLM_REQUEST': 'Appel au modèle de langage externe',
  'AUTH.LOGIN_SUCCESS': 'Connexion',
  'AUTH.LOGIN_FAILED': 'Échec de connexion',
  'AUTH.LOGOUT': 'Déconnexion',
  'AUTH.PASSWORD_CHANGED': 'Mot de passe modifié',
  'ADMIN.CREATED': 'Création (administration)',
  'ADMIN.UPDATED': 'Modification (administration)',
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
