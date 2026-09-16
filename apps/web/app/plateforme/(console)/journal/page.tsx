'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { Card, Empty, ErrorBox, PageHeader, Pagination, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { platformEventLabel, type PlatformEvent } from '@/lib/platform';

export default function PlatformJournalPage() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const events = useQuery({ queryKey: ['platform', 'events', 'all', page], queryFn: () => api<{ items: PlatformEvent[]; total: number; page: number; pageSize: number }>(`/platform/events?page=${page}&pageSize=50`) });
  const verify = useQuery({ queryKey: ['platform', 'verify'], queryFn: () => api<{ valid: boolean; checked: number; firstBrokenSeq: string | null; checkedAt: string }>('/platform/events/verify') });
  const pageCount = events.data ? Math.max(1, Math.ceil(events.data.total / events.data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Journal plateforme" subtitle="Inscriptions, validations, suspensions, changements de formule et connexions des opérateurs — append-only, chaîné SHA-256" />
      {verify.data && (
        <div className={clsx('mb-6 flex items-center gap-3 rounded-xl border px-4 py-3 text-sm', verify.data.valid ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800')}>
          {verify.data.valid ? <ShieldCheck className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
          {verify.data.valid ? `Chaîne d’intégrité vérifiée : ${verify.data.checked} événements, aucune altération.` : `Rupture de la chaîne d’intégrité à l’événement n° ${verify.data.firstBrokenSeq}.`}
        </div>
      )}
      <Card padded={false}>
        {events.isLoading ? <div className="p-4"><Skeleton rows={8} /></div> : events.error ? <div className="p-4"><ErrorBox error={events.error} /></div> : !events.data?.items.length ? <Empty>Aucun événement.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className="th">N°</th><th className="th">Horodatage (serveur)</th><th className="th">Événement</th><th className="th">Cabinet</th><th className="th">Opérateur</th><th className="th">Motif</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {events.data.items.map((e) => (
                  <Fragment key={e.id}>
                    <tr className="tr-hover cursor-pointer" onClick={() => setOpen(open === e.id ? null : e.id)}>
                      <td className="td font-mono text-xs text-slate-500">{e.seq}</td>
                      <td className="td whitespace-nowrap text-xs">{new Date(e.occurredAt).toLocaleString('fr-FR')}</td>
                      <td className="td font-medium">{platformEventLabel[e.eventType] ?? e.eventType}</td>
                      <td className="td">{e.tenant ? <Link className="link" href={`/plateforme/cabinets/${e.tenant.id}`} onClick={(ev) => ev.stopPropagation()}>{e.tenant.name}</Link> : '—'}</td>
                      <td className="td text-xs">{e.actor ? `${e.actor.firstName} ${e.actor.lastName}` : '—'}</td>
                      <td className="td text-xs text-slate-600">{e.reason ?? ''}</td>
                    </tr>
                    {open === e.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="grid gap-3 text-xs md:grid-cols-2">
                            <div><div className="eyebrow mb-1">Avant</div><pre className="overflow-x-auto rounded-lg bg-white p-2">{JSON.stringify(e.oldState, null, 2) ?? '—'}</pre></div>
                            <div><div className="eyebrow mb-1">Après</div><pre className="overflow-x-auto rounded-lg bg-white p-2">{JSON.stringify(e.newState, null, 2) ?? '—'}</pre></div>
                            <div className="md:col-span-2 font-mono text-[11px] break-all text-slate-500">{e.eventType} · IP {e.ip ?? '—'} · empreinte {e.hash}</div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {events.data && <div className="border-t border-slate-100 px-4 py-2"><Pagination page={page} pageCount={pageCount} total={events.data.total} onChange={setPage} /></div>}
      </Card>
    </>
  );
}
