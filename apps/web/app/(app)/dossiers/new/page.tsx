'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, PageHeader } from '@/components/ui';
import { api, ApiError, qs } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { originLabel, priorityLabel } from '@/lib/labels';
import type { OriginCode, Paged, Priority, Ref, UserPublic } from '@/lib/types';
import { ADMIN_LABELS } from '@/lib/country';

interface OrgUnit extends Ref { type: string; branchId?: string | null }

export default function NewDossierPage() {
  const router = useRouter();
  const toast = useToast();
  const { user } = useMe();
  const [f, setF] = useState<Record<string, string>>({ priority: 'NORMALE', originCode: 'CLIENT', branchId: user.branchId ?? '', orgUnitId: user.orgUnitId ?? '' });
  const [urgent, setUrgent] = useState(false);
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const clients = useQuery({ queryKey: ['clients', f.clientQ], queryFn: () => api<Paged<{ id: string; code: string; name: string; firstName?: string | null }>>(`/clients${qs({ q: f.clientQ, pageSize: 20, active: 'true' })}`) });
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<(Ref & { defaultSlaDays?: number | null; active?: boolean })[]>('/service-types') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const units = useQuery({ queryKey: ['org-units'], queryFn: () => api<OrgUnit[]>('/org-units') });
  const partners = useQuery({ queryKey: ['partners'], queryFn: () => api<Paged<Ref>>('/partners?pageSize=100&active=true'), enabled: f.originCode === 'PARTENAIRE' });
  const referrers = useQuery({ queryKey: ['referrers'], queryFn: () => api<Paged<Ref>>('/referrers?pageSize=100&active=true'), enabled: f.originCode === 'APPORTEUR' });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });

  const create = useMutation({
    mutationFn: (body: unknown) => api<{ id: string; reference: string }>('/dossiers', { method: 'POST', json: body }),
    onSuccess: (d) => { toast.success(`Dossier ${d.reference} créé`); router.push(`/dossiers/${d.id}`); },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const code = f.originCode as OriginCode;
    const origin: Record<string, unknown> = { code, notes: f.originNotes || undefined };
    if (code === 'SIEGE' || code === 'INTERNE') { origin.originOrgUnitId = f.originOrgUnitId; origin.initiatorUserId = f.initiatorUserId || undefined; if (code === 'SIEGE') origin.channel = f.channel; }
    if (code === 'SUCCURSALE') { origin.originBranchId = f.originBranchId; origin.initiatorUserId = f.initiatorUserId || undefined; }
    if (code === 'CLIENT') { origin.channel = f.channel; origin.campaign = f.campaign || undefined; }
    if (code === 'RECOMMANDATION') { origin.recommendedByName = f.recommendedByName; origin.relationship = f.relationship || undefined; }
    if (code === 'PARTENAIRE') { origin.partnerId = f.partnerId; origin.partnerReference = f.partnerReference || undefined; }
    if (code === 'APPORTEUR') { origin.referrerId = f.referrerId; origin.referrerReference = f.referrerReference || undefined; }
    const num = (v?: string) => (v ? Number(v) : undefined);
    create.mutate({
      title: f.title, description: f.description || undefined, clientId: f.clientId, serviceTypeId: f.serviceTypeId, branchId: f.branchId, orgUnitId: f.orgUnitId,
      ownerId: f.ownerId || undefined, priority: f.priority, urgent, origin,
      landReference: f.landReference || undefined, region: f.region || undefined, department: f.department || undefined, district: f.district || undefined, locality: f.locality || undefined,
      latitude: num(f.latitude), longitude: num(f.longitude), areaSqm: num(f.areaSqm),
      estimatedCost: num(f.estimatedCost), estimatedDelayDays: num(f.estimatedDelayDays), quotedPrice: num(f.quotedPrice),
      dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : undefined, ignoreDuplicates,
    });
  }

  const err = create.error as ApiError | null;
  const isDuplicate = err?.status === 409 && err.body?.error === 'POSSIBLE_DUPLICATE';
  const code = f.originCode as OriginCode;
  const userOptions = users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>);

  return (
    <form onSubmit={submit} className="mx-auto max-w-4xl">
      <PageHeader title="Nouveau dossier" subtitle="Création et capture de l’origine (CDC §7.1–7.2). La qualification se fait ensuite sur la fiche du dossier." crumbs={[{ label: 'Dossiers', href: '/dossiers' }, { label: 'Nouveau' }]} />
      <ErrorBox error={create.error} />
      {isDuplicate && (
        <label className="mb-4 flex items-start gap-3 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900">
          <input type="checkbox" className="mt-0.5 accent-orange-600" checked={ignoreDuplicates} onChange={(e) => setIgnoreDuplicates(e.target.checked)} />
          <span>Je confirme qu’il ne s’agit pas d’un doublon des dossiers listés ci-dessus. Cette décision est tracée dans l’événement de création.</span>
        </label>
      )}
      <div className="space-y-5">
        <Card title="Identification" subtitle="Objet, prestation, client et unité responsable">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Titre du dossier" required className="md:col-span-2"><input className="input" required value={f.title ?? ''} onChange={set('title')} placeholder="Ex. : Morcellement parcelle Cocody Angré — M. Kouakou" /></Field>
            <Field label="Type de dossier" required>
              <select className="input" required value={f.serviceTypeId ?? ''} onChange={set('serviceTypeId')}>
                <option value="">Sélectionner…</option>
                {services.data?.filter((s) => s.active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}{s.defaultSlaDays ? ` (SLA ${s.defaultSlaDays} j)` : ''}</option>)}
              </select>
            </Field>
            <Field label="Client" required hint="Tapez pour rechercher ; créez le client dans Administration s’il n’existe pas.">
              <div className="flex gap-2">
                <input className="input" placeholder="Rechercher…" value={f.clientQ ?? ''} onChange={set('clientQ')} aria-label="Rechercher un client" />
                <select className="input" required value={f.clientId ?? ''} onChange={set('clientId')}>
                  <option value="">Sélectionner…</option>
                  {clients.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}{c.firstName ? ` ${c.firstName}` : ''} ({c.code})</option>)}
                </select>
              </div>
            </Field>
            <Field label="Agence de traitement" required>
              <select className="input" required value={f.branchId} onChange={set('branchId')}>
                <option value="">Sélectionner…</option>
                {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Unité / service responsable" required>
              <select className="input" required value={f.orgUnitId} onChange={set('orgUnitId')}>
                <option value="">Sélectionner…</option>
                {units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <Field label="Propriétaire du dossier" hint="Par défaut : vous-même."><select className="input" value={f.ownerId ?? ''} onChange={set('ownerId')}><option value="">Moi-même</option>{userOptions}</select></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Priorité"><select className="input" value={f.priority} onChange={set('priority')}>{(Object.keys(priorityLabel) as Priority[]).map((p) => <option key={p} value={p}>{priorityLabel[p]}</option>)}</select></Field>
              <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Dossier urgent</label>
            </div>
            <Field label="Description" className="md:col-span-2"><textarea className="input" rows={3} value={f.description ?? ''} onChange={set('description')} /></Field>
          </div>
        </Card>

        <Card title="Origine du dossier" subtitle="Obligatoire (RM-001) : permet de mesurer activité et rentabilité par provenance">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Origine" required><select className="input" value={f.originCode} onChange={set('originCode')}>{(Object.keys(originLabel) as OriginCode[]).map((o) => <option key={o} value={o}>{originLabel[o]}</option>)}</select></Field>
            {(code === 'SIEGE' || code === 'INTERNE') && <Field label="Service / direction à l’origine" required><select className="input" required value={f.originOrgUnitId ?? ''} onChange={set('originOrgUnitId')}><option value="">Sélectionner…</option>{units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
            {code === 'SUCCURSALE' && <Field label="Agence d’origine" required><select className="input" required value={f.originBranchId ?? ''} onChange={set('originBranchId')}><option value="">Sélectionner…</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
            {(code === 'SIEGE' || code === 'SUCCURSALE' || code === 'INTERNE') && <Field label="Initiateur"><select className="input" value={f.initiatorUserId ?? ''} onChange={set('initiatorUserId')}><option value="">—</option>{userOptions}</select></Field>}
            {(code === 'SIEGE' || code === 'CLIENT') && <Field label="Canal" required hint="Visite, téléphone, e-mail, site web, courrier…"><input className="input" required value={f.channel ?? ''} onChange={set('channel')} /></Field>}
            {code === 'CLIENT' && <Field label="Campagne / contact"><input className="input" value={f.campaign ?? ''} onChange={set('campaign')} /></Field>}
            {code === 'RECOMMANDATION' && <><Field label="Recommandé par" required><input className="input" required value={f.recommendedByName ?? ''} onChange={set('recommendedByName')} /></Field><Field label="Relation"><input className="input" value={f.relationship ?? ''} onChange={set('relationship')} /></Field></>}
            {code === 'PARTENAIRE' && <><Field label="Partenaire" required><select className="input" required value={f.partnerId ?? ''} onChange={set('partnerId')}><option value="">Sélectionner…</option>{partners.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Convention / référence"><input className="input" value={f.partnerReference ?? ''} onChange={set('partnerReference')} /></Field></>}
            {code === 'APPORTEUR' && <><Field label="Apporteur" required><select className="input" required value={f.referrerId ?? ''} onChange={set('referrerId')}><option value="">Sélectionner…</option>{referrers.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Référence apporteur"><input className="input" value={f.referrerReference ?? ''} onChange={set('referrerReference')} /></Field></>}
            <Field label="Notes sur l’origine" className="md:col-span-2"><input className="input" value={f.originNotes ?? ''} onChange={set('originNotes')} /></Field>
          </div>
        </Card>

        <Card title="Localisation et objet foncier" subtitle="Préparation de la composante SIG (lot L6)">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Référence foncière (TF, ACD, certificat foncier, lot…)"><input className="input" value={f.landReference ?? ''} onChange={set('landReference')} /></Field>
            <Field label={ADMIN_LABELS.region}><input className="input" value={f.region ?? ''} onChange={set('region')} /></Field>
            <Field label={ADMIN_LABELS.department}><input className="input" value={f.department ?? ''} onChange={set('department')} /></Field>
            <Field label={ADMIN_LABELS.district}><input className="input" value={f.district ?? ''} onChange={set('district')} /></Field>
            <Field label={ADMIN_LABELS.locality}><input className="input" value={f.locality ?? ''} onChange={set('locality')} /></Field>
            <Field label="Superficie (m²)"><input className="input" type="number" min="0" step="0.01" value={f.areaSqm ?? ''} onChange={set('areaSqm')} /></Field>
            <Field label="Latitude"><input className="input" type="number" step="any" value={f.latitude ?? ''} onChange={set('latitude')} /></Field>
            <Field label="Longitude"><input className="input" type="number" step="any" value={f.longitude ?? ''} onChange={set('longitude')} /></Field>
          </div>
        </Card>

        <Card title="Estimation initiale" subtitle="Coûts, délais et prix — affinés lors de la qualification">
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Coût estimé (FCFA)"><input className="input" type="number" min="0" value={f.estimatedCost ?? ''} onChange={set('estimatedCost')} /></Field>
            <Field label="Délai estimé (jours)"><input className="input" type="number" min="1" value={f.estimatedDelayDays ?? ''} onChange={set('estimatedDelayDays')} /></Field>
            <Field label="Prix proposé (FCFA)"><input className="input" type="number" min="0" value={f.quotedPrice ?? ''} onChange={set('quotedPrice')} /></Field>
            <Field label="Échéance" hint="Par défaut : SLA de la prestation."><input className="input" type="date" value={f.dueAt ?? ''} onChange={set('dueAt')} /></Field>
          </div>
        </Card>

        <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-slate-200 bg-slate-100/90 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
          <button type="button" className="btn-secondary" onClick={() => router.back()}>Annuler</button>
          <button className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Création…' : 'Créer le dossier'}</button>
        </div>
      </div>
    </form>
  );
}
