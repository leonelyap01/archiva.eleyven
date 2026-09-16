'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlarmClock, Ban, BellRing, Clock, Coins, Copy, Download, EyeOff, FileSearch, Hourglass, Info, Lock, PlayCircle, Search, ShieldAlert, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, Suspense, useState } from 'react';
import { AiTag, Factors, Highlight, RiskBadge } from '@/components/ai';
import { useToast } from '@/components/toast';
import { Card, DossierLink, Empty, ErrorBox, Field, Kpi, Modal, PageHeader, Skeleton, Tabs } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { assignmentStatusLabel, fmtDate, fmtDateTime, fmtMoney } from '@/lib/labels';
import type { AiAnomaly, AiStatus, AiTrend, BriefKind, CostForecast, DailyBrief, DelayRisk, InactivityAnomaly, SearchResult } from '@/lib/types';

const briefLabel: Record<BriefKind, { label: string; className: string }> = {
  RETARD: { label: 'En retard', className: 'border-red-200 bg-red-50 text-red-800' },
  RISQUE: { label: 'Risque de retard', className: 'border-orange-200 bg-orange-50 text-orange-800' },
  BLOCAGE: { label: 'Bloqué', className: 'border-red-200 bg-red-50 text-red-800' },
  ESCALADE: { label: 'Escalade', className: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800' },
  CONTROLE: { label: 'Contrôle en attente', className: 'border-violet-200 bg-violet-50 text-violet-800' },
  COUT: { label: 'Dépassement de coût', className: 'border-amber-200 bg-amber-50 text-amber-800' },
  INACTIVITE: { label: 'Inactivité', className: 'border-slate-200 bg-slate-50 text-slate-700' },
  ANOMALIE: { label: 'Anomalie', className: 'border-sky-200 bg-sky-50 text-sky-800' },
};
const metricLabel: Record<AiTrend['metric'], string> = { slaRate: 'Respect des délais', leadDays: 'Délai de traitement', correctionRate: 'Taux de correction', volume: 'Nouveaux dossiers' };
const dimensionLabel: Record<AiTrend['dimension'], string> = { branch: 'Succursale', serviceType: 'Prestation', orgUnit: 'Unité' };
const severityTone = { ELEVEE: 'border-red-200 bg-red-50 text-red-800', MODEREE: 'border-amber-200 bg-amber-50 text-amber-800', INFO: 'border-slate-200 bg-slate-50 text-slate-700' };
const basisLabel: Record<DelayRisk['basis']['scope'], string> = { PRESTATION_ETAPE: 'même étape, même prestation', ETAPE: 'même étape', TOUTES_ETAPES: 'toutes étapes', AUCUN: 'sans historique' };

function Assistant() {
  const can = useCan();
  const router = useRouter();
  const sp = useSearchParams();
  const insights = can('ai.insights');
  const tabs = [
    ...(insights ? [{ key: 'synthese', label: 'Synthèse du jour' }, { key: 'risques', label: 'Risques de retard' }, { key: 'anomalies', label: 'Doublons et incohérences' }, { key: 'inactivite', label: 'Inactivité anormale' }] : []),
    ...(insights && can('finance.read') ? [{ key: 'couts', label: 'Prévisions de coût' }] : []),
    ...(insights ? [{ key: 'tendances', label: 'Tendances' }] : []),
    ...(can('document.read') ? [{ key: 'recherche', label: 'Recherche documentaire' }] : []),
  ];
  const tab = sp.get('onglet') && tabs.some((t) => t.key === sp.get('onglet')) ? sp.get('onglet')! : tabs[0]?.key;
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api<AiStatus>('/ai/status') });

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">Assistant IA <AiTag>Aide à la décision</AiTag></span>}
        subtitle="Analyses explicables de l’activité de votre périmètre : ce qui mérite votre attention, pourquoi, et ce qu’il est suggéré de faire."
        actions={can('setting.manage') && <RunButton />}
      />
      {tabs.length === 0 ? <Empty icon={Sparkles}>Aucune fonction de l’assistant n’est ouverte à votre profil.</Empty> : (
        <>
          <Tabs current={tab!} onChange={(k) => router.replace(`/assistant${qs({ onglet: k })}`, { scroll: false })} tabs={tabs} />
          {tab === 'synthese' && <BriefTab />}
          {tab === 'risques' && <RisksTab />}
          {tab === 'anomalies' && <AnomaliesTab />}
          {tab === 'inactivite' && <InactivityTab />}
          {tab === 'couts' && <CostsTab />}
          {tab === 'tendances' && <TrendsTab />}
          {tab === 'recherche' && <SearchTab />}
        </>
      )}
      {status.data && (
        <p className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <Info className="h-3 w-3" /> {status.data.engine}.
          <span>Modèle de langage externe : {status.data.llm.enabled ? 'activé (identités masquées, appels journalisés)' : status.data.llm.configured ? 'disponible, non activé par le cabinet' : 'non utilisé'}.</span>
          {status.data.lastRun && <span>Dernière analyse : {fmtDateTime(status.data.lastRun.startedAt)} ({status.data.lastRun.signals} signaux, {status.data.lastRun.raised} alerte(s)).</span>}
          <span>Synthèse envoyée {status.data.dailyBrief.enabled ? `chaque jour à ${status.data.dailyBrief.hour} h` : 'désactivée'}.</span>
        </p>
      )}
    </>
  );
}

