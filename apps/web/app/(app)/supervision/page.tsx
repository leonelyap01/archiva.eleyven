'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import { AssignmentStatusBadge, Card, DossierLink, DueDate, Empty, FlagBadge, PageHeader, PriorityBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { assignmentStatusLabel, dossierStatusLabel, flagLabel, fullName, relativeTime, roleLabel } from '@/lib/labels';
import type { AssignmentStatus, DossierStatus, Flag, Overview, TeamRow } from '@/lib/types';

const FLAGS: Flag[] = ['overdue', 'atRisk', 'inactive', 'blocked', 'waitingLong', 'controlLate', 'repeatedCorrections'];

export default function SupervisionPage() {
  const [flag, setFlag] = useState<Flag | 'all'>('all');
  const o = useQuery({ queryKey: ['supervision', 'overview'], queryFn: () => api<Overview>('/supervision/overview'), refetchInterval: 60_000 });
  const team = useQuery({ queryKey: ['supervision', 'team'], queryFn: () => api<TeamRow[]>('/supervision/team'), refetchInterval: 60_000 });
  const data = o.data;
  const items = flag === 'all' ? data?.needsAttention ?? [] : data?.lists[flag] ?? [];

  return (
    <>
      <PageHeader title="Control Tower" subtitle={data ? `${data.scope.global ? 'Vision consolidée' : `${data.scope.userCount} collaborateur(s), ${data.scope.orgUnitCount} unité(s)`} · actualisé ${relativeTime(data.generatedAt)}` : undefined} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">
        <button type="button" onClick={() => setFlag('all')} className={clsx('card p-3 text-left', flag === 'all' && 'ring-2 ring-brand-600')}>
          <div className="text-2xl font-semibold">{data?.needsAttention.length ?? '…'}</div>
          <div className="text-xs text-slate-500">Nécessitent une intervention</div>
        </button>
        {FLAGS.map((f) => (
          <button key={f} type="button" onClick={() => setFlag(f)} className={clsx('card p-3 text-left', flag === f && 'ring-2 ring-brand-600')}>
            <div className={clsx('text-2xl font-semibold', (data?.indicators[f] ?? 0) > 0 && (f === 'overdue' || f === 'blocked') ? 'text-red-700' : '')}>{data?.indicators[f] ?? '…'}</div>
            <div className="text-xs text-slate-500">{flagLabel[f]}</div>
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-4">
        <Card title="Dossiers par statut">
          <ul className="space-y-1 text-sm">
            {(Object.keys(dossierStatusLabel) as DossierStatus[]).map((s) => <li key={s} className="flex justify-between"><span>{dossierStatusLabel[s]}</span><strong>{data?.dossiersByStatus[s] ?? 0}</strong></li>)}
          </ul>
          <h3 className="mt-4 mb-1 text-xs font-semibold uppercase text-slate-500">Affectations actives</h3>
          <ul className="space-y-1 text-sm">
            {(Object.keys(assignmentStatusLabel) as AssignmentStatus[]).filter((s) => data?.assignmentsByStatus[s]).map((s) => <li key={s} className="flex justify-between"><span>{assignmentStatusLabel[s]}</span><strong>{data?.assignmentsByStatus[s]}</strong></li>)}
          </ul>
          {data && <p className="mt-4 text-xs text-slate-400">Seuils : inactivité {data.thresholds.inactivityHours} h · SLA à risque ≥ {data.thresholds.slaRiskPercent} % · blocage {data.thresholds.blockedHours} h · contrôle {data.thresholds.controlDelayHours} h</p>}
        </Card>
        <Card title={flag === 'all' ? 'Dossiers nécessitant une intervention' : flagLabel[flag]} className="lg:col-span-3">
          {o.isLoading ? <Empty>Chargement…</Empty> : items.length === 0 ? <Empty>Rien à signaler.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[800px]">
                <thead><tr><th className="th">Dossier</th><th className="th">Étape</th><th className="th">Collaborateur</th><th className="th">Statut</th><th className="th">Échéance</th><th className="th">Dernière activité</th><th className="th">Alertes</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((i) => (
                    <tr key={i.assignmentId} className="hover:bg-slate-50">
                      <td className="td"><DossierLink id={i.dossierId} reference={i.reference} /><div className="text-xs text-slate-700">{i.title}</div><PriorityBadge priority={i.priority} urgent={i.urgent} /></td>
                      <td className="td text-xs">{i.step.position}. {i.step.name}</td>
                      <td className="td text-sm">{fullName(i.user)}<div className="text-xs text-slate-400">{roleLabel[i.role]}</div></td>
                      <td className="td"><AssignmentStatusBadge status={i.status} /></td>
                      <td className="td text-xs"><DueDate value={i.dueAt} /></td>
                      <td className="td text-xs">{relativeTime(i.lastActivityAt)}</td>
                      <td className="td"><div className="flex flex-wrap gap-1">{i.flags.map((f) => <FlagBadge key={f} flag={f} />)}</div><Link href={`/dossiers/${i.dossierId}?tab=workflow`} className="mt-1 block text-xs text-brand-700 hover:underline">Intervenir →</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <Card title="Suivi par collaborateur" className="mt-4">
        {team.isLoading ? <Empty>Chargement…</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px]">
              <thead><tr><th className="th">Collaborateur</th><th className="th">Unité</th><th className="th">En cours</th><th className="th">Non reçues</th><th className="th">En retard</th><th className="th">Inactives</th><th className="th">Dernière activité</th><th className="th">Dernière connexion</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {team.data?.map((t) => (
                  <tr key={t.user.id}>
                    <td className="td text-sm">{fullName(t.user)}<div className="text-xs text-slate-400">{t.user.jobTitle}</div></td>
                    <td className="td text-xs">{t.orgUnit?.name ?? '—'}</td>
                    <td className="td text-sm">{t.open}</td>
                    <td className={clsx('td text-sm', t.notReceived > 0 && 'font-medium text-amber-700')}>{t.notReceived}</td>
                    <td className={clsx('td text-sm', t.overdue > 0 && 'font-medium text-red-700')}>{t.overdue}</td>
                    <td className={clsx('td text-sm', t.inactive > 0 && 'font-medium text-slate-700')}>{t.inactive}</td>
                    <td className="td text-xs">{relativeTime(t.lastActivityAt)}</td>
                    <td className="td text-xs">{relativeTime(t.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
