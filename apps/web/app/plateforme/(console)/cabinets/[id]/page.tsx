'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Ban, CheckCircle2, Database, FolderOpen, HardDrive, KeyRound, RefreshCw, RotateCcw, Save, Users, XCircle } from 'lucide-react';
import { useParams } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { TempPassword } from '@/components/temp-password';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, Kpi, Modal, PageHeader, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { accessLabel, fmtDate, PLAN_OPTIONS, platformEventLabel, SECTOR_OPTIONS, tenantStatusClass, tenantStatusLabel, toDateInput, type PlatformEvent, type TenantDetail } from '@/lib/platform';
import type { BusinessSector, Plan } from '@/lib/types';

type Decision = 'reject' | 'suspend' | 'archive' | 'reset-admin-access' | null;
const DECISIONS: Record<Exclude<Decision, null>, { title: string; label: string; description: string }> = {
  reject: { title: 'Refuser l’inscription', label: 'Refuser', description: 'Le cabinet sera informé par e-mail du motif.' },
  suspend: { title: 'Suspendre le cabinet', label: 'Suspendre', description: 'Plus aucun collaborateur ne pourra se connecter. Les données sont conservées.' },
  archive: { title: 'Résilier le cabinet', label: 'Résilier', description: 'Accès fermé définitivement. La base est conservée pour la restitution des données.' },
  'reset-admin-access': { title: 'Débloquer le gérant', label: 'Générer un mot de passe provisoire', description: 'À utiliser quand le gérant a perdu son mot de passe. Ses sessions sont fermées ; il devra changer le mot de passe provisoire à la connexion. Vérifiez son identité avant de le lui transmettre.' },
};

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const toast = useToast();
  const tenant = useQuery({ queryKey: ['platform', 'tenant', id], queryFn: () => api<TenantDetail>(`/platform/tenants/${id}`) });
  const events = useQuery({ queryKey: ['platform', 'events', id], queryFn: () => api<{ items: PlatformEvent[] }>(`/platform/events?tenantId=${id}&pageSize=50`) });
  const [decision, setDecision] = useState<Decision>(null);
  const [reason, setReason] = useState('');
  const [approvePlan, setApprovePlan] = useState<Plan | ''>('');
  const [temp, setTemp] = useState<{ value: string; forWho: string } | null>(null);

  const refresh = (data?: TenantDetail) => {
    if (data) qc.setQueryData(['platform', 'tenant', id], data);
    qc.invalidateQueries({ queryKey: ['platform'] });
  };
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<TenantDetail & { temporaryPassword?: string; email?: string; name?: string }>(`/platform/tenants/${id}/${path}`, { method: 'POST', json: body ?? {} }),
    onSuccess: (data, v) => {
      if (v.path === 'reset-admin-access') {
        setTemp({ value: data.temporaryPassword ?? '', forWho: `${data.name} (${data.email})` });
        setDecision(null);
        setReason('');
        qc.invalidateQueries({ queryKey: ['platform'] });
        return;
      }
      refresh(data);
      setDecision(null);
      setReason('');
      toast.success(
        { approve: 'Cabinet activé : base créée et compte gérant prêt', reject: 'Inscription refusée', suspend: 'Cabinet suspendu', reactivate: 'Cabinet réactivé', archive: 'Cabinet résilié', provision: 'Base resynchronisée' }[v.path] ?? 'Action effectuée',
      );
    },
    onError: (e) => {
      refresh();
      toast.error(e);
    },
  });

  if (tenant.isLoading) return <Skeleton rows={8} />;
  if (tenant.error || !tenant.data) return <ErrorBox error={tenant.error} />;
  const t = tenant.data;
  const usage = t.usage && !('error' in t.usage) ? t.usage : null;
  const requested = t.signup?.requestedPlan;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Organisations', href: '/plateforme' }, { label: t.name }]}
        title={<span className="flex flex-wrap items-center gap-3">{t.name}<span className={clsx('badge', tenantStatusClass[t.status])}><span className="badge-dot" />{tenantStatusLabel[t.status]}</span><span className="badge badge-slate">{t.sectorLabel ?? t.sector}</span></span>}
        subtitle={<><span className="font-mono">{t.slug}</span> · {t.city ?? '—'} · inscrit le {fmtDate(t.createdAt)}</>}
        actions={
          <div className="flex flex-wrap gap-2">
            {t.status === 'ACTIVE' && <button type="button" className="btn-secondary" onClick={() => action.mutate({ path: 'provision' })} disabled={action.isPending}><RefreshCw className="h-4 w-4" /> Resynchroniser la base</button>}
            {t.status === 'ACTIVE' && <button type="button" className="btn-secondary" onClick={() => setDecision('reset-admin-access')}><KeyRound className="h-4 w-4" /> Débloquer le gérant</button>}
            {t.status === 'ACTIVE' && <button type="button" className="btn-danger" onClick={() => setDecision('suspend')}><Ban className="h-4 w-4" /> Suspendre</button>}
            {t.status === 'SUSPENDED' && <button type="button" className="btn-primary" onClick={() => action.mutate({ path: 'reactivate' })} disabled={action.isPending}><RotateCcw className="h-4 w-4" /> Réactiver</button>}
            {(t.status === 'ACTIVE' || t.status === 'SUSPENDED') && <button type="button" className="btn-ghost text-red-700" onClick={() => setDecision('archive')}>Résilier</button>}
          </div>
        }
      />

      {temp && <div className="mb-6"><TempPassword value={temp.value} forWho={temp.forWho} onClose={() => setTemp(null)} /></div>}

      {t.status === 'PENDING' && (
        <section className="card mb-6 border-amber-200 bg-amber-50/60 p-5">
          <h2 className="font-semibold text-amber-900">Inscription à valider</h2>
          <p className="mt-1 text-sm text-amber-900/80">
            {t.sector === 'FONCIER' && t.orderNumber ? (
              <>Vérifiez le n° d’inscription <strong className="font-mono">{t.orderNumber}</strong> au tableau de l’Ordre des Géomètres-Experts avant de valider. </>
            ) : (
              <>Vérifiez l’identité de l’organisation (<strong>{t.sectorLabel ?? t.sector}</strong>{t.orderNumber ? <> · réf. <strong className="font-mono">{t.orderNumber}</strong></> : null}) avant de valider. </>
            )}
            La validation crée la base dédiée, initialise le catalogue du secteur et ouvre le compte administrateur ({t.adminEmail}).
          </p>
          {t.provisioningError && <p className="mt-3 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-red-700">Dernière tentative en échec : {t.provisioningError}</p>}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <Field label={`Formule${requested ? ` (demandée : ${PLAN_OPTIONS.find((p) => p.code === requested)?.label})` : ''}`}>
              <select className="input w-56" value={approvePlan || requested || t.plan} onChange={(e) => setApprovePlan(e.target.value as Plan)}>
                {PLAN_OPTIONS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
              </select>
            </Field>
            <button type="button" className="btn-primary" disabled={action.isPending} onClick={() => action.mutate({ path: 'approve', body: { plan: approvePlan || requested || t.plan } })}>
              {action.isPending && action.variables?.path === 'approve' ? <><RefreshCw className="h-4 w-4 animate-spin" /> Création de la base…</> : <><CheckCircle2 className="h-4 w-4" /> Valider et créer l’espace</>}
            </button>
            <button type="button" className="btn-danger" onClick={() => setDecision('reject')} disabled={action.isPending}><XCircle className="h-4 w-4" /> Refuser</button>
          </div>
        </section>
      )}

      {t.status === 'SUSPENDED' && t.suspendReason && <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Suspendu le {fmtDate(t.suspendedAt)} — motif : {t.suspendReason}</p>}
      {t.status === 'REJECTED' && <p className="mb-6 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">Inscription refusée — motif : {t.rejectedReason}</p>}
      {t.status === 'ACTIVE' && t.access !== 'OK' && <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{accessLabel[t.access]} : prolongez l’échéance dans la section « Formule et quotas ».</p>}

      {usage && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi icon={Users} tone="brand" value={`${usage.activeUsers}${t.maxUsers ? ` / ${t.maxUsers}` : ''}`} label="Utilisateurs actifs" hint={`${usage.users} comptes au total`} />
          <Kpi icon={FolderOpen} tone="sky" value={usage.dossiers} label="Dossiers" hint={`${usage.openDossiers} en cours`} />
          <Kpi icon={HardDrive} tone="violet" value={`${usage.storageMb.toLocaleString('fr-FR')} Mo`} label="Stockage GED" hint={t.storageQuotaMb ? `sur ${t.storageQuotaMb.toLocaleString('fr-FR')} Mo · ${usage.documentVersions} versions` : `${usage.documentVersions} versions`} />
          <Kpi icon={Database} tone="slate" value={usage.lastActivityAt ? fmtDate(usage.lastActivityAt) : '—'} label="Dernière activité" hint={<span className="font-mono">{t.dbName}</span>} />
        </div>
      )}
      {t.usage && 'error' in t.usage && <ErrorBox error={{ message: `Base du cabinet injoignable : ${t.usage.error}` }} />}

      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <div className="space-y-6">
          <PlanForm tenant={t} onSaved={refresh} />
          <IdentityForm tenant={t} onSaved={refresh} />
        </div>
        <Card title="Historique" subtitle="Journal plateforme de ce cabinet" padded={false}>
          {events.isLoading ? <div className="p-4"><Skeleton rows={4} /></div> : (
            <ol className="divide-y divide-slate-100">
              {events.data?.items.map((e) => (
                <li key={e.id} className="px-5 py-3 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium">{platformEventLabel[e.eventType] ?? e.eventType}</span>
                    <time className="shrink-0 text-xs text-slate-500" dateTime={e.occurredAt}>{new Date(e.occurredAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</time>
                  </div>
                  <div className="text-xs text-slate-500">{e.actor ? `${e.actor.firstName} ${e.actor.lastName}` : 'Système / demandeur'}{e.reason ? ` — ${e.reason}` : ''}</div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <Modal
        open={decision !== null}
        onClose={() => setDecision(null)}
        title={decision ? DECISIONS[decision].title : ''}
        description={decision ? DECISIONS[decision].description : undefined}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setDecision(null)}>Annuler</button>
            <button type="button" className={decision === 'reset-admin-access' ? 'btn-primary' : 'btn-danger'} disabled={reason.trim().length < 3 || action.isPending} onClick={() => decision && action.mutate({ path: decision, body: { reason } })}>{decision ? DECISIONS[decision].label : ''}</button>
          </>
        }
      >
        <Field label="Motif" required hint="Conservé au journal de la plateforme.">
          <textarea className="input min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
      </Modal>
    </>
  );
}

function PlanForm({ tenant: t, onSaved }: { tenant: TenantDetail; onSaved: (d: TenantDetail) => void }) {
  const toast = useToast();
  const [plan, setPlan] = useState<Plan>(t.plan);
  const [maxUsers, setMaxUsers] = useState('');
  const [storage, setStorage] = useState('');
  const [trialEndsAt, setTrialEndsAt] = useState('');
  const [paidUntil, setPaidUntil] = useState('');
  const [notes, setNotes] = useState('');
  useEffect(() => {
    setPlan(t.plan);
    setMaxUsers(t.maxUsers?.toString() ?? '');
    setStorage(t.storageQuotaMb?.toString() ?? '');
    setTrialEndsAt(toDateInput(t.trialEndsAt));
    setPaidUntil(toDateInput(t.paidUntil));
    setNotes(t.notes ?? '');
  }, [t]);
  const save = useMutation({
    mutationFn: (body: unknown) => api<TenantDetail>(`/platform/tenants/${t.id}`, { method: 'PATCH', json: body }),
    onSuccess: (d) => { onSaved(d); toast.success('Formule et quotas enregistrés'); },
    onError: (e) => toast.error(e),
  });
  const planChanged = plan !== t.plan;

  function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { notes: notes || null };
    if (planChanged) body.plan = plan;
    // Au changement de formule, les quotas par défaut de la nouvelle formule s'appliquent.
    if (!planChanged) {
      body.maxUsers = maxUsers ? Number(maxUsers) : null;
      body.storageQuotaMb = storage ? Number(storage) : null;
    }
    body.trialEndsAt = trialEndsAt ? new Date(`${trialEndsAt}T23:59:59Z`).toISOString() : null;
    body.paidUntil = paidUntil ? new Date(`${paidUntil}T23:59:59Z`).toISOString() : null;
    save.mutate(body);
  }

  return (
    <Card title="Formule et quotas" subtitle="Échéances, limites d’utilisateurs et de stockage (vide = illimité)">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Formule">
          <select className="input" value={plan} onChange={(e) => setPlan(e.target.value as Plan)}>
            {PLAN_OPTIONS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
          </select>
        </Field>
        <div className="hidden sm:block" />
        <Field label="Utilisateurs actifs max." hint={planChanged ? 'Quota par défaut de la nouvelle formule' : undefined}>
          <input className="input" type="number" min={1} value={maxUsers} onChange={(e) => setMaxUsers(e.target.value)} disabled={planChanged} placeholder="Illimité" />
        </Field>
        <Field label="Stockage max. (Mo)" hint={planChanged ? 'Quota par défaut de la nouvelle formule' : undefined}>
          <input className="input" type="number" min={1} value={storage} onChange={(e) => setStorage(e.target.value)} disabled={planChanged} placeholder="Illimité" />
        </Field>
        <Field label="Fin de l’essai">
          <input className="input" type="date" value={trialEndsAt} onChange={(e) => setTrialEndsAt(e.target.value)} />
        </Field>
        <Field label="Abonnement réglé jusqu’au" hint="Lecture seule 7 jours après cette date">
          <input className="input" type="date" value={paidUntil} onChange={(e) => setPaidUntil(e.target.value)} />
        </Field>
        <Field label="Notes internes" className="sm:col-span-2">
          <textarea className="input min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn-primary" disabled={save.isPending}><Save className="h-4 w-4" /> Enregistrer</button>
        </div>
      </form>
    </Card>
  );
}

function IdentityForm({ tenant: t, onSaved }: { tenant: TenantDetail; onSaved: (d: TenantDetail) => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: '', legalName: '', sector: 'FONCIER' as BusinessSector, orderNumber: '', taxNumber: '', tradeRegister: '', city: '', address: '', phone: '', contactEmail: '' });
  useEffect(() => {
    setForm({ name: t.name, legalName: t.legalName ?? '', sector: t.sector ?? 'FONCIER', orderNumber: t.orderNumber ?? '', taxNumber: t.taxNumber ?? '', tradeRegister: t.tradeRegister ?? '', city: t.city ?? '', address: t.address ?? '', phone: t.phone ?? '', contactEmail: t.contactEmail });
  }, [t]);
  const save = useMutation({
    mutationFn: () => api<TenantDetail>(`/platform/tenants/${t.id}`, { method: 'PATCH', json: { ...form, legalName: form.legalName || null, orderNumber: form.orderNumber || null, taxNumber: form.taxNumber || null, tradeRegister: form.tradeRegister || null, city: form.city || null, address: form.address || null, phone: form.phone || null } }),
    onSuccess: (d) => { onSaved(d); toast.success('Fiche enregistrée'); },
    onError: (e) => toast.error(e),
  });
  const field = (key: Exclude<keyof typeof form, 'sector'>, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label}><input className="input" value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} {...props} /></Field>
  );
  return (
    <Card title="Fiche de l’organisation" subtitle={`Administrateur : ${t.adminName ?? '—'} (${t.adminEmail ?? '—'})`}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {field('name', 'Nom', { required: true })}
        {field('legalName', 'Raison sociale')}
        <Field label="Secteur d’activité">
          <select className="input" value={form.sector} onChange={(e) => setForm((f) => ({ ...f, sector: e.target.value as BusinessSector }))}>
            {SECTOR_OPTIONS.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
          </select>
        </Field>
        {field('orderNumber', 'N° Ordre / Agrément')}
        {field('taxNumber', 'N° compte contribuable (NCC)')}
        {field('tradeRegister', 'RCCM')}
        {field('city', 'Ville')}
        {field('phone', 'Téléphone')}
        {field('address', 'Adresse')}
        {field('contactEmail', 'E-mail de contact', { type: 'email', required: true })}
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn-secondary" disabled={save.isPending}><Save className="h-4 w-4" /> Mettre à jour la fiche</button>
        </div>
      </form>
    </Card>
  );
}
