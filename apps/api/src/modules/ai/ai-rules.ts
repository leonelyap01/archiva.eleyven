import { normalizeLandRef, round1, similarity } from './ai-stats';

/** Règles de détection (doublons, incohérences) et rendu de la synthèse quotidienne — fonctions pures. */

export type Severity = 'INFO' | 'MODEREE' | 'ELEVEE';

/** Emprise de la Côte d'Ivoire (avec marge) pour le contrôle de vraisemblance des coordonnées. */
export const CI_BBOX = { minLat: 4.2, maxLat: 10.8, minLng: -8.7, maxLng: -2.4 };

export function inCoteDIvoire(lat: number, lng: number): boolean {
  return lat >= CI_BBOX.minLat && lat <= CI_BBOX.maxLat && lng >= CI_BBOX.minLng && lng <= CI_BBOX.maxLng;
}

/** Écart relatif (%) entre une valeur déclarée et une valeur de référence ; null si non comparable. */
export function deviationPercent(declared: number | null | undefined, reference: number | null | undefined): number | null {
  if (declared === null || declared === undefined || reference === null || reference === undefined || reference <= 0 || declared <= 0) return null;
  return round1((Math.abs(declared - reference) / reference) * 100);
}

export interface DossierLite {
  id: string;
  reference: string;
  title: string;
  clientId: string;
  serviceTypeId: string;
  landReference: string | null;
  createdAt: Date;
}

export interface DuplicateGroup {
  code: 'DUP_CLIENT_SERVICE' | 'DUP_LAND_REF' | 'DUP_TITLE';
  key: string;
  dossiers: DossierLite[];
  detail: string;
}

/**
 * Doublons probables parmi des dossiers ouverts : même client et même prestation, même identifiant
 * foncier (normalisé), ou intitulés très proches pour un même client (similarité de trigrammes).
 */
export function findDuplicateDossiers(dossiers: DossierLite[], titleThreshold = 0.75): DuplicateGroup[] {
  const out: DuplicateGroup[] = [];
  const byClientService = new Map<string, DossierLite[]>();
  const byLand = new Map<string, DossierLite[]>();
  for (const d of dossiers) {
    const k = `${d.clientId}:${d.serviceTypeId}`;
    byClientService.set(k, [...(byClientService.get(k) ?? []), d]);
    if (d.landReference) {
      const l = normalizeLandRef(d.landReference);
      if (l.length >= 3) byLand.set(l, [...(byLand.get(l) ?? []), d]);
    }
  }
  const paired = new Set<string>();
  for (const [k, group] of byClientService) {
    if (group.length < 2) continue;
    out.push({ code: 'DUP_CLIENT_SERVICE', key: `dup-cs:${k}`, dossiers: group, detail: `${group.length} dossiers ouverts pour le même client et la même prestation` });
    for (const a of group) for (const b of group) paired.add(`${a.id}:${b.id}`);
  }
  for (const [l, group] of byLand) {
    if (group.length < 2) continue;
    out.push({ code: 'DUP_LAND_REF', key: `dup-land:${l}`, dossiers: group, detail: `${group.length} dossiers ouverts portent le même identifiant foncier (${group[0].landReference})` });
  }
  const byClient = new Map<string, DossierLite[]>();
  for (const d of dossiers) byClient.set(d.clientId, [...(byClient.get(d.clientId) ?? []), d]);
  for (const group of byClient.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = [group[i], group[j]];
        if (paired.has(`${a.id}:${b.id}`)) continue;
        const sim = similarity(a.title, b.title);
        if (sim >= titleThreshold) {
          const ids = [a.id, b.id].sort();
          out.push({ code: 'DUP_TITLE', key: `dup-title:${ids.join(':')}`, dossiers: [a, b], detail: `Intitulés très proches (similarité ${Math.round(sim * 100)} %) pour le même client` });
        }
      }
    }
  }
  return out;
}

export interface ClientLite {
  id: string;
  code: string;
  name: string;
  firstName: string | null;
  phone: string | null;
}

