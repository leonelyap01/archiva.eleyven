'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CheckCircle2, ClipboardCheck, FileWarning, ShieldAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime, fullName, observationStatusClass, observationStatusLabel, relativeTime, severityClass, severityLabel } from '@/lib/labels';
import type { ClosureCheck, ControlSummary, Dossier360, DocumentItem, Observation } from '@/lib/types';

type Dialog = { kind: 'correct' | 'verify' | 'close'; obs: Observation };

/** Onglet Qualité (E08 / E09) : contrôles, observations, corrections et prérequis de clôture. */
export function DossierQuality({ dossier }: { dossier: Dossier360 }) {
  const qc = useQueryClient();
  const can = useCan();
  const { user } = useMe();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [text, setText] = useState('');
  const [result, setResult] = useState<'CONFORME' | 'NON_CONFORME'>('CONFORME');
  const [versionId, setVersionId] = useState('');

  const controls = useQuery({ queryKey: ['controls', dossier.id], queryFn: () => api<ControlSummary[]>(`/dossiers/${dossier.id}/controls`) });
  const observations = useQuery({ queryKey: ['observations', dossier.id], queryFn: () => api<Observation[]>(`/dossiers/${dossier.id}/observations`) });
  const closure = useQuery({ queryKey: ['closure', dossier.id], queryFn: () => api<ClosureCheck>(`/dossiers/${dossier.id}/closure-check`) });
  const docs = useQuery({ queryKey: ['documents', dossier.id, false], queryFn: () => api<DocumentItem[]>(`/dossiers/${dossier.id}/documents`), enabled: dialog?.kind === 'correct' });
  const close = () => { setDialog(null); setText(''); setResult('CONFORME'); setVersionId(''); };
  const refresh = () => { qc.invalidateQueries({ queryKey: ['observations', dossier.id] }); qc.invalidateQueries({ queryKey: ['controls', dossier.id] }); qc.invalidateQueries({ queryKey: ['closure', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier', dossier.id] }); qc.invalidateQueries({ queryKey: ['notifications'] }); };
  const act = useMutation({
    mutationFn: () => {
      const o = dialog!.obs;
      if (dialog!.kind === 'correct') return api(`/observations/${o.id}/correct`, { method: 'POST', json: { action: text, documentVersionId: versionId || undefined } });
      if (dialog!.kind === 'verify') return api(`/observations/${o.id}/verify`, { method: 'POST', json: { result, comment: text || undefined } });
      return api(`/observations/${o.id}/close`, { method: 'POST', json: { reason: text } });
    },
    onSuccess: () => { close(); refresh(); toast.success('Enregistré'); },
    onError: (e) => toast.error(e),
  });

  const isExecutantOf = (stepId: string) => dossier.steps.find((s) => s.id === stepId)?.assignments.some((a) => a.active && a.role === 'EXECUTANT' && a.userId === user.id);
  const stats = { open: (observations.data ?? []).filter((o) => o.status === 'OUVERTE' || o.status === 'EN_CORRECTION').length, toVerify: (observations.data ?? []).filter((o) => o.status === 'CORRIGEE').length, closed: (observations.data ?? []).filter((o) => o.status === 'VERIFIEE' || o.status === 'CLOTUREE').length };
  const valid = dialog?.kind === 'verify' ? result === 'CONFORME' || text.trim().length > 0 : text.trim().length > 0;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Prérequis de clôture (RM-012)" className="lg:col-span-1">
          {closure.isLoading ? <Skeleton rows={2} /> : closure.data && (
            <div className="space-y-3 text-sm">
              <div className={clsx('flex items-center gap-2 rounded-lg px-3 py-2 font-medium', closure.data.ready ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
                {closure.data.ready ? <CheckCircle2 className="h-4 w-4" /> : <FileWarning className="h-4 w-4" />}
                {closure.data.ready ? 'Le dossier peut être clos' : 'Clôture bloquée'}
              </div>
              {closure.data.missingDocuments.length > 0 && <div><div className="eyebrow mb-1">Documents manquants</div><ul className="space-y-0.5">{closure.data.missingDocuments.map((m) => <li key={m.code} className="text-slate-700">• {m.name}</li>)}</ul></div>}
              {closure.data.blockingObservations.length > 0 && <div><div className="eyebrow mb-1">Observations bloquantes</div><ul className="space-y-0.5">{closure.data.blockingObservations.map((o) => <li key={o.code} className="text-slate-700">• {o.code} — {severityLabel[o.severity]} · {observationStatusLabel[o.status]}</li>)}</ul></div>}
              <p className="text-[11px] text-slate-400">Gravité bloquante ≥ {severityLabel[closure.data.rules.blockingSeverity]}{closure.data.rules.requireDocuments ? ' · documents exigés par la prestation' : ''}</p>
            </div>
          )}
        </Card>
        <Card title="Contrôles" subtitle="Sessions de contrôle et contre-contrôle par étape" className="lg:col-span-2" padded={false}>
          {controls.isLoading ? <Skeleton rows={2} className="p-5" /> : !controls.data?.length ? <Empty icon={ClipboardCheck}>Aucun contrôle effectué.</Empty> : (
            <table className="w-full">
              <thead><tr><th className="th">Étape</th><th className="th">Cycle</th><th className="th">Contrôleur</th><th className="th">Checklist</th><th className="th">Résultat</th><th className="th">Obs.</th><th className="th">Date</th><th className="th"></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {controls.data.map((c) => (
                  <tr key={c.id} className="tr-hover">
                    <td className="td text-xs">{c.step.position}. {c.step.name}</td>
                    <td className="td text-xs">{c.cycle > 1 ? `Contre-contrôle n°${c.cycle - 1}` : 'Contrôle initial'}</td>
                    <td className="td"><UserChip user={c.controller} /></td>
                    <td className="td text-xs">{c.checklist?.name ?? '—'}<div className="text-slate-400">{c.items.filter((i) => i.result === 'CONFORME').length}/{c.items.length} conformes</div></td>
                    <td className="td">{c.status === 'EN_COURS' ? <span className="badge border-sky-200 bg-sky-50 text-sky-800">En cours</span> : c.status === 'ANNULE' ? <span className="badge border-slate-200 text-slate-500">Annulé</span> : <span className={clsx('badge', c.result === 'CONFORME' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800')}>{c.result === 'CONFORME' ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />} {c.result}</span>}</td>
                    <td className="td text-center text-xs">{c._count.observations}</td>
                    <td className="td text-xs text-slate-500">{fmtDateTime(c.completedAt ?? c.startedAt)}</td>
                    <td className="td text-right"><Link href={`/controls/${c.id}`} className="link text-xs">Ouvrir →</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card title="Observations et non-conformités" subtitle={`${stats.open} ouverte(s) · ${stats.toVerify} à contre-contrôler · ${stats.closed} résolue(s)`} padded={false}>
        {observations.isLoading ? <Skeleton rows={3} className="p-5" /> : !observations.data?.length ? <Empty icon={ShieldAlert}>Aucune observation émise.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {observations.data.map((o) => {
              const canCorrect = (o.status === 'OUVERTE' || o.status === 'EN_CORRECTION') && (o.correctionResponsible?.id === user.id || isExecutantOf(o.step.id));
              const canVerify = o.status === 'CORRIGEE' && can('workflow.control') && o.correctedBy?.id !== user.id && o.correctionResponsible?.id !== user.id;
              const canClose = o.status !== 'CLOTUREE' && (can('workflow.validate') || can('supervision.attention'));
              return (
                <li key={o.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-700">{o.code}</span>
                        <span className={clsx('badge', severityClass[o.severity])}>{severityLabel[o.severity]}</span>
                        <span className={clsx('badge', observationStatusClass[o.status])}><span className="badge-dot" />{observationStatusLabel[o.status]}</span>
                        <span className="text-xs text-slate-500">Étape {o.step.position} · cycle {o.control.cycle}{o.reopenCount ? ` · rouverte ${o.reopenCount}×` : ''}</span>
                      </div>
                      <p className="mt-1 text-sm text-slate-900">{o.description}</p>
                      {o.location && <p className="text-xs text-slate-500">Localisation / objet : {o.location}</p>}
                      <div className="mt-1.5 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
                        <span>Émise {relativeTime(o.raisedAt)} par {fullName(o.raisedBy)}{o.proof && <> · preuve : <a className="link" href={`/api/documents/${o.proof.documentId}/versions/${o.proof.version}/download`}>{o.proof.document.title} v{o.proof.version}</a></>}</span>
                        <span>Correction : {fullName(o.correctionResponsible)}{o.correctionDueAt ? ` · échéance ${fmtDateTime(o.correctionDueAt)}` : ''}</span>
                        {o.correctedAt && <span className="sm:col-span-2 text-slate-700">✔ Corrigée {relativeTime(o.correctedAt)} par {fullName(o.correctedBy)} : {o.correctionAction}{o.correctionVersion && <> · <a className="link" href={`/api/documents/${o.correctionVersion.documentId}/versions/${o.correctionVersion.version}/download`}>{o.correctionVersion.document.title} v{o.correctionVersion.version}</a></>}</span>}
                        {o.verifiedAt && <span className={clsx('sm:col-span-2', o.verificationResult === 'CONFORME' ? 'text-emerald-700' : 'text-red-700')}>Contre-contrôle {fmtDateTime(o.verifiedAt)} par {fullName(o.verifiedBy)} : {o.verificationResult}{o.verificationComment ? ` — ${o.verificationComment}` : ''}</span>}
                        {o.closedAt && <span className="sm:col-span-2 text-slate-700">Close {fmtDateTime(o.closedAt)} par {fullName(o.closedBy)} : {o.closeReason}</span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {canCorrect && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'correct', obs: o })}>Déclarer la correction</button>}
                      {canVerify && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'verify', obs: o })}>Contre-contrôler</button>}
                      {canClose && o.status !== 'CORRIGEE' && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'close', obs: o })}>Clôturer</button>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal title={dialog?.kind === 'correct' ? `Correction — ${dialog.obs.code}` : dialog?.kind === 'verify' ? `Contre-contrôle — ${dialog.obs.code}` : `Clôturer — ${dialog?.obs.code ?? ''}`}
        description={dialog?.kind === 'correct' ? 'Décrivez l’action corrective et rattachez la version produite (CDC §12).' : dialog?.kind === 'verify' ? 'Un refus rouvre l’observation avec un commentaire obligatoire.' : 'Motif obligatoire ; la clôture d’une observation non vérifiée vaut acceptation en l’état.'}
        open={!!dialog} onClose={close}
        footer={<><button type="button" className="btn-secondary" onClick={close}>Fermer</button><button type="button" className="btn-primary" disabled={!valid || act.isPending} onClick={() => act.mutate()}>Confirmer</button></>}>
        {dialog && (
          <div className="space-y-4">
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{dialog.obs.description}</p>
            {dialog.kind === 'verify' && (
              <div className="grid grid-cols-2 gap-2">
                {(['CONFORME', 'NON_CONFORME'] as const).map((r) => <label key={r} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', result === r ? (r === 'CONFORME' ? 'border-emerald-500 bg-emerald-50' : 'border-red-500 bg-red-50') : 'border-slate-200')}><input type="radio" className="accent-brand-600" checked={result === r} onChange={() => setResult(r)} /> {r === 'CONFORME' ? 'Correction acceptée' : 'Correction refusée'}</label>)}
              </div>
            )}
            {dialog.kind === 'correct' && (
              <Field label="Version de document produite" hint="Optionnel mais recommandé : pièce prouvant la correction.">
                <select className="input" value={versionId} onChange={(e) => setVersionId(e.target.value)}>
                  <option value="">— aucune —</option>
                  {docs.data?.filter((d) => d.currentVersion).map((d) => <option key={d.id} value={d.currentVersion!.id}>{d.title} v{d.currentVersion!.version}{d.currentVersion!.correctionOf ? ` (correction ${d.currentVersion!.correctionOf.code})` : ''}</option>)}
                </select>
              </Field>
            )}
            <Field label={dialog.kind === 'correct' ? 'Action corrective' : dialog.kind === 'verify' ? (result === 'CONFORME' ? 'Commentaire' : 'Motif du refus') : 'Motif de clôture'} required={dialog.kind !== 'verify' || result === 'NON_CONFORME'}>
              <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
