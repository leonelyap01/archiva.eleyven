'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Archive, Hand, MapPin, Plus, Printer, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { QrImage, printLabels } from '@/components/qr-code';
import { useToast } from '@/components/toast';
import { Card, DossierLink, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDate, fmtDateTime, fullName, physicalStatusClass } from '@/lib/labels';
import type { Paged, PhysicalFile, UserPublic } from '@/lib/types';

type Loc = { room?: string; cabinet?: string; shelf?: string; box?: string };
type Dialog = { kind: 'lend' | 'return' | 'edit' | 'lost' | 'found' | 'history'; f: PhysicalFile };

const LOC_FIELDS: [keyof Loc, string][] = [['room', 'Salle'], ['cabinet', 'Armoire'], ['shelf', 'Étagère'], ['box', 'Boîte']];

/** Invalide toutes les vues des originaux après un mouvement. */
export function useOriginalsRefresh() {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: ['originals'] }); qc.invalidateQueries({ queryKey: ['dossier'] }); };
}

/** Une chemise : état, rangement, détenteur, actions rapides (prendre, rendre, prêter, déplacer). */
export function OriginalRow({ f, showDossier, onOpen }: { f: PhysicalFile; showDossier?: boolean; onOpen?: (d: Dialog) => void }) {
  const can = useCan();
  const { user } = useMe();
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const take = useMutation({ mutationFn: () => api(`/originals/${f.id}/lend`, { method: 'POST', json: {} }), onSuccess: () => { toast.success(`Original ${f.code} sous votre garde`); refresh(); }, onError: (e) => toast.error(e) });
  const manage = can('original.manage');
  const loan = f.currentLoan;
  const mineLoan = loan?.borrowerId === user.id;
  return (
    <li className="px-5 py-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-slate-900">{f.code}</span>
            <span className={clsx('badge', physicalStatusClass[f.status])}>{f.statusLabel}</span>
            {loan?.overdue && <span className="badge border-red-200 bg-red-50 text-red-800">Retour en retard{loan.reminderCount ? ` · ${loan.reminderCount} relance(s)` : ''}</span>}
            {showDossier && <DossierLink id={f.dossier.id} reference={f.dossier.reference} title={f.dossier.title} />}
          </div>
          <div className="mt-0.5 text-sm text-slate-800">{f.label}</div>
          <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> {f.location}</span>
            {loan && <span>Détenu par <strong>{loan.holder}</strong> depuis le {fmtDate(loan.lentAt)} · retour prévu le {fmtDate(loan.dueAt)}{loan.purpose ? ` · ${loan.purpose}` : ''}</span>}
            {f.lostAt && <span className="text-red-700">Égaré depuis le {fmtDate(f.lostAt)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-1 lg:justify-end">
          {f.status === 'EN_PLACE' && <button type="button" className="btn-primary btn-sm" disabled={take.isPending} onClick={() => take.mutate()}><Hand className="h-3.5 w-3.5" /> Je le prends</button>}
          {f.status === 'EN_PLACE' && manage && <button type="button" className="btn-secondary btn-sm" onClick={() => onOpen?.({ kind: 'lend', f })}>Prêter</button>}
          {f.status === 'PRETE' && (mineLoan || manage) && <button type="button" className="btn-primary btn-sm" onClick={() => onOpen?.({ kind: 'return', f })}><Undo2 className="h-3.5 w-3.5" /> Rendre</button>}
          {manage && f.status === 'EN_PLACE' && <button type="button" className="btn-ghost btn-sm" onClick={() => onOpen?.({ kind: 'edit', f })}>Ranger / modifier</button>}
          <button type="button" className="btn-ghost btn-sm" onClick={() => onOpen?.({ kind: 'history', f })}>Historique</button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void printLabels([f])}><Printer className="h-3.5 w-3.5" /> Étiquette</button>
          {manage && f.status !== 'EGAREE' && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => onOpen?.({ kind: 'lost', f })}>Égaré</button>}
          {manage && f.status === 'EGAREE' && <button type="button" className="btn-secondary btn-sm" onClick={() => onOpen?.({ kind: 'found', f })}>Retrouvé</button>}
        </div>
      </div>
    </li>
  );
}

