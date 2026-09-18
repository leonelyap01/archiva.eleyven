'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { KeyRound, Mail, Play, Plus, UserMinus, UserPlus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { BranchesAdmin } from '@/components/branches-admin';
import { IntegrationsAdmin } from '@/components/integrations-admin';
import { TempPassword } from '@/components/temp-password';
import { useToast } from '@/components/toast';
import { useMe } from '@/lib/auth';
import { Card, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, Tabs, Toggle, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { costKindLabel, fmtDateTime, relativeTime, severityClass, severityLabel } from '@/lib/labels';
import type { TenantSummary, TenantUsage } from '@/lib/types';
import type { ControlChecklist, CostCategory, CostKind, DocumentClass, HierarchyLevel, MapLayer, Paged, Ref, Severity, UserPublic } from '@/lib/types';

type Tab = 'users' | 'agences' | 'clients' | 'referentials' | 'settings' | 'monitoring' | 'integrations' | 'abonnement';
const TABS: Tab[] = ['users', 'agences', 'clients', 'referentials', 'settings', 'monitoring', 'integrations', 'abonnement'];
interface UserRow extends UserPublic { hierarchyLevel: HierarchyLevel; matricule?: string | null; deactivatedAt?: string | null; lastLoginAt?: string | null; orgUnit?: Ref | null; branch?: Ref | null; manager?: { firstName: string; lastName: string } | null; roles: { role: { code: string; name: string } }[] }
interface Role { id: string; code: string; name: string; description?: string | null; permissions: { permissionCode: string }[]; _count: { users: number } }
const LEVELS: HierarchyLevel[] = ['EMPLOYE', 'N1', 'N2', 'DIRECTION', 'DG', 'DGG', 'PDG'];

export default function AdminPage() {
  return <Suspense><Admin /></Suspense>;
}

function Admin() {
  const params = useSearchParams();
  const initial = params.get('tab') as Tab | null;
  const [tab, setTab] = useState<Tab>(initial && TABS.includes(initial) ? initial : 'users');
  return (
    <>
      <PageHeader title="Administration" subtitle="Référentiels, organisation, rôles, paramètres, surveillance et abonnement du cabinet (M01, M11)" />
      <Tabs current={tab} onChange={(k) => setTab(k as Tab)} tabs={[{ key: 'users', label: 'Utilisateurs & rôles' }, { key: 'agences', label: 'Agences' }, { key: 'clients', label: 'Clients, partenaires, apporteurs' }, { key: 'referentials', label: 'Prestations & workflows' }, { key: 'settings', label: 'Paramètres' }, { key: 'monitoring', label: 'Surveillance & e-mails' }, { key: 'integrations', label: 'Intégrations' }, { key: 'abonnement', label: 'Abonnement & quotas' }]} />
      {tab === 'users' && <Users />}
      {tab === 'agences' && <BranchesAdmin />}
      {tab === 'clients' && <Clients />}
      {tab === 'referentials' && <Referentials />}
      {tab === 'settings' && <Settings />}
      {tab === 'monitoring' && <Monitoring />}
      {tab === 'integrations' && <IntegrationsAdmin />}
      {tab === 'abonnement' && <Subscription />}
    </>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>({ hierarchyLevel: 'EMPLOYE' });
  const [roleCodes, setRoleCodes] = useState<string[]>(['AGENT']);
  const { user: me } = useMe();
  const [temp, setTemp] = useState<{ value: string; forWho?: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState<UserRow | null>(null);
  const users = useQuery({ queryKey: ['admin', 'users', q], queryFn: () => api<Paged<UserRow>>(`/users${qs({ q, pageSize: 100 })}`) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const units = useQuery({ queryKey: ['org-units'], queryFn: () => api<Ref[]>('/org-units') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const all = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin', 'users'] });
  const create = useMutation({ mutationFn: (body: unknown) => api<{ temporaryPassword?: string }>('/users', { method: 'POST', json: body }), onSuccess: (r, body) => { setOpen(false); setTemp(r.temporaryPassword ? { value: r.temporaryPassword, forWho: (body as { email?: string }).email } : null); invalidate(); toast.success('Utilisateur créé'); } });
  const toggle = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => api(`/users/${id}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST', json: {} }), onSuccess: () => { invalidate(); toast.success('Statut mis à jour'); }, onError: (e) => toast.error(e) });
  const reset = useMutation({ mutationFn: (u: UserRow) => api<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`, { method: 'POST' }), onSuccess: (r, u) => { setConfirmReset(null); setTemp({ value: r.temporaryPassword, forWho: `${u.firstName} ${u.lastName} (${u.email})` }); }, onError: (e) => { setConfirmReset(null); toast.error(e); } });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate({ ...f, orgUnitId: f.orgUnitId || null, branchId: f.branchId || null, managerId: f.managerId || null, roleCodes }); };
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      {temp && <TempPassword value={temp.value} forWho={temp.forWho} onClose={() => setTemp(null)} />}
      <Modal
        open={confirmReset !== null}
        onClose={() => setConfirmReset(null)}
        title="Réinitialiser le mot de passe ?"
        description={confirmReset ? `${confirmReset.firstName} ${confirmReset.lastName} (${confirmReset.email}) sera déconnecté. Un mot de passe provisoire, affiché une seule fois, sera à lui transmettre.` : undefined}
        footer={<><button type="button" className="btn-secondary" onClick={() => setConfirmReset(null)}>Annuler</button><button type="button" className="btn-primary" disabled={reset.isPending} onClick={() => confirmReset && reset.mutate(confirmReset)}>Réinitialiser</button></>}
      >
        <p className="text-sm text-slate-600">Pensez à copier le mot de passe provisoire avant de fermer l’encadré.</p>
      </Modal>
      <Card title="Utilisateurs" padded={false} actions={<div className="flex gap-2"><input className="input w-56" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher un utilisateur" /><button type="button" className="btn-primary" onClick={() => setOpen(true)}><UserPlus className="h-4 w-4" /> Utilisateur</button></div>}>
        {users.isLoading ? <Skeleton rows={6} className="p-5" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead><tr><th className="th">Nom</th><th className="th">Niveau</th><th className="th">Unité</th><th className="th">N+1</th><th className="th">Rôles</th><th className="th">Dernière connexion</th><th className="th text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {users.data?.items.map((u) => (
                  <tr key={u.id} className={clsx('tr-hover', u.deactivatedAt && 'opacity-50')}>
                    <td className="td"><UserChip user={u} meta={<>{u.jobTitle ? `${u.jobTitle} · ` : ''}{u.email}</>} /></td>
                    <td className="td text-xs">{u.hierarchyLevel}</td>
                    <td className="td text-xs">{u.orgUnit?.name ?? '—'}</td>
                    <td className="td text-xs">{u.manager ? `${u.manager.firstName} ${u.manager.lastName}` : '—'}</td>
                    <td className="td"><div className="flex flex-wrap gap-1">{u.roles.map((r) => <span key={r.role.code} className="badge border-slate-200 bg-slate-50 text-slate-600">{r.role.code}</span>)}</div></td>
                    <td className="td text-xs text-slate-500">{relativeTime(u.lastLoginAt)}</td>
                    <td className="td">{u.id === me.id ? (
                      <div className="flex justify-end"><a href="/account/password" className="btn-ghost btn-sm" title="Votre propre compte"><KeyRound className="h-3.5 w-3.5" /> Changer mon mot de passe</a></div>
                    ) : (
                      <div className="flex justify-end gap-1"><button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmReset(u)} title="Réinitialiser le mot de passe"><KeyRound className="h-3.5 w-3.5" /> Réinit. MDP</button><button type="button" className={u.deactivatedAt ? 'btn-secondary btn-sm' : 'btn-danger btn-sm'} onClick={() => toggle.mutate({ id: u.id, active: !!u.deactivatedAt })}><UserMinus className="h-3.5 w-3.5" /> {u.deactivatedAt ? 'Réactiver' : 'Désactiver'}</button></div>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Rôles et permissions" subtitle="Matrice RBAC (CDC §22) — un rôle regroupe des permissions ; un utilisateur cumule ses rôles">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {roles.data?.map((r) => (
            <div key={r.id} className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="font-medium text-slate-900">{r.name}</div>
              <div className="text-xs text-slate-500">{r.code} · {r._count.users} utilisateur(s)</div>
              <div className="mt-2 flex flex-wrap gap-1">{r.permissions.map((p) => <span key={p.permissionCode} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{p.permissionCode}</span>)}</div>
            </div>
          ))}
        </div>
      </Card>
      <Modal title="Nouvel utilisateur" description="Un mot de passe temporaire est généré et affiché une seule fois." open={open} onClose={() => setOpen(false)} size="lg"
        footer={<><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Fermer</button><button className="btn-primary" form="user-form" disabled={create.isPending}>Créer</button></>}>
        <form id="user-form" onSubmit={submit} className="space-y-4">
          <ErrorBox error={create.error} />
          <div className="grid grid-cols-2 gap-4">
            <Field label="Prénom" required><input className="input" required value={f.firstName ?? ''} onChange={set('firstName')} /></Field>
            <Field label="Nom" required><input className="input" required value={f.lastName ?? ''} onChange={set('lastName')} /></Field>
            <Field label="E-mail" required><input className="input" type="email" required value={f.email ?? ''} onChange={set('email')} /></Field>
            <Field label="Fonction"><input className="input" value={f.jobTitle ?? ''} onChange={set('jobTitle')} /></Field>
            <Field label="Niveau hiérarchique"><select className="input" value={f.hierarchyLevel} onChange={set('hierarchyLevel')}>{LEVELS.map((l) => <option key={l}>{l}</option>)}</select></Field>
            <Field label="N+1"><select className="input" value={f.managerId ?? ''} onChange={set('managerId')}><option value="">—</option>{all.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}</select></Field>
            <Field label="Agence"><select className="input" value={f.branchId ?? ''} onChange={set('branchId')}><option value="">—</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Unité"><select className="input" value={f.orgUnitId ?? ''} onChange={set('orgUnitId')}><option value="">—</option>{units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          </div>
          <Field label="Rôles"><div className="flex flex-wrap gap-2">{roles.data?.map((r) => <label key={r.code} className={clsx('badge cursor-pointer', roleCodes.includes(r.code) ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600')}><input type="checkbox" className="hidden" checked={roleCodes.includes(r.code)} onChange={(e) => setRoleCodes(e.target.checked ? [...roleCodes, r.code] : roleCodes.filter((c) => c !== r.code))} />{r.code}</label>)}</div></Field>
        </form>
      </Modal>
    </div>
  );
}

function Clients() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [f, setF] = useState<Record<string, string>>({ type: 'PERSONNE_PHYSIQUE' });
  const clients = useQuery({ queryKey: ['clients', q], queryFn: () => api<Paged<{ id: string; code: string; type: string; name: string; firstName?: string | null; phone?: string | null; city?: string | null; _count: { dossiers: number } }>>(`/clients${qs({ q, pageSize: 50 })}`) });
  const partners = useQuery({ queryKey: ['partners'], queryFn: () => api<Paged<Ref & { conventionRef?: string | null }>>('/partners?pageSize=100') });
  const referrers = useQuery({ queryKey: ['referrers'], queryFn: () => api<Paged<Ref & { remunerationRules?: string | null }>>('/referrers?pageSize=100') });
  const create = useMutation({ mutationFn: () => api('/clients', { method: 'POST', json: { ...f, email: f.email || null } }), onSuccess: () => { setF({ type: 'PERSONNE_PHYSIQUE' }); qc.invalidateQueries({ queryKey: ['clients'] }); toast.success('Client créé'); } });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Clients" className="lg:col-span-2" padded={false} actions={<input className="input w-56" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher un client" />}>
        {clients.isLoading ? <Skeleton rows={5} className="p-5" /> : !clients.data?.items.length ? <Empty>Aucun client.</Empty> : (
          <table className="w-full">
            <thead><tr><th className="th">Code</th><th className="th">Nom</th><th className="th">Type</th><th className="th">Téléphone</th><th className="th">Ville</th><th className="th text-right">Dossiers</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {clients.data.items.map((c) => <tr key={c.id} className="tr-hover"><td className="td font-mono text-xs">{c.code}</td><td className="td font-medium text-slate-900">{c.name} {c.firstName}</td><td className="td text-xs">{c.type.replace('_', ' ')}</td><td className="td text-xs">{c.phone ?? '—'}</td><td className="td text-xs">{c.city ?? '—'}</td><td className="td text-right">{c._count.dossiers}</td></tr>)}
            </tbody>
          </table>
        )}
      </Card>
      <div className="space-y-6">
        <Card title="Nouveau client">
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
            <ErrorBox error={create.error} />
            <select className="input" value={f.type} onChange={set('type')} aria-label="Type"><option value="PERSONNE_PHYSIQUE">Personne physique</option><option value="PERSONNE_MORALE">Personne morale</option><option value="ADMINISTRATION">Administration</option></select>
            <input className="input" placeholder="Nom / raison sociale *" required value={f.name ?? ''} onChange={set('name')} />
            <input className="input" placeholder="Prénom" value={f.firstName ?? ''} onChange={set('firstName')} />
            <input className="input" placeholder="Téléphone" value={f.phone ?? ''} onChange={set('phone')} />
            <input className="input" placeholder="E-mail" type="email" value={f.email ?? ''} onChange={set('email')} />
            <input className="input" placeholder="Ville" value={f.city ?? ''} onChange={set('city')} />
            <button className="btn-primary w-full" disabled={create.isPending}><Plus className="h-4 w-4" /> Créer</button>
          </form>
        </Card>
        <Card title="Partenaires"><ul className="space-y-1 text-sm">{partners.data?.items.map((p) => <li key={p.id}>{p.name} <span className="text-xs text-slate-400">{p.conventionRef}</span></li>)}</ul></Card>
        <Card title="Apporteurs / prescripteurs"><ul className="space-y-1 text-sm">{referrers.data?.items.map((p) => <li key={p.id}>{p.name} <span className="block text-xs text-slate-400">{p.remunerationRules}</span></li>)}</ul></Card>
      </div>
    </div>
  );
}

function Referentials() {
  const qc = useQueryClient();
  const toast = useToast();
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<(Ref & { defaultSlaDays?: number | null; workflowTemplate?: Ref | null; requiredDocumentClassCodes?: string[]; checklistItems: { id: string; label: string; mandatory: boolean }[] })[]>('/service-types') });
  const workflows = useQuery({ queryKey: ['workflow-templates'], queryFn: () => api<(Ref & { steps: { id: string; position: number; name: string; slaHours?: number | null; requiresControl: boolean; requiresValidation: boolean }[] })[]>('/workflow-templates') });
  const classes = useQuery({ queryKey: ['document-classes', 'all'], queryFn: () => api<DocumentClass[]>('/document-classes?includeInactive=true') });
  const costCats = useQuery({ queryKey: ['cost-categories', 'all'], queryFn: () => api<CostCategory[]>('/cost-categories?includeInactive=true') });
  const layers = useQuery({ queryKey: ['map-layers', 'all'], queryFn: () => api<MapLayer[]>('/map-layers?includeInactive=true') });
  const [ly, setLy] = useState<Record<string, string>>({ base: 'true' });
  const createLayer = useMutation({ mutationFn: () => api('/map-layers', { method: 'POST', json: { code: ly.code, name: ly.name, url: ly.url, attribution: ly.attribution || undefined, isBaseLayer: ly.base === 'true', position: layers.data?.length ?? 0 } }), onSuccess: () => { setLy({ base: 'true' }); qc.invalidateQueries({ queryKey: ['map-layers'] }); qc.invalidateQueries({ queryKey: ['map'] }); toast.success('Couche créée'); }, onError: (e) => toast.error(e) });
  const toggleLayer = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => api(`/map-layers/${id}`, { method: 'PATCH', json: { active } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['map-layers'] }); qc.invalidateQueries({ queryKey: ['map'] }); }, onError: (e) => toast.error(e) });
  const [cc, setCc] = useState<Record<string, string>>({ kind: 'AUTRE' });
  const createCostCat = useMutation({ mutationFn: () => api('/cost-categories', { method: 'POST', json: { code: cc.code, name: cc.name, kind: cc.kind } }), onSuccess: () => { setCc({ kind: 'AUTRE' }); qc.invalidateQueries({ queryKey: ['cost-categories'] }); toast.success('Catégorie créée'); }, onError: (e) => toast.error(e) });
  const checklists = useQuery({ queryKey: ['control-checklists'], queryFn: () => api<ControlChecklist[]>('/control-checklists?includeInactive=true') });
  const [cls, setCls] = useState<Record<string, string>>({});
  const [ck, setCk] = useState<Record<string, string>>({});
  const createClass = useMutation({ mutationFn: () => api('/document-classes', { method: 'POST', json: { code: cls.code, name: cls.name, description: cls.description || undefined, retentionYears: cls.retentionYears ? Number(cls.retentionYears) : undefined, confidentialByDefault: cls.confidential === 'true' } }), onSuccess: () => { setCls({}); qc.invalidateQueries({ queryKey: ['document-classes'] }); toast.success('Classe créée'); }, onError: (e) => toast.error(e) });
  const createChecklist = useMutation({
    mutationFn: () => api('/control-checklists', { method: 'POST', json: { code: ck.code, name: ck.name, stepCode: ck.stepCode || null, requiresReport: ck.requiresReport === 'true', items: (ck.items ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => { const [label, mandatory, severity] = l.split('|').map((x) => x.trim()); return { position: i + 1, label, mandatory: mandatory !== 'non', severity: (['MINEURE', 'MAJEURE', 'CRITIQUE'].includes(severity) ? severity : 'MAJEURE') as Severity }; }) } }),
    onSuccess: () => { setCk({}); qc.invalidateQueries({ queryKey: ['control-checklists'] }); toast.success('Checklist créée'); },
    onError: (e) => toast.error(e),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Types de prestation" subtitle="Checklist de qualification, workflow et documents exigés pour la clôture" padded={false}>
        {services.data?.map((s) => (
          <div key={s.id} className="border-b border-slate-100 px-5 py-3 text-sm last:border-0">
            <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-900">{s.name}</span><span className="badge border-slate-200 bg-slate-50 text-slate-500">{s.code}</span><span className="text-xs text-slate-500">SLA {s.defaultSlaDays ?? '—'} j · workflow {s.workflowTemplate?.code ?? '—'}</span></div>
            <ul className="mt-1.5 grid gap-0.5 text-xs text-slate-600 sm:grid-cols-2">{s.checklistItems.map((c) => <li key={c.id}>• {c.label}{c.mandatory && <span className="text-red-600"> *</span>}</li>)}</ul>
            {s.requiredDocumentClassCodes?.length ? <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">Clôture : {s.requiredDocumentClassCodes.map((c) => <span key={c} className="badge border-slate-200 bg-slate-50 font-mono text-slate-600">{c}</span>)}</div> : null}
          </div>
        ))}
      </Card>
      <Card title="Classes documentaires" subtitle="Classification GED, conservation et confidentialité par défaut" padded={false}>
        <table className="w-full">
          <thead><tr><th className="th">Code</th><th className="th">Nom</th><th className="th">Conservation</th><th className="th">Confidentiel</th><th className="th text-right">Docs</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {classes.data?.map((c) => <tr key={c.id} className={clsx('tr-hover', !c.active && 'opacity-50')}><td className="td font-mono text-xs">{c.code}</td><td className="td">{c.name}</td><td className="td text-xs">{c.retentionYears ? `${c.retentionYears} ans` : 'Illimitée'}</td><td className="td text-xs">{c.confidentialByDefault ? 'Oui' : '—'}</td><td className="td text-right text-xs">{c._count?.documents ?? 0}</td></tr>)}
          </tbody>
        </table>
        <form className="grid gap-2 border-t border-slate-100 p-4 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); createClass.mutate(); }}>
          <input className="input" placeholder="CODE" required value={cls.code ?? ''} onChange={(e) => setCls({ ...cls, code: e.target.value.toUpperCase() })} />
          <input className="input sm:col-span-2" placeholder="Nom" required value={cls.name ?? ''} onChange={(e) => setCls({ ...cls, name: e.target.value })} />
          <input className="input" type="number" min="1" placeholder="Ans" value={cls.retentionYears ?? ''} onChange={(e) => setCls({ ...cls, retentionYears: e.target.value })} />
          <button className="btn-primary" disabled={createClass.isPending}><Plus className="h-4 w-4" /> Classe</button>
        </form>
      </Card>
      <Card title="Catégories de coûts" subtitle="Axes analytiques du budget et des écritures (CDC §14)" padded={false} className="lg:col-span-2">
        <div className="flex flex-wrap gap-2 p-4">
          {costCats.data?.map((c) => <span key={c.id} className={clsx('badge', c.active ? 'border-slate-200 bg-white text-slate-700' : 'border-slate-200 bg-slate-100 text-slate-400')}><span className="font-mono">{c.code}</span> · {c.name} <span className="text-slate-400">({costKindLabel[c.kind]})</span></span>)}
        </div>
        <form className="grid gap-2 border-t border-slate-100 p-4 md:grid-cols-5" onSubmit={(e) => { e.preventDefault(); createCostCat.mutate(); }}>
          <input className="input" placeholder="CODE" required value={cc.code ?? ''} onChange={(e) => setCc({ ...cc, code: e.target.value.toUpperCase() })} />
          <input className="input md:col-span-2" placeholder="Nom" required value={cc.name ?? ''} onChange={(e) => setCc({ ...cc, name: e.target.value })} />
          <select className="input" value={cc.kind} onChange={(e) => setCc({ ...cc, kind: e.target.value })} aria-label="Nature">{(Object.keys(costKindLabel) as CostKind[]).map((k) => <option key={k} value={k}>{costKindLabel[k]}</option>)}</select>
          <button className="btn-primary" disabled={createCostCat.isPending}><Plus className="h-4 w-4" /> Catégorie</button>
        </form>
      </Card>
      <Card title="Couches cartographiques" subtitle="Fonds de plan (XYZ) et superpositions affichés sur la carte SIG (CDC §16)" padded={false} className="lg:col-span-2">
        <table className="w-full">
          <thead><tr><th className="th">Code</th><th className="th">Nom</th><th className="th">Type</th><th className="th">URL</th><th className="th">Fond</th><th className="th">Active</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {layers.data?.map((l) => <tr key={l.id} className={clsx('tr-hover', !l.active && 'opacity-50')}><td className="td font-mono text-xs">{l.code}</td><td className="td">{l.name}</td><td className="td text-xs">{l.type}</td><td className="td max-w-xs truncate font-mono text-[11px] text-slate-500" title={l.url}>{l.url}</td><td className="td text-xs">{l.isBaseLayer ? 'Fond' : 'Superposition'}</td><td className="td"><Toggle checked={l.active} label={l.name} onChange={(v) => toggleLayer.mutate({ id: l.id, active: v })} /></td></tr>)}
          </tbody>
        </table>
        <form className="grid gap-2 border-t border-slate-100 p-4 md:grid-cols-6" onSubmit={(e) => { e.preventDefault(); createLayer.mutate(); }}>
          <input className="input" placeholder="CODE" required value={ly.code ?? ''} onChange={(e) => setLy({ ...ly, code: e.target.value.toUpperCase() })} />
          <input className="input" placeholder="Nom" required value={ly.name ?? ''} onChange={(e) => setLy({ ...ly, name: e.target.value })} />
          <input className="input md:col-span-2" placeholder="https://…/{z}/{x}/{y}.png" required value={ly.url ?? ''} onChange={(e) => setLy({ ...ly, url: e.target.value })} />
          <input className="input" placeholder="Attribution" value={ly.attribution ?? ''} onChange={(e) => setLy({ ...ly, attribution: e.target.value })} />
          <div className="flex items-center gap-2"><select className="input" value={ly.base} onChange={(e) => setLy({ ...ly, base: e.target.value })} aria-label="Type de couche"><option value="true">Fond</option><option value="false">Superposition</option></select><button className="btn-primary" disabled={createLayer.isPending}><Plus className="h-4 w-4" /></button></div>
        </form>
      </Card>
      <Card title="Checklists de contrôle" subtitle="Critères par étape (code d’étape) et/ou prestation — gravité et caractère obligatoire" padded={false} className="lg:col-span-2">
        <div className="grid gap-0 divide-y divide-slate-100 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {checklists.data?.map((c) => (
            <div key={c.id} className="px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-900">{c.name}</span><span className="badge border-slate-200 bg-slate-50 text-slate-500">{c.code}</span>{c.stepCode && <span className="badge border-brand-200 bg-brand-50 text-brand-800">étape {c.stepCode}</span>}{c.serviceType && <span className="badge border-slate-200 text-slate-600">{c.serviceType.name}</span>}{c.requiresReport && <span className="badge border-violet-200 bg-violet-50 text-violet-800">rapport requis</span>}<span className="text-xs text-slate-400">{c._count?.controls ?? 0} contrôle(s)</span></div>
              <ol className="mt-1.5 space-y-0.5 text-xs text-slate-600">{c.items.map((i) => <li key={i.id}>{i.position}. {i.label}{i.mandatory && <span className="text-red-600"> *</span>} <span className={clsx('badge ml-1', severityClass[i.severity])}>{severityLabel[i.severity]}</span></li>)}</ol>
            </div>
          ))}
        </div>
        <form className="grid gap-2 border-t border-slate-100 p-4 md:grid-cols-6" onSubmit={(e) => { e.preventDefault(); createChecklist.mutate(); }}>
          <input className="input" placeholder="CODE" required value={ck.code ?? ''} onChange={(e) => setCk({ ...ck, code: e.target.value.toUpperCase() })} />
          <input className="input md:col-span-2" placeholder="Nom" required value={ck.name ?? ''} onChange={(e) => setCk({ ...ck, name: e.target.value })} />
          <input className="input" placeholder="Code d’étape (ex. BUREAU)" value={ck.stepCode ?? ''} onChange={(e) => setCk({ ...ck, stepCode: e.target.value.toUpperCase() })} />
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-brand-600" checked={ck.requiresReport === 'true'} onChange={(e) => setCk({ ...ck, requiresReport: String(e.target.checked) })} /> Rapport requis</label>
          <button className="btn-primary" disabled={createChecklist.isPending || !ck.items?.trim()}><Plus className="h-4 w-4" /> Checklist</button>
          <textarea className="input md:col-span-6" rows={3} placeholder={'Un critère par ligne : libellé | oui/non (obligatoire) | MINEURE/MAJEURE/CRITIQUE\nEx. : Superficie conforme au titre | oui | MAJEURE'} value={ck.items ?? ''} onChange={(e) => setCk({ ...ck, items: e.target.value })} />
        </form>
      </Card>
      <Card title="Modèles de workflow" subtitle="Étapes, SLA, contrôle et validation requis" padded={false}>
        {workflows.data?.map((w) => (
          <div key={w.id} className="border-b border-slate-100 px-5 py-3 text-sm last:border-0">
            <div className="flex items-center gap-2"><span className="font-medium text-slate-900">{w.name}</span><span className="badge border-slate-200 bg-slate-50 text-slate-500">{w.code}</span></div>
            <ol className="mt-1.5 space-y-0.5 text-xs text-slate-600">{w.steps.map((s) => <li key={s.id}><span className="font-medium text-slate-800">{s.position}. {s.name}</span> — SLA {s.slaHours ?? '—'} h{s.requiresControl ? ' · contrôle' : ''}{s.requiresValidation ? ' · validation' : ''}</li>)}</ol>
          </div>
        ))}
      </Card>
    </div>
  );
}

