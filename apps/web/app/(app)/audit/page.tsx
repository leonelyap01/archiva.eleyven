'use client';

import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { Card, DossierLink, Empty, PageHeader, Pagination, Skeleton, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { eventTypeLabel, fmtDateTime } from '@/lib/labels';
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
      <PageHeader title="Journal d’audit" subtitle="Événements horodatés serveur, append-only, chaînés par empreinte SHA-256 (CDC §21)"
        actions={verify.data && (verify.data.ok
          ? <span className="badge h-9 border-emerald-200 bg-emerald-50 px-3 text-emerald-800"><ShieldCheck className="h-4 w-4" /> Chaîne intègre — {verify.data.checked.toLocaleString('fr-FR')} événements vérifiés</span>
          : <span className="badge h-9 border-red-200 bg-red-50 px-3 text-red-800"><ShieldX className="h-4 w-4" /> Rupture de chaîne à l’événement #{verify.data.brokenSeq}</span>)} />
      <Card className="mb-4">
        <div className="grid gap-3 md:grid-cols-5">
          <select className="input" value={f.eventType ?? ''} onChange={set('eventType')} aria-label="Type d’événement">
            <option value="">Tous les types</option>
            {['AUTH', 'ADMIN', 'DOSSIER', 'STEP', 'ASSIGNMENT', 'DECISION', 'SUPERVISION', 'ESCALATION'].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <input className="input" placeholder="Type d’entité (DOSSIER, USER…)" value={f.entityType ?? ''} onChange={set('entityType')} aria-label="Type d’entité" />
          <input className="input" placeholder="Identifiant de dossier (UUID)" value={f.dossierId ?? ''} onChange={set('dossierId')} aria-label="Identifiant de dossier" />
          <input className="input" type="date" value={f.from ?? ''} onChange={set('from')} aria-label="Du" />
          <input className="input" type="date" value={f.to ?? ''} onChange={set('to')} aria-label="Au" />
        </div>
      </Card>
      <Card padded={false}>
        {events.isLoading ? <Skeleton rows={8} className="p-5" /> : !events.data?.items.length ? <Empty>Aucun événement pour ces critères.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px]">
              <thead><tr><th className="th">#</th><th className="th">Horodatage</th><th className="th">Événement</th><th className="th">Entité</th><th className="th">Acteur</th><th className="th">Détail</th><th className="th">Empreinte</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {events.data.items.map((e) => (
                  <tr key={e.id} className="tr-hover align-top">
                    <td className="td font-mono text-xs text-slate-400">{e.seq}</td>
                    <td className="td text-xs whitespace-nowrap">{fmtDateTime(e.occurredAt)}</td>
                    <td className="td"><div className="font-medium text-slate-900">{eventTypeLabel[e.eventType] ?? e.eventType}</div><div className="font-mono text-[10px] text-slate-400">{e.eventType}</div></td>
                    <td className="td text-xs">{e.entityType}{e.dossierId && <div><DossierLink id={e.dossierId} reference="→ dossier" /></div>}</td>
                    <td className="td">{e.actor && 'firstName' in e.actor ? <UserChip user={e.actor} /> : <span className="text-xs text-slate-400">Système</span>}</td>
                    <td className="td max-w-md text-xs text-slate-600"><span className="line-clamp-2">{e.reason && <em>{e.reason} — </em>}{JSON.stringify(e.newState ?? e.oldState ?? {})}</span></td>
                    <td className="td font-mono text-[10px] text-slate-400" title={e.hash}>{e.hash.slice(0, 12)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {events.data && <Pagination page={events.data.page} pageCount={events.data.pageCount} total={events.data.total} onChange={setPage} />}
      </Card>
    </>
  );
}
