'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Handshake, Megaphone, Pencil, Plus, UserRound, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, ErrorBox, Field, Modal, Pagination, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { CITIES } from '@/lib/country';
import type { Paged } from '@/lib/types';

/**
 * Tiers du cabinet (Administration › Clients, partenaires, apporteurs). Trois rôles distincts :
 * le client est servi et facturé ; le partenaire confie des dossiers dans le cadre d'une convention ;
 * l'apporteur recommande des clients contre rémunération. Partenaire et apporteur alimentent l'origine
 * des dossiers (CDC §7.1) et le chiffre d'affaires par origine.
 */
type Kind = 'clients' | 'partners' | 'referrers';

const KINDS: Record<Kind, { label: string; one: string; icon: LucideIcon; what: string; examples: string; origin: string; endpoint: string }> = {
  clients: {
    label: 'Clients',
    one: 'client',
    icon: UserRound,
    what: 'Bénéficiaire de la prestation : il commande le travail, il est facturé et il signe les pièces.',
    examples: 'Particulier propriétaire, société (SCI, promoteur), administration (mairie, ministère).',
    origin: 'Rattaché à chaque dossier (obligatoire).',
    endpoint: '/clients',
  },
  partners: {
    label: 'Partenaires',
    one: 'partenaire',
    icon: Handshake,
    what: 'Organisme lié au cabinet par une convention, qui lui confie des dossiers pour le compte de ses propres clients.',
    examples: 'Coopérative, promoteur immobilier, banque, notaire ou collectivité conventionnés.',
    origin: 'Choisi comme origine « Partenaire » du dossier, avec sa référence de convention.',
    endpoint: '/partners',
  },
  referrers: {
    label: 'Apporteurs',
    one: 'apporteur',
    icon: Megaphone,
    what: 'Personne ou structure qui recommande des clients au cabinet et perçoit, le cas échéant, une rémunération.',
    examples: 'Démarcheur, agent immobilier, notaire prescripteur, chef de village intermédiaire.',
    origin: 'Choisi comme origine « Apporteur » du dossier ; ses règles de rémunération sont conservées.',
    endpoint: '/referrers',
  },
};

const CLIENT_TYPES: Record<string, string> = { PERSONNE_PHYSIQUE: 'Personne physique', PERSONNE_MORALE: 'Personne morale (société)', ADMINISTRATION: 'Administration / collectivité' };

interface Row {
  id: string;
  code: string;
  name: string;
  type?: string;
  firstName?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  taxNumber?: string | null;
  idDocument?: string | null;
  address?: string | null;
  notes?: string | null;
  conventionRef?: string | null;
  contactName?: string | null;
  remunerationRules?: string | null;
  _count?: { dossiers?: number; origins?: number };
}

type Form = Record<string, string>;

function toBody(kind: Kind, f: Form) {
  const t = (k: string) => (f[k]?.trim() ? f[k].trim() : null);
  if (kind === 'clients') return { type: f.type || 'PERSONNE_PHYSIQUE', name: f.name.trim(), firstName: f.type === 'PERSONNE_PHYSIQUE' ? t('firstName') : null, phone: t('phone'), email: t('email'), city: t('city'), address: t('address'), taxNumber: t('taxNumber'), idDocument: t('idDocument'), notes: t('notes') };
  if (kind === 'partners') return { name: f.name.trim(), conventionRef: t('conventionRef'), contactName: t('contactName'), phone: t('phone'), email: t('email') };
  return { name: f.name.trim(), phone: t('phone'), email: t('email'), remunerationRules: t('remunerationRules') };
}

