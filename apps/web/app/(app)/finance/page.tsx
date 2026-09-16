'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Banknote, Clock, Coins, Download, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Card, DossierLink, Empty, Kpi, PageHeader, Pagination, Skeleton, Tabs } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtPct, invoiceStatusClass, invoiceStatusLabel } from '@/lib/labels';
import type { BudgetRisk, FinanceOverview, Invoice, InvoiceStatus, Paged, ReportRow } from '@/lib/types';

const GROUPS: { key: string; label: string }[] = [
  { key: 'serviceType', label: 'Prestation' },
  { key: 'client', label: 'Client' },
  { key: 'branch', label: 'Succursale' },
  { key: 'origin', label: 'Origine' },
  { key: 'orgUnit', label: 'Unité' },
  { key: 'owner', label: 'Propriétaire' },
  { key: 'status', label: 'Statut' },
];

/** Reporting financier (E11/E12/E14) : KPI, rentabilité multi-axes, factures et export comptable. */
export default function FinancePage() {
  const can = useCan();
  const [tab, setTab] = useState<'report' | 'invoices' | 'risk'>('report');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [groupBy, setGroupBy] = useState('serviceType');
  const [status, setStatus] = useState<InvoiceStatus | 'overdue' | ''>('');
  const [page, setPage] = useState(1);

  const ov = useQuery({ queryKey: ['finance', 'overview', range], queryFn: () => api<FinanceOverview>(`/finance/overview${qs(range)}`), enabled: can('finance.report') });
  const report = useQuery({ queryKey: ['finance', 'report', groupBy, range], queryFn: () => api<ReportRow[]>(`/finance/report${qs({ groupBy, ...range })}`), enabled: can('finance.report') && tab === 'report' });
  const invoices = useQuery({ queryKey: ['invoices', status, page], queryFn: () => api<Paged<Invoice>>(`/invoices${qs({ status: status && status !== 'overdue' ? status : undefined, overdue: status === 'overdue' ? 'true' : undefined, page, pageSize: 25 })}`), enabled: tab === 'invoices' });
  const risk = useQuery({ queryKey: ['finance', 'risk'], queryFn: () => api<BudgetRisk[]>('/finance/budget-at-risk'), enabled: tab === 'risk' });
  const o = ov.data;

  return (
    <>
      <PageHeader title="Finances et rentabilité" subtitle="Centre de coûts par dossier, facturation, encaissements et marge (CDC §14–15)"
        actions={<div className="flex items-center gap-2"><input className="input w-36" type="date" value={range.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value || undefined })} aria-label="Du" /><input className="input w-36" type="date" value={range.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value || undefined })} aria-label="Au" />{can('finance.export') && <a className="btn-secondary" href={`/api/finance/export/invoices.csv${qs(range)}`}><Download className="h-4 w-4" /> Export CSV</a>}</div>} />

      {can('finance.report') && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi icon={Wallet} tone="slate" value={o ? fmtMoney(o.budget) : '…'} label="Budget" hint={o ? `${o.dossiers} dossier(s)` : undefined} />
          <Kpi icon={Coins} tone="brand" value={o ? fmtMoney(o.totalCost) : '…'} label="Coût total réel" hint={o ? `dont personnel ${fmtMoney(o.laborCost)}` : undefined} />
          <Kpi icon={Receipt} tone="sky" value={o ? fmtMoney(o.invoiced) : '…'} label="Facturé" />
          <Kpi icon={Banknote} tone={o && o.outstanding > 0 ? 'amber' : 'brand'} value={o ? fmtMoney(o.collected) : '…'} label="Encaissé" hint={o ? `reste dû ${fmtMoney(o.outstanding)}${o.averageCollectionDays !== null ? ` · ${o.averageCollectionDays} j en moyenne` : ''}` : undefined} />
          <Kpi icon={TrendingUp} tone={o && o.grossMargin < 0 ? 'red' : 'brand'} value={o ? fmtMoney(o.grossMargin) : '…'} label="Marge brute" hint={o && o.invoiced > 0 ? `taux ${fmtPct((o.grossMargin / o.invoiced) * 100)}` : undefined} />
          <Kpi icon={AlertTriangle} tone={o && (o.overdueInvoices > 0 || o.dossiersOverBudget > 0) ? 'red' : 'slate'} value={o ? o.overdueInvoices : '…'} label="Factures échues" hint={o ? `${fmtMoney(o.overdueAmount)} · ${o.dossiersOverBudget} budget(s) à risque` : undefined} />
        </div>
      )}

      <Tabs current={tab} onChange={(k) => setTab(k as typeof tab)} tabs={[{ key: 'report', label: 'Rentabilité par axe' }, { key: 'invoices', label: 'Factures' }, { key: 'risk', label: 'Budgets à risque', count: o?.dossiersOverBudget }]} />

      {tab === 'report' && (
        <Card title="Analyse de rentabilité" subtitle="Budget, coûts, facturation, encaissement et marge agrégés" padded={false} actions={<select className="input h-8 w-auto text-xs" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} aria-label="Axe d’analyse">{GROUPS.map((g) => <option key={g.key} value={g.key}>Par {g.label.toLowerCase()}</option>)}</select>}>
          {report.isLoading ? <Skeleton rows={5} className="p-5" /> : !report.data?.length ? <Empty icon={Coins}>Aucune donnée sur la période.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px]">
                <thead><tr><th className="th">{GROUPS.find((g) => g.key === groupBy)?.label}</th><th className="th text-right">Dossiers</th><th className="th text-right">Budget</th><th className="th text-right">Engagé</th><th className="th text-right">Réel</th><th className="th text-right">Coût moyen</th><th className="th text-right">Facturé</th><th className="th text-right">Encaissé</th><th className="th text-right">Marge</th><th className="th text-right">Taux</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {report.data.map((r) => (
                    <tr key={r.key} className="tr-hover">
                      <td className="td font-medium text-slate-900">{r.label}</td>
                      <td className="td text-right tabular-nums">{r.dossiers}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(r.budget)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(r.committed)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(r.totalCost)}</td>
                      <td className="td text-right tabular-nums text-slate-500">{fmtMoney(r.averageCostPerDossier)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(r.invoiced)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(r.collected)}</td>
                      <td className={clsx('td text-right font-medium tabular-nums', r.grossMargin < 0 ? 'text-red-700' : 'text-emerald-700')}>{fmtMoney(r.grossMargin)}</td>
                      <td className="td text-right tabular-nums">{fmtPct(r.marginRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'invoices' && (
        <Card title="Factures" padded={false} actions={<select className="input h-8 w-auto text-xs" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} aria-label="Statut"><option value="">Tous statuts</option><option value="BROUILLON">Brouillons</option><option value="EMISE">Émises</option><option value="PARTIELLEMENT_PAYEE">Partiellement payées</option><option value="overdue">Impayées (échues)</option><option value="PAYEE">Payées</option><option value="ANNULEE">Annulées</option></select>}>
          {invoices.isLoading ? <Skeleton rows={5} className="p-5" /> : !invoices.data?.items.length ? <Empty icon={Receipt}>Aucune facture.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead><tr><th className="th">Numéro</th><th className="th">Dossier</th><th className="th">Client</th><th className="th">Statut</th><th className="th">Émise</th><th className="th">Échéance</th><th className="th text-right">TTC</th><th className="th text-right">Encaissé</th><th className="th text-right">Reste dû</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.data.items.map((i) => (
                    <tr key={i.id} className="tr-hover">
                      <td className="td font-mono text-xs font-semibold">{i.number ?? '—'}</td>
                      <td className="td"><DossierLink id={i.dossier.id} reference={i.dossier.reference} tab="finance" /></td>
                      <td className="td">{i.client.name}{i.client.firstName ? ` ${i.client.firstName}` : ''}</td>
                      <td className="td"><span className={clsx('badge', invoiceStatusClass[i.effectiveStatus])}><span className="badge-dot" />{invoiceStatusLabel[i.effectiveStatus]}</span></td>
                      <td className="td text-xs">{fmtDate(i.issuedAt)}</td>
                      <td className={clsx('td text-xs', i.overdue && 'font-medium text-red-700')}>{fmtDate(i.dueAt)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(i.total)}</td>
                      <td className="td text-right tabular-nums">{fmtMoney(i.paidAmount)}</td>
                      <td className={clsx('td text-right tabular-nums', i.remaining > 0 && i.status !== 'BROUILLON' && i.status !== 'ANNULEE' && 'font-medium text-amber-700')}>{i.status === 'BROUILLON' || i.status === 'ANNULEE' ? '—' : fmtMoney(i.remaining)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {invoices.data && <Pagination page={invoices.data.page} pageCount={invoices.data.pageCount} total={invoices.data.total} onChange={setPage} />}
        </Card>
      )}

      {tab === 'risk' && (
        <Card title="Dossiers en cours dont le budget est à risque" subtitle={o ? `Consommation (réel + engagé restant) ≥ ${o.alertPercent} % du budget révisé` : undefined} padded={false}>
          {risk.isLoading ? <Skeleton rows={3} className="p-5" /> : !risk.data?.length ? <Empty icon={Wallet}>Aucun dépassement dans votre périmètre.</Empty> : (
            <table className="w-full">
              <thead><tr><th className="th">Dossier</th><th className="th text-right">Budget</th><th className="th text-right">Projeté</th><th className="th w-64">Consommation</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {risk.data.map((r) => (
                  <tr key={r.dossierId} className="tr-hover">
                    <td className="td"><DossierLink id={r.dossierId} reference={r.reference} title={r.title} tab="finance" /></td>
                    <td className="td text-right tabular-nums">{fmtMoney(r.budget)}</td>
                    <td className="td text-right tabular-nums">{fmtMoney(r.projectedCost)}</td>
                    <td className="td"><div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200"><div className={clsx('h-full', r.consumptionPercent >= 100 ? 'bg-red-500' : 'bg-amber-500')} style={{ width: `${Math.min(100, r.consumptionPercent)}%` }} /></div><span className={clsx('w-16 text-right text-xs font-semibold tabular-nums', r.consumptionPercent >= 100 ? 'text-red-700' : 'text-amber-700')}>{fmtPct(r.consumptionPercent)}</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
      <p className="mt-4 flex items-center gap-1 text-[11px] text-slate-400"><Clock className="h-3 w-3" /> Montants en FCFA ; le coût de personnel est valorisé au coût horaire figé à la saisie ; périmètre limité à vos dossiers visibles.</p>
    </>
  );
}
