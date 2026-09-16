'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Info, ListChecks, RefreshCw, Sparkles, UserPlus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, severityClass, severityLabel } from '@/lib/labels';
import type { AiFactor, AiSummary, AssigneeSuggestion, AssigneeSuggestions, AssignmentRole, ControlAssist, RiskLevel } from '@/lib/types';
import { Card, Skeleton } from './ui';

export const riskLabel: Record<RiskLevel, string> = { FAIBLE: 'Faible', MODERE: 'Modéré', ELEVE: 'Élevé', CRITIQUE: 'Critique' };
export const riskClass: Record<RiskLevel, string> = {
  FAIBLE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  MODERE: 'border-amber-200 bg-amber-50 text-amber-800',
  ELEVE: 'border-orange-200 bg-orange-50 text-orange-800',
  CRITIQUE: 'border-red-200 bg-red-50 text-red-800',
};

/** Pastille « IA » : signale un contenu produit par l'assistant (aide à la décision). */
export function AiTag({ children = 'Assistant IA' }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
      <Sparkles className="h-3 w-3" aria-hidden /> {children}
    </span>
  );
}

export function RiskBadge({ level, probability, overdue }: { level: RiskLevel; probability: number; overdue?: boolean }) {
  return <span className={clsx('badge', riskClass[level])}>{overdue ? 'En retard' : `${riskLabel[level]} · ${probability.toLocaleString('fr-FR')} %`}</span>;
}