function Settings() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<{ key: string; value: unknown; defaultValue: unknown; description: string; updatedAt?: string | null }[]>('/settings') });
  const save = useMutation({ mutationFn: ({ key, value }: { key: string; value: unknown }) => api(`/settings/${key}`, { method: 'PUT', json: { value } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['settings'] }); toast.success('Paramètre enregistré'); }, onError: (e) => toast.error(e) });
  const groups = [['security.', 'Sécurité'], ['monitoring.', 'Seuils de surveillance'], ['escalation.', 'Escalades et relances'], ['workflow.', 'Workflow'], ['documents.', 'GED'], ['quality.', 'Contrôle qualité'], ['closure.', 'Clôture des dossiers'], ['finance.', 'Finances'], ['billing.', 'Facturation'], ['sig.', 'Carte SIG']] as const;
  return (
    <div className="space-y-6">
      {groups.map(([prefix, title]) => (
        <Card key={prefix} title={title} padded={false}>
          <table className="w-full">
            <thead><tr><th className="th">Paramètre</th><th className="th">Description</th><th className="th w-32">Valeur</th><th className="th w-24">Défaut</th><th className="th">Modifié</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {settings.data?.filter((s) => s.key.startsWith(prefix)).map((s) => (
                <tr key={s.key} className="tr-hover">
                  <td className="td font-mono text-xs">{s.key}</td>
                  <td className="td">{s.description}</td>
                  <td className="td">
                    {typeof s.defaultValue === 'boolean' ? (
                      <Toggle checked={s.value === true} label={s.key} onChange={(v) => save.mutate({ key: s.key, value: v })} />
                    ) : typeof s.defaultValue === 'number' ? (
                      <input className="input h-8 w-24" type="number" step="any" defaultValue={String(s.value)} onBlur={(e) => e.target.value !== '' && Number(e.target.value) !== s.value && save.mutate({ key: s.key, value: Number(e.target.value) })} aria-label={s.key} />
                    ) : s.key === 'quality.blocking_severity' ? (
                      <select className="input h-8 w-32" value={String(s.value)} onChange={(e) => save.mutate({ key: s.key, value: e.target.value })} aria-label={s.key}>{['MINEURE', 'MAJEURE', 'CRITIQUE'].map((v) => <option key={v} value={v}>{v}</option>)}</select>
                    ) : (
                      <input className="input h-8 w-24" defaultValue={String(s.value)} onBlur={(e) => e.target.value.trim() && e.target.value !== s.value && save.mutate({ key: s.key, value: e.target.value.trim() })} aria-label={s.key} />
                    )}
                  </td>
                  <td className="td text-xs text-slate-400">{String(s.defaultValue)}</td>
                  <td className="td text-xs text-slate-400">{fmtDateTime(s.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}

function Monitoring() {
  const toast = useToast();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['admin', 'monitoring'], queryFn: () => api<{ lastRun: { startedAt: string; durationMs: number; scanned: number; created: number; raised: number; reminded: number; resolved: number; notified: number } | null; email: { configured: boolean; host: string | null; byStatus: Record<string, number> } }>('/admin/monitoring/status'), refetchInterval: 30_000 });
  const run = useMutation({ mutationFn: () => api<{ scanned: number; created: number; raised: number; reminded: number; resolved: number; notified: number; emails: { sent: number; failed: number } }>('/admin/monitoring/run', { method: 'POST' }), onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['admin', 'monitoring'] }); qc.invalidateQueries({ queryKey: ['supervision'] }); toast.success('Surveillance exécutée', `${r.scanned} affectations · +${r.created} escalades · ${r.raised} remontées · ${r.notified} notifications · ${r.emails.sent} e-mails`); }, onError: (e) => toast.error(e) });
  const last = status.data?.lastRun;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Job de surveillance SLA / escalades" subtitle="Planifié par MONITORING_CRON ; exécutable à la demande" actions={<button type="button" className="btn-primary btn-sm" onClick={() => run.mutate()} disabled={run.isPending}><Play className="h-3.5 w-3.5" /> Exécuter maintenant</button>}>
        {last ? (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {[['Dernière exécution', relativeTime(last.startedAt)], ['Durée', `${last.durationMs} ms`], ['Affectations scannées', last.scanned], ['Escalades créées', last.created], ['Remontées de niveau', last.raised], ['Relances', last.reminded], ['Résolues', last.resolved], ['Notifications émises', last.notified]].map(([k, v]) => <div key={String(k)}><dt className="eyebrow">{k}</dt><dd className="mt-0.5 font-medium">{v}</dd></div>)}
          </dl>
        ) : <Empty>Aucune exécution depuis le démarrage.</Empty>}
      </Card>
      <Card title="File d’envoi des e-mails" subtitle={status.data?.email.configured ? `SMTP configuré (${status.data.email.host})` : 'SMTP non configuré : notifications internes uniquement'}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {['PENDING', 'SENT', 'FAILED', 'SKIPPED'].map((s) => <div key={s}><dt className="eyebrow">{s}</dt><dd className={clsx('mt-0.5 text-xl font-semibold', s === 'FAILED' && (status.data?.email.byStatus[s] ?? 0) > 0 && 'text-red-700')}>{status.data?.email.byStatus[s] ?? 0}</dd></div>)}
        </dl>
        <p className="mt-4 flex items-center gap-2 text-xs text-slate-500"><Mail className="h-3.5 w-3.5" /> En développement, les e-mails sont capturés par Mailpit : <a className="link" href="http://localhost:8026" target="_blank" rel="noreferrer">http://localhost:8026</a></p>
      </Card>
    </div>
  );
}

function Subscription() {
  const info = useQuery({ queryKey: ['tenant'], queryFn: () => api<TenantSummary & { usage: TenantUsage }>('/auth/tenant') });
  if (info.isLoading) return <Skeleton rows={4} />;
  if (info.error || !info.data) return <ErrorBox error={info.error} />;
  const t = info.data;
  const due = t.plan === 'ESSAI' ? t.trialEndsAt : t.paidUntil;
  const left = t.plan === 'ESSAI' ? t.trialDaysLeft : t.subscriptionDaysLeft;
  const readOnly = t.access === 'TRIAL_EXPIRED' || t.access === 'SUBSCRIPTION_EXPIRED';
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <Card title="Votre formule" subtitle={`${t.name} · code ${t.slug}`}>
        <div className="flex items-baseline justify-between gap-4">
          <div className="text-2xl font-semibold tracking-tight">{t.planLabel}</div>
          <span className={clsx('badge', readOnly ? 'border-red-200 bg-red-50 text-red-700' : 'border-brand-200 bg-brand-50 text-brand-700')}><span className="badge-dot" />{readOnly ? 'Consultation seule' : 'Actif'}</span>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
          <div><dt className="eyebrow">{t.plan === 'ESSAI' ? 'Fin de l’essai' : 'Abonnement réglé jusqu’au'}</dt><dd className="mt-0.5 font-medium">{due ? new Date(due).toLocaleDateString('fr-FR', { dateStyle: 'long' }) : 'Sans échéance'}</dd></div>
          <div><dt className="eyebrow">Jours restants</dt><dd className={clsx('mt-0.5 font-medium', left !== null && left <= 7 && 'text-red-700')}>{left ?? '—'}</dd></div>
        </dl>
        <p className="mt-5 text-sm text-slate-600">Pour changer de formule, prolonger l’abonnement ou augmenter vos quotas, contactez l’équipe SIGTAF en indiquant votre code cabinet <span className="font-mono">{t.slug}</span>.</p>
      </Card>
      <Card title="Consommation" subtitle="Quotas de la formule">
        <div className="space-y-5">
          <Meter label="Utilisateurs actifs" used={t.usage.users.used} limit={t.usage.users.limit} unit="" />
          <Meter label="Stockage documentaire" used={t.usage.storage.usedMb} limit={t.usage.storage.limitMb} unit=" Mo" />
          <div className="flex items-center justify-between border-t border-slate-100 pt-4 text-sm"><span className="text-slate-600">Dossiers enregistrés</span><span className="font-semibold">{t.usage.dossiers}</span></div>
        </div>
      </Card>
    </div>
  );
}

function Meter({ label, used, limit, unit }: { label: string; used: number; limit: number | null; unit: string }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-medium">{used.toLocaleString('fr-FR')}{unit} <span className="text-slate-400">/ {limit ? `${limit.toLocaleString('fr-FR')}${unit}` : 'illimité'}</span></span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100" role="meter" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit ?? undefined}>
        <div className={clsx('h-full rounded-full', pct >= 90 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-brand-500')} style={{ width: `${limit ? pct : 4}%` }} />
      </div>
    </div>
  );
}
