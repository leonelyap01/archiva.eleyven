'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, FileCheck2, FilePlus2, FileText, History, Lock, Trash2, Upload } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtBytes, fmtDateTime, fullName, relativeTime } from '@/lib/labels';
import type { DocumentClass, DocumentItem, Observation, Step } from '@/lib/types';

interface Props {
  dossierId: string;
  steps: Step[];
  open: boolean;
}

/** Onglet Documents (E10) : dossier documentaire unique, versions, empreintes, validation, suppression logique. */
export function DossierDocuments({ dossierId, steps, open }: Props) {
  const qc = useQueryClient();
  const can = useCan();
  const toast = useToast();
  const [showDeleted, setShowDeleted] = useState(false);
  const [upload, setUpload] = useState<{ documentId?: string } | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [remove, setRemove] = useState<DocumentItem | null>(null);
  const [reason, setReason] = useState('');

  const docs = useQuery({ queryKey: ['documents', dossierId, showDeleted], queryFn: () => api<DocumentItem[]>(`/dossiers/${dossierId}/documents${qs({ includeDeleted: showDeleted ? 'true' : undefined })}`) });
  const classes = useQuery({ queryKey: ['document-classes'], queryFn: () => api<DocumentClass[]>('/document-classes') });
  const observations = useQuery({ queryKey: ['observations', dossierId], queryFn: () => api<Observation[]>(`/dossiers/${dossierId}/observations`) });
  const detail = useQuery({ queryKey: ['document', history], queryFn: () => api<DocumentItem>(`/documents/${history}`), enabled: !!history });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['documents', dossierId] }); qc.invalidateQueries({ queryKey: ['document'] }); qc.invalidateQueries({ queryKey: ['dossier', dossierId] }); qc.invalidateQueries({ queryKey: ['closure', dossierId] }); };

  const validate = useMutation({ mutationFn: ({ id, version }: { id: string; version: number }) => api(`/documents/${id}/versions/${version}/validate`, { method: 'POST', json: {} }), onSuccess: () => { refresh(); toast.success('Version validée'); }, onError: (e) => toast.error(e) });
  const del = useMutation({ mutationFn: () => api(`/documents/${remove!.id}/delete`, { method: 'POST', json: { reason } }), onSuccess: () => { setRemove(null); setReason(''); refresh(); toast.success('Document supprimé (conservé dans l’historique)'); }, onError: (e) => toast.error(e) });

  const byClass = new Map<string, DocumentItem[]>();
  for (const d of docs.data ?? []) byClass.set(d.class.name, [...(byClass.get(d.class.name) ?? []), d]);

  return (
    <>
      <Card title="Documents du dossier" subtitle="Chaque version est conservée avec son empreinte SHA-256 ; les téléchargements sont journalisés" padded={false}
        actions={<div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-xs text-slate-500"><input type="checkbox" className="accent-brand-600" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Voir les supprimés</label>{can('document.upload') && open && <button type="button" className="btn-primary btn-sm" onClick={() => setUpload({})}><Upload className="h-3.5 w-3.5" /> Déposer</button>}</div>}>
        {docs.isLoading ? <Skeleton rows={4} className="p-5" /> : !docs.data?.length ? <Empty icon={FileText}>Aucun document. {can('document.upload') && open ? 'Déposez les pièces du dossier, plans, PV et rapports.' : ''}</Empty> : (
          <div className="divide-y divide-slate-100">
            {[...byClass.entries()].map(([cls, items]) => (
              <div key={cls}>
                <div className="bg-slate-50 px-5 py-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{cls}</div>
                <ul className="divide-y divide-slate-100">
                  {items.map((d) => (
                    <li key={d.id} className={clsx('flex flex-wrap items-center gap-4 px-5 py-3', d.deletedAt && 'opacity-50')}>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><FileText className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">{d.title}</span>
                          <span className="badge border-slate-200 bg-white text-slate-600">v{d.versionCount}</span>
                          {d.confidential && <span className="badge border-amber-200 bg-amber-50 text-amber-800"><Lock className="h-3 w-3" /> Confidentiel</span>}
                          {d.currentVersion?.validatedAt && <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800"><FileCheck2 className="h-3 w-3" /> Validé</span>}
                          {d.currentVersion?.correctionOf && <span className="badge border-violet-200 bg-violet-50 text-violet-800">Correction {d.currentVersion.correctionOf.code}</span>}
                          {d.deletedAt && <span className="badge border-red-200 bg-red-50 text-red-800">Supprimé</span>}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {d.currentVersion?.fileName} · {d.currentVersion ? fmtBytes(d.currentVersion.size) : ''} · déposé {relativeTime(d.currentVersion?.uploadedAt ?? d.createdAt)} par {fullName(d.currentVersion?.uploadedBy ?? d.createdBy)}{d.step ? ` · étape ${d.step.position}` : ''}
                          {d.deletedAt && <span className="text-red-700"> · supprimé par {fullName(d.deletedBy)} : {d.deleteReason}</span>}
                        </div>
                        {d.description && <div className="mt-0.5 text-xs text-slate-600">{d.description}</div>}
                        {d.currentVersion && <div className="mt-0.5 font-mono text-[10px] text-slate-400" title={d.currentVersion.sha256}>sha256 {d.currentVersion.sha256.slice(0, 16)}…</div>}
                        {d.currentVersion?.captureLat != null && d.currentVersion.captureLng != null && <a className="link mt-0.5 inline-block text-[11px]" href={`https://www.openstreetmap.org/?mlat=${d.currentVersion.captureLat}&mlon=${d.currentVersion.captureLng}#map=19/${d.currentVersion.captureLat}/${d.currentVersion.captureLng}`} target="_blank" rel="noreferrer">Prise de vue : {Number(d.currentVersion.captureLat).toFixed(5)}, {Number(d.currentVersion.captureLng).toFixed(5)}{d.currentVersion.captureAccuracyM != null ? ` (±${Math.round(Number(d.currentVersion.captureAccuracyM))} m)` : ''}</a>}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {can('document.download') && d.currentVersion && <a className="btn-secondary btn-sm" href={`/api/documents/${d.id}/versions/${d.currentVersion.version}/download`}><Download className="h-3.5 w-3.5" /> Télécharger</a>}
                        <button type="button" className="btn-ghost btn-sm" onClick={() => setHistory(d.id)}><History className="h-3.5 w-3.5" /> Versions</button>
                        {can('document.upload') && open && !d.deletedAt && <button type="button" className="btn-ghost btn-sm" onClick={() => setUpload({ documentId: d.id })}><FilePlus2 className="h-3.5 w-3.5" /> Nouvelle version</button>}
                        {can('document.validate') && d.currentVersion && !d.currentVersion.validatedAt && !d.deletedAt && <button type="button" className="btn-ghost btn-sm" onClick={() => validate.mutate({ id: d.id, version: d.currentVersion!.version })}><FileCheck2 className="h-3.5 w-3.5" /> Valider</button>}
                        {can('document.delete') && !d.deletedAt && !d.currentVersion?.validatedAt && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => setRemove(d)}><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>

      <UploadModal open={!!upload} documentId={upload?.documentId} dossierId={dossierId} steps={steps} classes={classes.data ?? []} observations={(observations.data ?? []).filter((o) => o.status === 'OUVERTE' || o.status === 'EN_CORRECTION')} onClose={() => setUpload(null)} onDone={() => { setUpload(null); refresh(); }} />

      <Modal title={detail.data ? `Versions — ${detail.data.title}` : 'Versions'} open={!!history} onClose={() => setHistory(null)} size="lg">
        {detail.isLoading ? <Skeleton rows={3} /> : (
          <ul className="divide-y divide-slate-100">
            {detail.data?.versions?.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="badge border-slate-300 bg-slate-50 font-mono text-slate-700">v{v.version}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-medium text-slate-900">{v.fileName} <span className="font-normal text-slate-500">· {fmtBytes(v.size)}</span></div>
                  <div className="text-xs text-slate-500">{fmtDateTime(v.uploadedAt)} · {fullName(v.uploadedBy)}{v.comment ? ` · « ${v.comment} »` : ''}{v.correctionOf ? ` · correction de ${v.correctionOf.code}` : ''}</div>
                  {v.validatedAt && <div className="text-xs text-emerald-700">Validée le {fmtDateTime(v.validatedAt)} par {fullName(v.validatedBy)}{v.validationComment ? ` — ${v.validationComment}` : ''}</div>}
                  <div className="font-mono text-[10px] text-slate-400">{v.sha256}</div>
                </div>
                {can('document.download') && <a className="btn-secondary btn-sm" href={`/api/documents/${detail.data!.id}/versions/${v.version}/download`}><Download className="h-3.5 w-3.5" /></a>}
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal title="Supprimer le document" description="Suppression logique : le document et ses versions restent conservés et tracés (RM-013)." open={!!remove} onClose={() => setRemove(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setRemove(null)}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || del.isPending} onClick={() => del.mutate()}>Supprimer</button></>}>
        <p className="mb-3 text-sm text-slate-600">{remove?.title}</p>
        <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      </Modal>
    </>
  );
}

function UploadModal({ open, documentId, dossierId, steps, classes, observations, onClose, onDone }: { open: boolean; documentId?: string; dossierId: string; steps: Step[]; classes: DocumentClass[]; observations: Observation[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [confidential, setConfidential] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('file', file!);
      if (f.comment) fd.append('comment', f.comment);
      if (f.correctionOfObservationId) fd.append('correctionOfObservationId', f.correctionOfObservationId);
      if (!documentId) {
        fd.append('title', f.title);
        fd.append('classCode', f.classCode);
        if (f.description) fd.append('description', f.description);
        if (f.stepId) fd.append('stepId', f.stepId);
        fd.append('confidential', String(confidential));
      }
      return api(documentId ? `/documents/${documentId}/versions` : `/dossiers/${dossierId}/documents`, { method: 'POST', body: fd });
    },
    onSuccess: () => { toast.success(documentId ? 'Nouvelle version déposée' : 'Document déposé'); setFile(null); setF({}); setConfidential(false); onDone(); },
    onError: (e) => toast.error(e),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (file) m.mutate(); };
  const valid = !!file && (documentId ? true : !!f.title && !!f.classCode);
  return (
    <Modal title={documentId ? 'Nouvelle version' : 'Déposer un document'} description={documentId ? 'La version précédente est conservée intacte (RM-008).' : 'Classification et métadonnées obligatoires (CDC §13).'} open={open} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button className="btn-primary" form="upload-form" disabled={!valid || m.isPending}><Upload className="h-4 w-4" /> {m.isPending ? 'Envoi…' : 'Déposer'}</button></>}>
      <form id="upload-form" onSubmit={submit} className="space-y-4">
        <Field label="Fichier" required>
          <label className={clsx('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-sm transition', file ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-slate-300 text-slate-500 hover:border-brand-400 hover:bg-slate-50')}>
            <Upload className="h-5 w-5" />
            {file ? <span>{file.name} · {fmtBytes(file.size)}</span> : <span>Cliquez pour choisir un fichier (ou glissez-déposez)</span>}
            <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} onDrop={(e) => { e.preventDefault(); setFile(e.dataTransfer.files?.[0] ?? null); }} />
          </label>
        </Field>
        {!documentId && (
          <>
            <Field label="Titre" required><input className="input" required value={f.title ?? ''} onChange={set('title')} placeholder="Ex. : Plan de bornage — lot 12" /></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Classe documentaire" required>
                <select className="input" required value={f.classCode ?? ''} onChange={(e) => { set('classCode')(e); const c = classes.find((x) => x.code === e.target.value); if (c) setConfidential(c.confidentialByDefault); }}>
                  <option value="">Sélectionner…</option>
                  {classes.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Étape concernée"><select className="input" value={f.stepId ?? ''} onChange={set('stepId')}><option value="">—</option>{steps.map((s) => <option key={s.id} value={s.id}>{s.position}. {s.name}</option>)}</select></Field>
            </div>
            <Field label="Description"><input className="input" value={f.description ?? ''} onChange={set('description')} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={confidential} onChange={(e) => setConfidential(e.target.checked)} /> Document confidentiel (accès restreint)</label>
          </>
        )}
        {documentId && <Field label="Commentaire de version"><input className="input" value={f.comment ?? ''} onChange={set('comment')} placeholder="Ce qui change dans cette version" /></Field>}
        {observations.length > 0 && (
          <Field label="Correction d’une observation" hint="Rattache cette version à l’observation corrigée (traçabilité des corrections).">
            <select className="input" value={f.correctionOfObservationId ?? ''} onChange={set('correctionOfObservationId')}>
              <option value="">— aucune —</option>
              {observations.map((o) => <option key={o.id} value={o.id}>{o.code} — {o.description.slice(0, 60)}</option>)}
            </select>
          </Field>
        )}
      </form>
    </Modal>
  );
}
