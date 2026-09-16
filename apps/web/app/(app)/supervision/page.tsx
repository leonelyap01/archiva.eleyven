'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Activity, AlertOctagon, AlertTriangle, ArrowUpRight, Ban, CheckCheck, Clock, Hourglass, Inbox, RefreshCw, Repeat, ShieldAlert, Siren, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { AssignmentStatusBadge, Card, DossierLink, DueDate, Empty, Field, FlagBadge, Kpi, Modal, PageHeader, Pagination, PriorityBadge, Skeleton, Tabs, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { assignmentStatusLabel, dossierStatusLabel, flagLabel, fmtMoney, fmtPct, fullName, relativeTime, roleLabel, triggerLabel } from '@/lib/labels';
import type { AssignmentStatus, DossierStatus, Escalation, Flag, Overview, Paged, TeamRow } from '@/lib/types';

const FLAG_META: { flag: Flag; icon: typeof AlertTriangle; tone: 'red' | 'amber' | 'slate' | 'violet' | 'sky' }[] = [
  { flag: 'overdue', icon: AlertTriangle, tone: 'red' },
  { flag: 'atRisk', icon: Clock, tone: 'amber' },
  { flag: 'notReceived', icon: Inbox, tone: 'sky' },
  { flag: 'inactive', icon: Activity, tone: 'slate' },
  { flag: 'blocked', icon: Ban, tone: 'red' },
  { flag: 'waitingLong', icon: Hourglass, tone: 'amber' },
  { flag: 'controlLate', icon: ShieldAlert, tone: 'violet' },
  { flag: 'correctionLate', icon: Repeat, tone: 'amber' },
  { flag: 'validationLate', icon: ShieldAlert, tone: 'violet' },
  { flag: 'repeatedCorrections', icon: Repeat, tone: 'amber' },
];

