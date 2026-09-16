'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Plus, XCircle } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ControlAssistantCard } from '@/components/ai';
import { useToast } from '@/components/toast';
import { Card, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { fmtDateTime, fullName, itemResultLabel, observationStatusClass, observationStatusLabel, severityClass, severityLabel } from '@/lib/labels';
import type { Control, ControlItemResult, DocumentItem, Severity } from '@/lib/types';

const RESULTS: ControlItemResult[] = ['CONFORME', 'NON_CONFORME', 'NON_APPLICABLE'];

/** Session de contrôle structuré (E08) : checklist, observations, contre-contrôles, décision. */
export default function ControlPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { user } = useMe();
  const toast = useToast();
  const [obsOpen, setObsOpen] = useState<{ itemId?: string } | null>(null);
  const [verify, setVerify] = useState<{ id: string; code: string } | null>(null);
  const [f, setF] = useState<Record<string, string>>({ severity: 'MAJEURE' });
  const [comment, setComment] = useState('');
  const [report, setReport] = useState('');
  const [vResult, setVResult] = useState<'CONFORME' | 'NON_CONFORME'>('CONFORME');
  const [vComment, setVComment] = useState('');

  const c = useQuery({ queryKey: ['control', id], queryFn: () => api<Control>(`/controls/${id}`) });
  const docs = useQuery({ queryKey: ['documents', c.data?.dossierId, false], queryFn: () => api<DocumentItem[]>(`/dossiers/${c.data!.dossierId}/documents`), enabled: !!c.data });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['control', id] }); qc.invalidateQueries({ queryKey: ['observations'] }); qc.invalidateQueries({ queryKey: ['controls'] }); };
  const setItem = useMutation({ mutationFn: (body: { id: string; result: ControlItemResult; comment?: string | null }) => api(`/controls/${id}/items`, { method: 'PUT', json: [body] }), onSuccess: refresh, onError: (e) => toast.error(e) });
  const addObs = useMutation({
    mutationFn: () => api(`/controls/${id}/observations`, { method: 'POST', json: { description: f.description, severity: f.severity, location: f.location || undefined, proofVersionId: f.proofVersionId || undefined, itemId: obsOpen?.itemId } }),
    onSuccess: () => { setObsOpen(null); setF({ severity: 'MAJEURE' }); refresh(); toast.success('Observation émise'); },
    onError: (e) => toast.error(e),
  });
  const verifyM = useMutation({ mutationFn: () => api(`/observations/${verify!.id}/verify`, { method: 'POST', json: { result: vResult, comment: vComment || undefined, controlId: id } }), onSuccess: () => { setVerify(null); setVComment(''); setVResult('CONFORME'); refresh(); toast.success('Contre-contrôle enregistré'); }, onError: (e) => toast.error(e) });
  const complete = useMutation({ mutationFn: () => api<Control>(`/controls/${id}/complete`, { method: 'POST', json: { comment: comment || undefined, reportVersionId: report || undefined } }), onSuccess: (r) => { toast.success(`Contrôle terminé : ${r.result}`); router.push(`/dossiers/${r.dossierId}?tab=qualite`); }, onError: (e) => toast.error(e) });

  if (c.isLoading) return <Skeleton rows={6} />;
  if (c.error || !c.data) return <ErrorBox error={c.error ?? { message: 'Contrôle introuvable' }} />;
  const x = c.data;
  const editable = x.status === 'EN_COURS' && x.controller.id === user.id;
  const unverified = x.items.filter((i) => i.mandatory && i.result === 'NON_VERIFIE').length;
  const pending = x.pendingVerifications ?? [];
  const preview = x.previewResult ?? x.result;

  return (
    <>
      <PageHeader crumbs={[{ label: 'Dossiers', href: '/dossiers' }, { label: x.dossier.reference, href: `/dossiers/${x.dossierId}?tab=qualite` }, { label: `Contrôle cycle ${x.cycle}` }]}
        title={<span className="flex flex-wrap items-center gap-3">{x.cycle > 1 ? `Contre-contrôle n°${x.cycle - 1}` : 'Contrôle qualité'} — étape {x.step.position} · {x.step.name}{x.status !== 'EN_COURS' && <span className={clsx('badge', x.result === 'CONFORME' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : x.status === 'ANNULE' ? 'border-slate-200 text-slate-500' : 'border-red-200 bg-red-50 text-red-800')}>{x.status === 'ANNULE' ? 'Annulé' : x.result}</span>}</span>}
        subtitle={<>{x.dossier.title} · travail de {fullName(x.assignment.user)} · contrôleur {fullName(x.controller)} · {x.checklist ? `checklist ${x.checklist.name}` : 'sans checklist'} · démarré {fmtDateTime(x.startedAt)}</>} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Critères de contrôle" subtitle={x.items.length ? `${x.items.length} critère(s) — les critères obligatoires doivent être vérifiés` : 'Aucune checklist associée : le contrôle repose sur les observations'} padded={false}>
            {x.items.length === 0 ? <Empty icon={ClipboardCheck}>Pas de critères prédéfinis.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {x.items.map((it) => (
                  <li key={it.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                    <span className="mt-0.5 w-6 shrink-0 text-xs font-semibold text-slate-400">{it.position}.</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-slate-900">{it.label} {it.mandatory && <span className="text-red-600">*</span>} <span className={clsx('badge ml-1', severityClass[it.severity])}>{severityLabel[it.severity]}</span></div>
                      {editable ? (
                        <input className="input mt-1.5 h-8 text-xs" placeholder="Commentaire" defaultValue={it.comment ?? ''} onBlur={(e) => e.target.value !== (it.comment ?? '') && setItem.mutate({ id: it.id, result: it.result, comment: e.target.value })} />
                      ) : it.comment ? <div className="mt-0.5 text-xs text-slate-500 italic">{it.comment}</div> : null}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {RESULTS.map((r) => (
                        <button key={r} type="button" disabled={!editable} onClick={() => setItem.mutate({ id: it.id, result: r, comment: it.comment })}
                          className={clsx('btn-xs rounded-md border px-2', it.result === r ? (r === 'CONFORME' ? 'border-emerald-600 bg-emerald-600 text-white' : r === 'NON_CONFORME' ? 'border-red-600 bg-red-600 text-white' : 'border-slate-500 bg-slate-500 text-white') : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50', !editable && 'cursor-default')}>
                          {itemResultLabel[r]}
                        </button>
                      ))}
                      {editable && it.result === 'NON_CONFORME' && <button type="button" className="btn-secondary btn-xs" onClick={() => setObsOpen({ itemId: it.id })}><Plus className="h-3 w-3" /> Observation</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {pending.length > 0 && (
            <Card title="Corrections à contre-contrôler" subtitle="Observations des cycles précédents déclarées corrigées par l’exécutant" padded={false}>
              <ul className="divide-y divide-slate-100">
                {pending.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-semibold">{o.code}</span><span className={clsx('badge', severityClass[o.severity])}>{severityLabel[o.severity]}</span></div>
                      <p className="mt-0.5 text-slate-900">{o.description}</p>
                      <p className="mt-0.5 text-xs text-slate-600">Correction ({fullName(o.correctedBy)}) : {o.correctionAction}{o.correctionVersion && <> · <a className="link" href={`/api/documents/${o.correctionVersion.documentId}/versions/${o.correctionVersion.version}/download`}>{o.correctionVersion.document.title} v{o.correctionVersion.version}</a></>}</p>
                    </div>
                    {editable && <button type="button" className="btn-primary btn-sm" onClick={() => setVerify({ id: o.id, code: o.code })}>Contre-contrôler</button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={`Observations émises dans ce contrôle (${x.observations.length})`} padded={false} actions={editable && <button type="button" className="btn-secondary btn-sm" onClick={() => setObsOpen({})}><Plus className="h-3.5 w-3.5" /> Observation</button>}>
            {x.observations.length === 0 ? <Empty>Aucune observation.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {x.observations.map((o) => (
                  <li key={o.id} className="px-5 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-semibold">{o.code}</span><span className={clsx('badge', severityClass[o.severity])}>{severityLabel[o.severity]}</span><span className={clsx('badge', observationStatusClass[o.status])}>{observationStatusLabel[o.status]}</span></div>
                    <p className="mt-0.5 text-slate-900">{o.description}</p>
                    <p className="text-xs text-slate-500">{o.location ? `${o.location} · ` : ''}responsable : {fullName(o.correctionResponsible)}{o.proof ? ` · preuve : ${o.proof.document.title} v${o.proof.version}` : ''}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {(x.openPrevious?.length ?? 0) > 0 && (
            <Card title="Observations antérieures encore ouvertes" padded={false}>
              <ul className="divide-y divide-slate-100">{x.openPrevious!.map((o) => <li key={o.id} className="px-5 py-2 text-sm"><span className="font-mono text-xs font-semibold">{o.code}</span> <span className={clsx('badge', severityClass[o.severity])}>{severityLabel[o.severity]}</span> {o.description}</li>)}</ul>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {x.status === 'EN_COURS' && <ControlAssistantCard controlId={x.id} />}
          <Card title="Décision">
            <div className={clsx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium', preview === 'CONFORME' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
              {preview === 'CONFORME' ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
              {x.status === 'EN_COURS' ? `Résultat prévisionnel : ${preview}` : `Résultat : ${x.result}`}
            </div>
            <ul className="mt-3 space-y-1 text-xs text-slate-600">
              {unverified > 0 && <li className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" /> {unverified} critère(s) obligatoire(s) non vérifié(s)</li>}
              {pending.length > 0 && <li className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" /> {pending.length} correction(s) à contre-contrôler</li>}
              {x.checklist?.requiresReport && !report && x.status === 'EN_COURS' && <li className="flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" /> Rapport de contrôle obligatoire</li>}
              <li>Gravité bloquante : ≥ {severityLabel[x.blockingSeverity ?? 'MAJEURE']}</li>
            </ul>
            {editable ? (
              <div className="mt-4 space-y-3">
                <Field label="Rapport de contrôle (document)" required={!!x.checklist?.requiresReport}>
                  <select className="input" value={report} onChange={(e) => setReport(e.target.value)}><option value="">— aucun —</option>{docs.data?.filter((d) => d.currentVersion).map((d) => <option key={d.id} value={d.currentVersion!.id}>{d.title} v{d.currentVersion!.version}</option>)}</select>
                </Field>
                <Field label="Commentaire de décision"><textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={preview === 'NON_CONFORME' ? 'Généré automatiquement à partir des observations si vide' : 'Facultatif'} /></Field>
                <button type="button" className={clsx('w-full', preview === 'CONFORME' ? 'btn-primary' : 'btn-danger')} disabled={complete.isPending || unverified > 0 || pending.length > 0} onClick={() => complete.mutate()}>Clore le contrôle : {preview}</button>
              </div>
            ) : (
              <dl className="mt-4 space-y-1 text-sm">
                {x.completedAt && <div><dt className="eyebrow">Terminé</dt><dd>{fmtDateTime(x.completedAt)}</dd></div>}
                {x.comment && <div><dt className="eyebrow">Commentaire</dt><dd className="whitespace-pre-line">{x.comment}</dd></div>}
                {x.report && <div><dt className="eyebrow">Rapport</dt><dd><a className="link" href={`/api/documents/${x.report.documentId}/versions/${x.report.version}/download`}>{x.report.document.title} v{x.report.version}</a></dd></div>}
              </dl>
            )}
          </Card>
          <Card title="Contexte">
            <dl className="space-y-2 text-sm">
              <div><dt className="eyebrow">Exécutant</dt><dd><UserChip user={x.assignment.user} meta={`${x.assignment.correctionCycles} cycle(s) de correction`} /></dd></div>
              <div><dt className="eyebrow">Contrôleur</dt><dd><UserChip user={x.controller} /></dd></div>
            </dl>
          </Card>
        </div>
      </div>

      <Modal title="Nouvelle observation" description="Une observation critique exige une preuve documentaire ; le responsable de la correction est l’exécutant par défaut." open={!!obsOpen} onClose={() => setObsOpen(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setObsOpen(null)}>Fermer</button><button type="button" className="btn-primary" disabled={!f.description?.trim() || addObs.isPending} onClick={() => addObs.mutate()}>Émettre</button></>}>
        <div className="space-y-4">
          <Field label="Description" required><textarea className="input" rows={3} value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} autoFocus /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Gravité" required><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{(['MINEURE', 'MAJEURE', 'CRITIQUE'] as Severity[]).map((s) => <option key={s} value={s}>{severityLabel[s]}</option>)}</select></Field>
            <Field label="Localisation / objet"><input className="input" value={f.location ?? ''} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="Borne B3, feuille 2…" /></Field>
          </div>
          <Field label="Preuve documentaire" required={f.severity === 'CRITIQUE'} hint="Déposez d’abord la pièce dans l’onglet Documents du dossier si nécessaire.">
            <select className="input" value={f.proofVersionId ?? ''} onChange={(e) => setF({ ...f, proofVersionId: e.target.value })}><option value="">— aucune —</option>{docs.data?.filter((d) => d.currentVersion).map((d) => <option key={d.id} value={d.currentVersion!.id}>{d.title} v{d.currentVersion!.version}</option>)}</select>
          </Field>
        </div>
      </Modal>

      <Modal title={`Contre-contrôle — ${verify?.code ?? ''}`} description="Un refus rouvre l’observation (commentaire obligatoire)." open={!!verify} onClose={() => setVerify(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setVerify(null)}>Fermer</button><button type="button" className="btn-primary" disabled={(vResult === 'NON_CONFORME' && !vComment.trim()) || verifyM.isPending} onClick={() => verifyM.mutate()}>Confirmer</button></>}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(['CONFORME', 'NON_CONFORME'] as const).map((r) => <label key={r} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', vResult === r ? (r === 'CONFORME' ? 'border-emerald-500 bg-emerald-50' : 'border-red-500 bg-red-50') : 'border-slate-200')}><input type="radio" className="accent-brand-600" checked={vResult === r} onChange={() => setVResult(r)} /> {r === 'CONFORME' ? 'Correction acceptée' : 'Correction refusée'}</label>)}
          </div>
          <Field label="Commentaire" required={vResult === 'NON_CONFORME'}><textarea className="input" rows={3} value={vComment} onChange={(e) => setVComment(e.target.value)} /></Field>
        </div>
      </Modal>
    </>
  );
}
