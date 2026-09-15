'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { FormEvent, useState } from 'react';
import { Card, Empty, ErrorBox, Field, Modal, PageHeader } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { fmtDateTime, fullName } from '@/lib/labels';
import type { HierarchyLevel, Paged, Ref, UserPublic } from '@/lib/types';

type Tab = 'users' | 'clients' | 'referentials' | 'settings';
interface UserRow extends UserPublic { hierarchyLevel: HierarchyLevel; matricule?: string | null; deactivatedAt?: string | null; lastLoginAt?: string | null; orgUnit?: Ref | null; branch?: Ref | null; manager?: { firstName: string; lastName: string } | null; roles: { role: { code: string; name: string } }[] }
interface Role { id: string; code: string; name: string; description?: string | null; permissions: { permissionCode: string }[]; _count: { users: number } }
const LEVELS: HierarchyLevel[] = ['EMPLOYE', 'N1', 'N2', 'DIRECTION', 'DG', 'DGG', 'PDG'];

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('users');
  return (
    <>
      <PageHeader title="Administration" subtitle="Référentiels, organisation, rôles et paramètres (M01)" />
      <nav className="mb-4 flex gap-1 border-b border-slate-200">
        {([['users', 'Utilisateurs & rôles'], ['clients', 'Clients, partenaires, apporteurs'], ['referentials', 'Prestations & workflows'], ['settings', 'Paramètres']] as [Tab, string][]).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={clsx('-mb-px border-b-2 px-3 py-2 text-sm', tab === k ? 'border-brand-700 font-medium text-brand-800' : 'border-transparent text-slate-500')}>{l}</button>
        ))}
      </nav>
      {tab === 'users' && <Users />}
      {tab === 'clients' && <Clients />}
      {tab === 'referentials' && <Referentials />}
      {tab === 'settings' && <Settings />}
    </>
  );
}