export default function SupervisionPage() {
  const [tab, setTab] = useState<'attention' | 'escalations' | 'team' | 'budget'>('attention');
  const [flag, setFlag] = useState<Flag | 'all'>('all');
  const o = useQuery({ queryKey: ['supervision', 'overview'], queryFn: () => api<Overview>('/supervision/overview'), refetchInterval: 60_000 });
  const data = o.data;
  const items = flag === 'all' ? data?.needsAttention ?? [] : data?.lists[flag] ?? [];

  return (
    <>
      <PageHeader title="Control Tower" subtitle={data ? `${data.scope.global ? 'Vision consolidée' : `${data.scope.userCount} collaborateur(s) · ${data.scope.orgUnitCount} unité(s)`} · ${data.activeAssignments} affectations actives · actualisé ${relativeTime(data.generatedAt)}` : 'Supervision temps réel des dossiers de votre périmètre'}
        actions={<button type="button" className="btn-secondary" onClick={() => o.refetch()}><RefreshCw className={clsx('h-4 w-4', o.isFetching && 'animate-spin')} /> Actualiser</button>} />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={Siren} tone="brand" value={data?.needsAttention.length ?? '…'} label="Nécessitent une intervention" active={flag === 'all' && tab === 'attention'} onClick={() => { setFlag('all'); setTab('attention'); }} />
        <Kpi icon={ArrowUpRight} tone={data?.escalations.open ? 'red' : 'slate'} value={data?.escalations.open ?? '…'} label="Escalades ouvertes" hint={data && Object.keys(data.escalations.byLevel).length ? Object.entries(data.escalations.byLevel).map(([l, n]) => `N${l}: ${n}`).join(' · ') : undefined} active={tab === 'escalations'} onClick={() => setTab('escalations')} />
        {FLAG_META.slice(0, 4).map((m) => <Kpi key={m.flag} icon={m.icon} tone={(data?.indicators[m.flag] ?? 0) > 0 ? m.tone : 'slate'} value={data?.indicators[m.flag] ?? '…'} label={flagLabel[m.flag]} active={flag === m.flag && tab === 'attention'} onClick={() => { setFlag(m.flag); setTab('attention'); }} />)}
      </div>
      <div className="mb-6 flex flex-wrap gap-1.5">
        {FLAG_META.slice(4).map((m) => (
          <button key={m.flag} type="button" onClick={() => { setFlag(m.flag); setTab('attention'); }} className={clsx('badge cursor-pointer', flag === m.flag && tab === 'attention' ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
            {flagLabel[m.flag]} <span className={clsx('rounded-full px-1.5', (data?.indicators[m.flag] ?? 0) > 0 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-500')}>{data?.indicators[m.flag] ?? '…'}</span>
          </button>
        ))}
      </div>

      <Tabs current={tab} onChange={(k) => setTab(k as typeof tab)} tabs={[{ key: 'attention', label: flag === 'all' ? 'Dossiers à traiter' : flagLabel[flag], count: items.length }, { key: 'escalations', label: 'Escalades', count: data?.escalations.open }, { key: 'team', label: 'Suivi par collaborateur' }, ...(data?.budgetAtRisk?.length ? [{ key: 'budget', label: 'Budget à risque', count: data.budgetAtRisk.length }] : [])]} />

      {tab === 'attention' && (
        <div className="grid gap-6 lg:grid-cols-4">
          <Card title="Répartition" className="lg:col-span-1">
            <p className="eyebrow mb-2">Dossiers</p>
            <ul className="space-y-1.5 text-sm">
              {(Object.keys(dossierStatusLabel) as DossierStatus[]).map((s) => <li key={s} className="flex justify-between"><span className="text-slate-600">{dossierStatusLabel[s]}</span><strong>{data?.dossiersByStatus[s] ?? 0}</strong></li>)}
            </ul>
            <p className="eyebrow mt-5 mb-2">Affectations actives</p>
            <ul className="space-y-1.5 text-sm">
              {(Object.keys(assignmentStatusLabel) as AssignmentStatus[]).filter((s) => data?.assignmentsByStatus[s]).map((s) => <li key={s} className="flex justify-between"><span className="text-slate-600">{assignmentStatusLabel[s]}</span><strong>{data?.assignmentsByStatus[s]}</strong></li>)}
            </ul>
            {data && <p className="mt-5 text-[11px] leading-relaxed text-slate-400">Seuils : inactivité {data.thresholds.inactivityHours} h · SLA à risque ≥ {data.thresholds.slaRiskPercent} % · blocage {data.thresholds.blockedHours} h · contrôle {data.thresholds.controlDelayHours} h · prise en charge {data.thresholds.receiveHours} h</p>}
          </Card>
          <Card title={flag === 'all' ? 'Dossiers nécessitant une intervention' : flagLabel[flag]} className="lg:col-span-3" padded={false}>
            {o.isLoading ? <Skeleton rows={5} className="p-5" /> : items.length === 0 ? <Empty icon={CheckCheck}>Rien à signaler dans votre périmètre.</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px]">
                  <thead><tr><th className="th">Dossier</th><th className="th">Étape</th><th className="th">Collaborateur</th><th className="th">Statut</th><th className="th">Échéance</th><th className="th">Activité</th><th className="th">Alertes</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((i) => (
                      <tr key={i.assignmentId} className="tr-hover">
                        <td className="td"><DossierLink id={i.dossierId} reference={i.reference} title={i.title} tab="workflow" /><div className="mt-1"><PriorityBadge priority={i.priority} urgent={i.urgent} /></div></td>
                        <td className="td text-xs">{i.step.position}. {i.step.name}</td>
                        <td className="td"><UserChip user={i.user} meta={roleLabel[i.role]} /></td>
                        <td className="td"><AssignmentStatusBadge status={i.status} /></td>
                        <td className="td"><DueDate value={i.dueAt} /></td>
                        <td className="td text-xs text-slate-500">{relativeTime(i.lastActivityAt)}</td>
                        <td className="td"><div className="flex flex-wrap gap-1">{i.flags.map((f) => <FlagBadge key={f} flag={f} />)}</div><Link href={`/dossiers/${i.dossierId}?tab=workflow`} className="link mt-1 inline-block text-xs">Intervenir →</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
      {tab === 'escalations' && <Escalations />}
      {tab === 'team' && <Team />}
      {tab === 'budget' && (
        <Card title="Budget à risque" subtitle="Dossiers en cours dont le coût projeté (réel + engagé restant) atteint le seuil d’alerte (CDC §10, §14)" padded={false}>
          <table className="w-full">
            <thead><tr><th className="th">Dossier</th><th className="th text-right">Budget</th><th className="th text-right">Projeté</th><th className="th text-right">Consommation</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data?.budgetAtRisk.map((r) => (
                <tr key={r.dossierId} className="tr-hover">
                  <td className="td"><DossierLink id={r.dossierId} reference={r.reference} title={r.title} tab="finance" /></td>
                  <td className="td text-right tabular-nums">{fmtMoney(r.budget)}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(r.projectedCost)}</td>
                  <td className={clsx('td text-right font-semibold tabular-nums', r.consumptionPercent >= 100 ? 'text-red-700' : 'text-amber-700')}>{fmtPct(r.consumptionPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function Escalations() {
  const qc = useQueryClient();
  const toast = useToast();
  const [active, setActive] = useState(true);
  const [page, setPage] = useState(1);
  const [ack, setAck] = useState<Escalation | null>(null);
  const [comment, setComment] = useState('');
  const list = useQuery({ queryKey: ['supervision', 'escalations', active, page], queryFn: () => api<Paged<Escalation>>(`/supervision/escalations${qs({ active: active ? 'true' : 'false', page, pageSize: 25 })}`), refetchInterval: 60_000 });
  const acknowledge = useMutation({
    mutationFn: () => api(`/supervision/escalations/${ack!.id}/acknowledge`, { method: 'POST', json: { comment } }),
    onSuccess: () => { setAck(null); setComment(''); qc.invalidateQueries({ queryKey: ['supervision'] }); toast.success('Escalade prise en charge', 'Les relances sont suspendues.'); },
    onError: (e) => toast.error(e),
  });
  return (
    <Card title="Escalades" subtitle="Dépassements de seuil détectés par la surveillance planifiée, remontés niveau par niveau (matrice §17)" padded={false}
      actions={<div className="flex gap-1"><button type="button" className={clsx('btn-sm', active ? 'btn-primary' : 'btn-secondary')} onClick={() => { setActive(true); setPage(1); }}>Ouvertes</button><button type="button" className={clsx('btn-sm', !active ? 'btn-primary' : 'btn-secondary')} onClick={() => { setActive(false); setPage(1); }}>Résolues</button></div>}>
      {list.isLoading ? <Skeleton rows={5} className="p-5" /> : !list.data?.items.length ? <Empty icon={CheckCheck}>{active ? 'Aucune escalade ouverte.' : 'Aucune escalade résolue.'}</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px]">
            <thead><tr><th className="th">Déclencheur</th><th className="th">Dossier · étape</th><th className="th">Collaborateur</th><th className="th">Niveau</th><th className="th">Destinataires</th><th className="th">Détectée</th><th className="th">Prise en charge</th><th className="th text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.items.map((e) => (
                <tr key={e.id} className="tr-hover">
                  <td className="td"><span className={clsx('badge', e.trigger === 'SLA_OVERDUE' || e.trigger === 'BLOCKED' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800')}><AlertOctagon className="h-3 w-3" /> {triggerLabel[e.trigger]}</span>{e.detail?.hoursOverdue ? <div className="mt-1 text-xs text-red-700">{String(e.detail.hoursOverdue)} h de retard</div> : null}</td>
                  <td className="td"><DossierLink id={e.dossier.id} reference={e.dossier.reference} title={e.dossier.title} tab="workflow" />{e.assignment && <div className="mt-0.5 text-xs text-slate-500">{e.assignment.step.position}. {e.assignment.step.name}</div>}</td>
                  <td className="td">{e.assignment ? <UserChip user={e.assignment.user} meta={<AssignmentStatusBadge status={e.assignment.status} />} /> : '—'}</td>
                  <td className="td"><span className="inline-flex items-center gap-1">{Array.from({ length: e.maxLevel }).map((_, i) => <span key={i} className={clsx('h-2.5 w-2.5 rounded-full', i < e.level ? (e.level >= e.maxLevel ? 'bg-red-500' : 'bg-orange-500') : 'bg-slate-200')} />)}<span className="ml-1 text-xs text-slate-600">{e.level}/{e.maxLevel}</span></span><div className="text-[11px] text-slate-400">{e.notificationCount} notif.</div></td>
                  <td className="td text-xs">{e.targets.map((t) => ('firstName' in t ? fullName(t) : t.id)).join(', ')}</td>
                  <td className="td text-xs text-slate-500">{relativeTime(e.firstDetectedAt)}{e.resolvedAt && <div className="text-emerald-700">Résolue {relativeTime(e.resolvedAt)}</div>}</td>
                  <td className="td text-xs">{e.acknowledgedAt ? <><span className="text-emerald-700">{fullName(e.acknowledgedBy)}</span><div className="text-slate-500 italic">{e.acknowledgeComment}</div></> : <span className="text-slate-400">—</span>}</td>
                  <td className="td text-right">{!e.resolvedAt && !e.acknowledgedAt && <button type="button" className="btn-secondary btn-sm" onClick={() => setAck(e)}>Prendre en charge</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pagination page={list.data.page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} />}
      <Modal title="Prendre en charge l’escalade" description="Votre prise en charge est tracée ; les relances automatiques sont suspendues jusqu’à résolution." open={!!ack} onClose={() => setAck(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setAck(null)}>Fermer</button><button type="button" className="btn-primary" disabled={!comment.trim() || acknowledge.isPending} onClick={() => acknowledge.mutate()}>Confirmer</button></>}>
        {ack && <p className="mb-3 text-sm text-slate-600">{triggerLabel[ack.trigger]} — {ack.dossier.reference}{ack.assignment ? ` · ${ack.assignment.step.name} · ${fullName(ack.assignment.user)}` : ''}</p>}
        <Field label="Décision / action engagée" required><textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} autoFocus placeholder="Ex. : renfort affecté, point avec l’agent demain 9h" /></Field>
      </Modal>
    </Card>
  );
}

function Team() {
  const team = useQuery({ queryKey: ['supervision', 'team'], queryFn: () => api<TeamRow[]>('/supervision/team'), refetchInterval: 60_000 });
  return (
    <Card title="Suivi par collaborateur" subtitle="Charge, prises en charge, retards et inactivité (M05)" padded={false}>
      {team.isLoading ? <Skeleton rows={5} className="p-5" /> : !team.data?.length ? <Empty icon={Users}>Aucun collaborateur dans votre périmètre.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead><tr><th className="th">Collaborateur</th><th className="th">Unité</th><th className="th text-right">En cours</th><th className="th text-right">Non reçues</th><th className="th text-right">En retard</th><th className="th text-right">Inactives</th><th className="th">Dernière activité</th><th className="th">Dernière connexion</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {team.data.map((t) => (
                <tr key={t.user.id} className="tr-hover">
                  <td className="td"><UserChip user={t.user} meta={t.user.jobTitle} /></td>
                  <td className="td text-xs">{t.orgUnit?.name ?? '—'}</td>
                  <td className="td text-right font-medium">{t.open}</td>
                  <td className={clsx('td text-right', t.notReceived > 0 && 'font-semibold text-amber-700')}>{t.notReceived}</td>
                  <td className={clsx('td text-right', t.overdue > 0 && 'font-semibold text-red-700')}>{t.overdue}</td>
                  <td className={clsx('td text-right', t.inactive > 0 && 'font-semibold text-slate-700')}>{t.inactive}</td>
                  <td className="td text-xs text-slate-500">{relativeTime(t.lastActivityAt)}</td>
                  <td className="td text-xs text-slate-500">{relativeTime(t.lastLoginAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