/** Fenêtres d'action sur une chemise, partagées par l'onglet du dossier, le registre et la page de lecture du QR. */
export function OriginalDialogs({ dialog, onClose }: { dialog: Dialog | null; onClose: () => void }) {
  if (!dialog) return null;
  const { f } = dialog;
  if (dialog.kind === 'lend') return <LendModal f={f} onClose={onClose} />;
  if (dialog.kind === 'return') return <LocationModal f={f} title={`Retour de ${f.code}`} description="Indiquez le rangement s’il change ; sinon la chemise reprend sa place." path={`/originals/${f.id}/return`} ok="Original rendu" onClose={onClose} />;
  if (dialog.kind === 'found') return <LocationModal f={f} title={`${f.code} retrouvé`} path={`/originals/${f.id}/found`} ok="Original retrouvé" onClose={onClose} />;
  if (dialog.kind === 'edit') return <EditModal f={f} onClose={onClose} />;
  if (dialog.kind === 'lost') return <LostModal f={f} onClose={onClose} />;
  return <HistoryModal f={f} onClose={onClose} />;
}

/** Onglet « Originaux » du dossier (EF-PH-01) : chemises, étiquettes QR, mouvements. */
export function DossierOriginals({ dossierId }: { dossierId: string }) {
  const can = useCan();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ['originals', 'dossier', dossierId], queryFn: () => api<PhysicalFile[]>(`/dossiers/${dossierId}/originals`) });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {can('original.manage') && <button type="button" className="btn-primary btn-sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> Nouvelle chemise</button>}
        {!!list.data?.length && <button type="button" className="btn-secondary btn-sm" onClick={() => void printLabels(list.data!)}><Printer className="h-3.5 w-3.5" /> Imprimer les étiquettes</button>}
      </div>
      <Card title="Originaux papier" subtitle="Chaque chemise porte une étiquette QR : la lire avec un téléphone ouvre la fiche pour la prendre ou la rendre" padded={false}>
        {list.isLoading ? <Skeleton rows={2} className="p-5" /> : !list.data?.length ? <Empty icon={Archive}>Aucune chemise papier enregistrée pour ce dossier.</Empty> : (
          <ul className="divide-y divide-slate-100">{list.data.map((f) => <OriginalRow key={f.id} f={f} onOpen={setDialog} />)}</ul>
        )}
      </Card>
      {creating && <CreateModal dossierId={dossierId} onClose={() => setCreating(false)} />}
      <OriginalDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

function LocationFields({ value, onChange }: { value: Loc; onChange: (v: Loc) => void }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {LOC_FIELDS.map(([k, l]) => <Field key={k} label={l}><input className="input" value={value[k] ?? ''} onChange={(e) => onChange({ ...value, [k]: e.target.value })} /></Field>)}
    </div>
  );
}

const cleanLoc = (l: Loc) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v?.trim() || null]));

