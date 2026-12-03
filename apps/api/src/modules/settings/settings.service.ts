import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { COUNTRY, DEFAULT_MAP_CENTER } from '../platform/country-profile';
import { currentTenant } from '../../common/tenancy/tenant-context';

/** Paramètres par défaut (PN-07 : seuils et délais configurables sans développement). */
export const DEFAULT_SETTINGS: Record<string, { value: unknown; description: string }> = {
  'security.max_failed_logins': { value: 5, description: 'Tentatives de connexion avant verrouillage' },
  'security.lock_minutes': { value: 15, description: 'Durée de verrouillage du compte (minutes)' },
  'security.mfa_required_roles': { value: '', description: 'Rôles tenus d’activer la double authentification TOTP (codes séparés par « ; », ex. ADMIN;DIRECTION;GEOMETRE_EXPERT, SEC-01)' },
  'calendar.use_business_days': { value: true, description: 'Calculer les échéances en jours ouvrés hors week-ends et jours fériés ivoiriens (ADM-CB-06)' },
  'monitoring.inactivity_hours': { value: 48, description: 'Seuil « sans activité » (heures)' },
  'monitoring.sla_risk_percent': { value: 80, description: '% du SLA consommé déclenchant « à risque »' },
  'monitoring.blocked_hours': { value: 24, description: 'Seuil de blocage prolongé (heures)' },
  'monitoring.waiting_hours': { value: 72, description: 'Seuil d’attente longue (heures)' },
  'monitoring.control_delay_hours': { value: 24, description: 'Délai de contrôle après soumission (heures)' },
  'monitoring.max_correction_cycles': { value: 2, description: 'Cycles de correction avant alerte' },
  'workflow.default_step_sla_hours': { value: 72, description: 'SLA par défaut d’une étape sans SLA (heures)' },
  'monitoring.receive_hours': { value: 8, description: 'Délai de prise en charge d’une affectation avant relance (heures)' },
  'monitoring.correction_delay_hours': { value: 48, description: 'Délai de reprise après retour en correction (heures)' },
  'monitoring.validation_delay_hours': { value: 48, description: 'Délai de validation après soumission (heures)' },
  'escalation.level_delay_hours': { value: 24, description: 'Délai avant passage au niveau hiérarchique supérieur (heures)' },
  'escalation.reminder_hours': { value: 24, description: 'Intervalle des relances au dernier niveau (heures)' },
  'workflow.wait_reasons': { value: 'Pièce manquante (client);Attente administration;Attente paiement;Conditions météo;Attente du client;Matériel indisponible;Autre', description: 'Motifs de mise en attente d’un dossier, séparés par « ; » (EF-WF-04)' },
  'closure.require_paid_invoices': { value: true, description: 'Clôture (E25) conditionnée au solde des factures émises du dossier (EF-WF-07)' },
  'archive.delay_days': { value: 30, description: 'Versement automatique en archive (E16) après la clôture (jours ; 0 = versement manuel seulement)' },
  'archive.require_pdfa': { value: false, description: 'Exiger la conformité PDF/A des pièces PDF lors du versement en archive probante (true = bloquant)' },
  'archive.default_retention_years': { value: 30, description: 'Durée légale minimale de conservation d’un dossier archivé (années)' },
  'numbering.prefix': { value: 'ARC', description: 'Préfixe des références de dossiers (ARC-CABINET-TYPE-AAAA-N°)' },
  'numbering.cabinet_code': { value: '', description: 'Code du cabinet dans les références (vide = code de connexion du cabinet)' },
  'numbering.yearly_reset': { value: true, description: 'Numéro séquentiel remis à zéro chaque année' },
  'parcel.format.titleNumber': { value: '^[0-9]{1,8}(/[A-Z0-9]{1,8})?$', description: 'Format attendu du numéro de titre foncier, après retrait du préfixe « TF » (expression régulière, EF-FO-03)' },
  'parcel.format.acdNumber': { value: '^[A-Z0-9][A-Z0-9./-]{0,39}$', description: 'Format attendu du numéro d’ACD (expression régulière)' },
  'parcel.format.landCertificate': { value: '^[A-Z0-9][A-Z0-9./-]{0,39}$', description: 'Format attendu du numéro de certificat foncier (expression régulière)' },
  'transmittal.response_days': { value: 'ADMINISTRATION=30;NOTAIRE=15;BANQUE=15;CLIENT=8;INTERNE=3;AUTRE=15', description: 'Délai de réponse attendu par type de bordereau, en jours : « TYPE=jours » séparés par « ; » (EF-SY-10)' },
  'transmittal.reminder_every_days': { value: 3, description: 'Intervalle des relances d’un bordereau sans réponse après l’échéance (jours)' },
  'transmittal.escalate_after_reminders': { value: 2, description: 'Nombre de relances avant escalade vers le responsable du dossier' },
  'originals.loan_days': { value: 7, description: 'Durée de prêt par défaut d’un original papier (jours, EF-PH-02)' },
  'originals.reminder_every_days': { value: 2, description: 'Intervalle des relances d’un original non rendu après l’échéance (jours)' },
  'originals.escalate_after_reminders': { value: 2, description: 'Relances d’un prêt échu avant escalade vers le responsable du dossier' },
  'mail.response_days': { value: 15, description: 'Délai de réponse par défaut d’un courrier arrivé appelant une réponse (jours)' },
  'mail.reminder_soon_days': { value: 2, description: 'Rappel « réponse bientôt due » au courrier, en jours avant l’échéance' },
  'mail.reminder_every_days': { value: 3, description: 'Intervalle des rappels d’un courrier sans réponse après l’échéance (jours)' },
  'boundary.notice_days': { value: 8, description: 'Délai de prévenance minimal entre la convocation des parties et la séance de bornage (jours, EF-FO-11)' },
  'boundary.otp_minutes': { value: 15, description: 'Durée de validité du code de signature envoyé par SMS à une partie (minutes, EF-FO-12)' },
  'documents.max_size_mb': { value: 50, description: 'Taille maximale d’un fichier déposé (Mo)' },
  'quality.blocking_severity': { value: 'MAJEURE', description: 'Gravité minimale d’une observation ouverte bloquant soumission et clôture (MINEURE, MAJEURE, CRITIQUE)' },
  'quality.block_submit_on_open_observations': { value: true, description: 'Interdire la re-soumission tant que des observations bloquantes ne sont pas corrigées' },
  'quality.proof_required_for_critical': { value: true, description: 'Preuve documentaire obligatoire pour une observation CRITIQUE' },
  'quality.correction_due_hours': { value: 48, description: 'Échéance par défaut d’une action corrective (heures)' },
  'closure.require_documents': { value: true, description: 'Clôture du dossier conditionnée aux documents exigés par la prestation (RM-012)' },
  'closure.block_on_open_observations': { value: true, description: 'Clôture du dossier bloquée par une observation bloquante non close (RM-007)' },
  'finance.budget_alert_percent': { value: 90, description: '% du budget consommé (réel + engagé) déclenchant l’alerte de dépassement' },
  'finance.default_hourly_cost': { value: 5000, description: 'Coût horaire par défaut si l’employé n’en a pas (FCFA)' },
  'billing.default_tax_rate': { value: COUNTRY.vatRate, description: 'Taux de TVA par défaut des factures (%)' },
  'billing.default_due_days': { value: 30, description: 'Délai de paiement par défaut (jours après émission)' },
  'billing.currency': { value: COUNTRY.currency, description: 'Devise des factures (code ISO : XOF = franc CFA BCEAO)' },
  'sig.default_lat': { value: DEFAULT_MAP_CENTER[0], description: 'Latitude du centre de carte par défaut' },
  'sig.default_lng': { value: DEFAULT_MAP_CENTER[1], description: 'Longitude du centre de carte par défaut' },
  'sig.default_zoom': { value: 12, description: 'Niveau de zoom initial de la carte' },
  'sig.import_max_features': { value: 500, description: 'Nombre maximal d’entités par import GeoJSON' },
  'ia.delay_risk_alert_percent': { value: 70, description: 'IA : probabilité de retard (%) déclenchant une alerte préventive' },
  'ia.cost_overrun_alert_percent': { value: 100, description: 'IA : coût final projeté (% du budget) déclenchant une alerte' },
  'ia.inactivity_quantile': { value: 90, description: 'IA : centile des intervalles d’activité habituels au-delà duquel une inactivité est anormale' },
  'ia.min_history': { value: 5, description: 'IA : nombre minimal de cas historiques pour une estimation propre à l’étape' },
  'ia.area_tolerance_percent': { value: 10, description: 'IA : écart toléré entre surface déclarée et surface calculée (%)' },
  'ia.trend_weeks': { value: 12, description: 'IA : nombre de semaines analysées pour la détection de tendances' },
  'ia.daily_brief_enabled': { value: true, description: 'IA : envoyer la synthèse managériale quotidienne' },
  'ia.daily_brief_hour': { value: 7, description: 'IA : heure d’envoi de la synthèse quotidienne (heure d’Abidjan)' },
  'compta.compte_clients': { value: '411100', description: 'Comptabilité : compte clients (SYSCOHADA)' },
  'compta.compte_ventes': { value: '706100', description: 'Comptabilité : compte de ventes de prestations de services' },
  'compta.compte_tva': { value: '443100', description: 'Comptabilité : compte de TVA facturée' },
  'compta.compte_banque': { value: '521100', description: 'Comptabilité : compte bancaire (virements, chèques)' },
  'compta.compte_caisse': { value: '571100', description: 'Comptabilité : compte de caisse (espèces)' },
  'compta.compte_mobile_money': { value: '521500', description: 'Comptabilité : compte de monnaie électronique (mobile money)' },
  'compta.journal_ventes': { value: 'VT', description: 'Comptabilité : code du journal des ventes' },
  'compta.journal_tresorerie': { value: 'BQ', description: 'Comptabilité : code du journal de trésorerie' },
  'ia.llm_enabled': { value: false, description: 'IA : autoriser la reformulation par un modèle de langage externe (si configuré par la plateforme)' },
};

