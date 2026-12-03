'use client';

import { useQuery } from '@tanstack/react-query';
import { AlarmClock, AlertTriangle, Inbox, UserCheck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { MailCreateModal, MailDetailModal, MailTable } from '@/components/mail';
import { Card, Kpi, PageHeader, Pagination, Skeleton, Tabs } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { mailStatusLabel } from '@/lib/labels';
import type { MailDirection, MailItem, MailStatus, MailSummary, Paged } from '@/lib/types';

export default function MailPage() {
  return <Suspense><Register /></Suspense>;
}

/** Registre du courrier arrivée et départ (CDC ARCHIVA v2.2 §15.3). */
function Register() {
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const direction = (params.get('sens') === 'depart' ? 'DEPART' : 'ARRIVEE') as MailDirection;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<MailStatus | ''>('');
  const [filter, setFilter] = useState<'all' | 'mine' | 'overdue'>('all');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState<MailDirection | null>(null);
  const openId = params.get('mail');
  const setOpen = (id: string | null) => router.replace(`/courrier${qs({ sens: direction === 'DEPART' ? 'depart' : undefined, mail: id })}`);
  const summary = useQuery({ queryKey: ['mail', 'summary'], queryFn: () => api<MailSummary>('/mail/summary') });
  const list = useQuery({
    queryKey: ['mail', 'list', direction, q, status, filter, page],
    queryFn: () => api<Paged<MailItem>>(`/mail${qs({ direction, q: q || undefined, status: status || undefined, mine: filter === 'mine' ? 'true' : undefined, overdue: filter === 'overdue' ? 'true' : undefined, page, pageSize: 25 })}`),
  });
  const statuses: MailStatus[] = direction === 'ARRIVEE' ? ['A_TRAITER', 'EN_COURS', 'REPONDU', 'CLASSE'] : ['A_TRAITER', 'ENVOYE', 'CLASSE'];
  const pick = (f: typeof filter) => { setFilter(filter === f ? 'all' : f); setPage(1); if (direction !== 'ARRIVEE') router.replace('/courrier'); };

  return (
    <div className="space-y-6">
      <PageHeader title="Courrier" subtitle="Registre arrivée et départ : numérisation, imputation, délai de réponse et preuves de dépôt."
        actions={can('mail.manage') && <div className="flex gap-2"><button type="button" className="btn-primary" onClick={() => setCreating('ARRIVEE')}>Courrier arrivé</button><button type="button" className="btn-secondary" onClick={() => setCreating('DEPART')}>Courrier départ</button></div>} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi icon={Inbox} value={summary.data?.toProcess ?? '—'} label="À traiter" onClick={() => { setStatus(status === 'A_TRAITER' ? '' : 'A_TRAITER'); setFilter('all'); setPage(1); }} active={status === 'A_TRAITER'} />
        <Kpi icon={UserCheck} value={summary.data?.mine ?? '—'} label="Imputés à moi, en attente" onClick={() => pick('mine')} active={filter === 'mine'} />
        <Kpi icon={AlarmClock} value={summary.data?.dueSoon ?? '—'} label="Réponses bientôt dues" tone="amber" />
        <Kpi icon={AlertTriangle} value={summary.data?.overdue ?? '—'} label="Réponses en retard" tone="red" onClick={() => pick('overdue')} active={filter === 'overdue'} />
      </div>
      <Card padded={false}>
        <div className="px-5 pt-3"><Tabs current={direction === 'DEPART' ? 'depart' : 'arrivee'} hrefFor={(k) => `/courrier${qs({ sens: k === 'depart' ? 'depart' : undefined })}`} tabs={[{ key: 'arrivee', label: 'Arrivée' }, { key: 'depart', label: 'Départ' }]} /></div>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <input className="input max-w-sm" placeholder="N°, objet, correspondant, référence, dossier…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <select className="input max-w-[180px]" value={status} onChange={(e) => { setStatus(e.target.value as MailStatus | ''); setPage(1); }}>
            <option value="">Tous les statuts</option>{statuses.map((s) => <option key={s} value={s}>{mailStatusLabel[s]}</option>)}
          </select>
        </div>
        {list.isLoading ? <Skeleton rows={6} className="p-5" /> : <MailTable items={list.data?.items ?? []} showDossier onOpen={(m) => setOpen(m.id)} />}
        {list.data && <div className="p-3"><Pagination page={page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} /></div>}
      </Card>
      {creating && <MailCreateModal direction={creating} onClose={() => setCreating(null)} onCreated={(m) => setOpen(m.id)} />}
      {openId && <MailDetailModal id={openId} onClose={() => setOpen(null)} />}
    </div>
  );
}
