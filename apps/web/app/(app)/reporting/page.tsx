'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AlarmClock,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  BarChart3,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  FolderOpen,
  Hourglass,
  Info,
  Layers,
  PiggyBank,
  Receipt,
  RefreshCw,
  ShieldCheck,
  TimerReset,
  TrendingUp,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { AreaChart, BarList, ComboChart, RateBar } from '@/components/charts';
import { Card, DossierLink, DossierStatusBadge, Empty, ErrorBox, Modal, PageHeader, Skeleton, Tabs } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { assignmentStatusLabel, dossierStatusLabel, fmtDate, fmtDateTime, fmtMoney, fmtPct, priorityClass, priorityLabel } from '@/lib/labels';
import type { AssignmentStatus, BreakdownRow, DrillItem, DrillMetric, Indicators, Priority, Ref, ReportDimension, ReportingBreakdown, ReportingSummary, ScopeLevel } from '@/lib/types';

// --- Paramètres -----------------------------------------------------------------------

const PRESETS = [
  { key: '30j', label: '30 derniers jours' },
  { key: '90j', label: '3 derniers mois' },
  { key: '12m', label: '12 derniers mois' },
  { key: 'annee', label: 'Année en cours' },
  { key: 'perso', label: 'Période personnalisée' },
] as const;
type Preset = (typeof PRESETS)[number]['key'];

const DIMENSIONS: { key: ReportDimension; label: string; column: string }[] = [
  { key: 'branch', label: 'Succursales', column: 'Succursale' },
  { key: 'orgUnit', label: 'Unités', column: 'Unité' },
  { key: 'serviceType', label: 'Prestations', column: 'Prestation' },
  { key: 'employee', label: 'Collaborateurs', column: 'Collaborateur' },
  { key: 'controller', label: 'Contrôleurs', column: 'Contrôleur' },
  { key: 'origin', label: 'Origines', column: 'Origine' },
  { key: 'client', label: 'Clients', column: 'Client' },
  { key: 'priority', label: 'Priorités', column: 'Priorité' },
];
const DEFAULT_DIMENSION: Record<ScopeLevel, ReportDimension> = { CABINET: 'branch', SUCCURSALE: 'orgUnit', EQUIPE: 'employee', PERSONNEL: 'serviceType' };
const SCOPE_LABEL: Record<ScopeLevel, string> = {
  CABINET: 'Vision consolidée du cabinet — siège et succursales',
  SUCCURSALE: 'Périmètre de votre direction et de vos succursales',
  EQUIPE: 'Périmètre de votre équipe',
  PERSONNEL: 'Votre activité personnelle',
};
/** Filtre du registre des dossiers correspondant à une ligne du tableau comparatif (drill-down). */
const REGISTRY_FILTER: Partial<Record<ReportDimension, string>> = { branch: 'branchId', orgUnit: 'orgUnitId', serviceType: 'serviceTypeId', employee: 'ownerId', origin: 'originCode', client: 'clientId', priority: 'priority' };

const DRILLS: { key: DrillMetric; label: string }[] = [
  { key: 'closed', label: 'Dossiers clôturés' },
  { key: 'late-steps', label: 'Étapes hors délai' },
  { key: 'non-conforming', label: 'Contrôles non conformes' },
  { key: 'blocked', label: 'Blocages' },
  { key: 'inactive', label: 'Tâches sans activité' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function rangeOf(preset: Preset, from?: string, to?: string): { from?: string; to?: string } {
  const now = new Date();
  const back = (days: number) => iso(new Date(now.getTime() - days * 86_400_000));
  switch (preset) {
    case '30j': return { from: back(30), to: iso(now) };
    case '90j': return { from: back(91), to: iso(now) };
    case 'annee': return { from: `${now.getFullYear()}-01-01`, to: iso(now) };
    case 'perso': return { from, to };
    default: return {};
  }
}

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const bucketLabel = (key: string) => (key.length === 7 ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(2, 4)}` : `${key.slice(8, 10)}/${key.slice(5, 7)}`);
const n1 = (v: number | null | undefined, unit = '') => (v === null || v === undefined ? '—' : `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}${unit}`);
const moneyShort = (v: number) => (Math.abs(v) >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M FCFA` : fmtMoney(Math.round(v)));

