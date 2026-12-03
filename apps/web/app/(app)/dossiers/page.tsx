'use client';

import { useQuery } from '@tanstack/react-query';
import { BarChart3, FolderSearch, RotateCcw, Search, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Card, DossierLink, DossierStateBadge, DueDate, Empty, PageHeader, Pagination, PriorityBadge, Skeleton, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { ALL_DOSSIER_STATES, dossierStateInfo, dossierStatusLabel, fmtDate, originLabel, priorityLabel, relativeTime } from '@/lib/labels';
import type { DossierListItem, DossierStatus, OriginCode, Paged, Priority, Ref } from '@/lib/types';

/** Regroupements d'états proposés dans le filtre, en plus de chaque état E01–E25. */
const STATE_GROUPS: { value: string; label: string }[] = [
  { value: 'EN_ATTENTE,ATTENTE_TIERS,SUSPENDU', label: 'Attentes et suspensions' },
  { value: 'LITIGE,REJETE,CORRECTION_DEMANDEE', label: 'Litiges, rejets, corrections' },
  { value: 'CONTROLE_QUALITE,ATTENTE_SIGNATURE', label: 'Contrôle et signature' },
  { value: 'LIVRE,ACCOMPAGNEMENT,EN_GARANTIE', label: 'Livrés non clos' },
];

function Registry() {
  const router = useRouter();
  const sp = useSearchParams();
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
  const filtered = Object.keys(params).filter((k) => !['page', 'sort', 'dir'].includes(k)).length > 0;

  return (
    <>
      <PageHeader title="Registre des dossiers" subtitle={list.data ? `${list.data.total} dossier${list.data.total > 1 ? 's' : ''} dans votre périmètre` : 'Recherche, filtres et suivi'} />
      <Card className="mb-4">
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
          <label className="relative xl:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" placeholder="Référence, titre, client, n° foncier…" defaultValue={params.q ?? ''} onKeyDown={(e) => e.key === 'Enter' && set({ q: (e.target as HTMLInputElement).value })} aria-label="Recherche" />
          </label>
          <select className="input" value={params.status ?? ''} onChange={(e) => set({ status: e.target.value })} aria-label="Statut">
            <option value="">Tous les statuts</option>
            {(Object.keys(dossierStatusLabel) as DossierStatus[]).map((s) => <option key={s} value={s}>{dossierStatusLabel[s]}</option>)}
          </select>
          <select className="input" value={params.state ?? ''} onChange={(e) => set({ state: e.target.value })} aria-label="État">
            <option value="">Tous les états</option>
            <optgroup label="Regroupements">
              {STATE_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </optgroup>
            <optgroup label="États (CDC §6.2)">
              {ALL_DOSSIER_STATES.map((s) => <option key={s} value={s}>{dossierStateInfo[s].code} {dossierStateInfo[s].label}</option>)}
            </optgroup>
          </select>
          <select className="input" value={params.branchId ?? ''} onChange={(e) => set({ branchId: e.target.value })} aria-label="Agence">
            <option value="">Toutes les agences</option>
            {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" value={params.originCode ?? ''} onChange={(e) => set({ originCode: e.target.value })} aria-label="Origine">
            <option value="">Toutes les origines</option>
            {(Object.keys(originLabel) as OriginCode[]).map((o) => <option key={o} value={o}>{originLabel[o]}</option>)}
          </select>
          <select className="input" value={params.serviceTypeId ?? ''} onChange={(e) => set({ serviceTypeId: e.target.value })} aria-label="Prestation">
            <option value="">Toutes les prestations</option>
            {services.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand-600" checked={params.overdue === 'true'} onChange={(e) => set({ overdue: e.target.checked ? 'true' : undefined })} /> En retard uniquement</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand-600" checked={params.urgent === 'true'} onChange={(e) => set({ urgent: e.target.checked ? 'true' : undefined })} /> Urgents uniquement</label>
          <select className="input ml-auto w-auto" value={`${params.sort ?? 'createdAt'}:${params.dir ?? 'desc'}`} onChange={(e) => { const [sort, dir] = e.target.value.split(':'); set({ sort, dir }); }} aria-label="Tri">
            <option value="createdAt:desc">Plus récents</option>
            <option value="lastActivityAt:desc">Dernière activité</option>
            <option value="dueAt:asc">Échéance proche</option>
            <option value="priority:desc">Priorité</option>
            <option value="reference:asc">Référence</option>
          </select>
          {filtered && <button type="button" className="btn-ghost btn-sm" onClick={() => router.replace('/dossiers')}><RotateCcw className="h-3.5 w-3.5" /> Réinitialiser</button>}
        </div>
      </Card>
      {(params.periodFrom || params.periodTo || params.ownerId || params.orgUnitId || params.clientId || params.priority) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="flex items-center gap-1 text-slate-500"><BarChart3 className="h-4 w-4" /> Filtres issus du reporting :</span>
          {(params.periodFrom || params.periodTo) && <Chip onClear={() => set({ periodFrom: undefined, periodTo: undefined })}>Actifs {params.periodFrom ? `du ${fmtDate(params.periodFrom)}` : ''} {params.periodTo ? `au ${fmtDate(params.periodTo)}` : ''}</Chip>}
          {params.ownerId && <Chip onClear={() => set({ ownerId: undefined })}>Propriétaire sélectionné</Chip>}
          {params.orgUnitId && <Chip onClear={() => set({ orgUnitId: undefined })}>Unité sélectionnée</Chip>}
          {params.clientId && <Chip onClear={() => set({ clientId: undefined })}>Client sélectionné</Chip>}
          {params.priority && <Chip onClear={() => set({ priority: undefined })}>Priorité {priorityLabel[params.priority as Priority] ?? params.priority}</Chip>}
        </div>
      )}
      <Card padded={false}>
        {list.isLoading ? <Skeleton rows={6} className="p-5" /> : !list.data?.items.length ? <Empty icon={FolderSearch}>Aucun dossier ne correspond à ces critères.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead><tr><th className="th">Dossier</th><th className="th">Client</th><th className="th">Prestation</th><th className="th">Origine</th><th className="th">État</th><th className="th">Étape active · responsable</th><th className="th">Échéance</th><th className="th">Activité</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((d) => (
                  <tr key={d.id} className="tr-hover">
                    <td className="td"><div className="flex flex-col gap-1"><DossierLink id={d.id} reference={d.reference} title={d.title} /><span className="flex gap-1"><PriorityBadge priority={d.priority} urgent={d.urgent} /><span className="badge border-slate-200 bg-slate-50 text-slate-500">{d.branch.code}</span></span></div></td>
                    <td className="td">{d.client.name}{d.client.firstName ? ` ${d.client.firstName}` : ''}</td>
                    <td className="td">{d.serviceType.name}</td>
                    <td className="td text-xs text-slate-600">{d.origin ? originLabel[d.origin.code] : '—'}</td>
                    <td className="td"><div className="flex flex-col gap-0.5"><DossierStateBadge state={d.state} resumeState={d.resumeState} />{d.resumeState && <span className="text-[11px] text-slate-500">reprise : {dossierStateInfo[d.resumeState].label.toLowerCase()}</span>}</div></td>
                    <td className="td">{d.steps[0] ? <UserChip user={d.steps[0].responsible} meta={`${d.steps[0].position}. ${d.steps[0].name}`} /> : <span className="text-slate-400">—</span>}</td>
                    <td className="td"><DueDate value={d.dueAt} done={d.status === 'TERMINE' || d.status === 'ANNULE'} /></td>
                    <td className="td text-xs text-slate-500">{relativeTime(d.lastActivityAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} pageCount={list.data.pageCount} total={list.data.total} onChange={(p) => set({ page: String(p) })} />}
      </Card>
    </>
  );
}

function Chip({ children, onClear }: { children: React.ReactNode; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pr-1 pl-2.5 text-xs font-medium text-brand-800 ring-1 ring-brand-200 ring-inset">
      {children}
      <button type="button" className="rounded-full p-0.5 hover:bg-brand-100" onClick={onClear} aria-label="Retirer le filtre"><X className="h-3 w-3" /></button>
    </span>
  );
}

export default function DossiersPage() {
  return <Suspense><Registry /></Suspense>;
}
