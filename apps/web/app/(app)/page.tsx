'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, ArrowRight, Bell, ClipboardCheck, ClipboardList, FolderOpen, Megaphone } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { AssignmentStatusBadge, Card, DossierLink, DossierStatusBadge, DueDate, Empty, Kpi, Modal, PageHeader, PriorityBadge, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime, fullName, relativeTime, roleLabel } from '@/lib/labels';
import type { Assignment, AssignmentStatus, DossierListItem, Notification, Paged } from '@/lib/types';

type Action = 'RECEIVE' | 'START' | 'WAIT' | 'BLOCK' | 'SUBMIT';
const ACTIONS: Record<AssignmentStatus, { action: Action; label: string; reason?: boolean; primary?: boolean }[]> = {
  OUVERT: [{ action: 'RECEIVE', label: 'Accuser réception', primary: true }],
  RECU: [{ action: 'START', label: 'Démarrer', primary: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_COURS: [{ action: 'SUBMIT', label: 'Soumettre', primary: true }, { action: 'WAIT', label: 'Mettre en attente', reason: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_ATTENTE: [{ action: 'START', label: 'Reprendre', primary: true }],
  BLOQUE: [{ action: 'START', label: 'Débloquer', primary: true }],
  A_CORRIGER: [{ action: 'START', label: 'Corriger', primary: true }],
  A_CONTROLER: [], EN_VALIDATION: [], VALIDE: [], TERMINE: [], ANNULE: [],
};

export default function DashboardPage() {
  const { user } = useMe();
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<{ a: Assignment; action: Action } | null>(null);
  const [reason, setReason] = useState('');

  const mine = useQuery({ queryKey: ['me', 'assignments'], queryFn: () => api<Assignment[]>('/me/assignments'), enabled: can('workflow.execute') });
  const notifications = useQuery({ queryKey: ['notifications', 'dashboard'], queryFn: () => api<Paged<Notification> & { unread: number }>('/me/notifications?unread=true&pageSize=6') });
  const owned = useQuery({ queryKey: ['dossiers', 'owned', user.id], queryFn: () => api<Paged<DossierListItem>>(`/dossiers${qs({ ownerId: user.id, pageSize: 8, sort: 'lastActivityAt' })}`) });

  const transition = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: Action; reason?: string }) => api(`/assignments/${id}/transition`, { method: 'POST', json: { action, reason } }),
    onSuccess: () => { setPending(null); setReason(''); qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); toast.success('Action enregistrée'); },
    onError: (e) => toast.error(e),
  });
  const run = (a: Assignment, spec: { action: Action; reason?: boolean }) => (spec.reason ? setPending({ a, action: spec.action }) : transition.mutate({ id: a.id, action: spec.action }));

  const all = mine.data ?? [];
  const toDo = all.filter((a) => a.role === 'EXECUTANT');
  const toReview = all.filter((a) => a.role !== 'EXECUTANT');
  const overdue = all.filter((a) => a.dueAt && new Date(a.dueAt) < new Date()).length;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  return (
    <>
      <PageHeader title={`${greeting}, ${user.firstName}`} subtitle={new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full' }).format(new Date())} actions={can('dossier.create') && <Link href="/dossiers/new" className="btn-primary">Nouveau dossier</Link>} />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={ClipboardList} tone="brand" value={mine.isLoading ? '…' : toDo.length} label="Tâches à traiter" hint={toDo.filter((a) => a.status === 'OUVERT').length ? `${toDo.filter((a) => a.status === 'OUVERT').length} à accuser réception` : undefined} />
        <Kpi icon={AlertTriangle} tone={overdue ? 'red' : 'slate'} value={mine.isLoading ? '…' : overdue} label="Échéances dépassées" />
        <Kpi icon={ClipboardCheck} tone="violet" value={mine.isLoading ? '…' : toReview.length} label="À contrôler / valider" />
        <Kpi icon={Bell} tone={notifications.data?.unread ? 'amber' : 'slate'} value={notifications.data?.unread ?? '…'} label="Notifications non lues" />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {can('workflow.execute') && (
            <Card title="Mes tâches" subtitle="Affectations en tant qu’exécutant, échéance la plus proche en premier" padded={false}>
              {mine.isLoading ? <Skeleton rows={3} className="p-5" /> : toDo.length === 0 ? <Empty>Aucune tâche en cours. Bon travail !</Empty> : (
                <ul className="divide-y divide-slate-100">
                  {toDo.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {a.dossier && <DossierLink id={a.dossier.id} reference={a.dossier.reference} title={a.dossier.title} tab="workflow" />}
                          {a.dossier && <PriorityBadge priority={a.dossier.priority} urgent={a.dossier.urgent} />}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span>Étape {a.step?.position} · {a.step?.name}</span>
                          <AssignmentStatusBadge status={a.status} />
                          <span className="inline-flex items-center gap-1">Échéance <DueDate value={a.dueAt} compact /></span>
                          {a.correctionCycles > 0 && <span className="text-orange-700">{a.correctionCycles} cycle(s) de correction</span>}
                        </div>
                        {a.statusReason && <div className="mt-1 text-xs text-slate-500 italic">Motif : {a.statusReason}</div>}
                        {a.instructions && <div className="mt-1 rounded-md bg-slate-50 px-2 py-1 text-xs text-slate-600">Consignes : {a.instructions}</div>}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ACTIONS[a.status].map((s) => <button key={s.action} type="button" className={s.primary ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} disabled={transition.isPending} onClick={() => run(a, s)}>{s.label}</button>)}
                        {ACTIONS[a.status].length === 0 && a.dossier && <Link href={`/dossiers/${a.dossier.id}?tab=workflow`} className="btn-ghost btn-sm">Suivre <ArrowRight className="h-3.5 w-3.5" /></Link>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {toReview.length > 0 && (
            <Card title="À contrôler / valider" subtitle="Étapes sur lesquelles vous êtes désigné contrôleur ou valideur" padded={false}>
              <ul className="divide-y divide-slate-100">
                {toReview.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      {a.dossier && <DossierLink id={a.dossier.id} reference={a.dossier.reference} title={a.dossier.title} tab="workflow" />}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500"><span className="badge border-slate-200 bg-slate-50 text-slate-600">{roleLabel[a.role]}</span><span>Étape {a.step?.position} · {a.step?.name}</span><AssignmentStatusBadge status={a.status} /></div>
                    </div>
                    <div className="flex gap-1.5">
                      {a.status === 'OUVERT' && <button type="button" className="btn-secondary btn-sm" onClick={() => transition.mutate({ id: a.id, action: 'RECEIVE' })}>Accuser réception</button>}
                      {a.dossier && <Link href={`/dossiers/${a.dossier.id}?tab=workflow`} className="btn-primary btn-sm">Ouvrir l’étape</Link>}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Dossiers dont je suis propriétaire" padded={false} actions={<Link href={`/dossiers?ownerId=${user.id}`} className="btn-ghost btn-sm">Tout voir <ArrowRight className="h-3.5 w-3.5" /></Link>}>
            {owned.isLoading ? <Skeleton rows={3} className="p-5" /> : owned.data?.items.length ? (
              <table className="w-full">
                <thead><tr><th className="th">Dossier</th><th className="th">Statut</th><th className="th">Étape active</th><th className="th">Échéance</th><th className="th">Activité</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {owned.data.items.map((d) => (
                    <tr key={d.id} className="tr-hover">
                      <td className="td"><DossierLink id={d.id} reference={d.reference} title={d.title} /></td>
                      <td className="td"><DossierStatusBadge status={d.status} /></td>
                      <td className="td text-xs">{d.steps[0] ? <><span className="font-medium text-slate-800">{d.steps[0].position}. {d.steps[0].name}</span><div className="text-slate-500">{fullName(d.steps[0].responsible)}</div></> : '—'}</td>
                      <td className="td"><DueDate value={d.dueAt} done={d.status === 'TERMINE' || d.status === 'ANNULE'} compact /></td>
                      <td className="td text-xs text-slate-500">{relativeTime(d.lastActivityAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty icon={FolderOpen}>Aucun dossier sous votre responsabilité.</Empty>}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Notifications récentes" padded={false} actions={<Link href="/notifications" className="btn-ghost btn-sm">Toutes</Link>}>
            {notifications.isLoading ? <Skeleton rows={3} className="p-5" /> : !notifications.data?.items.length ? <Empty icon={Bell}>Vous êtes à jour.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {notifications.data.items.map((n) => (
                  <li key={n.id}>
                    <Link href={n.link ?? '/notifications'} className="block px-5 py-3 transition hover:bg-slate-50">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span className={clsx('h-1.5 w-1.5 rounded-full', n.priority === 'CRITIQUE' || n.priority === 'HAUTE' ? 'bg-red-500' : 'bg-brand-500')} />
                        {n.category === 'ATTENTION' && <Megaphone className="h-3 w-3 text-amber-600" />}
                        <span>{relativeTime(n.createdAt)}</span>
                      </div>
                      <div className="mt-0.5 text-sm font-medium text-slate-900">{n.title}</div>
                      {n.body && <div className="mt-0.5 line-clamp-2 text-xs text-slate-500">{n.body}</div>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Mon profil">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Niveau</dt><dd className="font-medium">{user.hierarchyLevel}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Rôles</dt><dd className="text-right">{user.roles.join(', ')}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Fonction</dt><dd className="text-right">{user.jobTitle ?? '—'}</dd></div>
            </dl>
          </Card>
        </div>
      </div>

      <Modal title={pending?.action === 'WAIT' ? 'Mettre en attente' : 'Signaler un blocage'} description="Le motif est obligatoire et horodaté ; votre responsable d’étape est notifié." open={!!pending} onClose={() => setPending(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setPending(null)}>Annuler</button><button type="button" className="btn-primary" disabled={!reason.trim() || transition.isPending} onClick={() => pending && transition.mutate({ id: pending.a.id, action: pending.action, reason })}>Confirmer</button></>}>
        <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : attente du titre foncier / accès terrain refusé par le riverain" autoFocus />
        {pending && <p className="mt-2 text-xs text-slate-500">Affectation : {pending.a.dossier?.reference} — étape {pending.a.step?.position} · {pending.a.step?.name} · créée le {fmtDateTime(pending.a.createdAt)}</p>}
      </Modal>
    </>
  );
}
