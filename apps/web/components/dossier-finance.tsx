'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Banknote, Clock, Coins, FileText, Plus, Receipt, TrendingUp, Wallet, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Kpi, Modal, Skeleton, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct, fullName, invoiceStatusClass, invoiceStatusLabel, paymentMethodLabel } from '@/lib/labels';
import type { CostCategory, Dossier360, DossierFinance, Invoice, Paged, PaymentMethod, TimeEntry, UserPublic } from '@/lib/types';
import { COUNTRY } from '@/lib/country';

const n = (v: string | number | null | undefined) => Number(v ?? 0);

/** Onglet Finances (E11 Coûts + E12 Facturation) : centre de coût analytique du dossier (CDC §14–15). */
export function DossierFinanceTab({ dossier }: { dossier: Dossier360 }) {
  const can = useCan();
  if (!can('finance.read')) return <MyTimeOnly dossier={dossier} />;
  return <FullFinance dossier={dossier} />;
}

function FullFinance({ dossier }: { dossier: Dossier360 }) {
  const qc = useQueryClient();
  const can = useCan();
  const { user } = useMe();
  const toast = useToast();
  const [modal, setModal] = useState<'budget' | 'cost' | 'time' | 'invoice' | 'payment' | 'cancel' | null>(null);
  const [target, setTarget] = useState<{ kind: 'cost' | 'time' | 'invoice' | 'payment'; id: string; label: string } | null>(null);
  const [payFor, setPayFor] = useState<Invoice | null>(null);
  const [reason, setReason] = useState('');

  const fin = useQuery({ queryKey: ['finance', dossier.id], queryFn: () => api<DossierFinance>(`/dossiers/${dossier.id}/finance`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['finance', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier', dossier.id] }); qc.invalidateQueries({ queryKey: ['notifications'] }); };
  const cancel = useMutation({
    mutationFn: () => api(`/${target!.kind === 'cost' ? 'costs' : target!.kind === 'time' ? 'time' : target!.kind === 'invoice' ? 'invoices' : 'payments'}/${target!.id}/cancel`, { method: 'POST', json: { reason } }),
    onSuccess: () => { setModal(null); setTarget(null); setReason(''); refresh(); toast.success('Annulé'); },
    onError: (e) => toast.error(e),
  });
  const issue = useMutation({ mutationFn: (id: string) => api(`/invoices/${id}/issue`, { method: 'POST' }), onSuccess: () => { refresh(); toast.success('Facture émise et numérotée'); }, onError: (e) => toast.error(e) });

  if (fin.isLoading) return <Skeleton rows={6} />;
  if (!fin.data) return null;
  const { summary: s, budgetLines, costEntries, timeEntries, invoices } = fin.data;
  const open = dossier.status === 'EN_QUALIFICATION' || dossier.status === 'EN_COURS';
  const pct = s.consumptionPercent;

  return (
    <div className="space-y-6">
      {s.alertBand > 0 && (
        <div className={clsx('flex items-center gap-3 rounded-lg border px-4 py-3 text-sm', s.alertBand === 2 ? 'border-red-300 bg-red-50 text-red-900' : 'border-amber-300 bg-amber-50 text-amber-900')}>
          <AlertTriangle className="h-5 w-5 shrink-0" /> {s.alertBand === 2 ? 'Budget dépassé' : 'Budget à risque'} : coût projeté {fmtMoney(s.projectedCost)} pour un budget de {fmtMoney(s.budgetRevised)} ({fmtPct(pct)}). Seuil d’alerte : {s.alertPercent} %.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={Wallet} tone="slate" value={fmtMoney(s.budgetRevised)} label="Budget" hint={s.budgetInitial !== s.budgetRevised ? `initial ${fmtMoney(s.budgetInitial)}` : undefined} />
        <Kpi icon={Coins} tone={s.alertBand === 2 ? 'red' : s.alertBand === 1 ? 'amber' : 'brand'} value={fmtMoney(s.projectedCost)} label="Coût projeté" hint={<span>réel {fmtMoney(s.totalCost)} + engagé {fmtMoney(s.committedOutstanding)}</span>} />
        <Kpi icon={Clock} tone="violet" value={fmtMoney(s.laborCost)} label="Personnel" hint={`${s.laborHours} h imputées`} />
        <Kpi icon={Receipt} tone="sky" value={fmtMoney(s.invoiced)} label="Facturé" hint={s.overdueInvoices ? `${s.overdueInvoices} facture(s) échue(s)` : undefined} />
        <Kpi icon={Banknote} tone={s.outstanding > 0 ? 'amber' : 'brand'} value={fmtMoney(s.collected)} label="Encaissé" hint={s.outstanding > 0 ? `reste dû ${fmtMoney(s.outstanding)}` : undefined} />
        <Kpi icon={TrendingUp} tone={s.grossMargin < 0 ? 'red' : 'brand'} value={fmtMoney(s.grossMargin)} label="Marge brute" hint={s.marginRate !== null ? `taux ${fmtPct(s.marginRate)} · projetée ${fmtMoney(s.projectedMargin)}` : 'aucune facture émise'} />
      </div>
      {pct !== null && (
        <div>
          <div className="mb-1 flex justify-between text-xs text-slate-500"><span>Consommation du budget (réel + engagé restant)</span><span>{fmtPct(pct)} · écart {fmtMoney(s.variance)}</span></div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200"><div className={clsx('h-full rounded-full transition-all', pct >= 100 ? 'bg-red-500' : pct >= s.alertPercent ? 'bg-amber-500' : 'bg-brand-500')} style={{ width: `${Math.min(100, pct)}%` }} /></div>
        </div>
      )}

      <Card title="Budget par catégorie" subtitle="Prévisionnel, révisé, engagé et réel — toute modification est auditée (RM-011)" padded={false} actions={can('finance.budget') && open && <button type="button" className="btn-secondary btn-sm" onClick={() => setModal('budget')}>Définir / réviser</button>}>
        {s.byCategory.length === 0 ? <Empty icon={Wallet}>Aucun budget défini.</Empty> : (
          <table className="w-full">
            <thead><tr><th className="th">Catégorie</th><th className="th text-right">Prévisionnel</th><th className="th text-right">Révisé</th><th className="th text-right">Engagé</th><th className="th text-right">Réel</th><th className="th text-right">Écart</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {s.byCategory.map((c) => (
                <tr key={c.categoryId} className="tr-hover">
                  <td className="td font-medium text-slate-900">{c.name}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.budgetInitial)}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.budgetRevised)}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.committed)}</td>
                  <td className="td text-right tabular-nums">{fmtMoney(c.spent)}</td>
                  <td className={clsx('td text-right font-medium tabular-nums', c.variance < 0 ? 'text-red-700' : 'text-emerald-700')}>{fmtMoney(c.variance)}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold"><td className="td">Total</td><td className="td text-right tabular-nums">{fmtMoney(s.budgetInitial)}</td><td className="td text-right tabular-nums">{fmtMoney(s.budgetRevised)}</td><td className="td text-right tabular-nums">{fmtMoney(s.committed)}</td><td className="td text-right tabular-nums">{fmtMoney(s.spent)}</td><td className={clsx('td text-right tabular-nums', s.variance < 0 && 'text-red-700')}>{fmtMoney(s.variance)}</td></tr>
            </tbody>
          </table>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Engagements et dépenses" subtitle="Bons de commande, contrats, factures fournisseurs, frais" padded={false} actions={can('finance.cost') && open && <button type="button" className="btn-primary btn-sm" onClick={() => setModal('cost')}><Plus className="h-3.5 w-3.5" /> Écriture</button>}>
          {costEntries.length === 0 ? <Empty icon={Coins}>Aucune écriture.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {costEntries.map((c) => (
                <li key={c.id} className={clsx('flex items-start gap-3 px-5 py-3 text-sm', c.cancelledAt && 'opacity-50 line-through')}>
                  <span className={clsx('badge shrink-0', c.type === 'ENGAGEMENT' ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-slate-200 bg-slate-50 text-slate-700')}>{c.type === 'ENGAGEMENT' ? 'Engagé' : 'Dépense'}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-900">{c.label} <span className="font-normal text-slate-500">· {c.category.name}</span></div>
                    <div className="text-xs text-slate-500">{fmtDate(c.incurredAt)}{c.supplier ? ` · ${c.supplier}` : ''}{c.reference ? ` · réf. ${c.reference}` : ''}{c.engagement ? ` · solde l’engagement « ${c.engagement.label} »` : ''}{c.documentVersion && <> · <a className="link" href={`/api/documents/${c.documentVersion.documentId}/versions/${c.documentVersion.version}/download`}>justificatif</a></>}{c.cancelledAt && <span className="text-red-700"> · annulé : {c.cancelReason}</span>}</div>
                  </div>
                  <span className="font-semibold tabular-nums">{fmtMoney(c.amount)}</span>
                  {can('finance.cost') && !c.cancelledAt && <button type="button" className="btn-ghost btn-xs text-red-700" onClick={() => { setTarget({ kind: 'cost', id: c.id, label: c.label }); setModal('cancel'); }} aria-label="Annuler"><XCircle className="h-3.5 w-3.5" /></button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Temps imputé" subtitle="Heures × coût horaire figé à la saisie" padded={false} actions={open && <button type="button" className="btn-primary btn-sm" onClick={() => setModal('time')}><Plus className="h-3.5 w-3.5" /> Imputer</button>}>
          {timeEntries.length === 0 ? <Empty icon={Clock}>Aucun temps imputé.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {timeEntries.map((t) => (
                <li key={t.id} className={clsx('flex items-center gap-3 px-5 py-3 text-sm', t.cancelledAt && 'opacity-50 line-through')}>
                  <UserChip user={t.user} meta={`${fmtDate(t.workDate)}${t.description ? ` · ${t.description}` : ''}${t.step ? ` · étape ${t.step.position}` : ''}`} />
                  <span className="ml-auto tabular-nums">{n(t.hours)} h</span>
                  <span className="w-28 text-right font-semibold tabular-nums">{fmtMoney(t.cost)}</span>
                  {(can('finance.time') || t.user.id === user.id) && !t.cancelledAt && <button type="button" className="btn-ghost btn-xs text-red-700" onClick={() => { setTarget({ kind: 'time', id: t.id, label: `${fullName(t.user)} — ${n(t.hours)} h` }); setModal('cancel'); }} aria-label="Annuler"><XCircle className="h-3.5 w-3.5" /></button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Factures et encaissements" subtitle="Brouillon → émission numérotée → règlements → soldée ; annulation motivée" padded={false} actions={can('finance.invoice') && <button type="button" className="btn-primary btn-sm" onClick={() => setModal('invoice')}><Plus className="h-3.5 w-3.5" /> Facture</button>}>
        {invoices.length === 0 ? <Empty icon={Receipt}>Aucune facture.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {invoices.map((inv) => (
              <li key={inv.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-sm font-semibold text-slate-900">{inv.number ?? 'Brouillon'}</span>
                  <span className={clsx('badge', invoiceStatusClass[inv.effectiveStatus])}><span className="badge-dot" />{invoiceStatusLabel[inv.effectiveStatus]}</span>
                  <span className="text-xs text-slate-500">{inv.issuedAt ? `émise le ${fmtDate(inv.issuedAt)}` : `créée le ${fmtDate(inv.createdAt)}`}{inv.dueAt ? ` · échéance ${fmtDate(inv.dueAt)}` : ''} · {fullName(inv.createdBy)}</span>
                  <span className="ml-auto text-right"><span className="block font-semibold tabular-nums">{fmtMoney(inv.total)}</span><span className="block text-xs text-slate-500">HT {fmtMoney(inv.subtotal)} · TVA {n(inv.taxRate)} % · encaissé {fmtMoney(inv.paidAmount)}{inv.remaining > 0 && inv.status !== 'BROUILLON' && inv.status !== 'ANNULEE' ? ` · reste ${fmtMoney(inv.remaining)}` : ''}</span></span>
                  <div className="flex gap-1">
                    {inv.status === 'BROUILLON' && can('finance.invoice') && <button type="button" className="btn-primary btn-sm" onClick={() => issue.mutate(inv.id)}>Émettre</button>}
                    {(inv.status === 'EMISE' || inv.status === 'PARTIELLEMENT_PAYEE') && can('finance.payment') && <button type="button" className="btn-primary btn-sm" onClick={() => { setPayFor(inv); setModal('payment'); }}>Règlement</button>}
                    {inv.status !== 'ANNULEE' && inv.status !== 'PAYEE' && n(inv.paidAmount) === 0 && can('finance.invoice') && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => { setTarget({ kind: 'invoice', id: inv.id, label: inv.number ?? 'brouillon' }); setModal('cancel'); }}>Annuler</button>}
                  </div>
                </div>
                <ul className="mt-2 space-y-0.5 text-xs text-slate-600">{inv.lines.map((l) => <li key={l.id}>{l.position}. {l.label} — {n(l.quantity)} × {fmtMoney(l.unitPrice)} = {fmtMoney(l.amount)}</li>)}</ul>
                {inv.payments.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs">
                    {inv.payments.map((p) => <li key={p.id} className={clsx('flex items-center gap-2', p.cancelledAt && 'line-through opacity-50')}><Banknote className="h-3 w-3 text-emerald-600" /> {fmtDate(p.paidAt)} · {paymentMethodLabel[p.method]}{p.reference ? ` · ${p.reference}` : ''} · <span className="font-medium">{fmtMoney(p.amount)}</span> · {fullName(p.recordedBy)}{p.cancelledAt && <span className="text-red-700"> · annulé : {p.cancelReason}</span>}{!p.cancelledAt && can('finance.payment') && <button type="button" className="btn-ghost btn-xs text-red-700" onClick={() => { setTarget({ kind: 'payment', id: p.id, label: `règlement ${fmtMoney(p.amount)}` }); setModal('cancel'); }}>annuler</button>}</li>)}
                  </ul>
                )}
                {inv.cancelledAt && <p className="mt-1 text-xs text-red-700">Annulée : {inv.cancelReason}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <BudgetModal open={modal === 'budget'} onClose={() => setModal(null)} dossierId={dossier.id} lines={budgetLines} onDone={() => { setModal(null); refresh(); }} />
      <CostModal open={modal === 'cost'} onClose={() => setModal(null)} dossierId={dossier.id} engagements={costEntries.filter((c) => c.type === 'ENGAGEMENT' && !c.cancelledAt)} onDone={() => { setModal(null); refresh(); }} />
      <TimeModal open={modal === 'time'} onClose={() => setModal(null)} dossier={dossier} allowOthers={can('finance.time')} onDone={() => { setModal(null); refresh(); }} />
      <InvoiceModal open={modal === 'invoice'} onClose={() => setModal(null)} dossierId={dossier.id} defaultTaxRate={fin.data?.billing.taxRate} onDone={() => { setModal(null); refresh(); }} />
      <PaymentModal open={modal === 'payment'} invoice={payFor} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />
      <Modal title={`Annuler — ${target?.label ?? ''}`} description="L’écriture est conservée et marquée annulée (traçabilité)." open={modal === 'cancel'} onClose={() => setModal(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setModal(null)}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || cancel.isPending} onClick={() => cancel.mutate()}>Confirmer</button></>}>
        <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      </Modal>
    </div>
  );
}

function MyTimeOnly({ dossier }: { dossier: Dossier360 }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const mine = useQuery({ queryKey: ['me', 'time'], queryFn: () => api<{ items: TimeEntry[]; totalHours: number }>('/me/time') });
  const items = (mine.data?.items ?? []).filter((t) => t.dossier?.id === dossier.id);
  return (
    <>
      <Card title="Mon temps sur ce dossier" subtitle="Vos imputations sont valorisées au coût horaire par la direction" padded={false} actions={<button type="button" className="btn-primary btn-sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" /> Imputer</button>}>
        {mine.isLoading ? <Skeleton rows={3} className="p-5" /> : items.length === 0 ? <Empty icon={Clock}>Aucune imputation.</Empty> : (
          <ul className="divide-y divide-slate-100">{items.map((t) => <li key={t.id} className="flex items-center gap-3 px-5 py-3 text-sm"><span>{fmtDate(t.workDate)}</span><span className="flex-1 text-slate-600">{t.description ?? '—'}</span><span className="font-medium tabular-nums">{n(t.hours)} h</span></li>)}</ul>
        )}
      </Card>
      <TimeModal open={open} onClose={() => setOpen(false)} dossier={dossier} allowOthers={false} onDone={() => { setOpen(false); qc.invalidateQueries({ queryKey: ['me', 'time'] }); }} />
    </>
  );
}

function BudgetModal({ open, onClose, dossierId, lines, onDone }: { open: boolean; onClose: () => void; dossierId: string; lines: DossierFinance['budgetLines']; onDone: () => void }) {
  const toast = useToast();
  const cats = useQuery({ queryKey: ['cost-categories'], queryFn: () => api<CostCategory[]>('/cost-categories'), enabled: open });
  const [rows, setRows] = useState<Record<string, { initial: string; revised: string }> | null>(null);
  const [reason, setReason] = useState('');
  const current = rows ?? Object.fromEntries((cats.data ?? []).map((c) => { const l = lines.find((x) => x.category.code === c.code); return [c.code, { initial: l ? String(n(l.initialAmount)) : '', revised: l?.revisedAmount != null ? String(n(l.revisedAmount)) : '' }]; }));
  const m = useMutation({
    mutationFn: () => api(`/dossiers/${dossierId}/budget`, { method: 'PUT', json: { lines: Object.entries(current).filter(([, v]) => v.initial !== '' || v.revised !== '').map(([code, v]) => ({ categoryCode: code, initialAmount: Number(v.initial || 0), revisedAmount: v.revised === '' ? null : Number(v.revised) })), reason: reason || undefined } }),
    onSuccess: () => { setRows(null); setReason(''); toast.success('Budget enregistré'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Budget du dossier" description="Montants par catégorie (FCFA). Laissez « révisé » vide pour conserver le prévisionnel." open={open} onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <table className="w-full">
        <thead><tr><th className="th">Catégorie</th><th className="th w-40">Prévisionnel</th><th className="th w-40">Révisé</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {cats.data?.map((c) => (
            <tr key={c.code}>
              <td className="td">{c.name}</td>
              <td className="td"><input className="input h-8" type="number" min="0" value={current[c.code]?.initial ?? ''} onChange={(e) => setRows({ ...current, [c.code]: { ...current[c.code], initial: e.target.value } })} /></td>
              <td className="td"><input className="input h-8" type="number" min="0" value={current[c.code]?.revised ?? ''} onChange={(e) => setRows({ ...current, [c.code]: { ...current[c.code], revised: e.target.value } })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Field label="Motif de la modification" className="mt-4" hint="Tracé dans le journal d’audit (RM-011)."><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

function CostModal({ open, onClose, dossierId, engagements, onDone }: { open: boolean; onClose: () => void; dossierId: string; engagements: DossierFinance['costEntries']; onDone: () => void }) {
  const toast = useToast();
  const cats = useQuery({ queryKey: ['cost-categories'], queryFn: () => api<CostCategory[]>('/cost-categories'), enabled: open });
  const [f, setF] = useState<Record<string, string>>({ type: 'DEPENSE', incurredAt: new Date().toISOString().slice(0, 10) });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api(`/dossiers/${dossierId}/costs`, { method: 'POST', json: { type: f.type, categoryCode: f.categoryCode, label: f.label, amount: Number(f.amount), incurredAt: new Date(f.incurredAt).toISOString(), supplier: f.supplier || undefined, reference: f.reference || undefined, engagementId: f.engagementId || undefined } }),
    onSuccess: () => { setF({ type: 'DEPENSE', incurredAt: new Date().toISOString().slice(0, 10) }); toast.success('Écriture enregistrée'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Nouvelle écriture de coût" open={open} onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!f.categoryCode || !f.label || !f.amount || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['ENGAGEMENT', 'DEPENSE'] as const).map((t) => <label key={t} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', f.type === t ? 'border-brand-500 bg-brand-50' : 'border-slate-200')}><input type="radio" className="accent-brand-600" checked={f.type === t} onChange={() => setF({ ...f, type: t })} /> {t === 'ENGAGEMENT' ? 'Engagement (commande, contrat)' : 'Dépense réelle'}</label>)}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Catégorie" required><select className="input" value={f.categoryCode ?? ''} onChange={set('categoryCode')}><option value="">Sélectionner…</option>{cats.data?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
          <Field label="Montant (FCFA)" required><input className="input" type="number" min="0" value={f.amount ?? ''} onChange={set('amount')} /></Field>
        </div>
        <Field label="Libellé" required><input className="input" value={f.label ?? ''} onChange={set('label')} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date" required><input className="input" type="date" value={f.incurredAt} onChange={set('incurredAt')} /></Field>
          <Field label="Fournisseur"><input className="input" value={f.supplier ?? ''} onChange={set('supplier')} /></Field>
          <Field label="Référence pièce"><input className="input" value={f.reference ?? ''} onChange={set('reference')} /></Field>
          {f.type === 'DEPENSE' && engagements.length > 0 && <Field label="Solde un engagement"><select className="input" value={f.engagementId ?? ''} onChange={set('engagementId')}><option value="">— aucun —</option>{engagements.map((e) => <option key={e.id} value={e.id}>{e.label} ({fmtMoney(e.amount)})</option>)}</select></Field>}
        </div>
      </div>
    </Modal>
  );
}

function TimeModal({ open, onClose, dossier, allowOthers, onDone }: { open: boolean; onClose: () => void; dossier: Dossier360; allowOthers: boolean; onDone: () => void }) {
  const toast = useToast();
  const { user } = useMe();
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: open && allowOthers });
  const [f, setF] = useState<Record<string, string>>({ workDate: new Date().toISOString().slice(0, 10) });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api(`/dossiers/${dossier.id}/time`, { method: 'POST', json: { userId: f.userId || undefined, workDate: f.workDate, hours: Number(f.hours), description: f.description || undefined, stepId: f.stepId || undefined } }),
    onSuccess: () => { setF({ workDate: new Date().toISOString().slice(0, 10) }); toast.success('Temps imputé'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Imputer du temps" description="Le coût horaire est figé à la saisie (coût de personnel du dossier)." open={open} onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!f.hours || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="space-y-4">
        {allowOthers && <Field label="Collaborateur"><select className="input" value={f.userId ?? ''} onChange={set('userId')}><option value="">{fullName(user)} (moi)</option>{users.data?.items.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}</select></Field>}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date" required><input className="input" type="date" value={f.workDate} onChange={set('workDate')} /></Field>
          <Field label="Heures" required><input className="input" type="number" min="0.25" max="24" step="0.25" value={f.hours ?? ''} onChange={set('hours')} /></Field>
        </div>
        <Field label="Étape"><select className="input" value={f.stepId ?? ''} onChange={set('stepId')}><option value="">—</option>{dossier.steps.map((s) => <option key={s.id} value={s.id}>{s.position}. {s.name}</option>)}</select></Field>
        <Field label="Description"><input className="input" value={f.description ?? ''} onChange={set('description')} placeholder="Ex. : levé de terrain, calculs, rédaction du PV" /></Field>
      </div>
    </Modal>
  );
}

function InvoiceModal({ open, onClose, dossierId, defaultTaxRate, onDone }: { open: boolean; onClose: () => void; dossierId: string; defaultTaxRate?: number; onDone: () => void }) {
  const toast = useToast();
  const [lines, setLines] = useState([{ label: '', quantity: '1', unitPrice: '' }]);
  const [taxRate, setTaxRate] = useState(String(defaultTaxRate ?? COUNTRY.vatRate));
  useEffect(() => {
    if (open && defaultTaxRate !== undefined) setTaxRate(String(defaultTaxRate));
  }, [open, defaultTaxRate]);
  const [dueAt, setDueAt] = useState('');
  const [notes, setNotes] = useState('');
  const subtotal = lines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitPrice || 0), 0);
  const total = subtotal * (1 + Number(taxRate || 0) / 100);
  const m = useMutation({
    mutationFn: () => api(`/dossiers/${dossierId}/invoices`, { method: 'POST', json: { lines: lines.filter((l) => l.label && l.unitPrice).map((l) => ({ label: l.label, quantity: Number(l.quantity || 1), unitPrice: Number(l.unitPrice) })), taxRate: Number(taxRate), dueAt: dueAt ? new Date(dueAt).toISOString() : undefined, notes: notes || undefined } }),
    onSuccess: () => { setLines([{ label: '', quantity: '1', unitPrice: '' }]); setNotes(''); setDueAt(''); toast.success('Facture préparée (brouillon)'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Préparer une facture" description="Le brouillon est numéroté et daté à l’émission ; le client est celui du dossier." open={open} onClose={onClose} size="lg"
      footer={<><span className="mr-auto text-sm text-slate-600">HT {fmtMoney(subtotal)} · TTC <strong>{fmtMoney(total)}</strong></span><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!lines.some((l) => l.label && l.unitPrice) || m.isPending} onClick={() => m.mutate()}>Créer le brouillon</button></>}>
      <div className="space-y-3">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-12 gap-2">
            <input className="input col-span-6" placeholder="Désignation" value={l.label} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <input className="input col-span-2" type="number" min="0" step="0.5" placeholder="Qté" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
            <input className="input col-span-3" type="number" min="0" placeholder="Prix unitaire" value={l.unitPrice} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} />
            <button type="button" className="btn-ghost btn-icon col-span-1" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : lines)} aria-label="Supprimer la ligne"><XCircle className="h-4 w-4" /></button>
          </div>
        ))}
        <button type="button" className="btn-secondary btn-sm" onClick={() => setLines([...lines, { label: '', quantity: '1', unitPrice: '' }])}><Plus className="h-3.5 w-3.5" /> Ligne</button>
        <div className="grid grid-cols-2 gap-4">
          <Field label="TVA (%)"><input className="input" type="number" min="0" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} /></Field>
          <Field label="Échéance" hint="Par défaut : délai paramétré après émission."><input className="input" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
        </div>
        <Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function PaymentModal({ open, invoice, onClose, onDone }: { open: boolean; invoice: Invoice | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ method: 'VIREMENT', paidAt: new Date().toISOString().slice(0, 10) });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api(`/invoices/${invoice!.id}/payments`, { method: 'POST', json: { amount: Number(f.amount), paidAt: new Date(f.paidAt).toISOString(), method: f.method, reference: f.reference || undefined, notes: f.notes || undefined } }),
    onSuccess: () => { setF({ method: 'VIREMENT', paidAt: new Date().toISOString().slice(0, 10) }); toast.success('Règlement enregistré'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title={`Règlement — ${invoice?.number ?? ''}`} description={invoice ? `Reste dû : ${fmtMoney(invoice.remaining)}` : undefined} open={open} onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!f.amount || m.isPending} onClick={() => m.mutate()}>Enregistrer</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Montant (FCFA)" required><input className="input" type="number" min="0" value={f.amount ?? ''} onChange={set('amount')} /></Field>
        <Field label="Date" required><input className="input" type="date" value={f.paidAt} onChange={set('paidAt')} /></Field>
        <Field label="Mode" required><select className="input" value={f.method} onChange={set('method')}>{(Object.keys(paymentMethodLabel) as PaymentMethod[]).map((k) => <option key={k} value={k}>{paymentMethodLabel[k]}</option>)}</select></Field>
        <Field label="Référence"><input className="input" value={f.reference ?? ''} onChange={set('reference')} placeholder="N° virement, chèque…" /></Field>
        <Field label="Notes" className="col-span-2"><input className="input" value={f.notes ?? ''} onChange={set('notes')} /></Field>
      </div>
      {invoice && <p className="mt-3 text-xs text-slate-400">Facture {invoice.number} · {fmtDateTime(invoice.issuedAt)} · <FileText className="inline h-3 w-3" /> {invoice.lines.length} ligne(s)</p>}
    </Modal>
  );
}