export function ThirdPartiesAdmin() {
  const can = useCan();
  const [kind, setKind] = useState<Kind>('clients');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ kind: Kind; row: Row | null } | null>(null);
  const list = useQuery({ queryKey: ['third-parties', kind, q, page], queryFn: () => api<Paged<Row>>(`${KINDS[kind].endpoint}${qs({ q: q || undefined, page, pageSize: 20 })}`) });
  const manage = can('referential.manage');
  const k = KINDS[kind];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3" role="tablist" aria-label="Type de tiers">
        {(Object.keys(KINDS) as Kind[]).map((key) => {
          const d = KINDS[key];
          const active = key === kind;
          return (
            <button key={key} type="button" role="tab" aria-selected={active} onClick={() => { setKind(key); setPage(1); setQ(''); }} className={clsx('rounded-xl border p-4 text-left transition', active ? 'border-brand-400 bg-brand-50/60 ring-1 ring-brand-300' : 'border-slate-200 bg-white hover:border-slate-300')}>
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-900"><d.icon className={clsx('h-4 w-4', active ? 'text-brand-700' : 'text-slate-400')} /> {d.label}</span>
              <span className="mt-1 block text-xs text-slate-600">{d.what}</span>
              <span className="mt-1 block text-[11px] text-slate-400">Ex. : {d.examples}</span>
            </button>
          );
        })}
      </div>

      <Card
        title={k.label}
        subtitle={k.origin}
        padded={false}
        actions={<div className="flex items-center gap-2"><input className="input h-8 w-52 text-xs" placeholder="Rechercher…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={`Rechercher parmi les ${k.label.toLowerCase()}`} />{manage && <button type="button" className="btn-primary btn-sm" onClick={() => setEditing({ kind, row: null })}><Plus className="h-3.5 w-3.5" /> Nouveau {k.one}</button>}</div>}
      >
        {list.isLoading ? <Skeleton rows={5} className="p-5" /> : !list.data?.items.length ? <Empty icon={k.icon}>{q ? 'Aucun résultat.' : `Aucun ${k.one} enregistré.`}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead>
                <tr>
                  <th className="th">Code</th><th className="th">Nom</th>
                  {kind === 'clients' && <th className="th">Type</th>}
                  {kind === 'partners' && <th className="th">Convention · contact</th>}
                  {kind === 'referrers' && <th className="th">Rémunération</th>}
                  <th className="th">Téléphone</th>
                  <th className="th text-right">Dossiers</th><th className="th" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((r) => (
                  <tr key={r.id} className="tr-hover">
                    <td className="td font-mono text-xs">{r.code}</td>
                    <td className="td"><div className="font-medium text-slate-900">{r.name}{r.firstName ? ` ${r.firstName}` : ''}</div>{r.city && <div className="text-xs text-slate-500">{r.city}</div>}</td>
                    {kind === 'clients' && <td className="td text-xs">{CLIENT_TYPES[r.type ?? ''] ?? r.type}</td>}
                    {kind === 'partners' && <td className="td text-xs">{r.conventionRef ?? '—'}{r.contactName && <div className="text-slate-500">{r.contactName}</div>}</td>}
                    {kind === 'referrers' && <td className="td max-w-xs text-xs text-slate-600">{r.remunerationRules ?? '—'}</td>}
                    <td className="td text-xs">{r.phone ?? '—'}</td>
                    <td className="td text-right tabular-nums">{r._count?.dossiers ?? r._count?.origins ?? 0}</td>
                    <td className="td text-right">{manage && <button type="button" className="btn-ghost btn-sm" onClick={() => setEditing({ kind, row: r })}><Pencil className="h-3.5 w-3.5" /> Modifier</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} />}
      </Card>
      <p className="text-xs text-slate-400">Un même organisme peut avoir plusieurs rôles (par exemple un notaire client du cabinet et prescripteur) : créez alors une fiche dans chaque catégorie. Les fiches ne sont jamais supprimées, pour préserver l’historique des dossiers.</p>

      {editing && <ThirdPartyModal initial={editing} onClose={() => setEditing(null)} onSaved={(savedKind) => { setKind(savedKind); setEditing(null); }} />}
    </div>
  );
}

function ThirdPartyModal({ initial, onClose, onSaved }: { initial: { kind: Kind; row: Row | null }; onClose: () => void; onSaved: (kind: Kind) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const isNew = !initial.row;
  const [kind, setKind] = useState<Kind>(initial.kind);
  const r = initial.row;
  const [f, setF] = useState<Form>(() => ({ type: r?.type ?? 'PERSONNE_PHYSIQUE', name: r?.name ?? '', firstName: r?.firstName ?? '', phone: r?.phone ?? '', email: r?.email ?? '', city: r?.city ?? '', address: r?.address ?? '', taxNumber: r?.taxNumber ?? '', idDocument: r?.idDocument ?? '', notes: r?.notes ?? '', conventionRef: r?.conventionRef ?? '', contactName: r?.contactName ?? '', remunerationRules: r?.remunerationRules ?? '' }));
  const set = (key: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [key]: e.target.value }));
  const save = useMutation({
    mutationFn: () => api(isNew ? KINDS[kind].endpoint : `${KINDS[kind].endpoint}/${r!.id}`, { method: isNew ? 'POST' : 'PATCH', json: toBody(kind, f) }),
    onSuccess: () => {
      toast.success(`${KINDS[kind].one[0].toUpperCase()}${KINDS[kind].one.slice(1)} ${isNew ? 'créé' : 'mis à jour'}`);
      qc.invalidateQueries({ queryKey: ['third-parties'] });
      qc.invalidateQueries({ queryKey: [kind] });
      onSaved(kind);
    },
  });
  const person = kind === 'clients' && f.type === 'PERSONNE_PHYSIQUE';

  return (
    <Modal open size="lg" onClose={onClose} title={isNew ? 'Nouveau tiers' : `Modifier — ${r!.code}`} description={isNew ? 'Choisissez d’abord le rôle du tiers vis-à-vis du cabinet : les informations demandées en dépendent.' : KINDS[kind].what}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Annuler</button><button type="button" className="btn-primary" disabled={!f.name.trim() || save.isPending} onClick={() => save.mutate()}>{isNew ? `Créer le ${KINDS[kind].one}` : 'Enregistrer'}</button></>}>
      <div className="space-y-4">
        <ErrorBox error={save.error} />
        {isNew && (
          <fieldset>
            <legend className="label">Rôle du tiers</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {(Object.keys(KINDS) as Kind[]).map((key) => {
                const d = KINDS[key];
                return (
                  <label key={key} className={clsx('flex cursor-pointer flex-col rounded-lg border p-3 text-sm', kind === key ? 'border-brand-400 bg-brand-50/60 ring-1 ring-brand-300' : 'border-slate-200 hover:border-slate-300')}>
                    <span className="flex items-center gap-2 font-medium text-slate-900"><input type="radio" name="kind" className="accent-brand-600" checked={kind === key} onChange={() => setKind(key)} /><d.icon className="h-4 w-4 text-slate-400" /> {d.one[0].toUpperCase() + d.one.slice(1)}</span>
                    <span className="mt-1 text-xs text-slate-500">{d.examples}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {kind === 'clients' && (
            <Field label="Type de client" required><select className="input" value={f.type} onChange={set('type')}>{Object.entries(CLIENT_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          )}
          <Field label={person ? 'Nom' : kind === 'clients' && f.type === 'ADMINISTRATION' ? 'Administration' : kind === 'referrers' ? 'Nom ou raison sociale' : 'Raison sociale'} required><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
          {person && <Field label="Prénom(s)"><input className="input" value={f.firstName} onChange={set('firstName')} /></Field>}
          {kind === 'clients' && person && <Field label="Pièce d’identité" hint="CNI, passeport, attestation d’identité"><input className="input" value={f.idDocument} onChange={set('idDocument')} /></Field>}
          {kind === 'clients' && !person && <Field label="NCC / RCCM" hint="Numéro de compte contribuable ou registre du commerce"><input className="input" value={f.taxNumber} onChange={set('taxNumber')} /></Field>}
          {kind === 'partners' && <Field label="Référence de convention" hint="Reportée sur les dossiers confiés"><input className="input" value={f.conventionRef} onChange={set('conventionRef')} placeholder="Ex. : CONV-2026-03" /></Field>}
          {kind === 'partners' && <Field label="Interlocuteur"><input className="input" value={f.contactName} onChange={set('contactName')} placeholder="Nom et fonction" /></Field>}
          <Field label="Téléphone"><input className="input" value={f.phone} onChange={set('phone')} placeholder="+225 …" inputMode="tel" /></Field>
          <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
          {kind === 'clients' && <Field label="Ville"><input className="input" list="third-party-cities" value={f.city} onChange={set('city')} /><datalist id="third-party-cities">{CITIES.map((c) => <option key={c} value={c} />)}</datalist></Field>}
          {kind === 'clients' && <Field label="Adresse"><input className="input" value={f.address} onChange={set('address')} /></Field>}
          {kind === 'referrers' && <div className="sm:col-span-2"><Field label="Règles de rémunération" hint="Ex. : 3 % du montant HT facturé, payable à l’encaissement"><textarea className="input" rows={2} value={f.remunerationRules} onChange={set('remunerationRules')} /></Field></div>}
          {kind === 'clients' && <div className="sm:col-span-2"><Field label="Notes"><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} /></Field></div>}
        </div>
      </div>
    </Modal>
  );
}
