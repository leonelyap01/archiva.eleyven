import { InvoiceStatus } from '@prisma/client';

/**
 * Règles financières pures (CDC §14–15) : consolidation budget / engagé / réel / personnel,
 * facturation, encaissement, marge et alertes. Testées unitairement.
 */
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (xs: number[]) => round2(xs.reduce((a, b) => a + b, 0));

export interface BudgetLineLike {
  categoryId: string;
  initialAmount: number;
  revisedAmount: number | null;
}
export interface CostLike {
  id: string;
  categoryId: string;
  type: 'ENGAGEMENT' | 'DEPENSE';
  amount: number;
  engagementId: string | null;
  cancelledAt: Date | null;
}
export interface TimeLike {
  hours: number;
  cost: number;
  cancelledAt: Date | null;
}
export interface InvoiceLike {
  status: InvoiceStatus;
  total: number;
  paidAmount: number;
  issuedAt: Date | null;
  dueAt: Date | null;
}
export interface CategoryRef {
  id: string;
  code: string;
  name: string;
  kind: string;
}

export interface FinancialSummary {
  budgetInitial: number;
  budgetRevised: number;
  committed: number;
  committedOutstanding: number;
  spent: number;
  laborHours: number;
  laborCost: number;
  totalCost: number;
  projectedCost: number;
  variance: number;
  consumptionPercent: number | null;
  invoiced: number;
  collected: number;
  outstanding: number;
  overdueInvoices: number;
  grossMargin: number;
  marginRate: number | null;
  projectedMargin: number;
  byCategory: { categoryId: string; code: string; name: string; kind: string; budgetInitial: number; budgetRevised: number; committed: number; spent: number; variance: number }[];
}

/** Statuts de facture comptabilisés dans le chiffre facturé. */
export const BILLED_STATUSES: InvoiceStatus[] = ['EMISE', 'PARTIELLEMENT_PAYEE', 'PAYEE'];

export function computeFinancials(lines: BudgetLineLike[], costs: CostLike[], times: TimeLike[], invoices: InvoiceLike[], categories: CategoryRef[], now: Date): FinancialSummary {
  const active = costs.filter((c) => !c.cancelledAt);
  const engagements = active.filter((c) => c.type === 'ENGAGEMENT');
  const expenses = active.filter((c) => c.type === 'DEPENSE');
  const settledBy = new Map<string, number>();
  for (const e of expenses) if (e.engagementId) settledBy.set(e.engagementId, (settledBy.get(e.engagementId) ?? 0) + e.amount);

  const budgetInitial = sum(lines.map((l) => l.initialAmount));
  const budgetRevised = sum(lines.map((l) => l.revisedAmount ?? l.initialAmount));
  const committed = sum(engagements.map((e) => e.amount));
  const committedOutstanding = sum(engagements.map((e) => Math.max(0, e.amount - (settledBy.get(e.id) ?? 0))));
  const spent = sum(expenses.map((e) => e.amount));
  const activeTimes = times.filter((t) => !t.cancelledAt);
  const laborHours = sum(activeTimes.map((t) => t.hours));
  const laborCost = sum(activeTimes.map((t) => t.cost));
  const totalCost = round2(spent + laborCost);
  const projectedCost = round2(totalCost + committedOutstanding);
  const variance = round2(budgetRevised - projectedCost);
  const consumptionPercent = budgetRevised > 0 ? round2((projectedCost / budgetRevised) * 100) : null;

  const billed = invoices.filter((i) => BILLED_STATUSES.includes(i.status));
  const invoiced = sum(billed.map((i) => i.total));
  const collected = sum(billed.map((i) => i.paidAmount));
  const outstanding = round2(invoiced - collected);
  const overdueInvoices = billed.filter((i) => i.status !== 'PAYEE' && i.dueAt && i.dueAt < now).length;
  const grossMargin = round2(invoiced - totalCost);
  const marginRate = invoiced > 0 ? round2((grossMargin / invoiced) * 100) : null;
  const projectedMargin = round2(invoiced - projectedCost);

  const catIds = new Set<string>([...lines.map((l) => l.categoryId), ...active.map((c) => c.categoryId)]);
  const byCategory = [...catIds]
    .map((id) => {
      const cat = categories.find((c) => c.id === id);
      const line = lines.find((l) => l.categoryId === id);
      const bi = line?.initialAmount ?? 0;
      const br = line ? (line.revisedAmount ?? line.initialAmount) : 0;
      const cCommitted = sum(engagements.filter((e) => e.categoryId === id).map((e) => e.amount));
      const cSpent = sum(expenses.filter((e) => e.categoryId === id).map((e) => e.amount));
      return { categoryId: id, code: cat?.code ?? '?', name: cat?.name ?? id, kind: cat?.kind ?? 'AUTRE', budgetInitial: bi, budgetRevised: br, committed: cCommitted, spent: cSpent, variance: round2(br - Math.max(cSpent, cCommitted)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return { budgetInitial, budgetRevised, committed, committedOutstanding, spent, laborHours, laborCost, totalCost, projectedCost, variance, consumptionPercent, invoiced, collected, outstanding, overdueInvoices, grossMargin, marginRate, projectedMargin, byCategory };
}

export function invoiceTotals<T extends { quantity: number; unitPrice: number }>(lines: T[], taxRate: number) {
  const subtotal = sum(lines.map((l) => l.quantity * l.unitPrice));
  const taxAmount = round2((subtotal * taxRate) / 100);
  return { subtotal, taxAmount, total: round2(subtotal + taxAmount), lines: lines.map((l) => ({ ...l, amount: round2(l.quantity * l.unitPrice) })) };
}

export function statusAfterPayment(total: number, paid: number): Extract<InvoiceStatus, 'EMISE' | 'PARTIELLEMENT_PAYEE' | 'PAYEE'> {
  if (paid <= 0) return 'EMISE';
  return paid + 0.005 >= total ? 'PAYEE' : 'PARTIELLEMENT_PAYEE';
}

/** Palier d'alerte budgétaire : 0 = rien, 1 = seuil d'alerte atteint, 2 = budget dépassé. */
export function budgetAlertBand(consumptionPercent: number | null, alertPercent: number): 0 | 1 | 2 {
  if (consumptionPercent === null) return 0;
  if (consumptionPercent >= 100) return 2;
  if (consumptionPercent >= alertPercent) return 1;
  return 0;
}

/** Délai moyen d'encaissement (jours) sur les factures soldées. */
export function averageCollectionDays(paid: { issuedAt: Date | null; settledAt: Date | null }[]): number | null {
  const xs = paid.filter((p) => p.issuedAt && p.settledAt).map((p) => (p.settledAt!.getTime() - p.issuedAt!.getTime()) / 86_400_000);
  return xs.length ? round2(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}
