'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Building2, CircleCheck, Hourglass, PauseCircle, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Empty, ErrorBox, Kpi, PageHeader, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { accessLabel, fmtDate, tenantStatusClass, tenantStatusLabel, type TenantRow } from '@/lib/platform';
import type { TenantStatus } from '@/lib/types';

interface Stats { byStatus: Partial<Record<TenantStatus, number>>; activeByPlan: Record<string, number>; expiringSoon: number }
const FILTERS: { key: TenantStatus | ''; label: string }[] = [
  { key: '', label: 'Tous' },
  { key: 'PENDING', label: 'À valider' },
  { key: 'ACTIVE', label: 'Actifs' },
  { key: 'SUSPENDED', label: 'Suspendus' },
  { key: 'REJECTED', label: 'Refusés' },
  { key: 'ARCHIVED', label: 'Résiliés' },
];

export default function TenantsPage() {
  const [status, setStatus] = useState<TenantStatus | ''>('');
  const [q, setQ] = useState('');
  const stats = useQuery({ queryKey: ['platform', 'stats'], queryFn: () => api<Stats>('/platform/stats') });
  const list = useQuery({ queryKey: ['platform', 'tenants', status, q], queryFn: () => api<TenantRow[]>(`/platform/tenants${qs({ status, q })}`) });
  const s = stats.data?.byStatus ?? {};
  const n = (v: number | undefined) => (stats.data ? (v ?? 0) : '—');

  return (
    <>
      <PageHeader title="Organisations & Cabinets" subtitle="Inscriptions, secteurs métier, abonnements et état des espaces clients ARCHIVA" />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Hourglass} tone="amber" value={n(s.PENDING)} label="Inscriptions à valider" onClick={() => setStatus('PENDING')} active={status === 'PENDING'} />
        <Kpi icon={CircleCheck} tone="brand" value={n(s.ACTIVE)} label="Espaces actifs" hint={Object.entries(stats.data?.activeByPlan ?? {}).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ') || undefined} onClick={() => setStatus('ACTIVE')} active={status === 'ACTIVE'} />
        <Kpi icon={AlertTriangle} tone="red" value={n(stats.data?.expiringSoon)} label="Échéances proches" hint="Essai ≤ 7 j · abonnement ≤ 15 j" />
        <Kpi icon={PauseCircle} tone="slate" value={n(s.SUSPENDED)} label="Espaces suspendus" onClick={() => setStatus('SUSPENDED')} active={status === 'SUSPENDED'} />
      </div>

      <section className="card">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 md:flex-row md:items-center">
          <div className="flex flex-wrap gap-1" role="tablist">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" role="tab" aria-selected={status === f.key} onClick={() => setStatus(f.key)} className={clsx('rounded-full px-3 py-1 text-xs font-medium', status === f.key ? 'bg-ink-950 text-white' : 'text-slate-600 hover:bg-slate-100')}>
                {f.label}{f.key && s[f.key] ? <span className="ml-1 opacity-70">{s[f.key]}</span> : null}
              </button>
            ))}
          </div>
          <label className="relative md:ml-auto md:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" placeholder="Nom, code, ville, n° Ordre, e-mail…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher un cabinet" />
          </label>
        </div>
        {list.isLoading ? (
          <div className="p-4"><Skeleton rows={5} /></div>
        ) : list.error ? (
          <div className="p-4"><ErrorBox error={list.error} /></div>
        ) : !list.data?.length ? (
          <Empty icon={Building2}>Aucun cabinet pour ce filtre.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr><th className="th">Organisation</th><th className="th">Secteur</th><th className="th">N° Ordre / Agr.</th><th className="th">Administrateur</th><th className="th">Formule</th><th className="th">Échéance</th><th className="th">Statut</th><th className="th">Inscrit le</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((t) => {
                  const due = t.plan === 'ESSAI' ? t.trialEndsAt : t.paidUntil;
                  const left = t.plan === 'ESSAI' ? t.trialDaysLeft : t.subscriptionDaysLeft;
                  return (
                    <tr key={t.id} className="tr-hover">
                      <td className="td">
                        <Link href={`/plateforme/cabinets/${t.id}`} className="font-medium text-slate-900 hover:underline">{t.name}</Link>
                        <div className="text-xs text-slate-500"><span className="font-mono">{t.slug}</span>{t.city ? ` · ${t.city}` : ''}</div>
                      </td>
                      <td className="td text-xs"><span className="badge badge-slate">{t.sectorLabel ?? t.sector}</span></td>
                      <td className="td font-mono text-xs">{t.orderNumber ?? '—'}</td>
                      <td className="td"><div>{t.adminName ?? '—'}</div><div className="text-xs text-slate-500">{t.adminEmail ?? t.contactEmail}</div></td>
                      <td className="td">{t.planLabel}{t.maxUsers ? <div className="text-xs text-slate-500">{t.maxUsers} util.</div> : null}</td>
                      <td className="td">
                        {t.status === 'ACTIVE' && due ? <span className={clsx(left !== null && left <= 7 && 'font-medium text-red-700')}>{fmtDate(due)}{left !== null && <span className="block text-xs text-slate-500">{left >= 0 ? `J-${left}` : `échu depuis ${-left} j`}</span>}</span> : '—'}
                      </td>
                      <td className="td">
                        <span className={clsx('badge', tenantStatusClass[t.status])}><span className="badge-dot" />{tenantStatusLabel[t.status]}</span>
                        {t.status === 'ACTIVE' && t.access !== 'OK' && <div className="mt-1 text-xs text-red-700">{accessLabel[t.access]}</div>}
                        {t.provisioningError && <div className="mt-1 text-xs text-red-700">Erreur de provisionnement</div>}
                      </td>
                      <td className="td text-xs text-slate-500">{fmtDate(t.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
