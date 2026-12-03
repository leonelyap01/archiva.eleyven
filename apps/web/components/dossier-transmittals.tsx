'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BellRing, CheckCheck, FileStack, Plus, Printer, Send } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { VersionPicker } from '@/components/version-picker';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDate, fmtDateTime, fullName, transmittalChannelLabel, transmittalStatusClass } from '@/lib/labels';
import type { Dossier360, Paged, Transmittal, TransmittalChannel, UserPublic } from '@/lib/types';

type Dialog = { kind: 'create'; replaces?: Transmittal } | { kind: 'pieces' | 'receive' | 'decide' | 'cancel'; t: Transmittal } | { kind: 'correct'; t: Transmittal; reserveId: string };

/**
 * Onglet Bordereaux (CDC ARCHIVA v2.2 §29.3) : chaque passage de relais est horodaté, ses pièces figées par leurs
 * empreintes, sa réception prouvée et sa réponse suivie (relance puis escalade).
 */
export function DossierTransmittals({ dossier }: { dossier: Dossier360 }) {
  const can = useCan();
  const { user } = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const list = useQuery({ queryKey: ['transmittals', dossier.id], queryFn: () => api<Transmittal[]>(`/dossiers/${dossier.id}/transmittals`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['transmittals', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier', dossier.id] }); };
  const act = useMutation({ mutationFn: (p: { path: string; body?: unknown; ok: string }) => api(p.path, { method: 'POST', json: p.body ?? {} }).then(() => p.ok), onSuccess: (ok) => { toast.success(ok); refresh(); }, onError: (e) => toast.error(e) });
  const manage = can('transmittal.manage');
  const isRecipient = (t: Transmittal) => (t.recipientUser ? t.recipientUser.id === user.id : manage);
  const close = () => setDialog(null);
  const done = () => { setDialog(null); refresh(); };

  return (
    <div className="space-y-4">
      {manage && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'create' })}><Plus className="h-3.5 w-3.5" /> Nouveau bordereau</button>}
      <Card title="Bordereaux de transmission" subtitle="Préparé → émis → reçu → en examen → accepté (avec ou sans réserves) ou refusé → clos" padded={false}>
        {list.isLoading ? <Skeleton rows={3} className="p-5" /> : !list.data?.length ? <Empty icon={FileStack}>Aucun bordereau pour ce dossier.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {list.data.map((t) => (
              <li key={t.id} className="px-5 py-4">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">{t.number}</span>
                      <span className={clsx('badge', transmittalStatusClass[t.status])}>{t.label}</span>
                      {t.overdue && <span className="badge border-red-200 bg-red-50 text-red-800">Réponse en retard</span>}
                      {t.reminderCount > 0 && <span className="badge border-amber-200 bg-amber-50 text-amber-800"><BellRing className="h-3 w-3" /> {t.reminderCount} relance(s){t.escalatedAt ? ' · escaladé' : ''}</span>}
                      {t.openReserves > 0 && <span className="badge border-amber-200 bg-amber-50 text-amber-800">{t.openReserves} réserve(s) à lever</span>}
                    </div>
                    <div className="mt-0.5 text-sm text-slate-800">{t.subject}</div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
                      <span>À : <strong>{t.recipientUser ? fullName(t.recipientUser) : t.recipientName}</strong>{t.recipientOrg ? ` (${t.recipientOrg})` : ''}</span>
                      <span>{transmittalChannelLabel[t.channel]} · type {t.kind}</span>
                      {t.issuedAt && <span>Émis le {fmtDateTime(t.issuedAt)}</span>}
                      {t.dueAt && <span>Réponse attendue le {fmtDate(t.dueAt)}</span>}
                      {t.receivedAt && <span>Reçu le {fmtDateTime(t.receivedAt)}{t.receiptRef ? ` · récépissé ${t.receiptRef}` : ''}</span>}
                      {t.milestone && <span>Jalon : {t.milestone.object}</span>}
                      {t.replaces && <span>Remplace {t.replaces.number}</span>}
                      {t.replacedBy && <span>Remplacé par {t.replacedBy.number}</span>}
                    </div>
                    {t.decisionComment && <div className="mt-1 text-sm text-slate-700">Réponse : « {t.decisionComment} »</div>}
                    {t.cancelReason && <div className="mt-1 text-xs text-slate-500">Annulé : {t.cancelReason}</div>}
                    {t.items.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                        {t.items.map((i) => <li key={i.id}>• {i.label ?? i.documentVersion.document.title} — {i.documentVersion.fileName} v{i.documentVersion.version}{i.sha256 && <span className="ml-1 font-mono text-slate-400" title={i.sha256}>{i.sha256.slice(0, 12)}…</span>}</li>)}
                      </ul>
                    )}
                    {t.reserves.length > 0 && (
                      <ul className="mt-2 space-y-1 text-sm">
                        {t.reserves.map((r) => (
                          <li key={r.id} className="flex flex-wrap items-center gap-2">
                            <span className={clsx('badge', r.status === 'LEVEE' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : r.status === 'CORRIGEE' ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-amber-200 bg-amber-50 text-amber-800')}>R{r.number} · {r.status === 'LEVEE' ? 'levée' : r.status === 'CORRIGEE' ? 'corrigée' : 'ouverte'}</span>
                            <span className="flex-1">{r.description}{r.correction ? <span className="text-xs text-slate-500"> — correction : {r.correction}</span> : null}</span>
                            {manage && r.status === 'OUVERTE' && <button type="button" className="btn-ghost btn-xs" onClick={() => setDialog({ kind: 'correct', t, reserveId: r.id })}>Déclarer corrigée</button>}
                            {isRecipient(t) && r.status !== 'LEVEE' && <button type="button" className="btn-secondary btn-xs" disabled={act.isPending} onClick={() => act.mutate({ path: `/transmittal-reserves/${r.id}/lift`, ok: `Réserve R${r.number} levée` })}>Lever</button>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 xl:max-w-[340px] xl:justify-end">
                    {t.status !== 'PREPARE' && t.status !== 'ANNULE' && <button type="button" className="btn-ghost btn-sm" onClick={() => printTransmittal(t, dossier)}><Printer className="h-3.5 w-3.5" /> Imprimer</button>}
                    {manage && t.status === 'PREPARE' && <>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'pieces', t })}>Pièces ({t.items.length})</button>
                      <button type="button" className="btn-primary btn-sm" disabled={act.isPending || !t.items.length} onClick={() => act.mutate({ path: `/transmittals/${t.id}/issue`, ok: `Bordereau ${t.number} émis` })}><Send className="h-3.5 w-3.5" /> Émettre</button>
                    </>}
                    {t.status === 'EMIS' && isRecipient(t) && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'receive', t })}>{t.recipientUser ? 'Accuser réception' : 'Enregistrer la réception'}</button>}
                    {t.status === 'RECU' && isRecipient(t) && <button type="button" className="btn-secondary btn-sm" disabled={act.isPending} onClick={() => act.mutate({ path: `/transmittals/${t.id}/review`, ok: 'Bordereau en examen' })}>Mettre en examen</button>}
                    {(t.status === 'RECU' || t.status === 'EN_EXAMEN') && isRecipient(t) && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'decide', t })}><CheckCheck className="h-3.5 w-3.5" /> Réponse</button>}
                    {manage && t.status === 'REFUSE' && !t.replacedBy && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'create', replaces: t })}>Nouvelle version</button>}
                    {manage && (t.status === 'PREPARE' || t.status === 'EMIS') && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => setDialog({ kind: 'cancel', t })}>Annuler</button>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {dialog?.kind === 'create' && <CreateModal dossierId={dossier.id} replaces={dialog.replaces} onClose={close} onDone={done} />}
      {dialog?.kind === 'pieces' && <PiecesModal t={dialog.t} onClose={close} onDone={done} />}
      {dialog?.kind === 'receive' && <ReceiveModal t={dialog.t} onClose={close} onDone={done} />}
      {dialog?.kind === 'decide' && <DecideModal t={dialog.t} onClose={close} onDone={done} />}
      {dialog?.kind === 'cancel' && <TextModal title={`Annuler ${dialog.t.number}`} label="Motif" path={`/transmittals/${dialog.t.id}/cancel`} field="reason" onClose={close} onDone={done} />}
      {dialog?.kind === 'correct' && <TextModal title="Réserve corrigée" label="Correction apportée" path={`/transmittal-reserves/${dialog.reserveId}/correct`} field="correction" onClose={close} onDone={done} />}
    </div>
  );
}

