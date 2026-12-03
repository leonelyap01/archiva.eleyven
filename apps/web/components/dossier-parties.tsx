'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BadgeCheck, FilePlus2, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { api, ApiError, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fullName, partyName, partyRoleLabel, partyTypeLabel, proofKindLabel } from '@/lib/labels';
import type { Dossier360, DossierLandLink, DossierPartyRow, Paged, PartyListRow, PartyProof, PartyProofKind, PartyRole, PartyType } from '@/lib/types';

/** Onglet Parties (CDC ARCHIVA v2.2 EF-FO-04) : qui intervient sur le dossier, à quel titre, avec quels justificatifs. */
export function DossierParties({ dossier }: { dossier: Dossier360 }) {
  const can = useCan();
  const qc = useQueryClient();
  const [showRemoved, setShowRemoved] = useState(false);
  const [adding, setAdding] = useState(false);
  const [proofFor, setProofFor] = useState<DossierPartyRow | null>(null);
  const [removing, setRemoving] = useState<DossierPartyRow | null>(null);
  const rows = useQuery({ queryKey: ['dossier-parties', dossier.id, showRemoved], queryFn: () => api<DossierPartyRow[]>(`/dossiers/${dossier.id}/parties${qs({ includeRemoved: showRemoved ? 'true' : undefined })}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['dossier-parties', dossier.id] });
  const canManage = can('party.manage');
  const active = (rows.data ?? []).filter((r) => !r.removedAt);
  const incomplete = active.filter((r) => r.missingProofs.length > 0).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <button type="button" className="btn-primary btn-sm" onClick={() => setAdding(true)}><UserPlus className="h-3.5 w-3.5" /> Ajouter une partie</button>}
        {incomplete > 0 && <span className="badge border-amber-200 bg-amber-50 text-amber-800">{incomplete} partie(s) sans tous leurs justificatifs</span>}
        <label className="ml-auto flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Afficher les parties retirées</label>
      </div>

      <Card title="Parties du dossier" subtitle="Propriétaires, ayants droit, mandataires, riverains… distincts du client payeur" padded={false}>
        {rows.isLoading ? <Skeleton rows={3} className="p-5" /> : !rows.data?.length ? <Empty icon={Users}>Aucune partie enregistrée.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {rows.data.map((r) => (
              <li key={r.id} className={clsx('px-5 py-4', r.removedAt && 'opacity-60')}>
                <div className="flex flex-col gap-2 xl:flex-row xl:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{partyName(r.party)}</span>
                      <span className="font-mono text-xs text-slate-500">{r.party.code}</span>
                      <span className="badge border-brand-200 bg-brand-50 text-brand-800">{partyRoleLabel[r.role]}</span>
                      <span className="badge border-slate-200 bg-slate-50 text-slate-600">{partyTypeLabel[r.party.type]}</span>
                      {r.removedAt && <span className="badge border-slate-300 bg-slate-100 text-slate-600">Retirée le {fmtDate(r.removedAt)}</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
                      {r.party.idNumber && <span>{r.party.idType ?? 'Pièce'} : <span className="font-mono">{r.party.idNumber}</span></span>}
                      {r.party.phone && <span>Tél. {r.party.phone}</span>}
                      {r.landObject && <span>Parcelle : <span className="font-mono">{r.landObject.archivaId ?? r.landObject.reference}</span></span>}
                      {r.share && <span>Quote-part : {r.share}</span>}
                      {r.represents && <span>Représente : <strong>{partyName(r.represents)}</strong></span>}
                      <span>Ajoutée {fmtDateTime(r.addedAt)} par {fullName(r.addedBy)}</span>
                    </div>
                    {r.removedAt && <div className="mt-1 text-xs text-slate-500">Retrait par {fullName(r.removedBy)} : « {r.removeReason} »</div>}
                    {r.missingProofs.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{r.missingProofs.map((m) => <span key={m.label} className="badge border-amber-200 bg-amber-50 text-amber-800">Manque : {m.label}</span>)}</div>}
                    {r.proofs.length > 0 && <ProofList proofs={r.proofs} canVerify={canManage && !r.removedAt} onDone={refresh} />}
                  </div>
                  {canManage && !r.removedAt && (
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setProofFor(r)}><FilePlus2 className="h-3.5 w-3.5" /> Justificatif</button>
                      <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => setRemoving(r)}><UserMinus className="h-3.5 w-3.5" /> Retirer</button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <AddPartyModal open={adding} dossier={dossier} roles={active} onClose={() => setAdding(false)} onDone={() => { setAdding(false); refresh(); }} />
      <ProofModal row={proofFor} onClose={() => setProofFor(null)} onDone={() => { setProofFor(null); refresh(); }} />
      <RemoveModal row={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); refresh(); }} />
    </div>
  );
}

function ProofList({ proofs, canVerify, onDone }: { proofs: PartyProof[]; canVerify: boolean; onDone: () => void }) {
  const toast = useToast();
  const verify = useMutation({ mutationFn: (id: string) => api(`/party-proofs/${id}/verify`, { method: 'POST', json: {} }), onSuccess: () => { toast.success('Justificatif vérifié'); onDone(); }, onError: (e) => toast.error(e) });
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ul className="mt-2 space-y-1 text-xs">
      {proofs.map((p) => {
        const expired = p.validUntil && p.validUntil.slice(0, 10) < today;
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-2">
            <span className={clsx('badge', expired ? 'border-red-200 bg-red-50 text-red-800' : p.verifiedAt ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-700')}>{proofKindLabel[p.kind]}</span>
            {p.reference && <span className="font-mono text-slate-700">{p.reference}</span>}
            {p.validUntil && <span className={clsx(expired ? 'text-red-700' : 'text-slate-500')}>{expired ? 'expiré le' : 'valable jusqu’au'} {fmtDate(p.validUntil)}</span>}
            {p.dossierPartyId && <span className="text-slate-500">(propre à ce rôle)</span>}
            {p.verifiedAt ? <span className="text-emerald-700"><BadgeCheck className="inline h-3.5 w-3.5" /> vérifié par {fullName(p.verifiedBy)} le {fmtDate(p.verifiedAt)}</span> : canVerify && <button type="button" className="btn-ghost btn-xs" disabled={verify.isPending} onClick={() => verify.mutate(p.id)}>Marquer vérifié</button>}
          </li>
        );
      })}
    </ul>
  );
}

type Duplicate = { id: string; code: string; name: string; firstName: string | null; reason: 'ID_NUMBER' | 'PHONE_AND_NAME' };

function AddPartyModal({ open, dossier, roles, onClose, onDone }: { open: boolean; dossier: Dossier360; roles: DossierPartyRow[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'search' | 'new'>('search');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<PartyListRow | null>(null);
  const [p, setP] = useState<Record<string, string>>({ type: 'PERSONNE_PHYSIQUE' });
  const [r, setR] = useState<Record<string, string>>({ role: 'PROPRIETAIRE' });
  const [dups, setDups] = useState<Duplicate[] | null>(null);
  const found = useQuery({ queryKey: ['parties', 'search', q], queryFn: () => api<Paged<PartyListRow>>(`/parties${qs({ q, pageSize: 10 })}`), enabled: open && mode === 'search' && q.length >= 2 });
  const land = useQuery({ queryKey: ['land', dossier.id], queryFn: () => api<DossierLandLink[]>(`/dossiers/${dossier.id}/land-objects`), enabled: open });
  const reset = () => { setMode('search'); setQ(''); setPicked(null); setP({ type: 'PERSONNE_PHYSIQUE' }); setR({ role: 'PROPRIETAIRE' }); setDups(null); };
  const representable = roles.filter((x) => x.role !== 'MANDATAIRE');

  const m = useMutation({
    mutationFn: (opts: { partyId?: string; ignoreDuplicates?: boolean }) => api(`/dossiers/${dossier.id}/parties`, {
      method: 'POST',
      json: {
        ...(opts.partyId ? { partyId: opts.partyId } : { party: { type: p.type as PartyType, name: p.name, firstName: p.firstName || null, idType: p.idType || null, idNumber: p.idNumber || null, phone: p.phone || null, email: p.email || null, address: p.address || null, birthDate: p.birthDate || null, birthPlace: p.birthPlace || null } }),
        ignoreDuplicates: opts.ignoreDuplicates ?? false,
        role: r.role as PartyRole,
        landObjectId: r.landObjectId || null,
        share: r.share || null,
        representsId: r.role === 'MANDATAIRE' ? r.representsId || null : null,
        notes: r.notes || null,
      },
    }),
    onSuccess: () => { toast.success('Partie ajoutée au dossier'); reset(); onDone(); },
    onError: (e) => { if (e instanceof ApiError && e.body.error === 'DUPLICATE_PARTY') setDups(e.body.duplicates as Duplicate[]); else toast.error(e); },
  });
  const setPf = (k: string) => (e: { target: { value: string } }) => setP((s) => ({ ...s, [k]: e.target.value }));
  const setRf = (k: string) => (e: { target: { value: string } }) => setR((s) => ({ ...s, [k]: e.target.value }));
  const ready = (mode === 'search' ? !!picked : !!p.name?.trim()) && (r.role !== 'MANDATAIRE' || !!r.representsId);

  return (
    <Modal title="Ajouter une partie" description="Choisissez une personne déjà connue du cabinet ou enregistrez-la ; les doublons probables sont signalés." open={open} onClose={() => { reset(); onClose(); }} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={() => { reset(); onClose(); }}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate({ partyId: mode === 'search' ? picked?.id : undefined })}>Ajouter</button></>}>
      <div className="space-y-4">
        <div className="flex gap-2">
          <button type="button" className={clsx('btn-sm', mode === 'search' ? 'btn-primary' : 'btn-secondary')} onClick={() => setMode('search')}><Search className="h-3.5 w-3.5" /> Partie existante</button>
          <button type="button" className={clsx('btn-sm', mode === 'new' ? 'btn-primary' : 'btn-secondary')} onClick={() => { setMode('new'); setPicked(null); }}><UserPlus className="h-3.5 w-3.5" /> Nouvelle partie</button>
        </div>

        {mode === 'search' ? (
          <div>
            <input className="input" placeholder="Nom, code PT-…, n° de pièce, téléphone" value={q} onChange={(e) => { setQ(e.target.value); setPicked(null); }} autoFocus />
            {picked ? <p className="mt-2 text-sm">Sélection : <strong>{partyName(picked)}</strong> <span className="font-mono text-xs text-slate-500">{picked.code}</span></p> : q.length >= 2 && (
              found.isLoading ? <Skeleton rows={2} className="mt-2" /> : !found.data?.items.length ? <p className="mt-2 text-sm text-slate-500">Aucune partie trouvée — utilisez « Nouvelle partie ».</p> : (
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {found.data.items.map((x) => (
                    <li key={x.id} className="flex items-center gap-2 py-1.5">
                      <span className="font-mono text-xs text-slate-500">{x.code}</span>
                      <span className="flex-1">{partyName(x)}{x.idNumber ? ` · ${x.idNumber}` : ''}{x.phone ? ` · ${x.phone}` : ''}</span>
                      <button type="button" className="btn-secondary btn-xs" onClick={() => setPicked(x)}>Choisir</button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Nature"><select className="input" value={p.type} onChange={setPf('type')}>{(Object.keys(partyTypeLabel) as PartyType[]).map((t) => <option key={t} value={t}>{partyTypeLabel[t]}</option>)}</select></Field>
            <Field label={p.type === 'PERSONNE_PHYSIQUE' ? 'Nom' : 'Raison sociale'} required><input className="input" value={p.name ?? ''} onChange={setPf('name')} /></Field>
            {p.type === 'PERSONNE_PHYSIQUE' && <Field label="Prénoms"><input className="input" value={p.firstName ?? ''} onChange={setPf('firstName')} /></Field>}
            <Field label="Type de pièce" hint="CNI, passeport, RCCM…"><input className="input" value={p.idType ?? ''} onChange={setPf('idType')} /></Field>
            <Field label="N° de pièce"><input className="input font-mono" value={p.idNumber ?? ''} onChange={setPf('idNumber')} /></Field>
            <Field label="Téléphone"><input className="input" value={p.phone ?? ''} onChange={setPf('phone')} placeholder="+225 07 …" /></Field>
            <Field label="E-mail"><input className="input" type="email" value={p.email ?? ''} onChange={setPf('email')} /></Field>
            {p.type === 'PERSONNE_PHYSIQUE' && <Field label="Date de naissance"><input className="input" type="date" value={p.birthDate ?? ''} onChange={setPf('birthDate')} /></Field>}
            <Field label="Adresse" className="col-span-2"><input className="input" value={p.address ?? ''} onChange={setPf('address')} /></Field>
          </div>
        )}

        {dups && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <div className="font-medium">Une partie semblable existe déjà :</div>
            <ul className="mt-1 space-y-1">
              {dups.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <span className="font-mono text-xs">{d.code}</span>
                  <span className="flex-1">{partyName(d)} — {d.reason === 'ID_NUMBER' ? 'même n° de pièce' : 'même téléphone et même nom'}</span>
                  <button type="button" className="btn-secondary btn-xs" disabled={m.isPending} onClick={() => { setDups(null); m.mutate({ partyId: d.id }); }}>Utiliser celle-ci</button>
                </li>
              ))}
            </ul>
            <button type="button" className="btn-ghost btn-xs mt-2" disabled={m.isPending} onClick={() => { setDups(null); m.mutate({ ignoreDuplicates: true }); }}>Ce n’est pas la même personne : créer quand même</button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4">
          <Field label="Rôle dans le dossier" required><select className="input" value={r.role} onChange={setRf('role')}>{(Object.keys(partyRoleLabel) as PartyRole[]).map((x) => <option key={x} value={x}>{partyRoleLabel[x]}</option>)}</select></Field>
          <Field label="Parcelle concernée" hint="Facultatif : rôle limité à une parcelle du dossier"><select className="input" value={r.landObjectId ?? ''} onChange={setRf('landObjectId')}><option value="">Tout le dossier</option>{(land.data ?? []).map((l) => <option key={l.landObject.id} value={l.landObject.id}>{l.landObject.archivaId ?? ''} {l.landObject.reference}</option>)}</select></Field>
          {r.role === 'MANDATAIRE' && <Field label="Partie représentée" required><select className="input" value={r.representsId ?? ''} onChange={setRf('representsId')}><option value="">—</option>{[...new Map(representable.map((x) => [x.party.id, x.party])).values()].map((x) => <option key={x.id} value={x.id}>{partyName(x)}</option>)}</select></Field>}
          {(r.role === 'COINDIVISAIRE' || r.role === 'AYANT_DROIT') && <Field label="Quote-part" hint="Ex. 1/3"><input className="input" value={r.share ?? ''} onChange={setRf('share')} /></Field>}
          <Field label="Notes" className="col-span-2"><input className="input" value={r.notes ?? ''} onChange={setRf('notes')} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function ProofModal({ row, onClose, onDone }: { row: DossierPartyRow | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ kind: 'PIECE_IDENTITE' });
  const [ownRole, setOwnRole] = useState(false);
  const m = useMutation({
    mutationFn: () => api(`/parties/${row!.party.id}/proofs`, { method: 'POST', json: { kind: f.kind as PartyProofKind, reference: f.reference || null, issuedAt: f.issuedAt || null, validUntil: f.validUntil || null, comment: f.comment || null, dossierPartyId: ownRole ? row!.id : null } }),
    onSuccess: () => { toast.success('Justificatif enregistré'); setF({ kind: 'PIECE_IDENTITE' }); setOwnRole(false); onDone(); },
    onError: (e) => toast.error(e),
  });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal title={`Justificatif — ${row ? partyName(row.party) : ''}`} description={row?.missingProofs.length ? `Attendu : ${row.missingProofs.map((x) => x.label).join(', ')}` : 'Pièce d’identité, acte de notoriété, procuration…'} open={!!row} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Nature" required><select className="input" value={f.kind} onChange={set('kind')}>{(Object.keys(proofKindLabel) as PartyProofKind[]).map((k) => <option key={k} value={k}>{proofKindLabel[k]}</option>)}</select></Field>
        <Field label="Référence / numéro"><input className="input font-mono" value={f.reference ?? ''} onChange={set('reference')} /></Field>
        <Field label="Délivré le"><input className="input" type="date" value={f.issuedAt ?? ''} onChange={set('issuedAt')} /></Field>
        <Field label="Valable jusqu’au"><input className="input" type="date" value={f.validUntil ?? ''} onChange={set('validUntil')} /></Field>
        <Field label="Commentaire" className="col-span-2"><input className="input" value={f.comment ?? ''} onChange={set('comment')} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={ownRole} onChange={(e) => setOwnRole(e.target.checked)} /> Propre à ce dossier (procuration, mandat spécial…) ; sinon valable pour tous les dossiers de la partie</label>
      </div>
    </Modal>
  );
}

function RemoveModal({ row, onClose, onDone }: { row: DossierPartyRow | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api(`/dossier-parties/${row!.id}/remove`, { method: 'POST', json: { reason } }), onSuccess: () => { setReason(''); toast.success('Partie retirée du dossier'); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Retirer ${row ? partyName(row.party) : ''}`} description="Le retrait est tracé ; la partie reste visible dans l’historique du dossier." open={!!row} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Retirer</button></>}>
      <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}
