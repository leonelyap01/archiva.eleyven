'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Building2, MapPin, Pencil, Phone, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton, Toggle, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { CITIES } from '@/lib/country';
import type { Paged, UserPublic } from '@/lib/types';

interface BranchRow {
  id: string;
  code: string;
  name: string;
  city: string | null;
  address: string | null;
  phone: string | null;
  isHeadOffice: boolean;
  active: boolean;
  _count: { users: number; dossiers: number };
  orgUnits: { id: string; code: string; name: string; type: string; manager: UserPublic | null }[];
}
interface FormState { code: string; name: string; city: string; address: string; phone: string; isHeadOffice: boolean; active: boolean; createUnit: boolean; managerId: string }

const EMPTY: FormState = { code: '', name: '', city: '', address: '', phone: '', isHeadOffice: false, active: true, createUnit: true, managerId: '' };

/** Administration › Agences : les agences de traitement du cabinet (siège compris). */
export function BranchesAdmin() {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['branches', 'admin'], queryFn: () => api<BranchRow[]>('/branches') });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const [editing, setEditing] = useState<BranchRow | 'new' | null>(null);
  const [f, setF] = useState<FormState>(EMPTY);
  const manage = can('org.manage');

  const refresh = () => { qc.invalidateQueries({ queryKey: ['branches'] }); qc.invalidateQueries({ queryKey: ['users'] }); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), city: f.city || null, address: f.address || null, phone: f.phone || null, isHeadOffice: f.isHeadOffice, active: f.active };
      if (editing === 'new') return api('/branches', { method: 'POST', json: { ...body, code: f.code.trim().toUpperCase(), unit: f.createUnit ? { managerId: f.managerId || null } : null } });
      return api(`/branches/${(editing as BranchRow).id}`, { method: 'PATCH', json: body });
    },
    onSuccess: () => { toast.success(editing === 'new' ? 'Agence créée' : 'Agence mise à jour'); setEditing(null); refresh(); },
    onError: (e) => toast.error(e),
  });

  const openNew = () => { setF(EMPTY); setEditing('new'); };
  const openEdit = (b: BranchRow) => { setF({ ...EMPTY, code: b.code, name: b.name, city: b.city ?? '', address: b.address ?? '', phone: b.phone ?? '', isHeadOffice: b.isHeadOffice, active: b.active, createUnit: false }); setEditing(b); };
  const codeValid = /^[A-Z0-9]{2,10}$/.test(f.code.trim().toUpperCase());

  return (
    <>
      <Card
        title={<span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-slate-400" /> Agences de traitement</span>}
        subtitle="Chaque dossier est rattaché à une agence (les références suivent la numérotation du cabinet, ARC-CABINET-TYPE-AAAA-N°). Les responsables d’agence pilotent leur agence dans la Control Tower et le reporting."
        padded={false}
        actions={manage && <button type="button" className="btn-primary btn-sm" onClick={openNew}><Plus className="h-3.5 w-3.5" /> Nouvelle agence</button>}
      >
        {list.isLoading ? <Skeleton rows={3} className="p-5" /> : !list.data?.length ? <Empty icon={Building2}>Aucune agence.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead><tr><th className="th">Agence</th><th className="th">Ville · contact</th><th className="th">Responsable</th><th className="th text-right">Collaborateurs</th><th className="th text-right">Dossiers</th><th className="th">Statut</th><th className="th" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((b) => {
                  const unit = b.orgUnits.find((u) => u.manager) ?? b.orgUnits[0];
                  return (
                    <tr key={b.id} className={clsx('tr-hover', !b.active && 'opacity-60')}>
                      <td className="td"><div className="flex items-center gap-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700">{b.code}</span><span className="font-medium text-slate-900">{b.name}</span>{b.isHeadOffice && <span className="badge border-brand-200 bg-brand-50 text-brand-800"><Star className="h-3 w-3" /> Siège</span>}</div>{unit && <div className="mt-0.5 text-xs text-slate-500">Unité : {unit.name}</div>}</td>
                      <td className="td text-sm">{b.city && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-slate-400" />{b.city}</span>}{b.phone && <span className="flex items-center gap-1 text-xs text-slate-500"><Phone className="h-3 w-3" />{b.phone}</span>}{!b.city && !b.phone && '—'}</td>
                      <td className="td">{unit?.manager ? <UserChip user={unit.manager} /> : <span className="text-xs text-slate-400">Non désigné</span>}</td>
                      <td className="td text-right tabular-nums">{b._count.users}</td>
                      <td className="td text-right tabular-nums">{b._count.dossiers}</td>
                      <td className="td"><span className={clsx('badge', b.active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-500')}>{b.active ? 'Active' : 'Fermée'}</span></td>
                      <td className="td text-right">{manage && <button type="button" className="btn-ghost btn-sm" onClick={() => openEdit(b)}><Pencil className="h-3.5 w-3.5" /> Modifier</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-400">Une agence fermée n’accepte plus de nouveaux dossiers ; ses dossiers et son historique restent consultables. Le code ne peut plus être modifié après la création (il figure dans les références des dossiers).</p>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        size="lg"
        title={editing === 'new' ? 'Nouvelle agence' : `Modifier l’agence ${f.code}`}
        description={editing === 'new' ? 'L’agence est aussitôt disponible pour la création de dossiers, l’affectation des collaborateurs, la carte et le reporting.' : undefined}
        footer={<><button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Annuler</button><button type="button" className="btn-primary" disabled={!f.name.trim() || (editing === 'new' && !codeValid) || save.isPending} onClick={() => save.mutate()}>{editing === 'new' ? 'Créer l’agence' : 'Enregistrer'}</button></>}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" required hint="2 à 10 lettres ou chiffres, ex. SP (San-Pédro)"><input className="input font-mono uppercase" value={f.code} disabled={editing !== 'new'} maxLength={10} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></Field>
          <Field label="Nom" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex. : Agence de San-Pédro" /></Field>
          <Field label="Ville"><input className="input" list="cities" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /><datalist id="cities">{CITIES.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Téléphone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+225 …" /></Field>
          <div className="sm:col-span-2"><Field label="Adresse"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field></div>
          <div className="flex items-center gap-3 text-sm"><Toggle checked={f.isHeadOffice} label="Siège" onChange={(v) => setF({ ...f, isHeadOffice: v })} /> Siège du cabinet</div>
          {editing !== 'new' && <div className="flex items-center gap-3 text-sm"><Toggle checked={f.active} label="Active" onChange={(v) => setF({ ...f, active: v })} /> Agence active</div>}
          {editing === 'new' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800"><input type="checkbox" className="accent-brand-600" checked={f.createUnit} onChange={(e) => setF({ ...f, createUnit: e.target.checked })} /> Créer l’unité organisationnelle de l’agence</label>
              <p className="mt-1 text-xs text-slate-500">Unité « {f.name || 'nom de l’agence'} » (code AG-{f.code || 'CODE'}) rattachée au siège, pour y affecter les collaborateurs de l’agence.</p>
              {f.createUnit && (
                <div className="mt-3">
                  <Field label="Responsable de l’agence" hint="Il est rattaché à l’agence et obtient au minimum le niveau Direction pour la piloter (périmètre, Control Tower, reporting).">
                    <select className="input" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}><option value="">À désigner plus tard</option>{users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}{u.jobTitle ? ` — ${u.jobTitle}` : ''}</option>)}</select>
                  </Field>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