@Injectable()
export class SettingsService {
  private cache = new Map<string, { value: unknown; expires: number }>();
  private static readonly TTL_MS = 30_000;

  constructor(private readonly prisma: PrismaService) {}

  /** Paramètres propres à chaque cabinet : le cache est cloisonné par base. */
  private cacheKey(key: string): string {
    return `${currentTenant().dbName}:${key}`;
  }

  async get<T>(key: string): Promise<T> {
    const ck = this.cacheKey(key);
    const hit = this.cache.get(ck);
    if (hit && hit.expires > Date.now()) return hit.value as T;
    const row = await this.prisma.setting.findUnique({ where: { key } });
    const value = row ? row.value : DEFAULT_SETTINGS[key]?.value;
    this.cache.set(ck, { value, expires: Date.now() + SettingsService.TTL_MS });
    return value as T;
  }

  async getNumber(key: string): Promise<number> {
    const v = await this.get<unknown>(key);
    return typeof v === 'number' ? v : Number(v);
  }

  async list() {
    const rows = await this.prisma.setting.findMany({ orderBy: { key: 'asc' } });
    const known = new Map(rows.map((r) => [r.key, r]));
    return Object.entries(DEFAULT_SETTINGS).map(([key, def]) => ({
      key,
      value: known.get(key)?.value ?? def.value,
      defaultValue: def.value,
      description: def.description,
      updatedAt: known.get(key)?.updatedAt ?? null,
    }));
  }

  async set(key: string, value: unknown, description?: string) {
    // ADM-CB-08 : une numérotation déjà utilisée ne peut plus être modifiée.
    if (key.startsWith('numbering.') && (await this.prisma.referenceSequence.count({ where: { key: { startsWith: 'DOSSIER:' } } })) > 0) {
      throw new ConflictException({ error: 'NUMBERING_LOCKED', message: 'La numérotation a déjà servi à créer des dossiers : elle ne peut plus être modifiée' });
    }
    const row = await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: value as never, description: description ?? DEFAULT_SETTINGS[key]?.description },
      update: { value: value as never, ...(description ? { description } : {}) },
    });
    this.cache.delete(this.cacheKey(key));
    return row;
  }
}
