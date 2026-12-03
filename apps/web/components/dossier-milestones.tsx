'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Clock, Flag, Landmark, Plus } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton, UserChip } from '@/components/ui';
import { VersionPicker } from '@/components/version-picker';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtDuration, milestoneStatusClass, milestoneStatusLabel, transmittalStatusClass } from '@/lib/labels';
import type { Dossier360, DossierLandLink, ExternalMilestone, MilestoneStatus, MilestoneTemplate } from '@/lib/types';

const DECISION: MilestoneStatus[] = ['AVIS_FAVORABLE', 'AVIS_DEFAVORABLE', 'DELIVRE', 'REJETE'];
const COMMENT: MilestoneStatus[] = ['COMPLEMENT_DEMANDE', 'EN_RECOURS', 'ABANDONNE'];

/**
 * Onglet Jalons externes (CDC ARCHIVA v2.2 §29.4) : démarches auprès des administrations, notaires et concessionnaires.
 * Un jalon bloquant déposé met automatiquement le dossier « En attente d'un tiers » (E21).
 */
export function DossierMilestones({ dossier }: { dossier: Dossier360 }) {
  const can = useCan();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<{ m: ExternalMilestone; to: MilestoneStatus } | null>(null);
  const list = useQuery({ queryKey: ['milestones', dossier.id], queryFn: () => api<ExternalMilestone[]>(`/dossiers/${dossier.id}/milestones`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['milestones', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier-state', dossier.id] }); qc.invalidateQueries({ queryKey: ['transmittals', dossier.id] }); };
  const canManage = can('milestone.manage');
  const atThirdParty = (list.data ?? []).filter((m) => m.atThirdParty && m.blocking);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <button type="button" className="btn-primary btn-sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> Nouveau jalon externe</button>}
        {atThirdParty.length > 0 && <span className="badge border-sky-200 bg-sky-50 text-sky-800"><Clock className="h-3 w-3" /> {atThirdParty.length} démarche(s) chez un tiers : dossier en attente d’un tiers (E21)</span>}
      </div>
      <Card title="Jalons externes" subtitle="Dépôts, instruction et décisions des organismes ; le temps passé chez le tiers est décompté à part" padded={false}>
        {list.isLoading ? <Skeleton rows={3} className="p-5" /> : !list.data?.length ? <Empty icon={Landmark}>Aucune démarche externe suivie pour ce dossier.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {list.data.map((m) => (
              <li key={m.id} className="px-5 py-4">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {m.code && <span className="font-mono text-xs text-slate-500">{m.code}</span>}
                      <span className="font-semibold text-slate-900">{m.object}</span>
                      <span className={clsx('badge', milestoneStatusClass[m.status])}>{m.label}</span>
                      {!m.blocking && <span className="badge border-slate-200 bg-slate-50 text-slate-600">Non bloquant</span>}
                      {m.overdue && <span className="badge border-red-200 bg-red-50 text-red-800">Délai dépassé</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
                      <span>{m.organization}{m.service ? ` — ${m.service}` : ''}</span>
                      {m.externalRef && <span>Récépissé : <span className="font-mono">{m.externalRef}</span></span>}
                      {m.depositedAt && <span>Déposé le {fmtDate(m.depositedAt)}</span>}
                      {m.dueAt && <span>Réponse attendue le {fmtDate(m.dueAt)}</span>}
                      {m.thirdPartyMs > 0 && <span>Chez le tiers : {fmtDuration(m.thirdPartyMs)}</span>}
                      {m.landObject && <span>Parcelle <span className="font-mono">{m.landObject.archivaId ?? m.landObject.reference}</span></span>}
                    </div>
                    {(m.decision || m.decisionRef) && <div className="mt-1 text-sm text-slate-800">Décision{m.decisionAt ? ` du ${fmtDate(m.decisionAt)}` : ''} : {m.decision}{m.decisionRef ? <> — <span className="font-mono">{m.decisionRef}</span></> : null}</div>}
                    {m.transmittals.length > 0 && <div className="mt-1 flex flex-wrap gap-1 text-xs">{m.transmittals.map((t) => <span key={t.id} className={clsx('badge', transmittalStatusClass[t.status])}>{t.number} · {t.subject}</span>)}</div>}
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-slate-500">Chronologie ({m.history.length})</summary>
                      <ol className="mt-1 space-y-1 border-l border-slate-200 pl-3">
                        {m.history.map((h) => <li key={h.id}><span className="font-medium">{milestoneStatusLabel[h.toStatus]}</span> · {fmtDateTime(h.occurredAt)}{h.actor ? <> · <UserChip user={h.actor} /></> : null}{h.comment ? ` · « ${h.comment} »` : ''}</li>)}
                      </ol>
                    </details>
                  </div>
                  {canManage && m.next.length > 0 && (
                    <div className="flex flex-wrap gap-1 xl:max-w-[320px] xl:justify-end">
                      {m.next.map((s) => <button key={s} type="button" className={clsx('btn-sm', s === 'DELIVRE' || s === 'DEPOSE' ? 'btn-primary' : 'btn-secondary')} onClick={() => setMoving({ m, to: s })}>{milestoneStatusLabel[s]}</button>)}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <CreateModal open={creating} dossier={dossier} onClose={() => setCreating(false)} onDone={() => { setCreating(false); refresh(); }} />
      <MoveModal target={moving} dossierId={dossier.id} onClose={() => setMoving(null)} onDone={() => { setMoving(null); refresh(); }} />
    </div>
  );
}

function CreateModal({ open, dossier, onClose, onDone }: { open: boolean; dossier: Dossier360; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({});
  const [blocking, setBlocking] = useState(true);
  const [deposited, setDeposited] = useState(false);
  const [versions, setVersions] = useState<string[]>([]);
  const catalog = useQuery({ queryKey: ['milestones', 'catalog'], queryFn: () => api<MilestoneTemplate[]>('/milestones/catalog'), staleTime: 3_600_000, enabled: open });
  const land = useQuery({ queryKey: ['land', dossier.id], queryFn: () => api<DossierLandLink[]>(`/dossiers/${dossier.id}/land-objects`), enabled: open });
  const tpl = catalog.data?.find((c) => c.code === f.code);
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api(`/dossiers/${dossier.id}/milestones`, { method: 'POST', json: { code: f.code || null, object: f.object || null, organization: f.organization || null, service: f.service || null, landObjectId: f.landObjectId || null, legalDelayDays: f.legalDelayDays ? Number(f.legalDelayDays) : null, externalRef: f.externalRef || null, notes: f.notes || null, blocking, deposited, depositedAt: deposited && f.depositedAt ? f.depositedAt : null, depositedVersionIds: versions } }),
    onSuccess: () => { toast.success(deposited && blocking ? 'Jalon enregistré : dossier en attente d’un tiers' : 'Jalon externe enregistré'); setF({}); setVersions([]); setDeposited(false); setBlocking(true); onDone(); },
    onError: (e) => toast.error(e),
  });
  const ready = !!(f.code || (f.object?.trim() && f.organization?.trim()));
  return (
    <Modal title="Nouveau jalon externe" description="Démarche auprès d’un organisme : objet, dépôt, délai de réponse ; choisissez un jalon du catalogue normalisé ou décrivez-le." open={open} onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <Field label="Jalon du catalogue (EF-SY-19)">
          <select className="input" value={f.code ?? ''} onChange={set('code')}>
            <option value="">Jalon libre</option>
            {(['URBAIN', 'RURAL', 'LOTISSEMENT', 'CONSTRUCTION'] as const).map((track) => (
              <optgroup key={track} label={{ URBAIN: 'Foncier urbain', RURAL: 'Foncier rural', LOTISSEMENT: 'Lotissement', CONSTRUCTION: 'Construction' }[track]}>
                {(catalog.data ?? []).filter((c) => c.track === track).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.label}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Objet de la démarche" required={!f.code}><input className="input" value={f.object ?? ''} onChange={set('object')} placeholder={tpl?.object ?? 'ACD, permis, raccordement…'} /></Field>
          <Field label="Organisme" required={!f.code}><input className="input" value={f.organization ?? ''} onChange={set('organization')} placeholder={tpl?.organization ?? ''} /></Field>
          <Field label="Service / guichet"><input className="input" value={f.service ?? ''} onChange={set('service')} /></Field>
          <Field label="Délai légal ou usuel (jours)"><input className="input" type="number" min="1" value={f.legalDelayDays ?? ''} onChange={set('legalDelayDays')} /></Field>
          <Field label="Parcelle concernée" hint={tpl?.parcelField ? 'La référence délivrée mettra à jour la fiche parcelle' : undefined}><select className="input" value={f.landObjectId ?? ''} onChange={set('landObjectId')}><option value="">—</option>{(land.data ?? []).map((l) => <option key={l.landObject.id} value={l.landObject.id}>{l.landObject.archivaId ?? ''} {l.landObject.reference}</option>)}</select></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700"><input type="checkbox" checked={blocking} onChange={(e) => setBlocking(e.target.checked)} /> Bloquant pour le dossier</label>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={deposited} onChange={(e) => setDeposited(e.target.checked)} /> Demande déjà déposée (récépissé en main)</label>
        {deposited && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="N° de récépissé / dossier externe"><input className="input font-mono" value={f.externalRef ?? ''} onChange={set('externalRef')} /></Field>
            <Field label="Date du dépôt"><input className="input" type="date" value={f.depositedAt ?? ''} onChange={set('depositedAt')} /></Field>
            <div className="col-span-2"><Field label="Pièces déposées"><VersionPicker dossierId={dossier.id} value={versions} onChange={setVersions} /></Field></div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function MoveModal({ target, dossierId, onClose, onDone }: { target: { m: ExternalMilestone; to: MilestoneStatus } | null; dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({});
  const [versions, setVersions] = useState<string[]>([]);
  const [decisionVersion, setDecisionVersion] = useState<string[]>([]);
  const to = target?.to;
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api(`/milestones/${target!.m.id}/status`, { method: 'POST', json: { status: to, comment: f.comment || null, externalRef: f.externalRef || null, depositedAt: f.depositedAt || null, depositedVersionIds: versions, decision: f.decision || null, decisionRef: f.decisionRef || null, decisionAt: f.decisionAt || null, decisionVersionId: decisionVersion[0] ?? null } }),
    onSuccess: () => { toast.success(`Jalon : ${milestoneStatusLabel[to!]}`); setF({}); setVersions([]); setDecisionVersion([]); onDone(); },
    onError: (e) => toast.error(e),
  });
  const needsComment = !!to && COMMENT.includes(to);
  const needsDecision = to === 'REJETE' || to === 'AVIS_DEFAVORABLE';
  const ready = (!needsComment || !!f.comment?.trim()) && (!needsDecision || !!f.decision?.trim());
  return (
    <Modal title={target ? `${target.m.object} → ${milestoneStatusLabel[target.to]}` : ''} description={target?.m.organization} open={!!target} onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}><Flag className="h-4 w-4" /> Enregistrer</button></>}>
      <div className="space-y-4">
        {to === 'DEPOSE' && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="N° de récépissé / dossier externe"><input className="input font-mono" value={f.externalRef ?? target?.m.externalRef ?? ''} onChange={set('externalRef')} /></Field>
            {!target?.m.depositedAt && <Field label="Date du dépôt" hint="Aujourd’hui par défaut"><input className="input" type="date" value={f.depositedAt ?? ''} onChange={set('depositedAt')} /></Field>}
            <div className="col-span-2"><Field label="Pièces déposées"><VersionPicker dossierId={dossierId} value={versions} onChange={setVersions} /></Field></div>
          </div>
        )}
        {to && DECISION.includes(to) && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Décision" required={needsDecision} className="col-span-2"><textarea className="input" rows={2} value={f.decision ?? ''} onChange={set('decision')} /></Field>
            <Field label="Référence de la décision" hint={target?.m.template?.parcelField && to === 'DELIVRE' ? 'Reportée sur la fiche parcelle' : 'N° d’ACD, de titre, d’arrêté…'}><input className="input font-mono" value={f.decisionRef ?? ''} onChange={set('decisionRef')} /></Field>
            <Field label="Date de la décision"><input className="input" type="date" value={f.decisionAt ?? ''} onChange={set('decisionAt')} /></Field>
            <div className="col-span-2"><Field label="Pièce de décision (numérisée)"><VersionPicker dossierId={dossierId} value={decisionVersion} onChange={setDecisionVersion} single /></Field></div>
          </div>
        )}
        <Field label={needsComment ? 'Motif' : 'Commentaire'} required={needsComment}><textarea className="input" rows={2} value={f.comment ?? ''} onChange={set('comment')} placeholder={to === 'COMPLEMENT_DEMANDE' ? 'Pièces ou informations demandées par l’organisme' : ''} /></Field>
        {to === 'COMPLEMENT_DEMANDE' && <p className="text-xs text-slate-500">Un bordereau de réponse est préparé automatiquement et le responsable du dossier est alerté.</p>}
      </div>
    </Modal>
  );
}
