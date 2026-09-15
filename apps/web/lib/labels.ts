import type { AssignmentRole, AssignmentStatus, DossierStatus, Flag, OriginCode, Priority, StepStatus } from './types';

export const dossierStatusLabel: Record<DossierStatus, string> = {
  EN_QUALIFICATION: 'En qualification',
  EN_COURS: 'En cours',
  TERMINE: 'Terminé',
  ANNULE: 'Annulé',
};
export const dossierStatusClass: Record<DossierStatus, string> = {
  EN_QUALIFICATION: 'bg-amber-100 text-amber-800',
  EN_COURS: 'bg-blue-100 text-blue-800',
  TERMINE: 'bg-emerald-100 text-emerald-800',
  ANNULE: 'bg-slate-200 text-slate-700',
};

export const assignmentStatusLabel: Record<AssignmentStatus, string> = {
  OUVERT: 'Ouvert',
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
  OUVERT: 'bg-slate-100 text-slate-700',
  RECU: 'bg-sky-100 text-sky-800',
  EN_COURS: 'bg-blue-100 text-blue-800',
  EN_ATTENTE: 'bg-amber-100 text-amber-800',
  BLOQUE: 'bg-red-100 text-red-800',
  A_CONTROLER: 'bg-violet-100 text-violet-800',
  A_CORRIGER: 'bg-orange-100 text-orange-800',
  EN_VALIDATION: 'bg-fuchsia-100 text-fuchsia-800',
  VALIDE: 'bg-emerald-100 text-emerald-800',
  TERMINE: 'bg-emerald-100 text-emerald-800',
  ANNULE: 'bg-slate-200 text-slate-600',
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
  BASSE: 'bg-slate-100 text-slate-600',
  NORMALE: 'bg-slate-100 text-slate-700',
  HAUTE: 'bg-orange-100 text-orange-800',
  CRITIQUE: 'bg-red-100 text-red-800',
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
  atRisk: 'À risque (SLA)',
  inactive: 'Sans activité',
  blocked: 'Bloqué',
  waitingLong: 'Attente longue',
  controlLate: 'Contrôle en retard',
  repeatedCorrections: 'Corrections répétées',
};
export const flagClass: Record<Flag, string> = {
  overdue: 'bg-red-100 text-red-800',
  atRisk: 'bg-orange-100 text-orange-800',
  inactive: 'bg-slate-200 text-slate-700',
  blocked: 'bg-red-100 text-red-800',
  waitingLong: 'bg-amber-100 text-amber-800',
  controlLate: 'bg-violet-100 text-violet-800',
  repeatedCorrections: 'bg-orange-100 text-orange-800',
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
};

export const fullName = (u?: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}` : '—');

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
  if (abs < 3_600_000) return rtf.format(sign * Math.round(abs / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(sign * Math.round(abs / 3_600_000), 'hour');
  return rtf.format(sign * Math.round(abs / 86_400_000), 'day');
}
