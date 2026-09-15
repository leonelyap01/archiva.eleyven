'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AssignmentActions } from '@/components/assignment-actions';
import { AssignmentStatusBadge, Card, DossierStatusBadge, DueDate, Empty, ErrorBox, Field, Modal, PageHeader, PriorityBadge } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { eventTypeLabel, fmtDateTime, fmtMoney, fullName, originLabel, relativeTime, roleLabel, stepStatusLabel } from '@/lib/labels';
import type { Dossier360, Paged, Step, TimelineEvent, UserPublic } from '@/lib/types';

const TABS = [['synthese', 'Synthèse'], ['workflow', 'Workflow & responsabilités'], ['timeline', 'Chronologie']] as const;

function DossierView() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const can = useCan();
  const tab = sp.get('tab') ?? 'synthese';
  const [modal, setModal] = useState<'qualify' | 'cancel' | 'reopen' | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});

  const d = useQuery({ queryKey: ['dossier', id], queryFn: () => api<Dossier360>(`/dossiers/${id}`) });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: can('workflow.assign') || can('dossier.qualify') });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['dossier', id] }); qc.invalidateQueries({ queryKey: ['me'] }); };
  const act = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: string }) => api(path, { method, json: body }),
    onSuccess: () => { setModal(null); setForm({}); refresh(); },
  });

  if (d.isLoading) return <Empty>Chargement du dossier…</Empty>;
  if (d.error || !d.data) return <ErrorBox error={d.error ?? { message: 'Dossier introuvable' }} />;
  const x = d.data;
  const open = x.status === 'EN_QUALIFICATION' || x.status === 'EN_COURS';
  const userOptions = users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>);

  return (
    <>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-2"><span className="font-mono text-base text-brand-700">{x.reference}</span>{x.title}<DossierStatusBadge status={x.status} /><PriorityBadge priority={x.priority} urgent={x.urgent} /></span>}
        subtitle={<>{x.serviceType.name} · {x.client.name}{x.client.firstName ? ` ${x.client.firstName}` : ''} · {x.branch.name} · Propriétaire : {fullName(x.owner)} · Créé le {fmtDateTime(x.createdAt)} par {fullName(x.createdBy)}</>}
        actions={<>
          {x.status === 'EN_QUALIFICATION' && can('dossier.qualify') && <button type="button" className="btn-primary" onClick={() => setModal('qualify')}>Valider la qualification</button>}
          {open && can('dossier.cancel') && <button type="button" className="btn-danger" onClick={() => setModal('cancel')}>Annuler le dossier</button>}
          {!open && can('dossier.reopen') && <button type="button" className="btn-secondary" onClick={() => setModal('reopen')}>Réouvrir</button>}
        </>}
      />
      <ErrorBox error={act.error} />
      <nav className="mb-4 flex gap-1 border-b border-slate-200">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/dossiers/${id}${qs({ tab: k })}`} className={clsx('-mb-px border-b-2 px-3 py-2 text-sm', tab === k ? 'border-brand-700 font-medium text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-800')}>{label}</Link>
        ))}
      </nav>

      {tab === 'synthese' && <Synthese x={x} canEdit={open && can('dossier.update')} onChecklist={(itemId, checked) => act.mutate({ path: `/dossiers/${id}/checklist/${itemId}`, method: 'PATCH', body: { checked } })} onAdd={(label) => act.mutate({ path: `/dossiers/${id}/checklist`, body: { label, mandatory: true } })} />}
      {tab === 'workflow' && <Workflow x={x} canAssign={x.status === 'EN_COURS' && can('workflow.assign')} userOptions={userOptions} onDone={refresh} onAssign={(stepId, body) => act.mutate({ path: `/dossiers/${id}/steps/${stepId}/assignments`, body })} onResponsible={(stepId, userId) => act.mutate({ path: `/steps/${stepId}/responsible`, method: 'PUT', body: { userId } })} />}
      {tab === 'timeline' && <Timeline id={id} />}

      <Modal title="Valider la qualification" open={modal === 'qualify'} onClose={() => setModal(null)}>
        <div className="space-y-3 text-sm">
          <p className="text-slate-600">Le dossier passe en production : l’étape 1 « {x.steps[0]?.name} » est activée avec un responsable et une échéance calculée sur son SLA.</p>
          <Field label="Responsable de l’étape 1" hint="Par défaut : le propriétaire du dossier."><select className="input" value={form.resp ?? ''} onChange={(e) => setForm({ ...form, resp: e.target.value })}><option value="">{fullName(x.owner)}</option>{userOptions}</select></Field>
          <Field label="Exécutant à affecter immédiatement"><select className="input" value={form.exec ?? ''} onChange={(e) => setForm({ ...form, exec: e.target.value })}><option value="">— plus tard —</option>{userOptions}</select></Field>
          <Field label="Commentaire"><input className="input" value={form.comment ?? ''} onChange={(e) => setForm({ ...form, comment: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setModal(null)}>Fermer</button><button type="button" className="btn-primary" disabled={act.isPending} onClick={() => act.mutate({ path: `/dossiers/${id}/qualify`, body: { firstStepResponsibleId: form.resp || undefined, executantId: form.exec || undefined, comment: form.comment || undefined } })}>Confirmer</button></div>
        </div>
      </Modal>
      <Modal title={modal === 'cancel' ? 'Annuler le dossier' : 'Réouvrir le dossier'} open={modal === 'cancel' || modal === 'reopen'} onClose={() => setModal(null)}>
        <div className="space-y-3">
          <Field label="Motif obligatoire"><textarea className="input" rows={3} value={form.reason ?? ''} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setModal(null)}>Fermer</button><button type="button" className={modal === 'cancel' ? 'btn-danger' : 'btn-primary'} disabled={!form.reason?.trim() || act.isPending} onClick={() => act.mutate({ path: `/dossiers/${id}/${modal}`, body: { reason: form.reason } })}>Confirmer</button></div>
        </div>
      </Modal>
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs uppercase tracking-wide text-slate-400">{label}</dt><dd className="text-sm text-slate-800">{children ?? '—'}</dd></div>;
}

function Synthese({ x, canEdit, onChecklist, onAdd }: { x: Dossier360; canEdit: boolean; onChecklist: (id: string, checked: boolean) => void; onAdd: (label: string) => void }) {
  const [label, setLabel] = useState('');
  const o = x.origin;
  const mandatoryMissing = x.checklist.filter((c) => c.mandatory && !c.checked).length;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Dossier" className="lg:col-span-2">
        <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          <Info label="Client">{x.client.name}{x.client.firstName ? ` ${x.client.firstName}` : ''} <span className="text-xs text-slate-400">({x.client.code})</span></Info>
          <Info label="Prestation">{x.serviceType.name}</Info>
          <Info label="Succursale / unité">{x.branch.name} · {x.orgUnit.name}</Info>
          <Info label="Propriétaire">{fullName(x.owner)}</Info>
          <Info label="Échéance"><DueDate value={x.dueAt} done={!['EN_QUALIFICATION', 'EN_COURS'].includes(x.status)} /></Info>
          <Info label="Dernière activité">{relativeTime(x.lastActivityAt)}</Info>
          <Info label="Qualifié">{x.qualifiedAt ? `${fmtDateTime(x.qualifiedAt)} par ${fullName(x.qualifiedBy)}` : 'Non'}</Info>
          <Info label="Clôturé">{x.closedAt ? fmtDateTime(x.closedAt) : x.cancelledAt ? `Annulé le ${fmtDateTime(x.cancelledAt)} — ${x.cancelReason}` : '—'}</Info>
          <Info label="Réouvertures">{x.reopenCount}</Info>
          {x.description && <div className="sm:col-span-2 md:col-span-3"><Info label="Description">{x.description}</Info></div>}
        </dl>
        <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Origine — {originLabel[o.code]}</h3>
        <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          <Info label="Date">{fmtDateTime(o.occurredAt)}</Info>
          {o.channel && <Info label="Canal">{o.channel}</Info>}
          {o.campaign && <Info label="Campagne">{o.campaign}</Info>}
          {o.originBranch && <Info label="Succursale d’origine">{o.originBranch.name}</Info>}
          {o.originOrgUnit && <Info label="Service d’origine">{o.originOrgUnit.name}</Info>}
          {o.initiator && <Info label="Initiateur">{fullName(o.initiator)}</Info>}
          {o.recommendedByName && <Info label="Recommandé par">{o.recommendedByName}{o.relationship ? ` (${o.relationship})` : ''}</Info>}
          {o.partner && <Info label="Partenaire">{o.partner.name}{o.partnerReference ? ` — ${o.partnerReference}` : ''}</Info>}
          {o.referrer && <Info label="Apporteur">{o.referrer.name}{o.referrerReference ? ` — ${o.referrerReference}` : ''}</Info>}
          {o.notes && <Info label="Notes">{o.notes}</Info>}
        </dl>
        <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Localisation & estimation</h3>
        <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          <Info label="Référence foncière">{x.landReference}</Info>
          <Info label="Localisation">{[x.locality, x.district, x.department, x.region].filter(Boolean).join(', ') || '—'}</Info>
          <Info label="Coordonnées">{x.latitude && x.longitude ? `${x.latitude}, ${x.longitude}` : '—'}</Info>
          <Info label="Superficie">{x.areaSqm ? `${Number(x.areaSqm).toLocaleString('fr-FR')} m²` : '—'}</Info>
          <Info label="Coût estimé">{fmtMoney(x.estimatedCost)}</Info>
          <Info label="Prix proposé">{fmtMoney(x.quotedPrice)}</Info>
          <Info label="Délai estimé">{x.estimatedDelayDays ? `${x.estimatedDelayDays} jours` : '—'}</Info>
        </dl>
      </Card>
      <Card title={<>Checklist de qualification {mandatoryMissing > 0 && <span className="badge ml-2 bg-amber-100 text-amber-800">{mandatoryMissing} obligatoire(s) manquante(s)</span>}</>}>
        <ul className="space-y-2">
          {x.checklist.map((c) => (
            <li key={c.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={c.checked} disabled={!canEdit} onChange={(e) => onChecklist(c.id, e.target.checked)} id={`ck-${c.id}`} />
              <label htmlFor={`ck-${c.id}`} className={clsx(c.checked && 'text-slate-500 line-through')}>
                {c.label} {c.mandatory && <span className="text-red-600" title="Obligatoire">*</span>}
                {c.checkedAt && <span className="block text-xs text-slate-400 no-underline">✔ {fmtDateTime(c.checkedAt)} · {fullName(c.checkedBy)}</span>}
              </label>
            </li>
          ))}
          {x.checklist.length === 0 && <Empty>Aucune pièce requise.</Empty>}
        </ul>
        {canEdit && (
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim()) { onAdd(label.trim()); setLabel(''); } }}>
            <input className="input" placeholder="Ajouter une pièce obligatoire…" value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="btn-secondary">Ajouter</button>
          </form>
        )}
      </Card>
    </div>
  );
}

function Workflow({ x, canAssign, userOptions, onDone, onAssign, onResponsible }: { x: Dossier360; canAssign: boolean; userOptions?: React.ReactNode; onDone: () => void; onAssign: (stepId: string, body: unknown) => void; onResponsible: (stepId: string, userId: string) => void }) {
  const [assign, setAssign] = useState<{ step: Step } | null>(null);
  const [f, setF] = useState<Record<string, string>>({ role: 'EXECUTANT' });
  const decisionsByStep = new Map<string, Dossier360['decisions']>();
  for (const dcs of x.decisions) decisionsByStep.set(dcs.stepId, [...(decisionsByStep.get(dcs.stepId) ?? []), dcs]);
  return (
    <div className="space-y-3">
      {x.steps.map((s) => (
        <Card key={s.id} className={clsx(s.status === 'ACTIVE' && 'border-brand-600 ring-1 ring-brand-200')}
          title={<span className="flex flex-wrap items-center gap-2"><span className={clsx('flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold', s.status === 'TERMINEE' ? 'bg-emerald-600 text-white' : s.status === 'ACTIVE' ? 'bg-brand-700 text-white' : 'bg-slate-200 text-slate-600')}>{s.position}</span>{s.name}<span className="badge bg-slate-100">{stepStatusLabel[s.status]}</span>{s.requiresControl && <span className="badge bg-violet-100 text-violet-800">Contrôle requis</span>}{s.requiresValidation && <span className="badge bg-fuchsia-100 text-fuchsia-800">Validation requise</span>}</span>}
          actions={<span className="text-xs text-slate-500">{s.status === 'ACTIVE' && <>Échéance : <DueDate value={s.dueAt} /></>}{s.status === 'TERMINEE' && <>Terminée le {fmtDateTime(s.completedAt)}</>}</span>}>
          <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
            <span className="text-slate-500">Responsable d’étape :</span>
            <strong>{fullName(s.responsible)}</strong>
            {canAssign && s.status === 'ACTIVE' && <select className="input w-auto py-1 text-xs" value="" onChange={(e) => e.target.value && onResponsible(s.id, e.target.value)}><option value="">Changer…</option>{userOptions}</select>}
            {canAssign && s.status === 'ACTIVE' && <button type="button" className="btn-primary btn-sm ml-auto" onClick={() => { setAssign({ step: s }); setF({ role: 'EXECUTANT' }); }}>+ Affecter</button>}
          </div>
          {s.assignments.length === 0 ? <Empty>Aucune affectation{s.status === 'ACTIVE' ? ' — l’étape n’a pas d’exécutant (RM-003).' : '.'}</Empty> : (
            <table className="w-full">
              <thead><tr><th className="th">Acteur</th><th className="th">Rôle</th><th className="th">Statut</th><th className="th">Reçu</th><th className="th">Début</th><th className="th">Soumis</th><th className="th">Échéance</th><th className="th">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {s.assignments.map((a) => (
                  <tr key={a.id}>
                    <td className="td">{fullName(a.user)}<div className="text-xs text-slate-400">par {fullName(a.assignedBy)} · {relativeTime(a.createdAt)}</div>{a.instructions && <div className="text-xs text-slate-600">« {a.instructions} »</div>}</td>
                    <td className="td text-xs">{roleLabel[a.role]}</td>
                    <td className="td"><AssignmentStatusBadge status={a.status} />{a.statusReason && <div className="text-xs italic text-slate-500">{a.statusReason}</div>}{a.correctionCycles > 0 && <div className="text-xs text-orange-700">{a.correctionCycles} correction(s)</div>}</td>
                    <td className="td text-xs">{fmtDateTime(a.receivedAt)}</td>
                    <td className="td text-xs">{fmtDateTime(a.startedAt)}</td>
                    <td className="td text-xs">{fmtDateTime(a.submittedAt)}</td>
                    <td className="td text-xs"><DueDate value={a.dueAt} done={a.status === 'TERMINE'} /></td>
                    <td className="td"><AssignmentActions a={a} dossierId={x.id} onDone={onDone} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {decisionsByStep.get(s.id)?.length ? (
            <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs">
              {decisionsByStep.get(s.id)!.map((dc) => <li key={dc.id}><span className="font-medium">{dc.type === 'CONTROLE' ? 'Contrôle' : 'Validation'} — {dc.result}</span> (cycle {dc.cycle}) par {fullName(dc.actor)} le {fmtDateTime(dc.decidedAt)}{dc.comment && <> : <em>{dc.comment}</em></>}</li>)}
            </ul>
          ) : null}
        </Card>
      ))}
      <Modal title={assign ? `Affecter — étape ${assign.step.position} · ${assign.step.name}` : ''} open={!!assign} onClose={() => setAssign(null)}>
        <div className="space-y-3">
          <Field label="Collaborateur"><select className="input" value={f.userId ?? ''} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="">—</option>{userOptions}</select></Field>
          <Field label="Rôle" hint="Séparation des fonctions : l’exécutant ne peut pas être contrôleur ou valideur de la même étape."><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{(Object.keys(roleLabel) as (keyof typeof roleLabel)[]).map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</select></Field>
          <Field label="Consignes"><textarea className="input" rows={2} value={f.instructions ?? ''} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></Field>
          <Field label="Échéance spécifique" hint="Par défaut : échéance de l’étape."><input className="input" type="datetime-local" value={f.dueAt ?? ''} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setAssign(null)}>Fermer</button><button type="button" className="btn-primary" disabled={!f.userId} onClick={() => { if (assign) { onAssign(assign.step.id, { userId: f.userId, role: f.role, instructions: f.instructions || undefined, dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : undefined }); setAssign(null); } }}>Affecter</button></div>
        </div>
      </Modal>
    </div>
  );
}

function Timeline({ id }: { id: string }) {
  const t = useQuery({ queryKey: ['dossier', id, 'timeline'], queryFn: () => api<TimelineEvent[]>(`/dossiers/${id}/timeline`) });
  if (t.isLoading) return <Empty>Chargement…</Empty>;
  return (
    <Card title={`Chronologie — ${t.data?.length ?? 0} événement(s) horodatés serveur, chaînés par empreinte`}>
      <ol className="relative ml-3 border-l border-slate-200">
        {t.data?.map((e) => (
          <li key={e.id} className="mb-4 ml-4">
            <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-white bg-brand-600" />
            <div className="flex flex-wrap items-baseline gap-2 text-sm">
              <span className="font-medium">{eventTypeLabel[e.eventType] ?? e.eventType}</span>
              <span className="text-xs text-slate-500">{fmtDateTime(e.occurredAt)} · {e.actor && 'firstName' in e.actor ? fullName(e.actor) : 'Système'}</span>
              <span className="font-mono text-[10px] text-slate-300" title={e.hash}>#{e.seq} · {e.hash.slice(0, 10)}</span>
            </div>
            <StateDiff old={e.oldState} next={e.newState} />
            {e.reason && <div className="text-xs italic text-slate-600">Motif : {e.reason}</div>}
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
    <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
      {keys.slice(0, 8).map((k) => (
        <span key={k}><span className="text-slate-400">{k}:</span> {old && k in old && old[k] !== next?.[k] ? <><s className="text-red-600">{fmt(old[k])}</s> → </> : null}<span className={old && k in old ? 'text-emerald-700' : ''}>{fmt(next?.[k])}</span></span>
      ))}
    </div>
  );
}

export default function DossierPage() {
  return <Suspense><DossierView /></Suspense>;
}
