import { averageCollectionDays, budgetAlertBand, computeFinancials, invoiceTotals, statusAfterPayment } from './finance-rules';

const now = new Date('2026-09-16T12:00:00Z');
const cats = [
  { id: 'c-terrain', code: 'TERRAIN', name: 'Terrain', kind: 'TERRAIN' },
  { id: 'c-st', code: 'SOUS_TRAITANCE', name: 'Sous-traitance', kind: 'SOUS_TRAITANCE' },
];

describe('computeFinancials (CDC §14, CA-07, CA-08)', () => {
  it('consolide budget, engagé, réel, personnel, coût total et écart', () => {
    const s = computeFinancials(
      [{ categoryId: 'c-terrain', initialAmount: 100_000, revisedAmount: 120_000 }, { categoryId: 'c-st', initialAmount: 200_000, revisedAmount: null }],
      [
        { id: 'e1', categoryId: 'c-st', type: 'ENGAGEMENT', amount: 150_000, engagementId: null, cancelledAt: null },
        { id: 'd1', categoryId: 'c-st', type: 'DEPENSE', amount: 100_000, engagementId: 'e1', cancelledAt: null },
        { id: 'd2', categoryId: 'c-terrain', type: 'DEPENSE', amount: 30_000, engagementId: null, cancelledAt: null },
        { id: 'd3', categoryId: 'c-terrain', type: 'DEPENSE', amount: 999_999, engagementId: null, cancelledAt: new Date() },
      ],
      [{ hours: 8, cost: 40_000, cancelledAt: null }, { hours: 2, cost: 10_000, cancelledAt: new Date() }],
      [],
      cats,
      now,
    );
    expect(s.budgetInitial).toBe(300_000);
    expect(s.budgetRevised).toBe(320_000);
    expect(s.committed).toBe(150_000);
    expect(s.committedOutstanding).toBe(50_000); // 150 000 engagés − 100 000 déjà dépensés sur l'engagement
    expect(s.spent).toBe(130_000);
    expect(s.laborHours).toBe(8);
    expect(s.laborCost).toBe(40_000);
    expect(s.totalCost).toBe(170_000);
    expect(s.projectedCost).toBe(220_000);
    expect(s.variance).toBe(100_000);
    expect(s.consumptionPercent).toBe(68.75);
    expect(s.byCategory.find((c) => c.code === 'TERRAIN')).toMatchObject({ budgetRevised: 120_000, spent: 30_000, committed: 0 });
  });

  it('calcule facturé, encaissé, reste dû, retards et marge', () => {
    const s = computeFinancials(
      [{ categoryId: 'c-terrain', initialAmount: 100_000, revisedAmount: null }],
      [{ id: 'd', categoryId: 'c-terrain', type: 'DEPENSE', amount: 60_000, engagementId: null, cancelledAt: null }],
      [],
      [
        { status: 'PAYEE', total: 200_000, paidAmount: 200_000, issuedAt: new Date('2026-08-01'), dueAt: new Date('2026-08-31') },
        { status: 'EMISE', total: 100_000, paidAmount: 0, issuedAt: new Date('2026-08-01'), dueAt: new Date('2026-08-31') },
        { status: 'BROUILLON', total: 999_999, paidAmount: 0, issuedAt: null, dueAt: null },
        { status: 'ANNULEE', total: 999_999, paidAmount: 0, issuedAt: null, dueAt: null },
      ],
      cats,
      now,
    );
    expect(s.invoiced).toBe(300_000);
    expect(s.collected).toBe(200_000);
    expect(s.outstanding).toBe(100_000);
    expect(s.overdueInvoices).toBe(1);
    expect(s.grossMargin).toBe(240_000);
    expect(s.marginRate).toBe(80);
  });

  it('gère l’absence de budget (pas de % de consommation) et de facture (pas de taux de marge)', () => {
    const s = computeFinancials([], [], [], [], cats, now);
    expect(s.consumptionPercent).toBeNull();
    expect(s.marginRate).toBeNull();
  });
});

describe('facturation', () => {
  it('calcule les totaux avec TVA', () => {
    const t = invoiceTotals([{ quantity: 2, unitPrice: 50_000 }, { quantity: 1, unitPrice: 25_000.5 }], 19.25);
    expect(t.subtotal).toBe(125_000.5);
    expect(t.taxAmount).toBe(24_062.6);
    expect(t.total).toBe(149_063.1);
    expect(t.lines[0].amount).toBe(100_000);
  });

  it('statut après règlement', () => {
    expect(statusAfterPayment(100, 0)).toBe('EMISE');
    expect(statusAfterPayment(100, 40)).toBe('PARTIELLEMENT_PAYEE');
    expect(statusAfterPayment(100, 100)).toBe('PAYEE');
  });

  it('palier d’alerte budgétaire et délai moyen d’encaissement', () => {
    expect(budgetAlertBand(50, 90)).toBe(0);
    expect(budgetAlertBand(92, 90)).toBe(1);
    expect(budgetAlertBand(130, 90)).toBe(2);
    expect(budgetAlertBand(null, 90)).toBe(0);
    expect(averageCollectionDays([{ issuedAt: new Date('2026-01-01'), settledAt: new Date('2026-01-31') }, { issuedAt: new Date('2026-02-01'), settledAt: new Date('2026-02-11') }])).toBe(20);
    expect(averageCollectionDays([])).toBeNull();
  });
});
