'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Bell, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { categoryClass, categoryLabel, relativeTime } from '@/lib/labels';
import type { Notification, Paged } from '@/lib/types';

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const qc = useQueryClient();
  const count = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api<{ unread: number; byPriority: Record<string, number> }>('/me/notifications/count'), refetchInterval: 30_000 });
  const recent = useQuery({ queryKey: ['notifications', 'recent'], queryFn: () => api<Paged<Notification> & { unread: number }>('/me/notifications?pageSize=8'), enabled: open });
  const read = useMutation({ mutationFn: (id: string) => api(`/me/notifications/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readAll = useMutation({ mutationFn: () => api('/me/notifications/read-all', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const unread = count.data?.unread ?? 0;
  const critical = (count.data?.byPriority?.CRITIQUE ?? 0) + (count.data?.byPriority?.HAUTE ?? 0);

  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn-ghost btn-icon relative" onClick={() => setOpen((o) => !o)} aria-label={`Notifications (${unread} non lues)`} aria-expanded={open}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className={clsx('absolute -top-0.5 -right-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white', critical > 0 ? 'bg-red-600' : 'bg-brand-600')}>{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            <button type="button" className="btn-ghost btn-xs" onClick={() => readAll.mutate()} disabled={unread === 0}><CheckCheck className="h-3.5 w-3.5" /> Tout marquer lu</button>
          </div>
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
            {recent.data?.items.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-400">Aucune notification.</li>}
            {recent.data?.items.map((n) => (
              <li key={n.id}>
                <button type="button" className={clsx('flex w-full gap-3 px-4 py-3 text-left transition hover:bg-slate-50', !n.readAt && 'bg-brand-50/40')}
                  onClick={() => { if (!n.readAt) read.mutate(n.id); setOpen(false); if (n.link) router.push(n.link); }}>
                  <span className={clsx('mt-1 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : n.priority === 'CRITIQUE' || n.priority === 'HAUTE' ? 'bg-red-500' : 'bg-brand-500')} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className={clsx('rounded px-1.5 py-0.5 text-[10px] font-semibold', categoryClass[n.category])}>{categoryLabel[n.category]}</span><span className="text-[11px] text-slate-400">{relativeTime(n.createdAt)}</span></span>
                    <span className={clsx('mt-0.5 block text-sm leading-snug', n.readAt ? 'text-slate-600' : 'font-medium text-slate-900')}>{n.title}</span>
                    {n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-slate-500">{n.body}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Link href="/notifications" onClick={() => setOpen(false)} className="block border-t border-slate-100 px-4 py-2.5 text-center text-sm font-medium text-brand-700 hover:bg-slate-50">Voir toutes les notifications</Link>
        </div>
      )}
    </div>
  );
}
