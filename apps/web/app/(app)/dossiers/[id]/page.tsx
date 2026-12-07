'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, ClipboardList, Clock3, Compass, FileText, Link2, Lock, MapPin, PauseCircle, Plus, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AiSummaryCard, AssigneeSuggestionsPanel } from '@/components/ai';
import { AssignmentActions } from '@/components/assignment-actions';
import { DossierDocuments } from '@/components/dossier-documents';
import { DossierFinanceTab } from '@/components/dossier-finance';
import { DossierLandTab } from '@/components/dossier-land';
import { DossierBoundary } from '@/components/dossier-boundary';
import { DossierParties } from '@/components/dossier-parties';
import { DossierMilestones } from '@/components/dossier-milestones';
import { DossierTransmittals } from '@/components/dossier-transmittals';
import { DossierMail } from '@/components/mail';
import { DossierOriginals } from '@/components/originals';
import { DossierQuality } from '@/components/dossier-quality';
import { DossierStates } from '@/components/dossier-states';
import { useToast } from '@/components/toast';
import { AssignmentStatusBadge, Avatar, Card, DossierStateBadge, DueDate, Empty, ErrorBox, Field, Modal, PageHeader, PriorityBadge, Skeleton, Stepper, Tabs, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { dossierStateInfo, eventTypeLabel, fmtDateTime, fmtMoney, fullName, originLabel, relativeTime, roleLabel, stepStatusLabel } from '@/lib/labels';
import type { AssignmentRole, Dossier360, DossierStateOverview, Paged, Step, TimelineEvent, UserPublic } from '@/lib/types';

function DossierView() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const can = useCan();
  const { tenant } = useMe();
  const hasSig = tenant.modules?.sig !== false;
  const hasBoundary = tenant.modules?.boundary !== false;
  const toast = useToast();
  const tab = sp.get('tab') ?? 'synthese';
  const [modal, setModal] = useState<'qualify' | 'cancel' | 'reopen' | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});

  const d = useQuery({ queryKey: ['dossier', id], queryFn: () => api<Dossier360>(`/dossiers/${id}`) });
  const st = useQuery({ queryKey: ['dossier', id, 'state'], queryFn: () => api<DossierStateOverview>(`/dossiers/${id}/state`) });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: can('workflow.assign') || can('dossier.qualify') });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['dossier', id] }); qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); };
  const act = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: string }) => api(path, { method, json: body }),
    onSuccess: () => { setModal(null); setForm({}); refresh(); toast.success('Enregistré'); },
    onError: (e) => toast.error(e),
  });
  // Réouverture : un dossier archivé donne une nouvelle instance liée (EF-WF-05), vers laquelle on bascule.
  const reopen = useMutation({
    mutationFn: (reason: string) => api<Dossier360>(`/dossiers/${id}/reopen`, { method: 'POST', json: { reason } }),
    onSuccess: (r) => {
      setModal(null);
      setForm({});
      refresh();
      if (r.id !== id) {
        toast.success(`Nouvelle instance ${r.reference} créée`);
        router.push(`/dossiers/${r.id}`);
      } else toast.success('Dossier réouvert');
    },
    onError: (e) => toast.error(e),
  });

  if (d.isLoading) return <Skeleton rows={6} />;
  if (d.error || !d.data) return <ErrorBox error={d.error ?? { message: 'Dossier introuvable' }} />;
  const x = d.data;
  const open = x.status === 'EN_QUALIFICATION' || x.status === 'EN_COURS';
  const held = x.state === 'SUSPENDU' || !!x.resumeState;
  const overview = st.data;
  const userOptions = users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>);
  const activeStep = x.steps.find((s) => s.status === 'ACTIVE');

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Dossiers', href: '/dossiers' }, { label: x.reference }]}
        title={<span className="flex flex-wrap items-center gap-3">{x.title}<DossierStateBadge state={x.state} resumeState={x.resumeState} /><PriorityBadge priority={x.priority} urgent={x.urgent} /></span>}
        subtitle={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-mono font-semibold text-brand-700">{x.reference}</span><span>{x.serviceType.name}</span><span>·</span><span>{x.client.name}{x.client.firstName ? ` ${x.client.firstName}` : ''}</span><span>·</span><span>{x.branch.name}</span><span>·</span><span>Propriétaire : {fullName(x.owner)}</span></span>}
        actions={<>
          {x.status === 'EN_QUALIFICATION' && ['CREE', 'RECU', 'INCOMPLET', 'EN_AFFECTATION'].includes(x.state) && can('dossier.qualify') && <button type="button" className="btn-primary" onClick={() => setModal('qualify')}><Check className="h-4 w-4" /> Affecter (qualification)</button>}
          {overview && overview.actions.length > 0 && <Link className="btn-secondary" href={`/dossiers/${id}${qs({ tab: 'etats' })}`}>Changer l’état…</Link>}
          {overview?.canCancel && <button type="button" className="btn-danger" onClick={() => setModal('cancel')}>Annuler le dossier</button>}
          {overview?.canReopen && <button type="button" className="btn-secondary" onClick={() => setModal('reopen')}>{overview.reopenCreatesInstance ? 'Réouvrir (nouvelle instance)' : 'Réouvrir'}</button>}
        </>}
      />

      {held && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900">
          <PauseCircle className="h-4 w-4" />
          <strong>{dossierStateInfo[x.state].code} {dossierStateInfo[x.state].label}</strong>
          {x.stateReasonCode && <span>· {x.stateReasonCode}</span>}
          {x.stateReason && <span className="italic">« {x.stateReason} »</span>}
          {x.state === 'SUSPENDU' && <span className="text-orange-800">— circuit figé jusqu’à la reprise.</span>}
          {x.resumeState && <span className="ml-auto text-xs">Reprise : {dossierStateInfo[x.resumeState].code} {dossierStateInfo[x.resumeState].label}</span>}
        </div>
      )}
      {x.reopenedFrom && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <Link2 className="h-4 w-4" /> Nouvelle instance ouverte à la réouverture du dossier archivé <Link className="font-mono font-semibold underline" href={`/dossiers/${x.reopenedFrom.id}`}>{x.reopenedFrom.reference}</Link>
        </div>
      )}
      <Card className="mb-6">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
          <Stepper steps={x.steps} />
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 border-slate-100 text-sm lg:border-l lg:pl-6">
            <div><div className="eyebrow">Échéance dossier</div><DueDate value={x.dueAt} done={!open} /></div>
            <div><div className="eyebrow">Étape active</div><div className="text-slate-800">{activeStep ? `${activeStep.position}. ${activeStep.name}` : '—'}</div>{activeStep && <div className="text-xs text-slate-500">{fullName(activeStep.responsible)}</div>}</div>
            <div><div className="eyebrow">Dernière activité</div><div className="text-slate-800">{relativeTime(x.lastActivityAt)}</div></div>
            <div><div className="eyebrow">Créé</div><div className="text-slate-800">{fmtDateTime(x.createdAt)}</div><div className="text-xs text-slate-500">{fullName(x.createdBy)}</div></div>
          </div>
        </div>
      </Card>

      <Tabs current={tab} hrefFor={(k) => `/dossiers/${id}${qs({ tab: k })}`} tabs={[{ key: 'synthese', label: 'Synthèse' }, { key: 'workflow', label: 'Workflow & responsabilités', count: x.steps.reduce((n, s) => n + s.assignments.filter((a) => a.active).length, 0) }, { key: 'documents', label: 'Documents' }, { key: 'qualite', label: 'Qualité' }, { key: 'finance', label: 'Finances' }, ...(hasSig ? [{ key: 'foncier', label: 'Foncier & carte' }] : []), ...(can('party.read') ? [{ key: 'parties', label: 'Parties' }] : []), ...(hasBoundary ? [{ key: 'bornage', label: 'Bornage' }] : []), { key: 'jalons', label: 'Jalons externes' }, { key: 'bordereaux', label: 'Bordereaux' }, ...(can('original.read') ? [{ key: 'originaux', label: 'Originaux' }] : []), ...(can('mail.read') ? [{ key: 'courrier', label: 'Courrier' }] : []), { key: 'etats', label: 'États', count: overview?.history.length }, { key: 'timeline', label: 'Chronologie' }]} />

      {tab === 'synthese' && can('ai.use') && <div className="mb-6"><AiSummaryCard dossierId={id} /></div>}
      {tab === 'synthese' && <Synthese x={x} canEdit={open && can('dossier.update')} onChecklist={(itemId, checked) => act.mutate({ path: `/dossiers/${id}/checklist/${itemId}`, method: 'PATCH', body: { checked } })} onAdd={(label) => act.mutate({ path: `/dossiers/${id}/checklist`, body: { label, mandatory: true } })} />}
      {tab === 'workflow' && <Workflow x={x} canAssign={x.status === 'EN_COURS' && can('workflow.assign')} userOptions={userOptions} onDone={refresh} onAssign={(stepId, body) => act.mutate({ path: `/dossiers/${id}/steps/${stepId}/assignments`, body })} onResponsible={(stepId, userId) => act.mutate({ path: `/steps/${stepId}/responsible`, method: 'PUT', body: { userId } })} />}
      {tab === 'documents' && <DossierDocuments dossierId={id} steps={x.steps} open={open} />}
      {tab === 'qualite' && <DossierQuality dossier={x} />}
      {tab === 'finance' && <DossierFinanceTab dossier={x} />}
      {tab === 'foncier' && hasSig && <DossierLandTab dossier={x} />}
      {tab === 'parties' && can('party.read') && <DossierParties dossier={x} />}
      {tab === 'bornage' && hasBoundary && <DossierBoundary dossier={x} />}
      {tab === 'jalons' && <DossierMilestones dossier={x} />}
      {tab === 'bordereaux' && <DossierTransmittals dossier={x} />}
      {tab === 'originaux' && can('original.read') && <DossierOriginals dossierId={x.id} />}
      {tab === 'courrier' && can('mail.read') && <DossierMail dossierId={x.id} />}
      {tab === 'etats' && <DossierStates dossierId={id} overview={overview} />}
      {tab === 'timeline' && <Timeline id={id} />}

      <Modal title="Valider la qualification" description={`Le dossier passe en production : l’étape 1 « ${x.steps[0]?.name} » est activée avec un responsable et une échéance calculée sur son SLA.`} open={modal === 'qualify'} onClose={() => setModal(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setModal(null)}>Fermer</button><button type="button" className="btn-primary" disabled={act.isPending} onClick={() => act.mutate({ path: `/dossiers/${id}/qualify`, body: { firstStepResponsibleId: form.resp || undefined, executantId: form.exec || undefined, comment: form.comment || undefined } })}>Confirmer la qualification</button></>}>
        <div className="space-y-4">
          <Field label="Responsable de l’étape 1" hint="Par défaut : le propriétaire du dossier."><select className="input" value={form.resp ?? ''} onChange={(e) => setForm({ ...form, resp: e.target.value })}><option value="">{fullName(x.owner)}</option>{userOptions}</select></Field>
          <Field label="Exécutant à affecter immédiatement"><select className="input" value={form.exec ?? ''} onChange={(e) => setForm({ ...form, exec: e.target.value })}><option value="">— plus tard —</option>{userOptions}</select></Field>
          <Field label="Commentaire"><input className="input" value={form.comment ?? ''} onChange={(e) => setForm({ ...form, comment: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal title={modal === 'cancel' ? 'Annuler le dossier' : 'Réouvrir le dossier'} description={modal === 'cancel' ? (overview?.cancelVia && overview.cancelVia.length > 1 ? 'Le dossier est d’abord suspendu puis annulé. Le motif est obligatoire et conservé dans le journal d’audit.' : 'Le motif est obligatoire et conservé dans le journal d’audit.') : overview?.reopenCreatesInstance ? 'Le dossier archivé reste inchangé : une nouvelle instance liée est créée avec une nouvelle référence.' : 'Le traitement reprend dans ce dossier. Le motif est obligatoire et conservé dans le journal d’audit.'} open={modal === 'cancel' || modal === 'reopen'} onClose={() => setModal(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setModal(null)}>Fermer</button><button type="button" className={modal === 'cancel' ? 'btn-danger' : 'btn-primary'} disabled={!form.reason?.trim() || act.isPending || reopen.isPending} onClick={() => (modal === 'reopen' ? reopen.mutate(form.reason!) : act.mutate({ path: `/dossiers/${id}/cancel`, body: { reason: form.reason } }))}>Confirmer</button></>}>
        <Field label="Motif" required><textarea className="input" rows={3} value={form.reason ?? ''} onChange={(e) => setForm({ ...form, reason: e.target.value })} autoFocus /></Field>
      </Modal>
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="eyebrow">{label}</dt><dd className="mt-0.5 text-sm text-slate-800">{children ?? '—'}</dd></div>;
}

function Synthese({ x, canEdit, onChecklist, onAdd }: { x: Dossier360; canEdit: boolean; onChecklist: (id: string, checked: boolean) => void; onAdd: (label: string) => void }) {
  const [label, setLabel] = useState('');
  const o = x.origin;
  const mandatoryMissing = x.checklist.filter((c) => c.mandatory && !c.checked).length;
  const done = x.checklist.filter((c) => c.checked).length;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card title={<span className="flex items-center gap-2"><FileText className="h-4 w-4 text-slate-400" /> Dossier</span>}>
          <dl className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            <Info label="Client">{x.client.name}{x.client.firstName ? ` ${x.client.firstName}` : ''} <span className="text-xs text-slate-400">({x.client.code})</span></Info>
            <Info label="Prestation">{x.serviceType.name}</Info>
            <Info label="Agence / unité">{x.branch.name} · {x.orgUnit.name}</Info>
            <Info label="Propriétaire"><UserChip user={x.owner} /></Info>
            <Info label="Qualifié">{x.qualifiedAt ? <>{fmtDateTime(x.qualifiedAt)}<div className="text-xs text-slate-500">{fullName(x.qualifiedBy)}</div></> : 'Non'}</Info>
            <Info label="Clôture">{x.closedAt ? fmtDateTime(x.closedAt) : x.cancelledAt ? <>Annulé le {fmtDateTime(x.cancelledAt)}<div className="text-xs text-slate-500">{x.cancelReason}</div></> : '—'}</Info>
            {x.reopenCount > 0 && <Info label="Réouvertures">{x.reopenCount}</Info>}
            {x.description && <div className="sm:col-span-2 md:col-span-3"><Info label="Description">{x.description}</Info></div>}
          </dl>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Users className="h-4 w-4 text-slate-400" /> Origine — {originLabel[o.code]}</span>}>
          <dl className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            <Info label="Date">{fmtDateTime(o.occurredAt)}</Info>
            {o.channel && <Info label="Canal">{o.channel}</Info>}
            {o.campaign && <Info label="Campagne">{o.campaign}</Info>}
            {o.originBranch && <Info label="Agence d’origine">{o.originBranch.name}</Info>}
            {o.originOrgUnit && <Info label="Service d’origine">{o.originOrgUnit.name}</Info>}
            {o.initiator && <Info label="Initiateur">{fullName(o.initiator)}</Info>}
            {o.recommendedByName && <Info label="Recommandé par">{o.recommendedByName}{o.relationship ? ` (${o.relationship})` : ''}</Info>}
            {o.partner && <Info label="Partenaire">{o.partner.name}{o.partnerReference ? ` — ${o.partnerReference}` : ''}</Info>}
            {o.referrer && <Info label="Apporteur">{o.referrer.name}{o.referrerReference ? ` — ${o.referrerReference}` : ''}</Info>}
            {o.notes && <Info label="Notes">{o.notes}</Info>}
          </dl>
        </Card>
        <Card title={<span className="flex items-center gap-2"><MapPin className="h-4 w-4 text-slate-400" /> Localisation et estimation</span>}>
          <dl className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            <Info label="Référence foncière">{x.landReference}</Info>
            <Info label="Localisation">{[x.locality, x.district, x.department, x.region].filter(Boolean).join(', ') || '—'}</Info>
            <Info label="Coordonnées">{x.latitude && x.longitude ? `${x.latitude}, ${x.longitude}` : '—'}</Info>
            <Info label="Superficie">{x.areaSqm ? `${Number(x.areaSqm).toLocaleString('fr-FR')} m²` : '—'}</Info>
            <Info label="Coût estimé">{fmtMoney(x.estimatedCost)}</Info>
            <Info label="Prix proposé">{fmtMoney(x.quotedPrice)}</Info>
            <Info label="Délai estimé">{x.estimatedDelayDays ? `${x.estimatedDelayDays} jours` : '—'}</Info>
          </dl>
        </Card>
      </div>
      <Card title={<span className="flex items-center gap-2"><ClipboardList className="h-4 w-4 text-slate-400" /> Checklist de qualification</span>} subtitle={`${done}/${x.checklist.length} éléments cochés`} actions={mandatoryMissing > 0 ? <span className="badge border-amber-200 bg-amber-50 text-amber-800">{mandatoryMissing} obligatoire(s) manquant(s)</span> : <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800">Complète</span>}>
        <ul className="space-y-2.5">
          {x.checklist.map((c) => (
            <li key={c.id} className="flex items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={c.checked} disabled={!canEdit} onChange={(e) => onChecklist(c.id, e.target.checked)} id={`ck-${c.id}`} />
              <label htmlFor={`ck-${c.id}`} className={clsx('flex-1', c.checked && 'text-slate-400 line-through')}>
                {c.label} {c.mandatory && <span className="text-red-600" title="Obligatoire">*</span>}
                {c.checkedAt && <span className="block text-[11px] text-slate-400 no-underline">✔ {fmtDateTime(c.checkedAt)} · {fullName(c.checkedBy)}</span>}
              </label>
            </li>
          ))}
          {x.checklist.length === 0 && <Empty>Aucune pièce requise.</Empty>}
        </ul>
        {canEdit && (
          <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim()) { onAdd(label.trim()); setLabel(''); } }}>
            <input className="input" placeholder="Ajouter une pièce obligatoire…" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="btn-secondary btn-icon" aria-label="Ajouter"><Plus className="h-4 w-4" /></button>
          </form>
        )}
      </Card>
    </div>
  );
}