// --- Indicateur avec évolution --------------------------------------------------------

function Metric({ icon: Icon, label, value, delta, better = 'up', hint, tone = 'slate', onClick }: { icon: LucideIcon; label: string; value: ReactNode; delta?: number | null; better?: 'up' | 'down' | 'none'; hint?: ReactNode; tone?: 'slate' | 'brand' | 'sky' | 'amber' | 'red' | 'violet'; onClick?: () => void }) {
  const tones = { slate: 'bg-slate-100 text-slate-600', brand: 'bg-brand-100 text-brand-700', sky: 'bg-sky-100 text-sky-700', amber: 'bg-amber-100 text-amber-700', red: 'bg-red-100 text-red-700', violet: 'bg-violet-100 text-violet-700' };
  const good = delta === null || delta === undefined || delta === 0 || better === 'none' ? null : (delta > 0) === (better === 'up');
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', tones[tone])}><Icon className="h-4 w-4" aria-hidden /></div>
        {delta !== null && delta !== undefined && (
          <span className={clsx('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums', good === null ? 'bg-slate-100 text-slate-600' : good ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700')} title="Évolution par rapport à la période précédente de même durée">
            {delta > 0 ? <ArrowUpRight className="h-3 w-3" /> : delta < 0 ? <ArrowDownRight className="h-3 w-3" /> : null}
            {delta > 0 ? '+' : ''}{delta.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %
          </span>
        )}
      </div>
      <div className="mt-3 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</div>
      <div className="text-xs font-medium text-slate-600">{label}</div>
      {hint && <div className="mt-0.5 text-[11px] text-slate-400">{hint}</div>}
    </>
  );
  const base = 'rounded-xl border border-slate-200 bg-white p-4 shadow-xs';
  return onClick ? (
    <button type="button" onClick={onClick} className={clsx(base, 'text-left transition hover:border-brand-300 hover:shadow-pop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400')} title="Voir les dossiers concernés">{body}</button>
  ) : (
    <div className={base}>{body}</div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-slate-500 uppercase">{title}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>
    </div>
  );
}

// --- Page -----------------------------------------------------------------------------

function Reporting() {
  const can = useCan();
  const router = useRouter();
  const sp = useSearchParams();
  const preset = (sp.get('periode') as Preset) || '12m';
  const filters = { branchId: sp.get('branchId') ?? undefined, serviceTypeId: sp.get('serviceTypeId') ?? undefined };
  const range = rangeOf(preset, sp.get('du') ?? undefined, sp.get('au') ?? undefined);
  const params = { ...range, ...filters };
  const set = (patch: Record<string, string | undefined>) => {
    const next: Record<string, string | undefined> = { ...Object.fromEntries(sp.entries()), ...patch };
    router.replace(`/reporting${qs(next)}`, { scroll: false });
  };

  const summary = useQuery({ queryKey: ['reporting', 'summary', params], queryFn: () => api<ReportingSummary>(`/reporting/summary${qs(params)}`) });
  const level = summary.data?.scope.level;
  const dimension = (sp.get('axe') as ReportDimension) || (level ? DEFAULT_DIMENSION[level] : 'branch');
  const breakdown = useQuery({ queryKey: ['reporting', 'breakdown', dimension, params], queryFn: () => api<ReportingBreakdown>(`/reporting/breakdown${qs({ ...params, dimension })}`), enabled: !!level });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<Ref[]>('/service-types') });
  const [drill, setDrill] = useState<{ metric: DrillMetric; row?: BreakdownRow } | null>(null);

  const s = summary.data;
  const k = s?.indicators;
  const dl = s?.deltas;
  const open = (metric: DrillMetric) => setDrill({ metric });
  const registryBase = { periodFrom: s?.period.from.slice(0, 10), periodTo: s?.period.to.slice(0, 10), ...filters };

  return (
    <>
      <PageHeader
        title="Reporting et performance"
        subtitle={s ? <span className="flex flex-wrap items-center gap-x-2"><span>{SCOPE_LABEL[s.scope.level]}</span><span className="text-slate-300">·</span><span>du {fmtDate(s.period.from)} au {fmtDate(s.period.to)}</span></span> : 'Indicateurs clés du cabinet (CDC §18)'}
        actions={
          <>
            <button type="button" className="btn-ghost" onClick={() => { summary.refetch(); breakdown.refetch(); }} title="Actualiser"><RefreshCw className={clsx('h-4 w-4', summary.isFetching && 'animate-spin')} /></button>
            {can('reporting.export') && <a className="btn-secondary" href={`/api/reporting/export.csv${qs({ ...params, dimension })}`}><Download className="h-4 w-4" /> Export CSV</a>}
          </>
        }
      />

      <div className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <label className="w-48"><span className="label">Période</span>
          <select className="input" value={preset} onChange={(e) => set({ periode: e.target.value, ...(e.target.value === 'perso' ? { du: range.from ?? iso(new Date(Date.now() - 365 * 86_400_000)), au: range.to ?? iso(new Date()) } : { du: undefined, au: undefined }) })}>
            {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
        {preset === 'perso' && (
          <>
            <label className="w-40"><span className="label">Du</span><input className="input" type="date" value={sp.get('du') ?? ''} max={sp.get('au') ?? undefined} onChange={(e) => set({ du: e.target.value || undefined })} /></label>
            <label className="w-40"><span className="label">Au</span><input className="input" type="date" value={sp.get('au') ?? ''} min={sp.get('du') ?? undefined} onChange={(e) => set({ au: e.target.value || undefined })} /></label>
          </>
        )}
        <label className="w-56"><span className="label">Succursale</span>
          <select className="input" value={filters.branchId ?? ''} onChange={(e) => set({ branchId: e.target.value || undefined })}>
            <option value="">Toutes</option>
            {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className="w-56"><span className="label">Prestation</span>
          <select className="input" value={filters.serviceTypeId ?? ''} onChange={(e) => set({ serviceTypeId: e.target.value || undefined })}>
            <option value="">Toutes</option>
            {services.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        {s && <p className="ml-auto flex items-center gap-1 text-[11px] text-slate-400"><Clock className="h-3 w-3" /> Calculé le {fmtDateTime(s.generatedAt)} · évolutions comparées aux {PRESETS.find((p) => p.key === preset)?.label.toLowerCase().replace('période personnalisée', 'jours')} précédents</p>}
      </div>

      {summary.error ? <ErrorBox error={summary.error} /> : !k || !dl || !s ? <Skeleton rows={6} /> : (
        <>
          {s.truncated && <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Volume très important : seuls les 50 000 dossiers les plus récents sont analysés. Réduisez la période ou filtrez par succursale.</p>}

          <Section title="Activité">
            <Metric icon={FolderOpen} tone="sky" label="Dossiers traités sur la période" value={k.dossiersActive.toLocaleString('fr-FR')} delta={dl.dossiersActive} hint={`${k.dossiersCreated} nouveaux`} better="none" />
            <Metric icon={CheckCircle2} tone="brand" label="Dossiers clôturés" value={k.dossiersClosed.toLocaleString('fr-FR')} delta={dl.dossiersClosed} hint="Voir la liste" onClick={() => open('closed')} />
            <Metric icon={Layers} tone="slate" label="Backlog (en cours)" value={k.backlog.toLocaleString('fr-FR')} hint={`${k.openTasks} tâche(s) ouvertes`} better="down" delta={null} />
            <Metric icon={Ban} tone={k.blockedRate && k.blockedRate > 10 ? 'red' : 'amber'} label="Taux de dossiers bloqués" value={fmtPct(k.blockedRate)} delta={dl.blockedRate} better="down" hint={`${k.blockedDossiers} dossier(s) · voir les blocages`} onClick={() => open('blocked')} />
          </Section>

          <Section title="Délais et qualité">
            <Metric icon={Hourglass} tone="violet" label="Délai moyen de traitement" value={n1(k.averageLeadDays, ' j')} delta={dl.averageLeadDays} better="down" hint="de la création à la clôture" onClick={() => open('closed')} />
            <Metric icon={AlarmClock} tone={k.slaRate !== null && k.slaRate < 70 ? 'red' : 'brand'} label="Respect des délais (SLA)" value={fmtPct(k.slaRate)} delta={dl.slaRate} hint={`${k.stepsClosed} étape(s) terminées · voir les retards`} onClick={() => open('late-steps')} />
            <Metric icon={ShieldCheck} tone={k.correctionRate !== null && k.correctionRate > 40 ? 'amber' : 'brand'} label="Taux de correction" value={fmtPct(k.correctionRate)} delta={dl.correctionRate} better="down" hint={`${k.controls} contrôle(s) · voir les non-conformités`} onClick={() => open('non-conforming')} />
            <Metric icon={TimerReset} tone="slate" label="Cycles de correction moyens" value={n1(k.averageCorrectionCycles)} delta={dl.averageCorrectionCycles} better="down" hint="par travail contrôlé" />
          </Section>

          <Section title="Équipe et productivité">
            <Metric icon={UserCheck} tone="brand" label="Tâches terminées" value={k.tasksCompleted.toLocaleString('fr-FR')} delta={dl.tasksCompleted} hint={k.tasksPerContributor !== null ? `${n1(k.tasksPerContributor)} par collaborateur actif (${k.contributors})` : undefined} />
            <Metric icon={Clock} tone="sky" label="Heures imputées" value={n1(k.hoursLogged, ' h')} delta={dl.hoursLogged} better="none" hint={k.contributors ? `${n1(k.hoursLogged / k.contributors)} h par collaborateur` : undefined} />
            <Metric icon={AlarmClock} tone={k.inactiveTasks > 0 ? 'amber' : 'slate'} label="Inactivité moyenne des tâches" value={n1(k.averageIdleHours, ' h')} hint={`${k.inactiveTasks} tâche(s) > ${s.thresholds.inactivityHours} h · voir`} onClick={() => open('inactive')} />
            <Metric icon={BarChart3} tone="violet" label="Contrôles réalisés" value={k.controls.toLocaleString('fr-FR')} delta={dl.controls} better="none" />
          </Section>

          {s.finance && (
            <Section title="Rentabilité (montants HT)">
              <Metric icon={Receipt} tone="sky" label="Chiffre d’affaires facturé" value={moneyShort(k.revenue ?? 0)} delta={dl.revenue} hint="factures émises sur la période" />
              <Metric icon={Coins} tone="slate" label="Coût moyen par dossier" value={k.averageCost === null ? '—' : moneyShort(k.averageCost)} delta={dl.averageCost} better="down" hint="dossiers clôturés : dépenses + personnel" onClick={() => open('closed')} />
              <Metric icon={PiggyBank} tone={k.averageMargin !== null && k.averageMargin < 0 ? 'red' : 'brand'} label="Marge moyenne par dossier" value={k.averageMargin === null ? '—' : moneyShort(k.averageMargin)} delta={dl.averageMargin} onClick={() => open('closed')} />
              <Metric icon={TrendingUp} tone={k.marginRate !== null && k.marginRate < 20 ? 'amber' : 'brand'} label="Taux de marge" value={fmtPct(k.marginRate)} delta={dl.marginRate} hint="marge / facturé HT" />
            </Section>
          )}

          <div className="mb-6 grid gap-4 xl:grid-cols-2">
            <Card title="Volume et respect des délais" subtitle={`Dossiers créés et clôturés, taux d’étapes terminées dans les délais (${s.period.granularity === 'month' ? 'par mois' : 'par semaine'})`}>
              <ComboChart
                data={s.trend}
                labelOf={(d) => bucketLabel(d.key)}
                bars={[{ key: 'created', label: 'Créés', color: '#7dd3fc', value: (d) => d.created }, { key: 'closed', label: 'Clôturés', color: 'var(--color-brand-500)', value: (d) => d.closed }]}
                line={{ key: 'sla', label: 'Respect SLA', color: '#f59e0b', value: (d) => d.slaRate }}
                format={(v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 0 })}
              />
            </Card>
            {s.finance ? (
              <Card title="Facturation et encaissements" subtitle="Montants HT facturés et règlements reçus (TTC) par période">
                <AreaChart data={s.trend} labelOf={(d) => bucketLabel(d.key)} series={[{ key: 'revenue', label: 'Facturé HT', color: '#0369a1', value: (d) => d.revenue }, { key: 'collected', label: 'Encaissé', color: 'var(--color-brand-500)', value: (d) => d.collected }]} />
              </Card>
            ) : (
              <Card title="Qualité des travaux" subtitle="Contrôles réalisés et part de non-conformités">
                <ComboChart data={s.trend} labelOf={(d) => bucketLabel(d.key)} bars={[{ key: 'controls', label: 'Contrôles', color: '#a78bfa', value: (d) => d.controls }]} line={{ key: 'nc', label: 'Taux de correction', color: '#ef4444', value: (d) => d.correctionRate }} format={(v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} />
              </Card>
            )}
          </div>

          <div className="mb-6 grid gap-4 xl:grid-cols-3">
            {s.finance && (
              <Card title="Chiffre d’affaires par origine" subtitle="Direct, succursale, recommandation, partenaire, apporteur">
                {s.revenueByOrigin.every((o) => o.amount === 0) ? <Empty icon={Receipt}>Aucune facture émise sur la période.</Empty> : (
                  <BarList items={s.revenueByOrigin.filter((o) => o.amount > 0).map((o) => ({ key: o.key, label: o.label, value: o.amount, hint: `${o.dossiers} dossier(s)` }))} format={moneyShort} onSelect={() => set({ axe: 'origin' })} />
                )}
              </Card>
            )}
            {s.finance && (
              <Card title="Qualité des travaux" subtitle="Contrôles réalisés et part de non-conformités">
                <ComboChart data={s.trend} labelOf={(d) => bucketLabel(d.key)} height={200} bars={[{ key: 'controls', label: 'Contrôles', color: '#a78bfa', value: (d) => d.controls }]} line={{ key: 'nc', label: 'Taux de correction', color: '#ef4444', value: (d) => d.correctionRate }} format={(v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} />
              </Card>
            )}
            <Backlog summary={s} className={s.finance ? '' : 'xl:col-span-3'} registry={registryBase} />
          </div>
        </>
      )}

      <Card
        title="Comparatif par axe"
        subtitle="Cliquez sur une ligne pour voir les dossiers et problèmes concernés"
        padded={false}
      >
        <div className="px-4 pt-2">
          <Tabs current={dimension} onChange={(key) => set({ axe: key })} tabs={DIMENSIONS.filter((d) => !(level === 'PERSONNEL' && (d.key === 'employee' || d.key === 'controller'))).map((d) => ({ key: d.key, label: d.label }))} />
        </div>
        {breakdown.error ? <div className="p-4"><ErrorBox error={breakdown.error} /></div> : !breakdown.data ? <Skeleton rows={5} className="p-5" /> : !breakdown.data.rows.length ? <Empty icon={BarChart3}>Aucune activité sur la période pour cet axe.</Empty> : (
          <BreakdownTable data={breakdown.data} column={DIMENSIONS.find((d) => d.key === dimension)?.column ?? ''} onSelect={(row) => setDrill({ metric: dimension === 'controller' ? 'non-conforming' : 'closed', row })} />
        )}
      </Card>

      <p className="mt-4 flex items-start gap-1 text-[11px] text-slate-400">
        <Info className="mt-0.5 h-3 w-3 shrink-0" />
        <span>
          Dossiers traités : actifs à un moment de la période. Délai moyen et rentabilité : dossiers clôturés sur la période. Respect SLA : étapes terminées avant leur échéance.
          Taux de correction : contrôles non conformes / contrôles réalisés. Taux de bloqués : dossiers ayant connu un blocage. Inactivité : tâches ouvertes aujourd’hui. Montants en FCFA ; périmètre limité à vos dossiers visibles.
        </span>
      </p>

      {drill && s && (
        <DrillModal
          metric={drill.metric}
          row={drill.row}
          dimension={dimension}
          params={params}
          finance={s.finance}
          inactivityHours={s.thresholds.inactivityHours}
          registry={drill.row && REGISTRY_FILTER[dimension] ? `/dossiers${qs({ ...registryBase, [REGISTRY_FILTER[dimension]!]: drill.row.key })}` : `/dossiers${qs(registryBase)}`}
          onMetric={(metric) => setDrill({ ...drill, metric })}
          onClose={() => setDrill(null)}
        />
      )}
    </>
  );
}

// --- Backlog --------------------------------------------------------------------------

const PRIORITIES: Priority[] = ['CRITIQUE', 'HAUTE', 'NORMALE', 'BASSE'];

function Backlog({ summary, className, registry }: { summary: ReportingSummary; className?: string; registry: Record<string, string | undefined> }) {
  const statuses = ['EN_QUALIFICATION', 'EN_COURS'] as const;
  const cell = (status: string, priority: Priority) => summary.backlog.dossiers.find((b) => b.status === status && b.priority === priority)?.count ?? 0;
  const tasks = Object.entries(summary.backlog.tasks).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const base = { branchId: registry.branchId, serviceTypeId: registry.serviceTypeId };
  return (
    <Card title="Backlog actuel" subtitle="Dossiers ouverts par statut et priorité ; tâches ouvertes par statut" className={className}>
      <table className="w-full text-sm">
        <thead><tr><th className="pb-2 text-left text-xs font-medium text-slate-500">Priorité</th>{statuses.map((st) => <th key={st} className="pb-2 text-right text-xs font-medium text-slate-500">{dossierStatusLabel[st]}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {PRIORITIES.map((p) => (
            <tr key={p}>
              <td className="py-1.5"><span className={clsx('badge', priorityClass[p])}>{priorityLabel[p]}</span></td>
              {statuses.map((st) => {
                const v = cell(st, p);
                return <td key={st} className="py-1.5 text-right tabular-nums">{v ? <Link className="link font-medium" href={`/dossiers${qs({ ...base, status: st, priority: p })}`}>{v}</Link> : <span className="text-slate-300">0</span>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {tasks.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tasks.map(([st, v]) => <span key={st} className={clsx('badge', st === 'BLOQUE' ? 'bg-red-50 text-red-700 ring-red-200' : 'bg-slate-50 text-slate-700 ring-slate-200')}>{assignmentStatusLabel[st as AssignmentStatus]} · {v}</span>)}
        </div>
      )}
    </Card>
  );
}

// --- Tableau comparatif ---------------------------------------------------------------

type Col = { key: keyof Indicators; label: string; render: (r: BreakdownRow) => ReactNode; finance?: boolean; title?: string };
const COLUMNS: Col[] = [
  { key: 'dossiersActive', label: 'Dossiers', render: (r) => r.dossiersActive || '—', title: 'Dossiers actifs sur la période' },
  { key: 'dossiersClosed', label: 'Clôturés', render: (r) => r.dossiersClosed || '—' },
  { key: 'backlog', label: 'Backlog', render: (r) => r.backlog || '—' },
  { key: 'averageLeadDays', label: 'Délai moy.', render: (r) => n1(r.averageLeadDays, ' j') },
  { key: 'slaRate', label: 'Respect SLA', render: (r) => <RateBar value={r.slaRate} /> },
  { key: 'correctionRate', label: 'Correction', render: (r) => <RateBar value={r.correctionRate} good={75} warn={60} invert /> },
  { key: 'averageCorrectionCycles', label: 'Cycles', render: (r) => n1(r.averageCorrectionCycles) },
  { key: 'tasksCompleted', label: 'Tâches', render: (r) => r.tasksCompleted || '—' },
  { key: 'hoursLogged', label: 'Heures', render: (r) => (r.hoursLogged ? n1(r.hoursLogged) : '—') },
  { key: 'averageIdleHours', label: 'Inactivité', render: (r) => n1(r.averageIdleHours, ' h'), title: 'Inactivité moyenne des tâches ouvertes' },
  { key: 'blockedRate', label: 'Bloqués', render: (r) => fmtPct(r.blockedRate) },
  { key: 'averageCost', label: 'Coût moy.', render: (r) => (r.averageCost === null ? '—' : moneyShort(r.averageCost)), finance: true },
  { key: 'averageMargin', label: 'Marge moy.', render: (r) => (r.averageMargin === null ? '—' : <span className={r.averageMargin < 0 ? 'text-red-700' : 'text-emerald-700'}>{moneyShort(r.averageMargin)}</span>), finance: true },
  { key: 'marginRate', label: 'Taux marge', render: (r) => fmtPct(r.marginRate), finance: true },
  { key: 'revenue', label: 'CA HT', render: (r) => (r.revenue ? moneyShort(r.revenue) : '—'), finance: true },
];

function BreakdownTable({ data, column, onSelect }: { data: ReportingBreakdown; column: string; onSelect: (row: BreakdownRow) => void }) {
  const [sort, setSort] = useState<{ key: keyof Indicators | 'label'; dir: 1 | -1 } | null>(null);
  const cols = COLUMNS.filter((c) => !c.finance || data.finance);
  const rows = useMemo(() => {
    if (!sort) return data.rows;
    return [...data.rows].sort((a, b) => {
      const va = a[sort.key];
      const vb = b[sort.key];
      if (va === vb) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va < vb ? -1 : 1) * sort.dir;
    });
  }, [data.rows, sort]);
  const controllerCols: Col[] = [
    { key: 'controls', label: 'Contrôles', render: (r) => r.controls },
    { key: 'correctionRate', label: 'Non conformes', render: (r) => <RateBar value={r.correctionRate} good={75} warn={60} invert /> },
  ];
  const shown = data.dimension === 'controller' ? controllerCols : cols;
  const toggle = (key: keyof Indicators | 'label') => setSort((s) => (s?.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'label' ? 1 : -1 }));
  const arrow = (key: string) => (sort?.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px]">
        <thead>
          <tr>
            <th className="th"><button type="button" onClick={() => toggle('label')}>{column}{arrow('label')}</button></th>
            {shown.map((c) => <th key={c.key} className="th text-right" title={c.title}><button type="button" onClick={() => toggle(c.key)}>{c.label}{arrow(c.key)}</button></th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.key} className="tr-hover cursor-pointer" onClick={() => onSelect(r)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onSelect(r)}>
              <td className="td font-medium text-slate-900">{r.label}</td>
              {shown.map((c) => <td key={c.key} className="td text-right text-sm tabular-nums"><div className="flex justify-end">{c.render(r)}</div></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- Drill-down -----------------------------------------------------------------------

function DrillModal({ metric, row, dimension, params, finance, inactivityHours, registry, onMetric, onClose }: { metric: DrillMetric; row?: BreakdownRow; dimension: ReportDimension; params: Record<string, string | undefined>; finance: boolean; inactivityHours: number; registry: string; onMetric: (m: DrillMetric) => void; onClose: () => void }) {
  const q = { ...params, metric, ...(row ? { dimension, key: row.key } : {}) };
  const list = useQuery({ queryKey: ['reporting', 'drill', q], queryFn: () => api<{ total: number; items: DrillItem[] }>(`/reporting/drilldown${qs(q)}`) });
  const valueLabel: Record<DrillMetric, string> = { closed: 'Délai (j)', 'late-steps': 'Retard (h)', blocked: '', 'non-conforming': 'Cycle', inactive: 'Inactif (h)' };
  const available = dimension === 'controller' && row ? DRILLS.filter((d) => d.key === 'non-conforming') : DRILLS;
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={row ? `${row.label} — ${DRILLS.find((d) => d.key === metric)?.label}` : DRILLS.find((d) => d.key === metric)?.label ?? ''}
      description={metric === 'inactive' ? `Tâches ouvertes sans activité depuis plus de ${inactivityHours} h (état actuel)` : 'Sur la période analysée ; de l’indicateur au dossier, à l’étape, au collaborateur et au problème.'}
      footer={<>{dimension !== 'controller' && <Link className="btn-secondary mr-auto" href={registry}><FolderOpen className="h-4 w-4" /> Ouvrir dans le registre</Link>}<button type="button" className="btn-primary" onClick={onClose}>Fermer</button></>}
    >
      <div className="-mt-2 mb-3 flex flex-wrap gap-1.5">
        {available.map((d) => <button key={d.key} type="button" onClick={() => onMetric(d.key)} className={clsx('rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', d.key === metric ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50')}>{d.label}</button>)}
      </div>
      {list.error ? <ErrorBox error={list.error} /> : !list.data ? <Skeleton rows={4} /> : !list.data.items.length ? <Empty icon={CheckCircle2}>Rien à signaler.</Empty> : (
        <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50"><tr><th className="th">Dossier</th><th className="th">Étape · collaborateur</th><th className="th">Date</th>{valueLabel[metric] && <th className="th text-right">{valueLabel[metric]}</th>}<th className="th">{metric === 'closed' && finance ? 'Coût · facturé HT · marge' : 'Détail'}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.items.map((i, idx) => (
                <tr key={`${i.dossier.id}-${idx}`} className="align-top">
                  <td className="td"><DossierLink id={i.dossier.id} reference={i.dossier.reference} title={i.dossier.title} tab={metric === 'closed' ? 'finance' : 'workflow'} /><div className="mt-1"><DossierStatusBadge status={i.dossier.status} /></div></td>
                  <td className="td text-xs">{i.step ?? '—'}<div className="text-slate-500">{i.user ?? ''}</div></td>
                  <td className="td text-xs whitespace-nowrap">{fmtDateTime(i.at)}</td>
                  {valueLabel[metric] && <td className="td text-right font-medium tabular-nums">{n1(i.value)}</td>}
                  <td className="td text-xs text-slate-600">
                    {metric === 'closed' && finance && i.amounts ? (
                      <span className="tabular-nums">{fmtMoney(i.amounts.cost)} · {fmtMoney(i.amounts.billed)} · <span className={i.amounts.margin < 0 ? 'font-medium text-red-700' : 'font-medium text-emerald-700'}>{fmtMoney(i.amounts.margin)}</span></span>
                    ) : metric === 'closed' ? 'Clôturé' : i.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && list.data.total > list.data.items.length && <p className="mt-2 text-xs text-slate-500">{list.data.items.length} premiers éléments sur {list.data.total}.</p>}
    </Modal>
  );
}

export default function ReportingPage() {
  const can = useCan();
  if (!can('reporting.view')) return <Empty icon={BarChart3}>Vous n’avez pas accès au reporting.</Empty>;
  return (
    <Suspense fallback={<Skeleton rows={6} />}>
      <Reporting />
    </Suspense>
  );
}