/** Fiches client probablement en double : même identité normalisée ou même téléphone. */
export function findDuplicateClients(clients: ClientLite[]): { key: string; clients: ClientLite[]; detail: string }[] {
  const groups = new Map<string, { clients: ClientLite[]; detail: string }>();
  const add = (key: string, c: ClientLite, detail: string) => {
    const g = groups.get(key) ?? { clients: [], detail };
    if (!g.clients.some((x) => x.id === c.id)) g.clients.push(c);
    groups.set(key, g);
  };
  for (const c of clients) {
    const identity = `${c.name} ${c.firstName ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').sort().join(' ');
    if (identity) add(`dup-client-name:${identity}`, c, 'Même nom et prénom');
    const phone = (c.phone ?? '').replace(/\D/g, '').replace(/^225/, '');
    if (phone.length >= 8) add(`dup-client-phone:${phone}`, c, `Même numéro de téléphone (${c.phone})`);
  }
  return [...groups.entries()].filter(([, g]) => g.clients.length > 1).map(([key, g]) => ({ key, ...g }));
}

// --- Synthèse quotidienne ---------------------------------------------------------------

export type BriefKind = 'RETARD' | 'RISQUE' | 'BLOCAGE' | 'ESCALADE' | 'CONTROLE' | 'COUT' | 'INACTIVITE' | 'ANOMALIE';

export interface BriefItem {
  kind: BriefKind;
  score: number;
  dossier: { id: string; reference: string; title: string };
  step?: string | null;
  user?: string | null;
  reason: string;
  action: string;
}

export const BRIEF_LABELS: Record<BriefKind, string> = {
  RETARD: 'En retard',
  RISQUE: 'Risque de retard',
  BLOCAGE: 'Bloqué',
  ESCALADE: 'Escalade non prise en charge',
  CONTROLE: 'Contrôle en attente',
  COUT: 'Dépassement de coût prévu',
  INACTIVITE: 'Inactivité anormale',
  ANOMALIE: 'Anomalie de données',
};

/** Classe les points d'intervention et n'en garde qu'un par dossier et par nature. */
export function prioritize(items: BriefItem[], limit = 15): BriefItem[] {
  const best = new Map<string, BriefItem>();
  for (const i of items) {
    const k = `${i.dossier.id}:${i.kind}`;
    if (!best.has(k) || best.get(k)!.score < i.score) best.set(k, i);
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

export interface BriefCounts {
  overdue: number;
  highRisk: number;
  blocked: number;
  escalations: number;
  controlsWaiting: number;
  costOverruns: number | null;
  inactive: number;
  anomalies: number;
}

/** Texte brut de la synthèse (notification et e-mail). */
export function renderBrief(input: { date: string; firstName: string; counts: BriefCounts; items: BriefItem[]; yesterday: { created: number; closed: number; controls: number; nonConforming: number } }): string {
  const c = input.counts;
  const lines = [
    `Synthèse du ${input.date} — dossiers nécessitant une intervention dans votre périmètre.`,
    '',
    `• ${c.overdue} tâche(s) en retard · ${c.highRisk} à risque de retard · ${c.blocked} bloquée(s)`,
    `• ${c.escalations} escalade(s) non prise(s) en charge · ${c.controlsWaiting} contrôle(s) en attente`,
    `• ${c.inactive} inactivité(s) anormale(s) · ${c.anomalies} anomalie(s) de données${c.costOverruns === null ? '' : ` · ${c.costOverruns} dépassement(s) de coût prévu(s)`}`,
    `• 24 dernières heures : ${input.yesterday.created} dossier(s) créé(s), ${input.yesterday.closed} clôturé(s), ${input.yesterday.controls} contrôle(s) dont ${input.yesterday.nonConforming} non conforme(s).`,
  ];
  if (input.items.length) {
    lines.push('', 'À traiter en priorité :');
    input.items.slice(0, 10).forEach((i, n) => {
      lines.push(`${n + 1}. ${i.dossier.reference} — ${BRIEF_LABELS[i.kind]} : ${i.reason}${i.user ? ` (${i.user})` : ''}. → ${i.action}`);
    });
  } else {
    lines.push('', 'Aucun point bloquant : bonne journée.');
  }
  lines.push('', 'Analyse automatique d’aide à la décision : les arbitrages restent les vôtres.');
  return lines.join('\n');
}