function RunButton() {
  const toast = useToast();
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => api<{ signals: number; raised: number; indexed: number }>('/ai/run', { method: 'POST', json: {} }),
    onSuccess: (r) => { toast.success(`Analyse terminée : ${r.signals} signal(aux), ${r.raised} alerte(s), ${r.indexed} document(s) indexé(s)`); qc.invalidateQueries({ queryKey: ['ai'] }); },
    onError: (e) => toast.error(e),
  });
  return <button type="button" className="btn-secondary" disabled={run.isPending} onClick={() => run.mutate()}><PlayCircle className="h-4 w-4" /> Relancer l’analyse</button>;
}

// --- Synthèse -------------------------------------------------------------------------

function BriefTab() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['ai', 'brief'], queryFn: () => api<DailyBrief>('/ai/daily-brief') });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton rows={6} />;
  const b = q.data;
  const c = b.counts;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi icon={AlarmClock} tone={c.overdue ? 'red' : 'slate'} value={c.overdue} label="Tâches en retard" />
        <Kpi icon={Hourglass} tone={c.highRisk ? 'amber' : 'slate'} value={c.highRisk} label="À risque de retard" hint={`probabilité ≥ ${b.alertPercent} %`} />
        <Kpi icon={Ban} tone={c.blocked ? 'red' : 'slate'} value={c.blocked} label="Blocages prolongés" />
        <Kpi icon={BellRing} tone={c.escalations ? 'violet' : 'slate'} value={c.escalations} label="Escalades non prises en charge" hint={`${c.controlsWaiting} contrôle(s) en attente`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="À traiter en priorité" subtitle="Classement par urgence ; un point par dossier et par nature" padded={false}>
          {!b.items.length ? <Empty icon={Sparkles}>Aucun point bloquant dans votre périmètre.</Empty> : (
            <ol className="divide-y divide-slate-100">
              {b.items.map((i, n) => (
                <li key={`${i.dossier.id}-${i.kind}`} className="flex gap-3 px-5 py-3">
                  <span className="w-5 shrink-0 pt-0.5 text-sm font-semibold text-slate-400">{n + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className={clsx('badge', briefLabel[i.kind].className)}>{briefLabel[i.kind].label}</span><DossierLink id={i.dossier.id} reference={i.dossier.reference} title={i.dossier.title} tab="workflow" /></div>
                    <p className="mt-1 text-sm text-slate-700">{i.reason}{i.user ? <span className="text-slate-500"> — {i.user}</span> : null}</p>
                    <p className="mt-0.5 text-xs font-medium text-indigo-700">→ {i.action}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Dernières 24 heures">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-slate-500">Dossiers créés</dt><dd className="text-lg font-semibold">{b.yesterday.created}</dd></div>
              <div><dt className="text-xs text-slate-500">Dossiers clôturés</dt><dd className="text-lg font-semibold">{b.yesterday.closed}</dd></div>
              <div><dt className="text-xs text-slate-500">Contrôles</dt><dd className="text-lg font-semibold">{b.yesterday.controls}</dd></div>
              <div><dt className="text-xs text-slate-500">Non conformes</dt><dd className="text-lg font-semibold">{b.yesterday.nonConforming}</dd></div>
            </dl>
          </Card>
          <Card title="Également signalé">
            <ul className="space-y-1.5 text-sm text-slate-700">
              <li>{c.inactive} inactivité(s) anormale(s)</li>
              <li>{c.anomalies} doublon(s) ou incohérence(s) de données</li>
              {c.costOverruns !== null && <li>{c.costOverruns} dépassement(s) de coût prévu(s)</li>}
            </ul>
          </Card>
          <Card title="Texte de la synthèse" subtitle="Tel qu’envoyé chaque matin" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(b.text).then(() => toast.success('Synthèse copiée'), () => undefined)}><Copy className="h-3.5 w-3.5" /> Copier</button>}>
            <pre className="max-h-72 overflow-auto text-xs whitespace-pre-wrap text-slate-600">{b.text}</pre>
          </Card>
        </div>
      </div>
    </div>
  );
}

// --- Risques --------------------------------------------------------------------------

function RisksTab() {
  const [min, setMin] = useState(35);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['ai', 'risks'], queryFn: () => api<DelayRisk[]>('/ai/risks') });
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = (q.data ?? []).filter((r) => r.overdue || r.probability >= min);
  return (
    <Card
      title="Probabilité de dépasser l’échéance, étape par étape"
      subtitle="Estimée sur les durées réelles des étapes comparables du cabinet, puis ajustée par la situation de la tâche (blocage, inactivité, corrections, charge, rythme de l’exécutant)"
      padded={false}
      actions={<label className="flex items-center gap-2 text-xs text-slate-600">À partir de <select className="input h-8 w-auto text-xs" value={min} onChange={(e) => setMin(Number(e.target.value))}>{[0, 35, 60, 85].map((v) => <option key={v} value={v}>{v} %</option>)}</select></label>}
    >
      {!q.data ? <Skeleton rows={5} className="p-5" /> : !rows.length ? <Empty icon={Hourglass}>Aucune étape à risque au-delà de ce seuil.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px]">
            <thead><tr><th className="th">Dossier · étape</th><th className="th">Exécutant</th><th className="th">Échéance</th><th className="th w-56">Risque</th><th className="th">Fin estimée</th><th className="th">Dossier</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <Fragment key={r.assignmentId}>
                  <tr className="tr-hover align-top">
                    <td className="td"><DossierLink id={r.dossier.id} reference={r.dossier.reference} title={r.dossier.title} tab="workflow" /><div className="mt-0.5 text-xs text-slate-500">{r.step.position}. {r.step.name}</div></td>
                    <td className="td text-sm">{r.user.name}<div className="text-xs text-slate-500">{assignmentStatusLabel[r.status]}</div></td>
                    <td className={clsx('td text-sm', r.overdue && 'font-medium text-red-700')}>{fmtDateTime(r.dueAt)}</td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={clsx('h-full', r.probability >= 85 ? 'bg-red-500' : r.probability >= 60 ? 'bg-orange-500' : r.probability >= 35 ? 'bg-amber-400' : 'bg-emerald-500')} style={{ width: `${r.probability}%` }} /></div>
                        <RiskBadge level={r.level} probability={r.probability} overdue={r.overdue} />
                      </div>
                    </td>
                    <td className="td text-sm">{r.overdue ? '—' : fmtDate(r.expectedEnd)}</td>
                    <td className="td text-xs">{r.dossierSlipDays === null ? '—' : r.dossierSlipDays > 0 ? <span className="font-medium text-red-700">+{r.dossierSlipDays.toLocaleString('fr-FR')} j sur l’échéance</span> : <span className="text-emerald-700">marge {Math.abs(r.dossierSlipDays).toLocaleString('fr-FR')} j</span>}</td>
                    <td className="td text-right"><button type="button" className="btn-ghost btn-xs" onClick={() => setOpen(open === r.assignmentId ? null : r.assignmentId)} aria-expanded={open === r.assignmentId}>Pourquoi ?</button></td>
                  </tr>
                  {open === r.assignmentId && (
                    <tr className="bg-slate-50/70">
                      <td className="td" colSpan={7}>
                        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
                          <Factors factors={r.factors} />
                          <p className="text-xs text-slate-500">Base : {r.basis.sample} étape(s) comparable(s) ({basisLabel[r.basis.scope]}).{r.projectedDossierEnd ? ` Fin projetée du dossier : ${fmtDate(r.projectedDossierEnd)}.` : ''}</p>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// --- Anomalies ------------------------------------------------------------------------

function AnomaliesTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const [showDismissed, setShowDismissed] = useState(false);
  const [target, setTarget] = useState<AiAnomaly | null>(null);
  const [reason, setReason] = useState('');
  const q = useQuery({ queryKey: ['ai', 'anomalies', showDismissed], queryFn: () => api<AiAnomaly[]>(`/ai/anomalies${qs({ includeDismissed: showDismissed ? 'true' : undefined })}`) });
  const dismiss = useMutation({
    mutationFn: () => api('/ai/signals/dismiss', { method: 'POST', json: { key: target!.key, reason } }),
    onSuccess: () => { setTarget(null); setReason(''); toast.success('Signal écarté (motif conservé dans le journal)'); qc.invalidateQueries({ queryKey: ['ai'] }); },
    onError: (e) => toast.error(e),
  });
  if (q.error) return <ErrorBox error={q.error} />;
  const groups: [string, AiAnomaly[]][] = [['Doublons probables', (q.data ?? []).filter((a) => a.kind === 'DOUBLON')], ['Incohérences de données', (q.data ?? []).filter((a) => a.kind === 'INCOHERENCE')]];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-600">Règles de contrôle appliquées à vos dossiers : doublons (client et prestation, identifiant foncier, intitulés, parcelles superposées, fiches client), surfaces, coordonnées, échéances, contrôles, temps et facturation.</p>
        <label className="flex shrink-0 items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} /> Afficher les signaux écartés</label>
      </div>
      {!q.data ? <Skeleton rows={5} /> : groups.map(([title, items]) => (
        <Card key={title} title={`${title} (${items.length})`} padded={false}>
          {!items.length ? <Empty icon={ShieldAlert}>Rien à signaler.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {items.map((a) => (
                <li key={a.key} className={clsx('flex flex-wrap items-start gap-3 px-5 py-3', a.dismissed && 'opacity-60')}>
                  <span className={clsx('badge mt-0.5 shrink-0', severityTone[a.severity])}>{a.severity === 'ELEVEE' ? 'Élevée' : a.severity === 'MODEREE' ? 'Modérée' : 'Info'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{a.title}</p>
                    <p className="text-sm text-slate-600">{a.detail}</p>
                    <div className="mt-1 flex flex-wrap gap-3 text-xs">
                      {a.dossiers.map((d) => <DossierLink key={d.id} id={d.id} reference={d.reference} />)}
                      {a.clients?.map((c) => <span key={c.id} className="text-slate-500">{c.code} · {c.name}</span>)}
                      {a.firstSeenAt && <span className="text-slate-400">détecté le {fmtDate(a.firstSeenAt)}</span>}
                    </div>
                    {a.dismissed && <p className="mt-1 text-xs text-slate-500 italic">Écarté le {fmtDate(a.dismissed.at)} : {a.dismissed.reason}</p>}
                  </div>
                  {!a.dismissed && <button type="button" className="btn-ghost btn-sm" onClick={() => setTarget(a)}><EyeOff className="h-3.5 w-3.5" /> Écarter</button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      <Modal open={!!target} onClose={() => setTarget(null)} title="Écarter ce signal" description="Le signal ne sera plus présenté ; le motif est conservé dans le journal d’audit. Un signal non encore enregistré par l’analyse périodique ne peut pas être écarté."
        footer={<><button type="button" className="btn-secondary" onClick={() => setTarget(null)}>Annuler</button><button type="button" className="btn-primary" disabled={reason.trim().length < 3 || dismiss.isPending} onClick={() => dismiss.mutate()}>Écarter</button></>}>
        <p className="mb-3 text-sm text-slate-700">{target?.title} — {target?.detail}</p>
        <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : deux parcelles distinctes du même client" autoFocus /></Field>
      </Modal>
    </div>
  );
}

// --- Inactivité, coûts ----------------------------------------------------------------

function InactivityTab() {
  const q = useQuery({ queryKey: ['ai', 'inactivity'], queryFn: () => api<InactivityAnomaly[]>('/ai/inactivity') });
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card title="Tâches anormalement inactives" subtitle="Comparées au rythme habituel de la même étape (intervalles entre deux actions), et non à un seuil fixe" padded={false}>
      {!q.data ? <Skeleton rows={4} className="p-5" /> : !q.data.length ? <Empty icon={Clock}>Aucune inactivité inhabituelle.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {q.data.map((i) => (
            <li key={i.assignmentId} className="flex flex-wrap items-start gap-3 px-5 py-3">
              <span className={clsx('badge mt-0.5', severityTone[i.severity])}>{Math.round(i.idleHours / 24 * 10) / 10} j</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm"><DossierLink id={i.dossier.id} reference={i.dossier.reference} title={i.dossier.title} tab="workflow" /><span className="text-slate-500">· {i.step} · {i.user.name} ({assignmentStatusLabel[i.status]})</span></div>
                <p className="mt-0.5 text-xs text-slate-600">{i.explanation}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CostsTab() {
  const q = useQuery({ queryKey: ['ai', 'costs'], queryFn: () => api<CostForecast[]>('/ai/cost-forecasts') });
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card title="Coût final projeté des dossiers en cours" subtitle="Coût réel extrapolé selon l’avancement (SLA des étapes terminées), ou coût médian de la prestation en début de dossier ; engagements restants inclus" padded={false}>
      {!q.data ? <Skeleton rows={4} className="p-5" /> : !q.data.length ? <Empty icon={Coins}>Aucun dossier en cours avec budget.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead><tr><th className="th">Dossier</th><th className="th text-right">Budget</th><th className="th text-right">Réel</th><th className="th text-right">Avancement</th><th className="th text-right">Projeté</th><th className="th w-60">Consommation projetée</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.map((c) => (
                <tr key={c.dossier.id} className="tr-hover align-top" title={c.explanation}>
                  <td className="td"><DossierLink id={c.dossier.id} reference={c.dossier.reference} title={c.dossier.title} tab="finance" /><div className="mt-0.5 max-w-md text-xs text-slate-500">{c.explanation}</div></td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.budget)}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.costSoFar)}</td>
                  <td className="td text-right tabular-nums">{c.progress.toLocaleString('fr-FR')} %</td>
                  <td className="td text-right font-medium tabular-nums">{fmtMoney(c.projected)}</td>
                  <td className="td"><div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={clsx('h-full', c.percent >= 100 ? 'bg-red-500' : c.percent >= 85 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${Math.min(100, c.percent)}%` }} /></div><span className={clsx('w-16 text-right text-xs font-semibold tabular-nums', c.percent >= 100 ? 'text-red-700' : 'text-slate-700')}>{c.percent.toLocaleString('fr-FR')} %</span></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// --- Tendances ------------------------------------------------------------------------

function Sparkline({ values, bad }: { values: (number | null)[]; bad: boolean }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return null;
  const max = Math.max(...pts.map((p) => p[1]));
  const min = Math.min(...pts.map((p) => p[1]));
  const w = 160;
  const h = 40;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * w;
  const y = (v: number) => h - 4 - ((v - min) / (max - min || 1)) * (h - 8);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-40" aria-hidden>
      <polyline points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={bad ? '#dc2626' : '#059669'} strokeWidth={2} strokeLinejoin="round" />
      {pts.map(([i, v]) => <circle key={i} cx={x(i)} cy={y(v)} r={2} fill={bad ? '#dc2626' : '#059669'} />)}
    </svg>
  );
}

function TrendsTab() {
  const q = useQuery({ queryKey: ['ai', 'trends'], queryFn: () => api<{ weeks: string[]; items: AiTrend[] }>('/ai/trends') });
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton rows={5} />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">Évolutions significatives sur les {q.data.weeks.length} dernières semaines complètes (du {fmtDate(q.data.weeks[0])}) : tendance linéaire nette (R² ≥ 0,3), assez de mesures, écart d’au moins 10 points ou 20 à 30 %.</p>
      {!q.data.items.length ? <Card><Empty icon={TrendingUp}>Aucune tendance marquée : l’activité est stable.</Empty></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.items.map((t) => {
            const bad = t.direction === 'DEGRADATION';
            return (
              <div key={`${t.dimension}-${t.key}-${t.metric}`} className={clsx('card flex items-center gap-4 p-4', bad && 'border-red-200')}>
                <div className={clsx('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', bad ? 'bg-red-50 text-red-700' : t.direction === 'AMELIORATION' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700')}>
                  {t.change > 0 ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{metricLabel[t.metric]} — {t.label}</p>
                  <p className="text-xs text-slate-500">{dimensionLabel[t.dimension]} · {t.direction === 'DEGRADATION' ? 'dégradation' : t.direction === 'AMELIORATION' ? 'amélioration' : t.direction === 'HAUSSE' ? 'hausse' : 'baisse'} de {Math.abs(t.change).toLocaleString('fr-FR')} {t.unit === 'pts' ? 'points' : '%'}</p>
                  <p className="mt-1 text-[11px] text-slate-400">{t.explanation}</p>
                </div>
                <Sparkline values={t.series} bad={bad} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// --- Recherche ------------------------------------------------------------------------

function SearchTab() {
  const can = useCan();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const q = useQuery({ queryKey: ['ai', 'search', query], queryFn: () => api<SearchResult>(`/ai/search${qs({ q: query })}`), enabled: query.length >= 2 });
  const cov = q.data?.coverage;
  return (
    <div className="space-y-4">
      <Card>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(input.trim()); }}>
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ex. : procès-verbal titre foncier Bingerville, attestation villageoise, ACD Yamoussoukro…" aria-label="Recherche documentaire" />
          </label>
          <button type="submit" className="btn-primary" disabled={input.trim().length < 2}>Rechercher</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Recherche dans le titre, la description et le texte des pièces (texte, PDF natif, Word, ODT), sans tenir compte des accents ; les sigles fonciers sont reconnus (TF, ACD, ACP, CF, PV…). Seuls les documents de vos dossiers visibles sont proposés.</p>
      </Card>
      {q.error && <ErrorBox error={q.error} />}
      {q.isFetching && <Skeleton rows={4} />}
      {q.data && !q.isFetching && (
        <Card title={`${q.data.total} document(s) pour « ${q.data.query} »`} subtitle={q.data.expansions.length ? `Élargi à : ${q.data.expansions.map((e) => `${e.term} → ${e.synonyms.join(', ')}`).join(' ; ')}` : undefined} padded={false}>
          {!q.data.items.length ? <Empty icon={FileSearch}>Aucun document ne correspond.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {q.data.items.map((h) => (
                <li key={h.documentId} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-900">{h.title}</span>
                    {h.confidential && <span className="badge border-amber-200 bg-amber-50 text-amber-800"><Lock className="h-3 w-3" /> Confidentiel</span>}
                    <span className="badge border-slate-200 bg-slate-50 text-slate-600">{h.className}</span>
                    <span className="text-xs text-slate-400">v{h.version} · {h.fileName} · trouvé dans {h.matchedIn.map((m) => (m === 'TITRE' ? 'le titre' : 'le contenu')).join(' et ') || 'les métadonnées'}</span>
                    {can('document.download') && <a className="btn-ghost btn-xs ml-auto" href={`/api/documents/${h.documentId}/versions/${h.version}/download`}><Download className="h-3.5 w-3.5" /> Télécharger</a>}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-slate-600"><Highlight text={h.snippet} /></p>
                  <div className="mt-1 text-xs"><DossierLink id={h.dossier.id} reference={h.dossier.reference} title={h.dossier.title} tab="documents" /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {cov && <p className="text-[11px] text-slate-400">Index : {cov.byStatus.OK ?? 0} document(s) avec texte, {cov.byStatus.EMPTY ?? 0} sans texte exploitable (scans), {(cov.byStatus.UNSUPPORTED ?? 0) + (cov.byStatus.FAILED ?? 0)} non lisible(s), sur {cov.documents} document(s) actifs.</p>}
    </div>
  );
}

export default function AssistantPage() {
  const can = useCan();
  if (!can('ai.use')) return <Empty icon={Sparkles}>Vous n’avez pas accès à l’assistant.</Empty>;
  return (
    <Suspense fallback={<Skeleton rows={6} />}>
      <Assistant />
    </Suspense>
  );
}
