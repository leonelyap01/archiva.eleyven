'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { AssignmentStatusBadge, Card, DossierLink, DueDate, Empty, ErrorBox, Modal, PageHeader, PriorityBadge } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime, fullName, relativeTime, roleLabel } from '@/lib/labels';
import type { Assignment, AssignmentStatus, DossierListItem, Paged } from '@/lib/types';

type Action = 'RECEIVE' | 'START' | 'WAIT' | 'BLOCK' | 'SUBMIT';
const ACTIONS: Record<AssignmentStatus, { action: Action; label: string; reason?: boolean; primary?: boolean }[]> = {
  OUVERT: [{ action: 'RECEIVE', label: 'Accuser réception', primary: true }],
  RECU: [{ action: 'START', label: 'Démarrer', primary: true }, { action: 'BLOCK', label: 'Signaler un blocage', reason: true }],
  EN_COURS: [{ action: 'SUBMIT', label: 'Soumettre', primary: true }, { action: 'WAIT', label: 'Mettre en attente', reason: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_ATTENTE: [{ action: 'START', label: 'Reprendre', primary: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  BLOQUE: [{ action: 'START', label: 'Débloquer et reprendre', primary: true }],
  A_CORRIGER: [{ action: 'START', label: 'Corriger', primary: true }],
  A_CONTROLER: [],
  EN_VALIDATION: [],
  VALIDE: [],
  TERMINE: [],
  ANNULE: [],
};

export default function DashboardPage() {
  const { user } = useMe();
  const can = useCan();
  const qc = useQueryClient();
  const [pending, setPending] = useState<{ a: Assignment; action: Action } | null>(null);
  const [reason, setReason] = useState('');

  const mine = useQuery({ queryKey: ['me', 'assignments'], queryFn: () => api<Assignment[]>('/me/assignments'), enabled: can('workflow.execute') });
  const attentions = useQuery({ queryKey: ['me', 'attentions'], queryFn: () => api<{ id: string; occurredAt: string; message: string; priority: string; dueAt?: string | null; dossier?: { id: string; reference: string; title: string } | null; from?: { firstName: string; lastName: string } | null }[]>('/me/attentions') });
  const owned = useQuery({ queryKey: ['dossiers', 'owned', user.id], queryFn: () => api<Paged<DossierListItem>>(`/dossiers${qs({ ownerId: user.id, pageSize: 10, sort: 'lastActivityAt' })}`) });

  const transition = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: Action; reason?: string }) => api(`/assignments/${id}/transition`, { method: 'POST', json: { action, reason } }),
    onSuccess: () => {
      setPending(null);
      setReason('');
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });

  const run = (a: Assignment, spec: { action: Action; reason?: boolean }) => {
    if (spec.reason) setPending({ a, action: spec.action });
    else transition.mutate({ id: a.id, action: spec.action });
  };

  const toReview = (mine.data ?? []).filter((a) => a.role !== 'EXECUTANT');
  const toDo = (mine.data ?? []).filter((a) => a.role === 'EXECUTANT');

  return (
    <>
      <PageHeader title={`Bonjour ${user.firstName}`} subtitle="Vos affectations, échéances et alertes" actions={can('dossier.create') && <Link href="/dossiers/new" className="btn-primary">+ Nouveau dossier</Link>} />
      <ErrorBox error={transition.error} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {can('workflow.execute') && (
            <Card title={`Mes tâches (${toDo.length})`}>
              {mine.isLoading ? <Empty>Chargement…</Empty> : toDo.length === 0 ? <Empty>Aucune tâche en cours.</Empty> : (
                <ul className="divide-y divide-slate-100">
                  {toDo.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {a.dossier && <DossierLink id={a.dossier.id} reference={a.dossier.reference} title={a.dossier.title} />}
                          {a.dossier && <PriorityBadge priority={a.dossier.priority} urgent={a.dossier.urgent} />}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>Étape {a.step?.position} · {a.step?.name}</span>
                          <AssignmentStatusBadge status={a.status} />
                          <span>Échéance : <DueDate value={a.dueAt} /></span>
                          {a.correctionCycles > 0 && <span className="text-orange-700">{a.correctionCycles} cycle(s) de correction</span>}
                        </div>
                        {a.statusReason && <div className="mt-1 text-xs italic text-slate-500">Motif : {a.statusReason}</div>}
                        {a.instructions && <div className="mt-1 text-xs text-slate-600">Consignes : {a.instructions}</div>}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {ACTIONS[a.status].map((s) => (
                          <button key={s.action} type="button" className={s.primary ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} disabled={transition.isPending} onClick={() => run(a, s)}>{s.label}</button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {toReview.length > 0 && (
            <Card title={`À contrôler / valider (${toReview.length})`}>
              <ul className="divide-y divide-slate-100">
                {toReview.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="flex-1">
                      {a.dossier && <DossierLink id={a.dossier.id} reference={a.dossier.reference} title={a.dossier.title} />}
                      <div className="text-xs text-slate-500">{roleLabel[a.role]} · Étape {a.step?.position} · {a.step?.name} · <AssignmentStatusBadge status={a.status} /></div>
                    </div>
                    <div className="flex gap-1">
                      {a.status === 'OUVERT' && <button type="button" className="btn-secondary btn-sm" onClick={() => transition.mutate({ id: a.id, action: 'RECEIVE' })}>Accuser réception</button>}
                      {a.dossier && <Link href={`/dossiers/${a.dossier.id}?tab=workflow`} className="btn-primary btn-sm">Ouvrir l’étape</Link>}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Dossiers dont je suis propriétaire" actions={<Link href={`/dossiers?ownerId=${user.id}`} className="text-xs text-brand-700 hover:underline">Tout voir</Link>}>
            {owned.isLoading ? <Empty>Chargement…</Empty> : owned.data?.items.length ? (
              <table className="w-full">
                <thead><tr><th className="th">Dossier</th><th className="th">Statut</th><th className="th">Étape active</th><th className="th">Dernière activité</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {owned.data.items.map((d) => (
                    <tr key={d.id}>
                      <td className="td"><DossierLink id={d.id} reference={d.reference} title={d.title} /></td>
                      <td className="td"><span className="badge bg-slate-100">{d.status}</span></td>
                      <td className="td text-xs">{d.steps[0] ? `${d.steps[0].position}. ${d.steps[0].name}` : '—'}</td>
                      <td className="td text-xs text-slate-500">{relativeTime(d.lastActivityAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>Aucun dossier.</Empty>}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Attention demandée par ma hiérarchie">
            {attentions.data?.length ? (
              <ul className="space-y-3">
                {attentions.data.map((n) => (
                  <li key={n.id} className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
                    <div className="flex items-center justify-between text-xs text-amber-800">
                      <span>{fullName(n.from)} · {relativeTime(n.occurredAt)}</span>
                      <span className="badge bg-amber-200 text-amber-900">{n.priority}</span>
                    </div>
                    <p className="mt-1 text-slate-800">{n.message}</p>
                    {n.dossier && <div className="mt-1"><DossierLink id={n.dossier.id} reference={n.dossier.reference} /></div>}
                    {n.dueAt && <div className="mt-1 text-xs text-slate-500">Attendu pour le {fmtDateTime(n.dueAt)}</div>}
                  </li>
                ))}
              </ul>
            ) : <Empty>Aucune demande.</Empty>}
          </Card>
          <Card title="Mon profil">
            <dl className="space-y-1 text-sm">
              <div><dt className="inline text-slate-500">Niveau : </dt><dd className="inline">{user.hierarchyLevel}</dd></div>
              <div><dt className="inline text-slate-500">Rôles : </dt><dd className="inline">{user.roles.join(', ')}</dd></div>
            </dl>
          </Card>
        </div>
      </div>

      <Modal title={pending ? `${pending.action === 'WAIT' ? 'Mettre en attente' : 'Signaler un blocage'} — motif obligatoire` : ''} open={!!pending} onClose={() => setPending(null)}>
        <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : attente du titre foncier / accès terrain refusé" />
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setPending(null)}>Annuler</button>
          <button type="button" className="btn-primary" disabled={!reason.trim() || transition.isPending} onClick={() => pending && transition.mutate({ id: pending.a.id, action: pending.action, reason })}>Confirmer</button>
        </div>
      </Modal>
    </>
  );
}
