'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, Lock, Mail, Paperclip, Reply } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { DossierLink, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtBytes, fmtDate, fmtDateTime, fullName, mailChannelLabel, mailStatusClass, mailStatusLabel } from '@/lib/labels';
import type { MailChannel, MailDirection, MailItem, MailStatus, Paged, UserPublic } from '@/lib/types';

export function useMailRefresh() {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: ['mail'] }); qc.invalidateQueries({ queryKey: ['dossier'] }); };
}

/** Liste du registre : numéro, sens, correspondant, objet, imputation, échéance de réponse. */
export function MailTable({ items, showDossier, onOpen }: { items: MailItem[]; showDossier?: boolean; onOpen: (m: MailItem) => void }) {
  if (!items.length) return <Empty icon={Mail}>Aucun courrier.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr><th className="px-4 py-2">N°</th><th className="px-4 py-2">Date</th><th className="px-4 py-2">Correspondant</th><th className="px-4 py-2">Objet</th>{showDossier && <th className="px-4 py-2">Dossier</th>}<th className="px-4 py-2">Imputé à</th><th className="px-4 py-2">Réponse</th><th className="px-4 py-2">Statut</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((m) => (
            <tr key={m.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpen(m)}>
              <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{m.number}{m.attachments.length > 0 && <Paperclip className="ml-1 inline h-3 w-3 text-slate-400" />}</td>
              <td className="whitespace-nowrap px-4 py-2 text-slate-600">{fmtDate(m.date)}</td>
              <td className="px-4 py-2"><div className="font-medium text-slate-900">{m.correspondentOrg ?? m.correspondent}</div>{m.correspondentOrg && <div className="text-xs text-slate-500">{m.correspondent}</div>}</td>
              <td className="max-w-[280px] px-4 py-2 text-slate-700"><span className="line-clamp-2">{m.confidential && <Lock className="mr-1 inline h-3 w-3 text-slate-400" />}{m.subject}</span></td>
              {showDossier && <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>{m.dossier ? <DossierLink id={m.dossier.id} reference={m.dossier.reference} /> : '—'}</td>}
              <td className="px-4 py-2 text-slate-600">{m.assignee ? fullName(m.assignee) : '—'}</td>
              <td className={clsx('whitespace-nowrap px-4 py-2', m.overdue ? 'font-semibold text-red-700' : 'text-slate-600')}>{m.responseRequired ? fmtDate(m.responseDueAt) : '—'}</td>
              <td className="px-4 py-2"><span className={clsx('badge', mailStatusClass[m.status])}>{m.statusLabel}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Draft = Partial<Record<'date' | 'correspondent' | 'correspondentOrg' | 'subject' | 'externalRef' | 'assigneeId' | 'responseDueAt' | 'proofRef' | 'notes' | 'dossierRef', string>> & { channel?: MailChannel; responseRequired?: boolean; confidential?: boolean; sent?: boolean };

/** Enregistrement d'un courrier arrivée ou départ (éventuellement en réponse à un courrier arrivé). */
export function MailCreateModal({ direction, dossierId, replyTo, onClose, onCreated }: { direction: MailDirection; dossierId?: string; replyTo?: MailItem; onClose: () => void; onCreated?: (m: MailItem) => void }) {
  const toast = useToast();
  const refresh = useMailRefresh();
  const [f, setF] = useState<Draft>(() => replyTo
    ? { correspondent: replyTo.correspondent, correspondentOrg: replyTo.correspondentOrg ?? '', subject: `Réponse : ${replyTo.subject}`, channel: 'POSTE', sent: true }
    : { channel: direction === 'ARRIVEE' ? 'POSTE' : 'POSTE', sent: true, responseRequired: false });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: direction === 'ARRIVEE' });
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const linkedDossier = dossierId ?? replyTo?.dossier?.id ?? null;
  const m = useMutation({
    mutationFn: () => api<MailItem>('/mail', {
      method: 'POST',
      json: {
        direction,
        date: f.date || null,
        correspondent: f.correspondent,
        correspondentOrg: f.correspondentOrg || null,
        subject: f.subject,
        channel: f.channel,
        externalRef: f.externalRef || null,
        dossierId: linkedDossier,
        assigneeId: direction === 'ARRIVEE' ? f.assigneeId || null : null,
        responseRequired: direction === 'ARRIVEE' ? !!f.responseRequired : undefined,
        responseDueAt: direction === 'ARRIVEE' && f.responseRequired ? f.responseDueAt || null : null,
        replyToId: replyTo?.id ?? null,
        proofRef: direction === 'DEPART' ? f.proofRef || null : null,
        notes: f.notes || null,
        confidential: !!f.confidential,
        sent: direction === 'DEPART' ? f.sent !== false : undefined,
      },
    }),
    onSuccess: (r) => { toast.success(`Courrier ${r.number} enregistré`); refresh(); onClose(); onCreated?.(r); },
    onError: (e) => toast.error(e),
  });
  const ready = !!f.correspondent?.trim() && !!f.subject?.trim();
  return (
    <Modal title={replyTo ? `Réponse au courrier ${replyTo.number}` : direction === 'ARRIVEE' ? 'Courrier arrivé' : 'Courrier départ'} description={direction === 'ARRIVEE' ? 'Un numéro CA- est attribué ; numérisez ensuite le courrier depuis sa fiche.' : 'Un numéro CD- est attribué ; joignez ensuite la preuve de dépôt.'} open onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label={direction === 'ARRIVEE' ? 'Expéditeur' : 'Destinataire'} required><input className="input" value={f.correspondent ?? ''} onChange={set('correspondent')} autoFocus /></Field>
        <Field label="Organisme"><input className="input" value={f.correspondentOrg ?? ''} onChange={set('correspondentOrg')} /></Field>
        <Field label="Objet" required className="col-span-2"><textarea className="input" rows={2} value={f.subject ?? ''} onChange={set('subject')} /></Field>
        <Field label={direction === 'ARRIVEE' ? 'Reçu le' : 'Envoyé le'} hint="Aujourd’hui par défaut"><input className="input" type="date" value={f.date ?? ''} onChange={set('date')} /></Field>
        <Field label="Mode"><select className="input" value={f.channel} onChange={(e) => setF((s) => ({ ...s, channel: e.target.value as MailChannel }))}>{(Object.keys(mailChannelLabel) as MailChannel[]).map((c) => <option key={c} value={c}>{mailChannelLabel[c]}</option>)}</select></Field>
        <Field label={direction === 'ARRIVEE' ? 'Référence de l’expéditeur' : 'Notre référence'}><input className="input font-mono" value={f.externalRef ?? ''} onChange={set('externalRef')} /></Field>
        {direction === 'ARRIVEE' ? <>
          <Field label="Imputé à"><select className="input" value={f.assigneeId ?? ''} onChange={set('assigneeId')}><option value="">—</option>{(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{fullName(u)}</option>)}</select></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={!!f.responseRequired} onChange={(e) => setF((s) => ({ ...s, responseRequired: e.target.checked }))} /> Appelle une réponse</label>
          {f.responseRequired && <Field label="Réponse attendue le" hint="Par défaut : délai du cabinet (15 jours)"><input className="input" type="date" value={f.responseDueAt ?? ''} onChange={set('responseDueAt')} /></Field>}
        </> : <>
          <Field label="Preuve de dépôt" hint="N° de recommandé, décharge…"><input className="input" value={f.proofRef ?? ''} onChange={set('proofRef')} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.sent !== false} onChange={(e) => setF((s) => ({ ...s, sent: e.target.checked }))} /> Déjà envoyé (sinon : à envoyer)</label>
        </>}
        <Field label="Notes" className="col-span-2"><textarea className="input" rows={2} value={f.notes ?? ''} onChange={set('notes')} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={!!f.confidential} onChange={(e) => setF((s) => ({ ...s, confidential: e.target.checked }))} /> Confidentiel (visible seulement par la gestion du courrier et l’agent imputé)</label>
      </div>
    </Modal>
  );
}

