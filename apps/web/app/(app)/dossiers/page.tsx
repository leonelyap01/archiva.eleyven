'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Card, DossierLink, DossierStatusBadge, DueDate, Empty, PageHeader, Pagination, PriorityBadge } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { dossierStatusLabel, fullName, originLabel, relativeTime } from '@/lib/labels';
import type { DossierListItem, DossierStatus, OriginCode, Paged, Ref } from '@/lib/types';

function Registry() {
  const router = useRouter();
  const sp = useSearchParams();
  const can = useCan();
  const params = Object.fromEntries(sp.entries());
  const set = (patch: Record<string, string | undefined>) => {
    const next = { ...params, ...patch };
    if (!('page' in patch)) delete next.page;
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    router.replace(`/dossiers${qs(next)}`);
  };

  const list = useQuery({ queryKey: ['dossiers', params], queryFn: () => api<Paged<DossierListItem>>(`/dossiers${qs({ pageSize: 25, ...params })}`) });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<Ref[]>('/service-types') });

  return (
    <>
      <PageHeader title="Registre des dossiers" subtitle={list.data ? `${list.data.total} dossier(s) dans votre périmètre` : undefined} actions={can('dossier.create') && <Link href="/dossiers/new" className="btn-primary">+ Nouveau dossier</Link>} />
      <Card className="mb-4">
        <div className="grid gap-3 md:grid-cols-6">
          <input className="input md:col-span-2" placeholder="Référence, titre, client, n° foncier…" defaultValue={params.q ?? ''} onKeyDown={(e) => e.key === 'Enter' && set({ q: (e.target as HTMLInputElement).value })} />
          <select className="input" value={params.status ?? ''} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Tous statuts</option>
            {(Object.keys(dossierStatusLabel) as DossierStatus[]).map((s) => <option key={s} value={s}>{dossierStatusLabel[s]}</option>)}
          </select>
          <select className="input" value={params.branchId ?? ''} onChange={(e) => set({ branchId: e.target.value })}>
            <option value="">Toutes succursales</option>
            {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={params.originCode ?? ''} onChange={(e) => set({ originCode: e.target.value })}>
            <option value="">Toutes origines</option>
            {(Object.keys(originLabel) as OriginCode[]).map((o) => <option key={o} value={o}>{originLabel[o]}</option>)}
          </select>
          <select className="input" value={params.serviceTypeId ?? ''} onChange={(e) => set({ serviceTypeId: e.target.value })}>
            <option value="">Toutes prestations</option>
            {services.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={params.overdue === 'true'} onChange={(e) => set({ overdue: e.target.checked ? 'true' : undefined })} /> En retard uniquement</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={params.urgent === 'true'} onChange={(e) => set({ urgent: e.target.checked ? 'true' : undefined })} /> Urgents uniquement</label>
          <select className="input" value={`${params.sort ?? 'createdAt'}:${params.dir ?? 'desc'}`} onChange={(e) => { const [sort, dir] = e.target.value.split(':'); set({ sort, dir }); }}>
            <option value="createdAt:desc">Plus récents</option>
            <option value="lastActivityAt:desc">Dernière activité</option>
            <option value="dueAt:asc">Échéance proche</option>
            <option value="priority:desc">Priorité</option>
            <option value="reference:asc">Référence</option>
          </select>
          {Object.keys(params).length > 0 && <button type="button" className="btn-secondary" onClick={() => router.replace('/dossiers')}>Réinitialiser</button>}
        </div>
      </Card>
      <Card>
        {list.isLoading ? <Empty>Chargement…</Empty> : !list.data?.items.length ? <Empty>Aucun dossier ne correspond.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead><tr><th className="th">Dossier</th><th className="th">Client</th><th className="th">Prestation</th><th className="th">Origine</th><th className="th">Succursale</th><th className="th">Statut</th><th className="th">Priorité</th><th className="th">Étape / responsable</th><th className="th">Échéance</th><th className="th">Activité</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="td"><DossierLink id={d.id} reference={d.reference} /><div className="text-xs text-slate-700">{d.title}</div></td>
                    <td className="td text-sm">{d.client.name}{d.client.firstName ? ` ${d.client.firstName}` : ''}</td>
                    <td className="td text-sm">{d.serviceType.name}</td>
                    <td className="td text-xs">{d.origin ? originLabel[d.origin.code] : '—'}</td>
                    <td className="td text-xs">{d.branch.code}</td>
                    <td className="td"><DossierStatusBadge status={d.status} /></td>
                    <td className="td"><PriorityBadge priority={d.priority} urgent={d.urgent} /></td>
                    <td className="td text-xs">{d.steps[0] ? <>{d.steps[0].position}. {d.steps[0].name}<div className="text-slate-500">{fullName(d.steps[0].responsible)}</div></> : <span className="text-slate-400">—</span>}</td>
                    <td className="td text-xs"><DueDate value={d.dueAt} done={d.status === 'TERMINE' || d.status === 'ANNULE'} /></td>
                    <td className="td text-xs text-slate-500">{relativeTime(d.lastActivityAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <div className="mt-3"><Pagination page={list.data.page} pageCount={list.data.pageCount} onChange={(p) => set({ page: String(p) })} /></div>}
      </Card>
    </>
  );
}

export default function DossiersPage() {
  return <Suspense><Registry /></Suspense>;
}