function Users() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>({ hierarchyLevel: 'EMPLOYE' });
  const [roleCodes, setRoleCodes] = useState<string[]>(['AGENT']);
  const [temp, setTemp] = useState<string | null>(null);
  const users = useQuery({ queryKey: ['admin', 'users', q], queryFn: () => api<Paged<UserRow>>(`/users${qs({ q, pageSize: 100 })}`) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const units = useQuery({ queryKey: ['org-units'], queryFn: () => api<Ref[]>('/org-units') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const all = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin', 'users'] });
  const create = useMutation({ mutationFn: (body: unknown) => api<{ temporaryPassword?: string }>('/users', { method: 'POST', json: body }), onSuccess: (r) => { setOpen(false); setTemp(r.temporaryPassword ?? null); invalidate(); } });
  const toggle = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => api(`/users/${id}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST', json: {} }), onSuccess: invalidate });
  const reset = useMutation({ mutationFn: (id: string) => api<{ temporaryPassword: string }>(`/users/${id}/reset-password`, { method: 'POST' }), onSuccess: (r) => setTemp(r.temporaryPassword) });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate({ ...f, orgUnitId: f.orgUnitId || null, branchId: f.branchId || null, managerId: f.managerId || null, roleCodes }); };
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  return (
    <div className="space-y-4">
      {temp && <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">Mot de passe temporaire (affiché une seule fois) : <code className="rounded bg-white px-1 font-mono">{temp}</code> — l’utilisateur devra le changer à sa première connexion. <button type="button" className="ml-2 underline" onClick={() => setTemp(null)}>Fermer</button></div>}
      <Card title="Utilisateurs" actions={<div className="flex gap-2"><input className="input w-56 py-1" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} /><button type="button" className="btn-primary btn-sm" onClick={() => setOpen(true)}>+ Utilisateur</button></div>}>
        <ErrorBox error={toggle.error ?? reset.error} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead><tr><th className="th">Nom</th><th className="th">Fonction</th><th className="th">Niveau</th><th className="th">Unité</th><th className="th">N+1</th><th className="th">Rôles</th><th className="th">Dernière connexion</th><th className="th">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {users.data?.items.map((u) => (
                <tr key={u.id} className={clsx(u.deactivatedAt && 'opacity-50')}>
                  <td className="td text-sm">{fullName(u)}<div className="text-xs text-slate-400">{u.email}</div></td>
                  <td className="td text-xs">{u.jobTitle}</td>
                  <td className="td text-xs">{u.hierarchyLevel}</td>
                  <td className="td text-xs">{u.orgUnit?.name ?? '—'}</td>
                  <td className="td text-xs">{fullName(u.manager)}</td>
                  <td className="td text-xs">{u.roles.map((r) => r.role.code).join(', ')}</td>
                  <td className="td text-xs">{fmtDateTime(u.lastLoginAt)}</td>
                  <td className="td"><div className="flex gap-1"><button type="button" className="btn-secondary btn-sm" onClick={() => reset.mutate(u.id)}>Réinitialiser MDP</button><button type="button" className={u.deactivatedAt ? 'btn-secondary btn-sm' : 'btn-danger btn-sm'} onClick={() => toggle.mutate({ id: u.id, active: !!u.deactivatedAt })}>{u.deactivatedAt ? 'Réactiver' : 'Désactiver'}</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Rôles et permissions">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {roles.data?.map((r) => (
            <div key={r.id} className="rounded-md border border-slate-200 p-3 text-sm">
              <div className="font-medium">{r.name} <span className="text-xs text-slate-400">({r.code}) · {r._count.users} utilisateur(s)</span></div>
              <div className="mt-1 flex flex-wrap gap-1">{r.permissions.map((p) => <span key={p.permissionCode} className="badge bg-slate-100 font-mono text-[10px]">{p.permissionCode}</span>)}</div>
            </div>
          ))}
        </div>
      </Card>
      <Modal title="Nouvel utilisateur" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={submit} className="space-y-3">
          <ErrorBox error={create.error} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Prénom"><input className="input" required value={f.firstName ?? ''} onChange={set('firstName')} /></Field>
            <Field label="Nom"><input className="input" required value={f.lastName ?? ''} onChange={set('lastName')} /></Field>
          </div>
          <Field label="E-mail"><input className="input" type="email" required value={f.email ?? ''} onChange={set('email')} /></Field>
          <Field label="Fonction"><input className="input" value={f.jobTitle ?? ''} onChange={set('jobTitle')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Niveau hiérarchique"><select className="input" value={f.hierarchyLevel} onChange={set('hierarchyLevel')}>{LEVELS.map((l) => <option key={l}>{l}</option>)}</select></Field>
            <Field label="N+1"><select className="input" value={f.managerId ?? ''} onChange={set('managerId')}><option value="">—</option>{all.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}</select></Field>
            <Field label="Succursale"><select className="input" value={f.branchId ?? ''} onChange={set('branchId')}><option value="">—</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Unité"><select className="input" value={f.orgUnitId ?? ''} onChange={set('orgUnitId')}><option value="">—</option>{units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          </div>
          <Field label="Rôles"><div className="flex flex-wrap gap-2">{roles.data?.map((r) => <label key={r.code} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={roleCodes.includes(r.code)} onChange={(e) => setRoleCodes(e.target.checked ? [...roleCodes, r.code] : roleCodes.filter((c) => c !== r.code))} />{r.code}</label>)}</div></Field>
          <p className="text-xs text-slate-500">Un mot de passe temporaire est généré et affiché une seule fois.</p>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Fermer</button><button className="btn-primary" disabled={create.isPending}>Créer</button></div>
        </form>
      </Modal>
    </div>
  );
}

function Clients() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [f, setF] = useState<Record<string, string>>({ type: 'PERSONNE_PHYSIQUE' });
  const clients = useQuery({ queryKey: ['clients', q], queryFn: () => api<Paged<{ id: string; code: string; type: string; name: string; firstName?: string | null; phone?: string | null; city?: string | null; _count: { dossiers: number } }>>(`/clients${qs({ q, pageSize: 50 })}`) });
  const partners = useQuery({ queryKey: ['partners'], queryFn: () => api<Paged<Ref & { conventionRef?: string | null }>>('/partners?pageSize=100') });
  const referrers = useQuery({ queryKey: ['referrers'], queryFn: () => api<Paged<Ref & { remunerationRules?: string | null }>>('/referrers?pageSize=100') });
  const create = useMutation({ mutationFn: () => api('/clients', { method: 'POST', json: { ...f, email: f.email || null } }), onSuccess: () => { setF({ type: 'PERSONNE_PHYSIQUE' }); qc.invalidateQueries({ queryKey: ['clients'] }); } });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Clients" className="lg:col-span-2" actions={<input className="input w-56 py-1" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} />}>
        <table className="w-full">
          <thead><tr><th className="th">Code</th><th className="th">Nom</th><th className="th">Type</th><th className="th">Téléphone</th><th className="th">Ville</th><th className="th">Dossiers</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {clients.data?.items.map((c) => <tr key={c.id}><td className="td font-mono text-xs">{c.code}</td><td className="td text-sm">{c.name} {c.firstName}</td><td className="td text-xs">{c.type}</td><td className="td text-xs">{c.phone}</td><td className="td text-xs">{c.city}</td><td className="td text-xs">{c._count.dossiers}</td></tr>)}
          </tbody>
        </table>
        {clients.data?.items.length === 0 && <Empty>Aucun client.</Empty>}
      </Card>
      <div className="space-y-4">
        <Card title="Nouveau client">
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-2">
            <ErrorBox error={create.error} />
            <select className="input" value={f.type} onChange={set('type')}><option value="PERSONNE_PHYSIQUE">Personne physique</option><option value="PERSONNE_MORALE">Personne morale</option><option value="ADMINISTRATION">Administration</option></select>
            <input className="input" placeholder="Nom / raison sociale *" required value={f.name ?? ''} onChange={set('name')} />
            <input className="input" placeholder="Prénom" value={f.firstName ?? ''} onChange={set('firstName')} />
            <input className="input" placeholder="Téléphone" value={f.phone ?? ''} onChange={set('phone')} />
            <input className="input" placeholder="E-mail" type="email" value={f.email ?? ''} onChange={set('email')} />
            <input className="input" placeholder="Ville" value={f.city ?? ''} onChange={set('city')} />
            <button className="btn-primary w-full justify-center" disabled={create.isPending}>Créer</button>
          </form>
        </Card>
        <Card title="Partenaires"><ul className="text-sm">{partners.data?.items.map((p) => <li key={p.id}>{p.name} <span className="text-xs text-slate-400">{p.conventionRef}</span></li>)}</ul></Card>
        <Card title="Apporteurs / prescripteurs"><ul className="text-sm">{referrers.data?.items.map((p) => <li key={p.id}>{p.name} <span className="text-xs text-slate-400">{p.remunerationRules}</span></li>)}</ul></Card>
      </div>
    </div>
  );
}

function Referentials() {
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<(Ref & { defaultSlaDays?: number | null; workflowTemplate?: Ref | null; checklistItems: { id: string; label: string; mandatory: boolean }[] })[]>('/service-types') });
  const workflows = useQuery({ queryKey: ['workflow-templates'], queryFn: () => api<(Ref & { steps: { id: string; position: number; name: string; slaHours?: number | null; requiresControl: boolean; requiresValidation: boolean }[] })[]>('/workflow-templates') });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Types de prestation">
        {services.data?.map((s) => (
          <div key={s.id} className="border-b border-slate-100 py-2 text-sm last:border-0">
            <div className="font-medium">{s.name} <span className="text-xs text-slate-400">({s.code}) · SLA {s.defaultSlaDays ?? '—'} j · workflow {s.workflowTemplate?.code ?? '—'}</span></div>
            <ul className="mt-1 text-xs text-slate-600">{s.checklistItems.map((c) => <li key={c.id}>• {c.label}{c.mandatory && <span className="text-red-600"> *</span>}</li>)}</ul>
          </div>
        ))}
      </Card>
      <Card title="Modèles de workflow">
        {workflows.data?.map((w) => (
          <div key={w.id} className="border-b border-slate-100 py-2 text-sm last:border-0">
            <div className="font-medium">{w.name} <span className="text-xs text-slate-400">({w.code})</span></div>
            <ol className="mt-1 text-xs text-slate-600">{w.steps.map((s) => <li key={s.id}>{s.position}. {s.name} — SLA {s.slaHours ?? '—'} h{s.requiresControl ? ' · contrôle' : ''}{s.requiresValidation ? ' · validation' : ''}</li>)}</ol>
          </div>
        ))}
      </Card>
    </div>
  );
}

function Settings() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<{ key: string; value: unknown; defaultValue: unknown; description: string; updatedAt?: string | null }[]>('/settings') });
  const save = useMutation({ mutationFn: ({ key, value }: { key: string; value: unknown }) => api(`/settings/${key}`, { method: 'PUT', json: { value } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }) });
  return (
    <Card title="Seuils et délais (PN-07)">
      <ErrorBox error={save.error} />
      <table className="w-full">
        <thead><tr><th className="th">Paramètre</th><th className="th">Description</th><th className="th">Valeur</th><th className="th">Défaut</th><th className="th">Modifié</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {settings.data?.map((s) => (
            <tr key={s.key}>
              <td className="td font-mono text-xs">{s.key}</td>
              <td className="td text-sm">{s.description}</td>
              <td className="td"><input className="input w-24 py-1" type="number" defaultValue={String(s.value)} onBlur={(e) => Number(e.target.value) !== s.value && save.mutate({ key: s.key, value: Number(e.target.value) })} /></td>
              <td className="td text-xs text-slate-400">{String(s.defaultValue)}</td>
              <td className="td text-xs text-slate-400">{fmtDateTime(s.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