function CreateModal({ dossierId, onClose }: { dossierId: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [loc, setLoc] = useState<Loc>({});
  const m = useMutation({
    mutationFn: () => api<PhysicalFile>(`/dossiers/${dossierId}/originals`, { method: 'POST', json: { label, notes: notes || null, ...cleanLoc(loc) } }),
    onSuccess: (f) => { toast.success(`Chemise ${f.code} enregistrée`); refresh(); onClose(); void printLabels([f]); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Nouvelle chemise papier" description="Un code OR- est attribué et son étiquette QR est proposée à l’impression." open onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!label.trim() || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <Field label="Libellé" required><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Chemise 1 — pièces administratives, titre foncier original…" autoFocus /></Field>
        <LocationFields value={loc} onChange={setLoc} />
        <Field label="Notes"><textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function EditModal({ f, onClose }: { f: PhysicalFile; onClose: () => void }) {
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [label, setLabel] = useState(f.label);
  const [notes, setNotes] = useState(f.notes ?? '');
  const [loc, setLoc] = useState<Loc>({ room: f.room ?? '', cabinet: f.cabinet ?? '', shelf: f.shelf ?? '', box: f.box ?? '' });
  const m = useMutation({ mutationFn: () => api(`/originals/${f.id}`, { method: 'PATCH', json: { label, notes: notes || null, ...cleanLoc(loc) } }), onSuccess: () => { toast.success('Chemise mise à jour'); refresh(); onClose(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Chemise ${f.code}`} open onClose={onClose} size="lg" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!label.trim() || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <Field label="Libellé" required><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <LocationFields value={loc} onChange={setLoc} />
        <Field label="Notes"><textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function LendModal({ f, onClose }: { f: PhysicalFile; onClose: () => void }) {
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [external, setExternal] = useState(false);
  const [borrowerId, setBorrowerId] = useState('');
  const [borrowerName, setBorrowerName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dueAt, setDueAt] = useState('');
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: !external });
  const m = useMutation({
    mutationFn: () => api(`/originals/${f.id}/lend`, { method: 'POST', json: { ...(external ? { borrowerName } : { borrowerId }), purpose: purpose || null, dueAt: dueAt || null } }),
    onSuccess: () => { toast.success(`Original ${f.code} prêté`); refresh(); onClose(); },
    onError: (e) => toast.error(e),
  });
  const ready = external ? !!borrowerName.trim() : !!borrowerId;
  return (
    <Modal title={`Prêter ${f.code}`} description="Le prêt est inscrit au registre ; l’emprunteur est relancé si l’original n’est pas rendu à la date prévue." open onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}>Prêter</button></>}>
      <div className="space-y-4">
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} /> Emprunteur extérieur au cabinet (notaire, guichet, client…)</label>
        {external
          ? <Field label="Emprunteur" required><input className="input" value={borrowerName} onChange={(e) => setBorrowerName(e.target.value)} /></Field>
          : <Field label="Collaborateur" required><select className="input" value={borrowerId} onChange={(e) => setBorrowerId(e.target.value)}><option value="">—</option>{(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{fullName(u)}</option>)}</select></Field>}
        <Field label="Motif"><input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Signature de l’acte, dépôt au guichet…" /></Field>
        <Field label="Retour prévu le" hint="Par défaut selon le paramètre du cabinet (7 jours)"><input className="input" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function LocationModal({ f, title, description, path, ok, onClose }: { f: PhysicalFile; title: string; description?: string; path: string; ok: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [loc, setLoc] = useState<Loc>({});
  const m = useMutation({ mutationFn: () => api(path, { method: 'POST', json: cleanLoc(loc) }), onSuccess: () => { toast.success(ok); refresh(); onClose(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={title} description={description ?? `Rangement actuel : ${f.location}`} open onClose={onClose} size="lg" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <LocationFields value={loc} onChange={setLoc} />
    </Modal>
  );
}

function LostModal({ f, onClose }: { f: PhysicalFile; onClose: () => void }) {
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api(`/originals/${f.id}/lost`, { method: 'POST', json: { reason } }), onSuccess: () => { toast.success(`${f.code} déclaré égaré`); refresh(); onClose(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Déclarer ${f.code} égaré`} description="Le responsable du dossier est alerté." open onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Déclarer égaré</button></>}>
      <Field label="Circonstances" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function HistoryModal({ f, onClose }: { f: PhysicalFile; onClose: () => void }) {
  return (
    <Modal title={`Chemise ${f.code}`} description={`${f.dossier.reference} — ${f.label}`} open onClose={onClose} size="lg" footer={<button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>}>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="shrink-0 text-center"><QrImage value={f.labelUrl} size={132} /><div className="mt-1 font-mono text-xs text-slate-600">{f.code}</div></div>
        <div className="min-w-0 flex-1">
          <div className="eyebrow mb-1">Registre de prêt</div>
          {!f.loans.length ? <p className="text-sm text-slate-500">Jamais sortie.</p> : (
            <ul className="space-y-2 text-sm">
              {f.loans.map((l) => (
                <li key={l.id} className="rounded-lg border border-slate-200 px-3 py-2">
                  <div><strong>{l.borrower ? fullName(l.borrower) : l.borrowerName}</strong>{l.purpose ? ` — ${l.purpose}` : ''}</div>
                  <div className="text-xs text-slate-600">Sorti le {fmtDateTime(l.lentAt)} par {fullName(l.lentBy)} · retour prévu le {fmtDate(l.dueAt)}</div>
                  <div className="text-xs text-slate-600">{l.returnedAt ? `Rendu le ${fmtDateTime(l.returnedAt)}${l.returnedBy ? ` (${fullName(l.returnedBy)})` : ''}${new Date(l.returnedAt) > new Date(l.dueAt) ? ' — en retard' : ''}` : 'Non rendu'}{l.reminderCount ? ` · ${l.reminderCount} relance(s)` : ''}{l.escalatedAt ? ' · escaladé' : ''}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