/** Fiche d'un courrier : avancement, numérisation et preuves, réponse, imputation. */
export function MailDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const can = useCan();
  const { user } = useMe();
  const toast = useToast();
  const refresh = useMailRefresh();
  const [replying, setReplying] = useState(false);
  const [kind, setKind] = useState<'SCAN' | 'PREUVE' | 'AUTRE'>('SCAN');
  const q = useQuery({ queryKey: ['mail', 'one', id], queryFn: () => api<MailItem>(`/mail/${id}`) });
  const m = q.data;
  const manage = can('mail.manage');
  const mayAct = !!m && (manage || m.assignee?.id === user.id);
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: manage && m?.direction === 'ARRIVEE' });
  const move = useMutation({ mutationFn: (status: MailStatus) => api(`/mail/${id}/status`, { method: 'POST', json: { status } }), onSuccess: () => { toast.success('Statut mis à jour'); refresh(); }, onError: (e) => toast.error(e) });
  const assign = useMutation({ mutationFn: (assigneeId: string | null) => api(`/mail/${id}`, { method: 'PATCH', json: { assigneeId } }), onSuccess: () => { toast.success('Imputation enregistrée'); refresh(); }, onError: (e) => toast.error(e) });
  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('kind', kind); fd.append('file', file); return api(`/mail/${id}/attachments`, { method: 'POST', body: fd }); },
    onSuccess: () => { toast.success('Fichier joint'); refresh(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title={m ? `Courrier ${m.number}` : 'Courrier'} description={m ? `${m.direction === 'ARRIVEE' ? 'Arrivé' : 'Départ'} le ${fmtDate(m.date)} · ${mailChannelLabel[m.channel]}` : undefined} open onClose={onClose} size="lg" footer={<button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>}>
      {!m ? <Skeleton rows={4} /> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className={clsx('badge', mailStatusClass[m.status])}>{m.statusLabel}</span>
            {m.confidential && <span className="badge border-slate-300 bg-slate-100 text-slate-700"><Lock className="h-3 w-3" /> Confidentiel</span>}
            {m.overdue && <span className="badge border-red-200 bg-red-50 text-red-800">Réponse en retard</span>}
            {m.dossier && <DossierLink id={m.dossier.id} reference={m.dossier.reference} title={m.dossier.title} />}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
            <div><dt className="text-xs text-slate-500">{m.direction === 'ARRIVEE' ? 'Expéditeur' : 'Destinataire'}</dt><dd className="font-medium">{m.correspondent}{m.correspondentOrg ? ` — ${m.correspondentOrg}` : ''}</dd></div>
            <div><dt className="text-xs text-slate-500">Référence</dt><dd className="font-mono">{m.externalRef ?? '—'}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Objet</dt><dd className="whitespace-pre-line">{m.subject}</dd></div>
            {m.direction === 'ARRIVEE' && <div><dt className="text-xs text-slate-500">Réponse attendue</dt><dd>{m.responseRequired ? `le ${fmtDate(m.responseDueAt)}${m.reminderCount ? ` · ${m.reminderCount} rappel(s)` : ''}` : 'Non'}</dd></div>}
            {m.direction === 'DEPART' && <div><dt className="text-xs text-slate-500">Preuve de dépôt</dt><dd>{m.proofRef ?? '—'}{m.proofAt ? ` (${fmtDate(m.proofAt)})` : ''}</dd></div>}
            {m.replyTo && <div><dt className="text-xs text-slate-500">En réponse à</dt><dd className="font-mono">{m.replyTo.number}</dd></div>}
            {m.replies.length > 0 && <div><dt className="text-xs text-slate-500">Réponse(s)</dt><dd className="font-mono">{m.replies.map((r) => `${r.number} (${mailStatusLabel[r.status]})`).join(', ')}</dd></div>}
            {m.transmittal && <div><dt className="text-xs text-slate-500">Bordereau</dt><dd className="font-mono">{m.transmittal.number}</dd></div>}
            <div><dt className="text-xs text-slate-500">Enregistré par</dt><dd>{fullName(m.createdBy)} · {fmtDateTime(m.createdAt)}</dd></div>
            {m.notes && <div className="col-span-2"><dt className="text-xs text-slate-500">Notes</dt><dd className="whitespace-pre-line">{m.notes}</dd></div>}
          </dl>

          {m.direction === 'ARRIVEE' && (
            <Field label="Imputé à">
              {manage
                ? <select className="input" value={m.assignee?.id ?? ''} disabled={assign.isPending} onChange={(e) => assign.mutate(e.target.value || null)}><option value="">—</option>{(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{fullName(u)}</option>)}</select>
                : <div>{m.assignee ? fullName(m.assignee) : '—'}</div>}
            </Field>
          )}

          <div>
            <div className="eyebrow mb-1">Pièces</div>
            {!m.attachments.length ? <p className="text-slate-500">Aucune pièce jointe.</p> : (
              <ul className="space-y-1">
                {m.attachments.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <span className="badge border-slate-200 bg-slate-50 text-slate-700">{a.kind === 'SCAN' ? 'Numérisation' : a.kind === 'PREUVE' ? 'Preuve de dépôt' : 'Autre'}</span>
                    <span className="flex-1 truncate">{a.fileName} <span className="text-xs text-slate-500">· {fmtBytes(a.size)} · {fmtDateTime(a.createdAt)}</span></span>
                    <a className="btn-ghost btn-xs" href={`/api/mail/${m.id}/attachments/${a.id}/download`}><Download className="h-3.5 w-3.5" /></a>
                  </li>
                ))}
              </ul>
            )}
            {mayAct && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select className="input max-w-[180px]" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="SCAN">Numérisation</option><option value="PREUVE">Preuve de dépôt</option><option value="AUTRE">Autre</option></select>
                <label className="btn-secondary btn-sm cursor-pointer"><Paperclip className="h-3.5 w-3.5" /> Joindre un fichier<input type="file" className="hidden" accept="application/pdf,image/*" disabled={upload.isPending} onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ''; }} /></label>
              </div>
            )}
          </div>

          {mayAct && (m.next.length > 0 || (m.direction === 'ARRIVEE' && manage && m.status !== 'CLASSE')) && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {m.direction === 'ARRIVEE' && manage && m.status !== 'CLASSE' && <button type="button" className="btn-primary btn-sm" onClick={() => setReplying(true)}><Reply className="h-3.5 w-3.5" /> Répondre par un courrier départ</button>}
              {m.next.map((s) => <button key={s} type="button" className="btn-secondary btn-sm" disabled={move.isPending} onClick={() => move.mutate(s)}>{s === 'EN_COURS' ? 'Prendre en charge' : s === 'REPONDU' ? 'Marquer répondu' : s === 'ENVOYE' ? 'Marquer envoyé' : 'Classer'}</button>)}
            </div>
          )}
        </div>
      )}
      {replying && m && <MailCreateModal direction="DEPART" replyTo={m} onClose={() => setReplying(false)} />}
    </Modal>
  );
}

/** Onglet « Courrier » du dossier. */
export function DossierMail({ dossierId }: { dossierId: string }) {
  const can = useCan();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState<MailDirection | null>(null);
  const list = useQuery({ queryKey: ['mail', 'dossier', dossierId], queryFn: () => api<Paged<MailItem>>(`/mail?dossierId=${dossierId}&pageSize=100`) });
  return (
    <div className="space-y-4">
      {can('mail.manage') && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary btn-sm" onClick={() => setCreating('ARRIVEE')}>Courrier arrivé</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setCreating('DEPART')}>Courrier départ</button>
        </div>
      )}
      <div className="card overflow-hidden">
        {list.isLoading ? <Skeleton rows={3} className="p-5" /> : <MailTable items={list.data?.items ?? []} onOpen={(m) => setOpen(m.id)} />}
      </div>
      {creating && <MailCreateModal direction={creating} dossierId={dossierId} onClose={() => setCreating(null)} onCreated={(m) => setOpen(m.id)} />}
      {open && <MailDetailModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