function CreateModal({ dossierId, replaces, onClose, onDone }: { dossierId: string; replaces?: Transmittal; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>((): Record<string, string> => replaces ? { kind: replaces.kind, subject: replaces.subject, recipientName: replaces.recipientName, recipientOrg: replaces.recipientOrg ?? '', channel: replaces.channel, recipientUserId: replaces.recipientUser?.id ?? '' } : { kind: 'ADMINISTRATION', channel: 'DEPOT_PHYSIQUE' });
  const [items, setItems] = useState<string[]>([]);
  const [internal, setInternal] = useState(!!replaces?.recipientUser);
  const kinds = useQuery({ queryKey: ['transmittals', 'kinds'], queryFn: () => api<{ kind: string; days: number }[]>('/transmittals/kinds'), staleTime: 300_000 });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: internal });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => {
      const recipient = internal ? users.data?.items.find((u) => u.id === f.recipientUserId) : null;
      return api(`/dossiers/${dossierId}/transmittals`, { method: 'POST', json: { kind: f.kind, subject: f.subject, recipientName: recipient ? fullName(recipient) : f.recipientName, recipientOrg: internal ? null : f.recipientOrg || null, recipientEmail: f.recipientEmail || null, recipientUserId: internal ? f.recipientUserId : null, channel: internal ? undefined : (f.channel as TransmittalChannel), responseDays: f.responseDays ? Number(f.responseDays) : null, replacesId: replaces?.id ?? null, items: items.map((documentVersionId) => ({ documentVersionId })) } });
    },
    onSuccess: () => { toast.success('Bordereau préparé'); onDone(); },
    onError: (e) => toast.error(e),
  });
  const ready = !!f.subject?.trim() && (internal ? !!f.recipientUserId : !!f.recipientName?.trim());
  const defaultDays = kinds.data?.find((k) => k.kind === (internal ? 'INTERNE' : f.kind))?.days;
  return (
    <Modal title={replaces ? `Nouvelle version de ${replaces.number}` : 'Nouveau bordereau'} description="Le bordereau est préparé ; il est figé à l’émission." open onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}>Préparer</button></>}>
      <div className="space-y-4">
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Destinataire interne au cabinet (il accuse réception et répond lui-même)</label>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Objet" required className="col-span-2"><input className="input" value={f.subject ?? ''} onChange={set('subject')} placeholder="Plan de bornage pour visa, dossier de demande d’ACD…" /></Field>
          {internal ? (
            <Field label="Destinataire" required className="col-span-2"><select className="input" value={f.recipientUserId ?? ''} onChange={set('recipientUserId')}><option value="">—</option>{(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{fullName(u)}</option>)}</select></Field>
          ) : <>
            <Field label="Destinataire" required><input className="input" value={f.recipientName ?? ''} onChange={set('recipientName')} placeholder="Guichet, étude notariale, client…" /></Field>
            <Field label="Organisme"><input className="input" value={f.recipientOrg ?? ''} onChange={set('recipientOrg')} /></Field>
            <Field label="Type de destinataire" hint="Détermine le délai de réponse attendu"><select className="input" value={f.kind} onChange={set('kind')}>{(kinds.data ?? []).filter((k) => k.kind !== 'INTERNE').map((k) => <option key={k.kind} value={k.kind}>{k.kind} ({k.days} j)</option>)}</select></Field>
            <Field label="Mode de transmission"><select className="input" value={f.channel} onChange={set('channel')}>{(Object.keys(transmittalChannelLabel) as TransmittalChannel[]).filter((c) => c !== 'PLATEFORME').map((c) => <option key={c} value={c}>{transmittalChannelLabel[c]}</option>)}</select></Field>
          </>}
          <Field label="Délai de réponse (jours)" hint={defaultDays ? `Par défaut : ${defaultDays} j` : undefined}><input className="input" type="number" min="1" value={f.responseDays ?? ''} onChange={set('responseDays')} /></Field>
        </div>
        <Field label="Pièces transmises"><VersionPicker dossierId={dossierId} value={items} onChange={setItems} /></Field>
      </div>
    </Modal>
  );
}

