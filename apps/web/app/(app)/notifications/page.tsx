'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BellOff, CheckCheck, ExternalLink, Mail, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card, Empty, PageHeader, Pagination, Skeleton, Tabs } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { categoryClass, categoryLabel, fmtDateTime, relativeTime } from '@/lib/labels';
import type { Notification, NotificationCategory, Paged } from '@/lib/types';

const CATS: NotificationCategory[] = ['DOSSIER', 'WORKFLOW', 'CONTROLE', 'VALIDATION', 'ESCALADE', 'ATTENTION', 'SYSTEME'];

export default function NotificationsPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const [tab, setTab] = useState<'unread' | 'all'>('unread');
  const [category, setCategory] = useState<NotificationCategory | ''>('');
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['notifications', 'list', tab, category, page], queryFn: () => api<Paged<Notification> & { unread: number }>(`/me/notifications${qs({ unread: tab === 'unread' ? 'true' : undefined, category, page, pageSize: 25 })}`) });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const read = useMutation({ mutationFn: (id: string) => api(`/me/notifications/${id}/read`, { method: 'POST' }), onSuccess: invalidate });
  const readAll = useMutation({ mutationFn: () => api('/me/notifications/read-all', { method: 'POST' }), onSuccess: invalidate });

  return (
    <>
      <PageHeader title="Notifications" subtitle={list.data ? `${list.data.unread} non lue${list.data.unread > 1 ? 's' : ''}` : undefined}
        actions={<><Link href="/account/notifications" className="btn-secondary"><Settings2 className="h-4 w-4" /> Préférences</Link><button type="button" className="btn-primary" onClick={() => readAll.mutate()} disabled={!list.data?.unread}><CheckCheck className="h-4 w-4" /> Tout marquer lu</button></>} />
      <Tabs tabs={[{ key: 'unread', label: 'Non lues', count: list.data?.unread }, { key: 'all', label: 'Toutes' }]} current={tab} onChange={(k) => { setTab(k as 'unread' | 'all'); setPage(1); }} />
      <div className="mb-4 flex flex-wrap gap-1.5">
        <button type="button" className={clsx('badge cursor-pointer', category === '' ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')} onClick={() => { setCategory(''); setPage(1); }}>Toutes catégories</button>
        {CATS.map((c) => <button key={c} type="button" className={clsx('badge cursor-pointer', category === c ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')} onClick={() => { setCategory(c); setPage(1); }}>{categoryLabel[c]}</button>)}
      </div>
      <Card padded={false}>
        {list.isLoading ? <Skeleton rows={5} className="p-4" /> : !list.data?.items.length ? <Empty icon={BellOff}>{tab === 'unread' ? 'Vous êtes à jour : aucune notification non lue.' : 'Aucune notification.'}</Empty> : (
          <ul className="divide-y divide-slate-100">
            {list.data.items.map((n) => (
              <li key={n.id} className={clsx('flex gap-4 px-5 py-4 transition', !n.readAt && 'bg-brand-50/40')}>
                <span className={clsx('mt-2 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-slate-200' : n.priority === 'CRITIQUE' || n.priority === 'HAUTE' ? 'bg-red-500' : 'bg-brand-500')} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className={clsx('rounded px-1.5 py-0.5 font-semibold', categoryClass[n.category])}>{categoryLabel[n.category]}</span>
                    <span title={fmtDateTime(n.createdAt)}>{relativeTime(n.createdAt)}</span>
                    {n.priority !== 'NORMALE' && <span className={clsx('badge', n.priority === 'CRITIQUE' ? 'border-red-200 bg-red-50 text-red-800' : n.priority === 'HAUTE' ? 'border-orange-200 bg-orange-50 text-orange-800' : 'border-slate-200 text-slate-500')}>{n.priority}</span>}
                    {n.emailStatus === 'SENT' && <span className="inline-flex items-center gap-1 text-slate-400" title="E-mail envoyé"><Mail className="h-3 w-3" /> e-mail</span>}
                  </div>
                  <div className={clsx('mt-1 text-sm', n.readAt ? 'text-slate-700' : 'font-medium text-slate-900')}>{n.title}</div>
                  {n.body && <p className="mt-0.5 text-xs whitespace-pre-line text-slate-500">{n.body}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {n.link && <button type="button" className="btn-secondary btn-xs" onClick={() => { if (!n.readAt) read.mutate(n.id); router.push(n.link!); }}><ExternalLink className="h-3 w-3" /> Ouvrir</button>}
                  {!n.readAt && <button type="button" className="btn-ghost btn-xs" onClick={() => read.mutate(n.id)}>Marquer lu</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {list.data && <Pagination page={list.data.page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} />}
      </Card>
    </>
  );
}