/** Facteurs explicatifs d'un score (effet en points de pourcentage). */
export function Factors({ factors }: { factors: AiFactor[] }) {
  return (
    <ul className="space-y-1 text-xs">
      {factors.map((f, i) => (
        <li key={i} className="flex items-start gap-2">
          <span className={clsx('mt-0.5 w-12 shrink-0 text-right font-mono tabular-nums', i === 0 ? 'text-slate-500' : f.impact > 0 ? 'text-red-700' : f.impact < 0 ? 'text-emerald-700' : 'text-slate-400')}>
            {i === 0 ? `${f.impact.toLocaleString('fr-FR')} %` : `${f.impact > 0 ? '+' : ''}${f.impact.toLocaleString('fr-FR')}`}
          </span>
          <span className="text-slate-700">{f.label}{f.detail && <span className="text-slate-400"> — {f.detail}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Passage surligné renvoyé par la recherche (délimiteurs ⟦ ⟧, jamais de HTML). */
export function Highlight({ text }: { text: string }) {
  const parts = text.split(/(⟦[^⟧]*⟧)/g);
  return (
    <>
      {parts.map((p, i) => (p.startsWith('⟦') ? <mark key={i} className="rounded bg-amber-100 px-0.5 text-slate-900">{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>))}
    </>
  );
}

const toneClass = { info: 'border-slate-200', warning: 'border-amber-300 bg-amber-50/40', danger: 'border-red-300 bg-red-50/40', success: 'border-emerald-200 bg-emerald-50/40' };

/** Résumé automatique d'un dossier (onglet Synthèse). */
export function AiSummaryCard({ dossierId }: { dossierId: string }) {
  const [open, setOpen] = useState(true);
  const [narrative, setNarrative] = useState(false);
  const q = useQuery({ queryKey: ['ai', 'summary', dossierId, narrative], queryFn: () => api<AiSummary>(`/ai/dossiers/${dossierId}/summary${qs({ narrative: narrative ? 'true' : undefined })}`), staleTime: 60_000 });
  const s = q.data;
  return (
    <Card
      className="border-indigo-200"
      title={<span className="flex flex-wrap items-center gap-2">Résumé du dossier <AiTag />{s?.risk && <RiskBadge level={s.risk.level} probability={s.risk.probability} overdue={s.risk.overdue} />}</span>}
      subtitle={s ? `Généré le ${new Date(s.generatedAt).toLocaleString('fr-FR')} à partir des données que vous pouvez consulter` : undefined}
      actions={
        <div className="flex items-center gap-1">
          {s?.llm.available && <button type="button" className="btn-ghost btn-sm" onClick={() => setNarrative(true)} disabled={narrative}>Rédiger en texte suivi</button>}
          <button type="button" className="btn-ghost btn-sm" onClick={() => q.refetch()} aria-label="Actualiser le résumé"><RefreshCw className={clsx('h-3.5 w-3.5', q.isFetching && 'animate-spin')} /></button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Replier' : 'Déplier'}>{open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
        </div>
      }
    >
      {!open ? null : q.isLoading ? <Skeleton rows={4} /> : q.error || !s ? <p className="text-sm text-slate-500">Résumé indisponible pour le moment.</p> : (
        <div className="space-y-3">
          {s.narrative && <p className="rounded-lg bg-indigo-50/60 px-3 py-2 text-sm leading-relaxed whitespace-pre-line text-slate-800">{s.narrative}</p>}
          <div className="grid gap-3 md:grid-cols-2">
            {s.sections.map((sec) => (
              <section key={sec.title} className={clsx('rounded-lg border px-3 py-2.5', toneClass[sec.tone ?? 'info'], (sec.title === 'Points d’attention' || sec.title === 'Situation') && 'md:col-span-2')}>
                <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-600 uppercase">
                  {sec.tone === 'warning' ? <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> : sec.tone === 'success' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : null}
                  {sec.title}
                </h3>
                <ul className="space-y-1 text-sm text-slate-700">{sec.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </section>
            ))}
          </div>
          {s.risk && !s.risk.overdue && (
            <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium text-slate-700">Pourquoi ce risque de retard ({s.risk.probability.toLocaleString('fr-FR')} %) ?</summary>
              <div className="mt-2 space-y-2">
                <Factors factors={s.risk.factors} />
                <p className="text-xs text-slate-500">Fin estimée de l’étape : {fmtDate(s.risk.expectedEnd)} · échéance {fmtDate(s.risk.dueAt)} · base : {s.risk.basis.sample} étape(s) comparable(s).</p>
              </div>
            </details>
          )}
          <p className="flex items-start gap-1 text-[11px] text-slate-400"><Info className="mt-0.5 h-3 w-3 shrink-0" />{s.disclaimer}</p>
        </div>
      )}
    </Card>
  );
}

/** Suggestions d'affectation dans la fenêtre « Affecter ». */
export function AssigneeSuggestionsPanel({ dossierId, stepId, role, selected, onPick }: { dossierId: string; stepId: string; role: AssignmentRole; selected?: string; onPick: (s: AssigneeSuggestion) => void }) {
  const can = useCan();
  const enabled = can('ai.use') && can('workflow.assign');
  const q = useQuery({ queryKey: ['ai', 'suggest', dossierId, stepId, role], queryFn: () => api<AssigneeSuggestions>(`/ai/dossiers/${dossierId}/steps/${stepId}/suggestions${qs({ role })}`), enabled });
  const [why, setWhy] = useState<string | null>(null);
  if (!enabled) return null;
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-slate-800"><UserPlus className="h-4 w-4 text-indigo-600" /> Suggestions</span>
        <AiTag />
      </div>
      {q.isLoading ? <Skeleton rows={2} /> : !q.data?.suggestions.length ? <p className="text-xs text-slate-500">Aucun candidat disponible dans votre périmètre.</p> : (
        <ul className="space-y-1.5">
          {q.data.suggestions.map((s) => (
            <li key={s.user.id} className={clsx('rounded-md border bg-white px-2.5 py-2', selected === s.user.id ? 'border-indigo-400 ring-1 ring-indigo-300' : 'border-slate-200')}>
              <div className="flex items-center gap-2">
                <span className="w-5 text-xs font-semibold text-slate-400">{s.rank}.</span>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onPick(s)}>
                  <span className="block truncate text-sm font-medium text-slate-900">{s.user.firstName} {s.user.lastName}</span>
                  <span className="block truncate text-[11px] text-slate-500">{s.user.jobTitle ?? ''}</span>
                </button>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700" title="Score sur 100">{s.score}</span>
                <button type="button" className="btn-ghost btn-xs" onClick={() => setWhy(why === s.user.id ? null : s.user.id)} aria-expanded={why === s.user.id}>Pourquoi ?</button>
                <button type="button" className="btn-secondary btn-xs" onClick={() => onPick(s)}>Choisir</button>
              </div>
              {why === s.user.id && (
                <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
                  <div className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-slate-500">
                    <span>compétence {s.competence}/45</span><span>charge {s.workload}/25</span><span>disponibilité {s.availability}/20</span><span>proximité {s.proximity}/10</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4">{s.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {q.data && q.data.excluded.length > 0 && <p className="mt-2 text-[11px] text-slate-500">Écartés : {q.data.excluded.map((e) => `${e.user.firstName} ${e.user.lastName} (${e.reason})`).join(' ; ')}</p>}
      {q.data && <p className="mt-2 text-[11px] text-slate-400">{q.data.disclaimer}</p>}
    </div>
  );
}

/** Assistant de préparation d'un contrôle (page de contrôle). */
export function ControlAssistantCard({ controlId }: { controlId: string }) {
  const can = useCan();
  const q = useQuery({ queryKey: ['ai', 'control', controlId], queryFn: () => api<ControlAssist>(`/ai/controls/${controlId}/assist`), enabled: can('ai.use') });
  if (!can('ai.use')) return null;
  const a = q.data;
  return (
    <Card className="border-indigo-200" title={<span className="flex items-center gap-2"><ListChecks className="h-4 w-4 text-indigo-600" /> Préparer le contrôle <AiTag /></span>}>
      {q.isLoading ? <Skeleton rows={4} /> : !a ? <p className="text-sm text-slate-500">Assistant indisponible.</p> : (
        <div className="space-y-4 text-sm">
          <div>
            <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">Points à vérifier en priorité</h3>
            {a.focus.length === 0 ? <p className="text-slate-500">Aucun point particulier relevé.</p> : (
              <ol className="list-decimal space-y-1.5 pl-5">
                {a.focus.map((f, i) => <li key={i}><span className="font-medium text-slate-800">{f.point}</span><span className="block text-xs text-slate-500">{f.reason}</span></li>)}
              </ol>
            )}
          </div>
          {a.frequentFailures.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">Critères souvent non conformes (12 mois)</h3>
              <ul className="space-y-1.5">
                {a.frequentFailures.map((f) => (
                  <li key={f.label}>
                    <div className="flex justify-between gap-2 text-xs"><span className="text-slate-700">{f.label}</span><span className="tabular-nums text-slate-500">{f.rate.toLocaleString('fr-FR')} % ({f.failures}/{f.checks})</span></div>
                    <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-orange-400" style={{ width: `${Math.min(100, f.rate)}%` }} /></div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <p><span className="font-medium text-slate-800">{a.executor.name}</span> : {a.executor.controls} contrôle(s) sur 12 mois{a.executor.nonConformRate !== null ? `, ${a.executor.nonConformRate.toLocaleString('fr-FR')} % non conformes` : ''}.</p>
            {a.waitingHours !== null && <p>Travail soumis il y a {Math.round(a.waitingHours)} h.</p>}
            {a.documents.missingClasses.length > 0 && <p className="text-amber-700">Pièces exigées manquantes : {a.documents.missingClasses.join(', ')}.</p>}
          </div>
          {a.executor.recentObservations.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-slate-700">Observations récentes sur ses autres travaux</summary>
              <ul className="mt-1.5 space-y-1">
                {a.executor.recentObservations.map((o) => <li key={o.code} className="flex items-start gap-2"><span className={clsx('badge shrink-0', severityClass[o.severity])}>{severityLabel[o.severity]}</span><span className="text-slate-600">{o.description} <span className="text-slate-400">({fmtDate(o.raisedAt)})</span></span></li>)}
              </ul>
            </details>
          )}
          <p className="flex items-start gap-1 text-[11px] text-slate-400"><Info className="mt-0.5 h-3 w-3 shrink-0" />{a.disclaimer}</p>
        </div>
      )}
    </Card>
  );
}