const FIELD_RECON_POINTS = [
  'Existence réelle du lot ou de la parcelle',
  'Localisation exacte du bien',
  'Limites apparentes de la propriété',
  'Existence, état et position des bornes existantes',
  'Constructions présentes sur le terrain',
  'Éventuelles occupations ou emprises',
  'Concordance entre les documents fournis et la réalité du terrain',
];

const FIELD_SURVEY_POINTS = [
  'Recherche, identification et levé des bornes existantes',
  'Contrôle de la géométrie, des dimensions et de la superficie',
  'Détermination des coordonnées des points',
  'Détection des écarts entre documents et situation physique',
  'En cas d’absence de certaines bornes : analyse et documentation obligatoires avant poursuite',
];

const FIELD_CDL_POINTS = [
  'Mesures du terrain, des limites et des dimensions de la parcelle',
  'Mesures des constructions existantes',
  'Mesures des différentes parties de la maison',
  'Mesures des pièces et compartiments décrivant le bâtiment',
  'Relevé des accès et autres éléments physiques utiles à la localisation',
  'En cas d’absence de certaines bornes : analyse et documentation obligatoires avant poursuite',
];

function Workflow({ x, canAssign, userOptions, onDone, onAssign, onResponsible }: { x: Dossier360; canAssign: boolean; userOptions?: React.ReactNode; onDone: () => void; onAssign: (stepId: string, body: unknown) => void; onResponsible: (stepId: string, userId: string) => void }) {
  const [assign, setAssign] = useState<{ step: Step } | null>(null);
  const [f, setF] = useState<Record<string, string>>({ role: 'EXECUTANT' });
  const decisionsByStep = new Map<string, Dossier360['decisions']>();
  for (const dcs of x.decisions) decisionsByStep.set(dcs.stepId, [...(decisionsByStep.get(dcs.stepId) ?? []), dcs]);
  const fieldSteps = x.steps.filter((s) => s.code === 'RECONNAISSANCE' || s.code === 'LEVE');
  const hasFieldGate = fieldSteps.length > 0;
  const fieldReady = hasFieldGate && fieldSteps.every((s) => s.status === 'TERMINEE');
  const isCertLocalisation = x.serviceType.code === 'CERT_LOCALISATION';
  return (
    <div className="space-y-4">
      {hasFieldGate && (
        <div className={clsx('rounded-xl border px-4 py-3.5 text-sm', fieldReady ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950' : 'border-amber-200 bg-amber-50/70 text-amber-950')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-semibold">
              {fieldReady ? <ShieldCheck className="h-4 w-4 text-emerald-700" /> : <Lock className="h-4 w-4 text-amber-700" />}
              {fieldReady ? 'Préalables terrain validés — montage technique autorisé' : 'Verrou terrain actif avant montage du dossier technique'}
            </span>
            <span className="text-xs font-medium opacity-80">Documents → Reconnaissance → Levé → Traitement → Plan → Montage</span>
          </div>
          {!fieldReady && (
            <p className="mt-1.5 text-xs leading-relaxed opacity-90">
              Le montage technique ne peut pas démarrer uniquement à partir des documents administratifs. La reconnaissance du site et le levé topographique doivent être contrôlés au préalable ; en cas d’absence de certaines bornes, leur situation doit être analysée et documentée avant poursuite.
            </p>
          )}
        </div>
      )}
      {x.steps.map((s) => {
        const guidance =
          s.status === 'ACTIVE' && s.code === 'RECONNAISSANCE'
            ? { title: 'Points de reconnaissance du site à vérifier sur le terrain', items: FIELD_RECON_POINTS }
            : s.status === 'ACTIVE' && s.code === 'LEVE'
              ? {
                  title: isCertLocalisation
                    ? 'Cas particulier — Mesures terrain pour le certificat de localisation'
                    : 'Levé des bornes et des limites — vérifications obligatoires',
                  items: isCertLocalisation ? FIELD_CDL_POINTS : FIELD_SURVEY_POINTS,
                }
              : null;
        return (
        <Card key={s.id} padded={false} className={clsx(s.status === 'ACTIVE' && 'border-brand-300 ring-1 ring-brand-200')}
          title={<span className="flex flex-wrap items-center gap-2">
            <span className={clsx('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', s.status === 'TERMINEE' ? 'bg-brand-600 text-white' : s.status === 'ACTIVE' ? 'bg-brand-100 text-brand-800 ring-2 ring-brand-500' : 'bg-slate-100 text-slate-500')}>{s.status === 'TERMINEE' ? <Check className="h-3.5 w-3.5" /> : s.position}</span>
            <span className="text-base">{s.name}</span>
            <span className="badge border-slate-200 bg-slate-50 text-slate-600">{stepStatusLabel[s.status]}</span>
            {s.requiresControl && <span className="badge border-violet-200 bg-violet-50 text-violet-800"><ShieldCheck className="h-3 w-3" /> Contrôle requis</span>}
            {s.requiresValidation && <span className="badge border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800"><ShieldCheck className="h-3 w-3" /> Validation requise</span>}
          </span>}
          actions={<span className="text-xs text-slate-500">{s.status === 'ACTIVE' && <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" /> Échéance <DueDate value={s.dueAt} compact /></span>}{s.status === 'TERMINEE' && <>Terminée le {fmtDateTime(s.completedAt)}</>}</span>}>
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3 text-sm">
            <span className="text-slate-500">Responsable d’étape</span>
            <UserChip user={s.responsible} />
            {canAssign && s.status === 'ACTIVE' && <select className="input h-8 w-auto text-xs" value="" onChange={(e) => e.target.value && onResponsible(s.id, e.target.value)} aria-label="Changer le responsable"><option value="">Changer…</option>{userOptions}</select>}
            {canAssign && s.status === 'ACTIVE' && <button type="button" className="btn-primary btn-sm ml-auto" onClick={() => { setAssign({ step: s }); setF({ role: 'EXECUTANT' }); }}><Plus className="h-3.5 w-3.5" /> Affecter</button>}
          </div>
          {guidance && (
            <div className="border-b border-slate-100 bg-brand-50/40 px-5 py-3 text-xs text-slate-700">
              <div className="flex items-center gap-1.5 font-semibold text-brand-900">
                <Compass className="h-3.5 w-3.5 text-brand-600" aria-hidden />
                {guidance.title}
              </div>
              <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
                {guidance.items.map((pt) => (
                  <li key={pt} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {s.assignments.length === 0 ? <Empty icon={Users}>{s.status === 'ACTIVE' ? 'Aucune affectation — l’étape n’a pas encore d’exécutant.' : 'Aucune affectation.'}</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead><tr><th className="th">Acteur</th><th className="th">Rôle</th><th className="th">Statut</th><th className="th">Reçu</th><th className="th">Début</th><th className="th">Soumis</th><th className="th">Échéance</th><th className="th text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {s.assignments.map((a) => (
                    <tr key={a.id} className={clsx('tr-hover', !a.active && 'opacity-60')}>
                      <td className="td"><UserChip user={a.user} meta={<>par {fullName(a.assignedBy)} · {relativeTime(a.createdAt)}{!a.active && <span className="ml-1 text-slate-400">· close{a.replacesId ? '' : ''}</span>}</>} />{a.instructions && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">« {a.instructions} »</div>}</td>
                      <td className="td text-xs">{roleLabel[a.role]}</td>
                      <td className="td"><AssignmentStatusBadge status={a.status} />{a.statusReason && <div className="mt-1 max-w-[220px] text-xs text-slate-500 italic">{a.statusReason}</div>}{a.correctionCycles > 0 && <div className="mt-1 text-xs text-orange-700">{a.correctionCycles} correction(s)</div>}</td>
                      <td className="td text-xs">{fmtDateTime(a.receivedAt)}</td>
                      <td className="td text-xs">{fmtDateTime(a.startedAt)}</td>
                      <td className="td text-xs">{fmtDateTime(a.submittedAt)}</td>
                      <td className="td"><DueDate value={a.dueAt} done={a.status === 'TERMINE'} compact /></td>
                      <td className="td"><AssignmentActions a={a} dossierId={x.id} onDone={onDone} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {decisionsByStep.get(s.id)?.length ? (
            <ul className="space-y-1.5 border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-xs">
              {decisionsByStep.get(s.id)!.map((dc) => (
                <li key={dc.id} className="flex flex-wrap items-center gap-2">
                  <span className={clsx('badge', dc.result === 'CONFORME' || dc.result === 'VALIDE' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800')}>{dc.type === 'CONTROLE' ? 'Contrôle' : 'Validation'} · {dc.result}</span>
                  <span className="text-slate-500">cycle {dc.cycle} · {fullName(dc.actor)} · {fmtDateTime(dc.decidedAt)}</span>
                  {dc.comment && <span className="text-slate-700 italic">« {dc.comment} »</span>}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
        );
      })}
      <Modal title={assign ? `Affecter — étape ${assign.step.position} · ${assign.step.name}` : ''} description="Séparation des fonctions : l’exécutant ne peut pas être contrôleur ou valideur de la même étape." open={!!assign} onClose={() => setAssign(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setAssign(null)}>Fermer</button><button type="button" className="btn-primary" disabled={!f.userId} onClick={() => { if (assign) { onAssign(assign.step.id, { userId: f.userId, role: f.role, instructions: f.instructions || undefined, dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : undefined, suggestion: f.pickedUser && f.pickedUser === f.userId ? { rank: Number(f.pickedRank), score: Number(f.pickedScore) } : undefined }); setAssign(null); } }}>Affecter</button></>}>
        <div className="space-y-4">
          {assign && <AssigneeSuggestionsPanel dossierId={x.id} stepId={assign.step.id} role={f.role as AssignmentRole} selected={f.userId} onPick={(s) => setF({ ...f, userId: s.user.id, pickedUser: s.user.id, pickedRank: String(s.rank), pickedScore: String(s.score) })} />}
          <Field label="Collaborateur" required><select className="input" value={f.userId ?? ''} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">Sélectionner…</option>{userOptions}</select></Field>
          <Field label="Rôle"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, userId: '', pickedUser: '' })}>{(Object.keys(roleLabel) as (keyof typeof roleLabel)[]).map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</select></Field>
          <Field label="Consignes"><textarea className="input" rows={2} value={f.instructions ?? ''} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></Field>
          <Field label="Échéance spécifique" hint="Par défaut : échéance de l’étape."><input className="input" type="datetime-local" value={f.dueAt ?? ''} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function Timeline({ id }: { id: string }) {
  const t = useQuery({ queryKey: ['dossier', id, 'timeline'], queryFn: () => api<TimelineEvent[]>(`/dossiers/${id}/timeline`) });
  if (t.isLoading) return <Skeleton rows={5} />;
  return (
    <Card title="Chronologie" subtitle={`${t.data?.length ?? 0} événement(s) horodatés serveur, chaînés par empreinte SHA-256`}>
      <ol className="relative ml-4 border-l-2 border-slate-100">
        {t.data?.map((e) => (
          <li key={e.id} className="relative mb-6 pl-6 last:mb-0">
            <span className="absolute -left-[9px] top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-white bg-brand-500 ring-1 ring-brand-200" />
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-slate-900">{eventTypeLabel[e.eventType] ?? e.eventType}</span>
              <span className="text-xs text-slate-500">{fmtDateTime(e.occurredAt)}</span>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500">{e.actor && 'firstName' in e.actor ? <><Avatar user={e.actor} size="sm" /> {fullName(e.actor)}</> : 'Système'}</span>
              <span className="ml-auto font-mono text-[10px] text-slate-300" title={e.hash}>#{e.seq} · {e.hash.slice(0, 10)}</span>
            </div>
            <StateDiff old={e.oldState} next={e.newState} />
            {e.reason && <div className="mt-1 text-xs text-slate-600 italic">Motif : {e.reason}</div>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function StateDiff({ old, next }: { old?: Record<string, unknown> | null; next?: Record<string, unknown> | null }) {
  if (!next && !old) return null;
  const keys = [...new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])].filter((k) => !['seed'].includes(k));
  const fmt = (v: unknown) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
      {keys.slice(0, 8).map((k) => (
        <span key={k}><span className="text-slate-400">{k} </span>{old && k in old && old[k] !== next?.[k] ? <><s className="text-red-500">{fmt(old[k])}</s> → </> : null}<span className={old && k in old ? 'font-medium text-emerald-700' : 'text-slate-700'}>{fmt(next?.[k])}</span></span>
      ))}
    </div>
  );
}

export default function DossierPage() {
  return <Suspense><DossierView /></Suspense>;
}