function PiecesModal({ t, onClose, onDone }: { t: Transmittal; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<string[]>(t.items.map((i) => i.documentVersion.id));
  const m = useMutation({ mutationFn: () => api(`/transmittals/${t.id}`, { method: 'PATCH', json: { items: items.map((documentVersionId) => ({ documentVersionId })) } }), onSuccess: () => { toast.success('Pièces mises à jour'); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Pièces du bordereau ${t.number}`} open onClose={onClose} size="lg" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <VersionPicker dossierId={t.dossierId} value={items} onChange={setItems} />
    </Modal>
  );
}

function ReceiveModal({ t, onClose, onDone }: { t: Transmittal; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [ref, setRef] = useState('');
  const [date, setDate] = useState('');
  const [proof, setProof] = useState<string[]>([]);
  const external = !t.recipientUser;
  const m = useMutation({ mutationFn: () => api(`/transmittals/${t.id}/receive`, { method: 'POST', json: { receiptRef: ref || null, receivedAt: date || null, receiptVersionId: proof[0] ?? null } }), onSuccess: () => { toast.success(`Bordereau ${t.number} reçu`); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Réception du bordereau ${t.number}`} description={external ? 'Destinataire hors plateforme : enregistrez la preuve de dépôt (numéro de récépissé, décharge signée ou photo).' : 'Accusé de réception horodaté.'} open onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={(external && !ref.trim() && !proof.length) || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      {external ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="N° de récépissé / décharge"><input className="input font-mono" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
            <Field label="Date de réception" hint="Maintenant par défaut"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <Field label="Preuve numérisée"><VersionPicker dossierId={t.dossierId} value={proof} onChange={setProof} single /></Field>
        </div>
      ) : <p className="text-sm text-slate-700">Confirmez la réception des {t.items.length} pièce(s) listées.</p>}
    </Modal>
  );
}

function DecideModal({ t, onClose, onDone }: { t: Transmittal; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [decision, setDecision] = useState<'ACCEPTE' | 'ACCEPTE_RESERVES' | 'REFUSE'>('ACCEPTE');
  const [comment, setComment] = useState('');
  const [reserves, setReserves] = useState('');
  const list = reserves.split('\n').map((r) => r.trim()).filter(Boolean);
  const m = useMutation({ mutationFn: () => api(`/transmittals/${t.id}/decide`, { method: 'POST', json: { decision, comment: comment || null, reserves: decision === 'ACCEPTE_RESERVES' ? list : undefined } }), onSuccess: () => { toast.success('Réponse enregistrée'); onDone(); }, onError: (e) => toast.error(e) });
  const ready = (decision !== 'REFUSE' || !!comment.trim()) && (decision !== 'ACCEPTE_RESERVES' || list.length > 0);
  return (
    <Modal title={`Réponse au bordereau ${t.number}`} description={t.recipientUser ? undefined : 'Réponse du destinataire hors plateforme, enregistrée par le cabinet.'} open onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className={decision === 'REFUSE' ? 'btn-danger' : 'btn-primary'} disabled={!ready || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 text-sm">
          {([['ACCEPTE', 'Accepté'], ['ACCEPTE_RESERVES', 'Accepté avec réserves'], ['REFUSE', 'Refusé']] as const).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="radio" checked={decision === k} onChange={() => setDecision(k)} /> {l}</label>)}
        </div>
        {decision === 'ACCEPTE_RESERVES' && <Field label="Réserves (une par ligne)" required><textarea className="input" rows={4} value={reserves} onChange={(e) => setReserves(e.target.value)} /></Field>}
        <Field label={decision === 'REFUSE' ? 'Motifs du refus' : 'Commentaire'} required={decision === 'REFUSE'}><textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function TextModal({ title, label, path, field, onClose, onDone }: { title: string; label: string; path: string; field: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const m = useMutation({ mutationFn: () => api(path, { method: 'POST', json: { [field]: text } }), onSuccess: () => { toast.success('Enregistré'); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={title} open onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!text.trim() || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <Field label={label} required><textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

/** Version imprimable du bordereau (dépôt physique au guichet) avec son code de vérification. */
function printTransmittal(t: Transmittal, dossier: Dossier360) {
  const w = window.open('', '_blank', 'noopener=no,width=820,height=1000');
  if (!w) return;
  const esc = (s: string | null | undefined) => (s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const rows = t.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.label ?? i.documentVersion.document.title)}<br><small>${esc(i.documentVersion.fileName)} — version ${i.documentVersion.version}</small></td><td class="mono">${esc(i.sha256 ?? i.documentVersion.sha256)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(t.number)}</title><style>body{font-family:system-ui,sans-serif;margin:32px;color:#0f172a}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12px}td,th{border:1px solid #cbd5e1;padding:6px;text-align:left;vertical-align:top}.mono{font-family:ui-monospace,monospace;font-size:10px;word-break:break-all}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;margin-top:16px;font-size:13px}.sign{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:40px;font-size:13px}.sign div{border-top:1px solid #94a3b8;padding-top:6px;height:80px}</style></head><body>
<h1>Bordereau de transmission ${esc(t.number)}</h1><div>Dossier ${esc(dossier.reference)} — ${esc(dossier.title)}</div>
<div class="grid"><div><b>Objet :</b> ${esc(t.subject)}</div><div><b>Émis le :</b> ${t.issuedAt ? new Date(t.issuedAt).toLocaleString('fr-FR') : '—'}</div><div><b>Destinataire :</b> ${esc(t.recipientUser ? fullName(t.recipientUser) : t.recipientName)}${t.recipientOrg ? ` (${esc(t.recipientOrg)})` : ''}</div><div><b>Réponse attendue :</b> ${t.dueAt ? new Date(t.dueAt).toLocaleDateString('fr-FR') : '—'}</div><div><b>Code de vérification :</b> <span class="mono" style="font-size:13px">${esc(t.verificationCode)}</span></div></div>
<table><thead><tr><th>#</th><th>Pièce</th><th>Empreinte SHA-256</th></tr></thead><tbody>${rows}</tbody></table>
<div class="sign"><div>Pour l’émetteur</div><div>Reçu le ………………… par (nom, cachet, signature)</div></div></body></html>`);
  w.document.close();
  w.focus();
  w.print();
}
