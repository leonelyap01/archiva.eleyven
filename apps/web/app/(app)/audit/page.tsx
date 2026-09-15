'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Card, DossierLink, Empty, PageHeader, Pagination } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { eventTypeLabel, fmtDateTime, fullName } from '@/lib/labels';
import type { Paged, TimelineEvent } from '@/lib/types';

export default function AuditPage() {
  const can = useCan();
  const [f, setF] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const events = useQuery({ queryKey: ['audit', f, page], queryFn: () => api<Paged<TimelineEvent>>(`/audit/events${qs({ ...f, page, pageSize: 50 })}`) });
  const verify = useQuery({ queryKey: ['audit', 'verify'], queryFn: () => api<{ ok: boolean; checked: number; brokenSeq: number | null; verifiedAt: string }>('/audit/verify'), enabled: can('audit.verify') });
  const set = (k: string) => (e: { target: { value: string } }) => { setF((s) => ({ ...s, [k]: e.target.value })); setPage(1); };

  return (
    <>
      <PageHeader title="Journal d’audit" subtitle="Événements horodatés serveur, append-only, chaînés par empreinte SHA-256"
        actions={verify.data && <span className={verify.data.ok ? 'badge bg-emerald-100 text-emerald-800' : 'badge bg-red-100 text-red-800'}>{verify.data.ok ? `Chaîne intègre — ${verify.data.checked} événements vérifiés` : `Rupture de chaîne à l’événement #${verify.data.brokenSeq}`}</span>} />
      <Card className="mb-4">
        <div className="grid gap-3 md:grid-cols-5">
          <select className="input" value={f.eventType ?? ''} onChange={set('eventType')}>
            <option value="">Tous types</option>
            {['AUTH', 'ADMIN', 'DOSSIER', 'STEP', 'ASSIGNMENT', 'DECISION', 'SUPERVISION'].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <input className="input" placeholder="Type d’entité (DOSSIER, USER…)" value={f.entityType ?? ''} onChange={set('entityType')} />
          <input className="input" placeholder="Identifiant de dossier (UUID)" value={f.dossierId ?? ''} onChange={set('dossierId')} />
          <input className="input" type="date" value={f.from ?? ''} onChange={set('from')} />
          <input className="input" type="date" value={f.to ?? ''} onChange={set('to')} />
        </div>
      </Card>
      <Card>
        {events.isLoading ? <Empty>Chargement…</Empty> : !events.data?.items.length ? <Empty>Aucun événement.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead><tr><th className="th">#</th><th className="th">Horodatage</th><th className="th">Événement</th><th className="th">Entité</th><th className="th">Acteur</th><th className="th">Détail</th><th className="th">Empreinte</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {events.data.items.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="td font-mono text-xs text-slate-400">{e.seq}</td>
                    <td className="td text-xs">{fmtDateTime(e.occurredAt)}</td>
                    <td className="td text-sm">{eventTypeLabel[e.eventType] ?? e.eventType}</td>
                    <td className="td text-xs">{e.entityType}{e.dossierId && <div><DossierLink id={e.dossierId} reference="dossier" /></div>}</td>
                    <td className="td text-xs">{e.actor && 'firstName' in e.actor ? fullName(e.actor) : '—'}</td>
                    <td className="td max-w-md text-xs text-slate-600"><span className="line-clamp-2">{e.reason && <em>{e.reason} — </em>}{JSON.stringify(e.newState ?? e.oldState ?? {})}</span></td>
                    <td className="td font-mono text-[10px] text-slate-400" title={e.hash}>{e.hash.slice(0, 12)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {events.data && <div className="mt-3"><Pagination page={events.data.page} pageCount={events.data.pageCount} onChange={setPage} /></div>}
      </Card>
    </>
  );
}
