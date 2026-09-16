import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CostEntryType, InvoiceStatus, PaymentMethod, Prisma } from '@prisma/client';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { paged, Pagination, skipTake } from '../../common/validation/zod';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { averageCollectionDays, BILLED_STATUSES, budgetAlertBand, computeFinancials, FinancialSummary, invoiceTotals, round2, statusAfterPayment } from './finance-rules';

const num = (d: Prisma.Decimal | number | null | undefined): number => (d === null || d === undefined ? 0 : Number(d));
const versionRef = { select: { id: true, version: true, fileName: true, documentId: true, document: { select: { id: true, title: true } } } } as const;

const costInclude = { category: { select: { id: true, code: true, name: true, kind: true } }, step: { select: { id: true, position: true, name: true } }, createdBy: { select: userPublicSelect }, cancelledBy: { select: userPublicSelect }, documentVersion: versionRef, engagement: { select: { id: true, label: true, amount: true } } } satisfies Prisma.CostEntryInclude;
const timeInclude = { user: { select: userPublicSelect }, createdBy: { select: userPublicSelect }, step: { select: { id: true, position: true, name: true } } } satisfies Prisma.TimeEntryInclude;
const invoiceInclude = {
  client: { select: { id: true, code: true, name: true, firstName: true } },
  dossier: { select: { id: true, reference: true, title: true } },
  createdBy: { select: userPublicSelect },
  cancelledBy: { select: userPublicSelect },
  lines: { orderBy: { position: 'asc' } },
  payments: { orderBy: { paidAt: 'asc' }, include: { recordedBy: { select: userPublicSelect }, cancelledBy: { select: userPublicSelect } } },
} satisfies Prisma.InvoiceInclude;

export type GroupBy = 'client' | 'serviceType' | 'branch' | 'origin' | 'orgUnit' | 'owner' | 'status';

/** Coûts, budget, temps, facturation, encaissement et rentabilité (M09, CDC §14–15). */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // --- Référentiel ----------------------------------------------------------------

  listCategories(includeInactive = false) {
    return this.prisma.costCategory.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
  }

  async createCategory(input: { code: string; name: string; kind: Prisma.CostCategoryCreateInput['kind']; position?: number }) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.costCategory.create({ data: { ...input, code: input.code.toUpperCase() } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'COST_CATEGORY', entityId: row.id, newState: row });
      return row;
    });
  }

  async updateCategory(id: string, patch: Partial<{ name: string; kind: Prisma.CostCategoryCreateInput['kind']; position: number; active: boolean }>) {
    const before = await this.prisma.costCategory.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Catégorie introuvable' });
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.costCategory.update({ where: { id }, data: patch });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'COST_CATEGORY', entityId: id, oldState: before, newState: row });
      return row;
    });
  }

  // --- Vue financière d'un dossier -------------------------------------------------

  async dossierFinance(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const [summary, budgetLines, costEntries, timeEntries, invoices] = await Promise.all([
      this.summary(this.prisma, dossierId),
      this.prisma.budgetLine.findMany({ where: { dossierId }, include: { category: true, updatedBy: { select: userPublicSelect } }, orderBy: { category: { position: 'asc' } } }),
      this.prisma.costEntry.findMany({ where: { dossierId }, include: costInclude, orderBy: [{ incurredAt: 'desc' }] }),
      this.prisma.timeEntry.findMany({ where: { dossierId }, include: timeInclude, orderBy: [{ workDate: 'desc' }] }),
      this.prisma.invoice.findMany({ where: { dossierId }, include: invoiceInclude, orderBy: [{ createdAt: 'desc' }] }),
    ]);
    const alertPercent = await this.settings.getNumber('finance.budget_alert_percent');
    const billing = { taxRate: await this.settings.getNumber('billing.default_tax_rate'), currency: String(await this.settings.get('billing.currency')) };
    return { billing, summary: { ...summary, alertPercent, alertBand: budgetAlertBand(summary.consumptionPercent, alertPercent) }, budgetLines, costEntries, timeEntries, invoices: invoices.map((i) => this.withEffectiveStatus(i)) };
  }

  private async summary(db: Tx | PrismaService, dossierId: string): Promise<FinancialSummary> {
    const [lines, costs, times, invoices, categories] = await Promise.all([
      db.budgetLine.findMany({ where: { dossierId } }),
      db.costEntry.findMany({ where: { dossierId } }),
      db.timeEntry.findMany({ where: { dossierId } }),
      db.invoice.findMany({ where: { dossierId } }),
      db.costCategory.findMany(),
    ]);
    return computeFinancials(
      lines.map((l) => ({ categoryId: l.categoryId, initialAmount: num(l.initialAmount), revisedAmount: l.revisedAmount === null ? null : num(l.revisedAmount) })),
      costs.map((c) => ({ id: c.id, categoryId: c.categoryId, type: c.type, amount: num(c.amount), engagementId: c.engagementId, cancelledAt: c.cancelledAt })),
      times.map((t) => ({ hours: num(t.hours), cost: num(t.cost), cancelledAt: t.cancelledAt })),
      invoices.map((i) => ({ status: i.status, total: num(i.total), paidAmount: num(i.paidAmount), issuedAt: i.issuedAt, dueAt: i.dueAt })),
      categories,
      new Date(),
    );
  }

  // --- Budget (RM-011 : chaque modification est auditée) -------------------------------

  async setBudget(user: AuthUser, dossierId: string, input: { lines: { categoryCode: string; initialAmount: number; revisedAmount?: number | null; comment?: string | null }[]; reason?: string | null }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const categories = await this.prisma.costCategory.findMany({ where: { active: true } });
    const before = await this.prisma.budgetLine.findMany({ where: { dossierId }, include: { category: { select: { code: true } } } });
    const beforeMap = Object.fromEntries(before.map((l) => [l.category.code, { initial: num(l.initialAmount), revised: l.revisedAmount === null ? null : num(l.revisedAmount) }]));
    const afterMap: Record<string, { initial: number; revised: number | null }> = {};
    for (const line of input.lines) {
      const cat = categories.find((c) => c.code === line.categoryCode.toUpperCase());
      if (!cat) throw new BadRequestException({ error: 'INVALID_CATEGORY', message: `Catégorie inconnue : ${line.categoryCode}` });
      afterMap[cat.code] = { initial: round2(line.initialAmount), revised: line.revisedAmount === undefined || line.revisedAmount === null ? null : round2(line.revisedAmount) };
    }
    const changed = Object.keys({ ...beforeMap, ...afterMap }).filter((k) => JSON.stringify(beforeMap[k] ?? null) !== JSON.stringify(afterMap[k] ?? null));
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.budgetLine.deleteMany({ where: { dossierId, category: { code: { notIn: Object.keys(afterMap) } } } });
      for (const line of input.lines) {
        const cat = categories.find((c) => c.code === line.categoryCode.toUpperCase())!;
        await tx.budgetLine.upsert({
          where: { dossierId_categoryId: { dossierId, categoryId: cat.id } },
          create: { dossierId, categoryId: cat.id, initialAmount: afterMap[cat.code].initial, revisedAmount: afterMap[cat.code].revised, comment: line.comment ?? null, updatedById: user.id },
          update: { initialAmount: afterMap[cat.code].initial, revisedAmount: afterMap[cat.code].revised, comment: line.comment ?? null, updatedById: user.id },
        });
      }
      if (changed.length) {
        await this.events.append(tx, { eventType: EventTypes.BUDGET_UPDATED, entityType: 'DOSSIER', entityId: dossierId, dossierId, oldState: Object.fromEntries(changed.map((k) => [k, beforeMap[k] ?? null])), newState: Object.fromEntries(changed.map((k) => [k, afterMap[k] ?? null])), reason: input.reason });
      }
      await tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
      await this.checkBudgetAlert(tx, user, dossierId);
      return tx.budgetLine.findMany({ where: { dossierId }, include: { category: true, updatedBy: { select: userPublicSelect } }, orderBy: { category: { position: 'asc' } } });
    });
    return result;
  }

  // --- Engagements et dépenses -----------------------------------------------------

  async addCost(user: AuthUser, dossierId: string, input: { type: CostEntryType; categoryCode: string; label: string; amount: number; incurredAt: Date; supplier?: string | null; reference?: string | null; documentVersionId?: string | null; engagementId?: string | null; stepId?: string | null }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const cat = await this.prisma.costCategory.findFirst({ where: { code: input.categoryCode.toUpperCase(), active: true } });
    if (!cat) throw new BadRequestException({ error: 'INVALID_CATEGORY', message: 'Catégorie de coût inexistante ou inactive' });
    if (input.stepId && !(await this.prisma.dossierStep.findFirst({ where: { id: input.stepId, dossierId } }))) throw new BadRequestException({ error: 'INVALID_STEP', message: 'Étape inexistante pour ce dossier' });
    if (input.documentVersionId && !(await this.prisma.documentVersion.findFirst({ where: { id: input.documentVersionId, document: { dossierId } } }))) throw new BadRequestException({ error: 'INVALID_DOCUMENT_VERSION', message: 'Pièce justificative inexistante pour ce dossier' });
    if (input.engagementId) {
      if (input.type !== 'DEPENSE') throw new BadRequestException({ error: 'INVALID_LINK', message: 'Seule une dépense peut solder un engagement' });
      const eng = await this.prisma.costEntry.findFirst({ where: { id: input.engagementId, dossierId, type: 'ENGAGEMENT', cancelledAt: null } });
      if (!eng) throw new BadRequestException({ error: 'INVALID_ENGAGEMENT', message: 'Engagement inexistant ou annulé' });
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.costEntry.create({ data: { dossierId, stepId: input.stepId ?? null, categoryId: cat.id, type: input.type, label: input.label, amount: round2(input.amount), incurredAt: input.incurredAt, supplier: input.supplier ?? null, reference: input.reference ?? null, documentVersionId: input.documentVersionId ?? null, engagementId: input.engagementId ?? null, createdById: user.id }, include: costInclude });
      await tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.COST_CREATED, entityType: 'COST_ENTRY', entityId: row.id, dossierId, newState: { type: row.type, category: cat.code, label: row.label, amount: num(row.amount), incurredAt: row.incurredAt, supplier: row.supplier, reference: row.reference, engagementId: row.engagementId, documentVersionId: row.documentVersionId } });
      await this.checkBudgetAlert(tx, user, dossierId);
      return row;
    });
  }

  async cancelCost(user: AuthUser, id: string, reason: string) {
    const row = await this.prisma.costEntry.findUnique({ where: { id }, include: { settlements: { where: { cancelledAt: null }, select: { id: true } } } });
    if (!row) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Écriture introuvable' });
    await this.scope.assertDossierAccess(user, row.dossierId);
    if (row.cancelledAt) return row;
    if (row.settlements.length) throw new ConflictException({ error: 'HAS_SETTLEMENTS', message: 'Des dépenses sont rattachées à cet engagement : annulez-les d’abord' });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.costEntry.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason }, include: costInclude });
      await this.events.append(tx, { eventType: EventTypes.COST_CANCELLED, entityType: 'COST_ENTRY', entityId: id, dossierId: row.dossierId, oldState: { amount: num(row.amount), label: row.label }, newState: { cancelled: true }, reason });
      return updated;
    });
  }

  // --- Temps imputé ------------------------------------------------------------------

  async addTime(user: AuthUser, dossierId: string, input: { userId?: string | null; workDate: Date; hours: number; description?: string | null; stepId?: string | null; assignmentId?: string | null }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const workerId = input.userId ?? user.id;
    if (workerId !== user.id && !hasPermission(user, 'finance.time')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Imputer le temps d’un autre collaborateur requiert finance.time' });
    const worker = await this.prisma.user.findFirst({ where: { id: workerId, deactivatedAt: null }, select: { id: true, hourlyCost: true, firstName: true, lastName: true } });
    if (!worker) throw new BadRequestException({ error: 'INVALID_USER', message: 'Collaborateur inexistant ou inactif' });
    if (input.hours <= 0 || input.hours > 24) throw new BadRequestException({ error: 'INVALID_HOURS', message: 'Les heures doivent être comprises entre 0 et 24' });
    if (input.assignmentId && !(await this.prisma.assignment.findFirst({ where: { id: input.assignmentId, dossierId } }))) throw new BadRequestException({ error: 'INVALID_ASSIGNMENT', message: 'Affectation inexistante pour ce dossier' });
    const hourlyCost = worker.hourlyCost !== null ? num(worker.hourlyCost) : await this.settings.getNumber('finance.default_hourly_cost');
    const cost = round2(input.hours * hourlyCost);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.timeEntry.create({ data: { dossierId, stepId: input.stepId ?? null, assignmentId: input.assignmentId ?? null, userId: workerId, workDate: input.workDate, hours: input.hours, hourlyCost, cost, description: input.description ?? null, createdById: user.id }, include: timeInclude });
      await tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.TIME_CREATED, entityType: 'TIME_ENTRY', entityId: row.id, dossierId, newState: { userId: workerId, workDate: input.workDate, hours: input.hours, cost, description: input.description } });
      await this.checkBudgetAlert(tx, user, dossierId);
      return this.stripCost(user, row);
    });
  }

  async cancelTime(user: AuthUser, id: string, reason: string) {
    const row = await this.prisma.timeEntry.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Imputation introuvable' });
    await this.scope.assertDossierAccess(user, row.dossierId);
    if (row.userId !== user.id && !hasPermission(user, 'finance.time')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Annulation réservée à l’auteur ou à finance.time' });
    if (row.cancelledAt) return row;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.timeEntry.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason }, include: timeInclude });
      await this.events.append(tx, { eventType: EventTypes.TIME_CANCELLED, entityType: 'TIME_ENTRY', entityId: id, dossierId: row.dossierId, oldState: { hours: num(row.hours), cost: num(row.cost) }, newState: { cancelled: true }, reason });
      return this.stripCost(user, updated);
    });
  }

  async myTime(user: AuthUser, from?: Date, to?: Date) {
    const rows = await this.prisma.timeEntry.findMany({ where: { userId: user.id, cancelledAt: null, ...(from || to ? { workDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) }, include: { ...timeInclude, dossier: { select: { id: true, reference: true, title: true } } }, orderBy: { workDate: 'desc' }, take: 500 });
    return { items: rows.map((r) => this.stripCost(user, r)), totalHours: round2(rows.reduce((s, r) => s + num(r.hours), 0)) };
  }

  private stripCost<T extends { hourlyCost: Prisma.Decimal; cost: Prisma.Decimal }>(user: AuthUser, row: T): T | Omit<T, 'hourlyCost' | 'cost'> {
    if (hasPermission(user, 'finance.read')) return row;
    const { hourlyCost: _h, cost: _c, ...rest } = row;
    return rest;
  }

  // --- Facturation --------------------------------------------------------------------

  async createInvoice(user: AuthUser, dossierId: string, input: { lines: { label: string; quantity: number; unitPrice: number }[]; taxRate?: number | null; dueAt?: Date | null; notes?: string | null }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { clientId: true, reference: true } });
    const taxRate = input.taxRate ?? (await this.settings.getNumber('billing.default_tax_rate'));
    const currency = String(await this.settings.get('billing.currency'));
    const totals = invoiceTotals(input.lines, taxRate);
    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.create({
        data: { dossierId, clientId: dossier.clientId, currency, subtotal: totals.subtotal, taxRate, taxAmount: totals.taxAmount, total: totals.total, dueAt: input.dueAt ?? null, notes: input.notes ?? null, createdById: user.id, lines: { create: totals.lines.map((l, i) => ({ position: i + 1, label: l.label, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount })) } },
        include: invoiceInclude,
      });
      await this.events.append(tx, { eventType: EventTypes.INVOICE_CREATED, entityType: 'INVOICE', entityId: inv.id, dossierId, newState: { status: 'BROUILLON', total: totals.total, taxRate, lines: totals.lines.map((l) => l.label) } });
      return this.withEffectiveStatus(inv);
    });
  }

  async updateInvoice(user: AuthUser, id: string, input: { lines?: { label: string; quantity: number; unitPrice: number }[]; taxRate?: number | null; dueAt?: Date | null; notes?: string | null }) {
    const inv = await this.loadInvoice(user, id);
    if (inv.status !== 'BROUILLON') throw new ConflictException({ error: 'INVOICE_ISSUED', message: 'Seul un brouillon peut être modifié' });
    const taxRate = input.taxRate ?? num(inv.taxRate);
    const lines = input.lines ?? inv.lines.map((l) => ({ label: l.label, quantity: num(l.quantity), unitPrice: num(l.unitPrice) }));
    const totals = invoiceTotals(lines, taxRate);
    return this.prisma.$transaction(async (tx) => {
      if (input.lines) {
        await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceLine.createMany({ data: totals.lines.map((l, i) => ({ invoiceId: id, position: i + 1, label: l.label, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount })) });
      }
      const updated = await tx.invoice.update({ where: { id }, data: { subtotal: totals.subtotal, taxRate, taxAmount: totals.taxAmount, total: totals.total, ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}) }, include: invoiceInclude });
      await this.events.append(tx, { eventType: EventTypes.INVOICE_UPDATED, entityType: 'INVOICE', entityId: id, dossierId: inv.dossierId, oldState: { total: num(inv.total), taxRate: num(inv.taxRate) }, newState: { total: totals.total, taxRate } });
      return this.withEffectiveStatus(updated);
    });
  }

  /** Émission : numérotation FAC-AAAA-NNNNN, date d'émission, échéance par défaut. */
  async issueInvoice(user: AuthUser, id: string) {
    const inv = await this.loadInvoice(user, id);
    if (inv.status !== 'BROUILLON') throw new ConflictException({ error: 'INVOICE_ISSUED', message: 'Facture déjà émise' });
    if (!inv.lines.length || num(inv.total) <= 0) throw new ConflictException({ error: 'EMPTY_INVOICE', message: 'Une facture émise doit avoir au moins une ligne et un total positif' });
    const dueDays = await this.settings.getNumber('billing.default_due_days');
    return this.prisma.$transaction(async (tx) => {
      const year = new Date().getUTCFullYear();
      const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`INSERT INTO invoice_sequences (year, "lastValue") VALUES (${year}, 1) ON CONFLICT (year) DO UPDATE SET "lastValue" = invoice_sequences."lastValue" + 1 RETURNING "lastValue"`;
      const number = `FAC-${year}-${String(seq.lastValue).padStart(5, '0')}`;
      const now = new Date();
      const updated = await tx.invoice.update({ where: { id }, data: { status: 'EMISE', number, issuedAt: now, dueAt: inv.dueAt ?? new Date(now.getTime() + dueDays * 86_400_000) }, include: invoiceInclude });
      await tx.dossier.update({ where: { id: inv.dossierId }, data: { lastActivityAt: now } });
      await this.events.append(tx, { eventType: EventTypes.INVOICE_ISSUED, entityType: 'INVOICE', entityId: id, dossierId: inv.dossierId, oldState: { status: 'BROUILLON' }, newState: { status: 'EMISE', number, total: num(inv.total), dueAt: updated.dueAt } });
      const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: inv.dossierId }, select: { ownerId: true, reference: true } });
      await this.notifications.notify(tx, { userIds: [dossier.ownerId], excludeUserId: user.id, category: 'FINANCE', type: 'INVOICE.ISSUED', title: `Facture ${number} émise — ${dossier.reference}`, body: `Montant TTC ${num(inv.total).toLocaleString('fr-FR')} ${inv.currency} · échéance ${updated.dueAt?.toISOString().slice(0, 10)}`, link: `/dossiers/${inv.dossierId}?tab=finance`, dossierId: inv.dossierId });
      return this.withEffectiveStatus(updated);
    });
  }

  async cancelInvoice(user: AuthUser, id: string, reason: string) {
    const inv = await this.loadInvoice(user, id);
    if (inv.status === 'ANNULEE') return this.withEffectiveStatus(inv);
    if (num(inv.paidAmount) > 0) throw new ConflictException({ error: 'HAS_PAYMENTS', message: 'Une facture partiellement ou totalement réglée ne peut pas être annulée : annulez d’abord les règlements' });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.invoice.update({ where: { id }, data: { status: 'ANNULEE', cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason }, include: invoiceInclude });
      await this.events.append(tx, { eventType: EventTypes.INVOICE_CANCELLED, entityType: 'INVOICE', entityId: id, dossierId: inv.dossierId, oldState: { status: inv.status, number: inv.number }, newState: { status: 'ANNULEE' }, reason });
      return this.withEffectiveStatus(updated);
    });
  }

  async recordPayment(user: AuthUser, invoiceId: string, input: { amount: number; paidAt: Date; method: PaymentMethod; reference?: string | null; notes?: string | null }) {
    const inv = await this.loadInvoice(user, invoiceId);
    if (!BILLED_STATUSES.includes(inv.status)) throw new ConflictException({ error: 'INVOICE_NOT_ISSUED', message: 'Règlement impossible sur un brouillon ou une facture annulée' });
    const remaining = round2(num(inv.total) - num(inv.paidAmount));
    if (input.amount <= 0) throw new BadRequestException({ error: 'INVALID_AMOUNT', message: 'Montant invalide' });
    if (input.amount > remaining + 0.005) throw new ConflictException({ error: 'OVERPAYMENT', message: `Le règlement dépasse le reste dû (${remaining.toLocaleString('fr-FR')})` });
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({ data: { invoiceId, amount: round2(input.amount), paidAt: input.paidAt, method: input.method, reference: input.reference ?? null, notes: input.notes ?? null, recordedById: user.id } });
      const paid = round2(num(inv.paidAmount) + input.amount);
      const status = statusAfterPayment(num(inv.total), paid);
      const updated = await tx.invoice.update({ where: { id: invoiceId }, data: { paidAmount: paid, status }, include: invoiceInclude });
      await this.events.append(tx, { eventType: EventTypes.PAYMENT_RECORDED, entityType: 'PAYMENT', entityId: payment.id, dossierId: inv.dossierId, oldState: { paidAmount: num(inv.paidAmount), status: inv.status }, newState: { paidAmount: paid, status, amount: input.amount, method: input.method, reference: input.reference, invoice: inv.number } });
      if (status === 'PAYEE') {
        const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: inv.dossierId }, select: { ownerId: true, reference: true } });
        await this.notifications.notify(tx, { userIds: [dossier.ownerId, inv.createdById], excludeUserId: user.id, category: 'FINANCE', type: 'INVOICE.PAID', title: `Facture ${inv.number} soldée — ${dossier.reference}`, body: `${paid.toLocaleString('fr-FR')} ${inv.currency} encaissés.`, link: `/dossiers/${inv.dossierId}?tab=finance`, dossierId: inv.dossierId });
      }
      return this.withEffectiveStatus(updated);
    });
  }

  async cancelPayment(user: AuthUser, id: string, reason: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id }, include: { invoice: true } });
    if (!payment) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Règlement introuvable' });
    await this.scope.assertDossierAccess(user, payment.invoice.dossierId);
    if (payment.cancelledAt) return payment;
    return this.prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason } });
      const paid = round2(num(payment.invoice.paidAmount) - num(payment.amount));
      const status = payment.invoice.status === 'ANNULEE' ? 'ANNULEE' : statusAfterPayment(num(payment.invoice.total), paid);
      const inv = await tx.invoice.update({ where: { id: payment.invoiceId }, data: { paidAmount: paid, status }, include: invoiceInclude });
      await this.events.append(tx, { eventType: EventTypes.PAYMENT_CANCELLED, entityType: 'PAYMENT', entityId: id, dossierId: payment.invoice.dossierId, oldState: { amount: num(payment.amount), paidAmount: num(payment.invoice.paidAmount) }, newState: { paidAmount: paid, status }, reason });
      return this.withEffectiveStatus(inv);
    });
  }

  async getInvoice(user: AuthUser, id: string) {
    return this.withEffectiveStatus(await this.loadInvoice(user, id));
  }

  async listInvoices(user: AuthUser, q: Pagination & { status?: InvoiceStatus; clientId?: string; dossierId?: string; overdue?: boolean; from?: Date; to?: Date }) {
    const scope = await this.scope.forUser(user);
    const now = new Date();
    const where: Prisma.InvoiceWhereInput = {
      AND: [
        { dossier: this.scope.dossierWhere(scope, user) },
        q.status ? { status: q.status } : {},
        q.clientId ? { clientId: q.clientId } : {},
        q.dossierId ? { dossierId: q.dossierId } : {},
        q.overdue ? { status: { in: ['EMISE', 'PARTIELLEMENT_PAYEE'] }, dueAt: { lt: now } } : {},
        q.from ? { issuedAt: { gte: q.from } } : {},
        q.to ? { issuedAt: { lte: q.to } } : {},
      ],
    };
    const [rows, total] = await Promise.all([this.prisma.invoice.findMany({ where, include: invoiceInclude, orderBy: [{ issuedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }], ...skipTake(q) }), this.prisma.invoice.count({ where })]);
    return paged(rows.map((r) => this.withEffectiveStatus(r)), total, q);
  }

  private withEffectiveStatus<T extends { status: InvoiceStatus; dueAt: Date | null; total: Prisma.Decimal; paidAmount: Prisma.Decimal }>(inv: T) {
    const overdue = (inv.status === 'EMISE' || inv.status === 'PARTIELLEMENT_PAYEE') && !!inv.dueAt && inv.dueAt < new Date();
    return { ...inv, overdue, effectiveStatus: overdue ? 'IMPAYEE' : inv.status, remaining: round2(num(inv.total) - num(inv.paidAmount)) };
  }

  private async loadInvoice(user: AuthUser, id: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
    if (!inv) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Facture introuvable' });
    await this.scope.assertDossierAccess(user, inv.dossierId);
    return inv;
  }

  // --- Reporting (CDC §14 analyse multi-axes, §15 délais d'encaissement, §18 KPI) ------

  async overview(user: AuthUser, from?: Date, to?: Date) {
    const rows = await this.perDossier(user, from, to);
    const now = new Date();
    const invoices = await this.prisma.invoice.findMany({ where: { dossierId: { in: rows.map((r) => r.dossierId) }, status: { in: BILLED_STATUSES } }, include: { payments: { where: { cancelledAt: null }, select: { paidAt: true } } } });
    const alertPercent = await this.settings.getNumber('finance.budget_alert_percent');
    const overdue = invoices.filter((i) => i.status !== 'PAYEE' && i.dueAt && i.dueAt < now);
    return {
      dossiers: rows.length,
      budget: round2(rows.reduce((s, r) => s + r.budget, 0)),
      committed: round2(rows.reduce((s, r) => s + r.committed, 0)),
      spent: round2(rows.reduce((s, r) => s + r.spent, 0)),
      laborCost: round2(rows.reduce((s, r) => s + r.laborCost, 0)),
      totalCost: round2(rows.reduce((s, r) => s + r.totalCost, 0)),
      invoiced: round2(rows.reduce((s, r) => s + r.invoiced, 0)),
      collected: round2(rows.reduce((s, r) => s + r.collected, 0)),
      outstanding: round2(rows.reduce((s, r) => s + r.invoiced - r.collected, 0)),
      grossMargin: round2(rows.reduce((s, r) => s + r.invoiced - r.totalCost, 0)),
      overdueInvoices: overdue.length,
      overdueAmount: round2(overdue.reduce((s, i) => s + num(i.total) - num(i.paidAmount), 0)),
      averageCollectionDays: averageCollectionDays(invoices.filter((i) => i.status === 'PAYEE').map((i) => ({ issuedAt: i.issuedAt, settledAt: i.payments.reduce<Date | null>((m, p) => (!m || p.paidAt > m ? p.paidAt : m), null) }))),
      dossiersOverBudget: rows.filter((r) => r.budget > 0 && (r.totalCost + r.committedOutstanding) / r.budget * 100 >= alertPercent).length,
      alertPercent,
    };
  }

  async report(user: AuthUser, groupBy: GroupBy, from?: Date, to?: Date) {
    const rows = await this.perDossier(user, from, to);
    const groups = new Map<string, { key: string; label: string; dossiers: number; budget: number; committed: number; spent: number; laborCost: number; totalCost: number; invoiced: number; collected: number }>();
    for (const r of rows) {
      const [key, label] = r.groups[groupBy];
      const g = groups.get(key) ?? { key, label, dossiers: 0, budget: 0, committed: 0, spent: 0, laborCost: 0, totalCost: 0, invoiced: 0, collected: 0 };
      g.dossiers++;
      g.budget += r.budget; g.committed += r.committed; g.spent += r.spent; g.laborCost += r.laborCost; g.totalCost += r.totalCost; g.invoiced += r.invoiced; g.collected += r.collected;
      groups.set(key, g);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, budget: round2(g.budget), committed: round2(g.committed), spent: round2(g.spent), laborCost: round2(g.laborCost), totalCost: round2(g.totalCost), invoiced: round2(g.invoiced), collected: round2(g.collected), grossMargin: round2(g.invoiced - g.totalCost), marginRate: g.invoiced > 0 ? round2(((g.invoiced - g.totalCost) / g.invoiced) * 100) : null, averageCostPerDossier: g.dossiers ? round2(g.totalCost / g.dossiers) : 0 }))
      .sort((a, b) => b.invoiced - a.invoiced || a.label.localeCompare(b.label));
  }

  /** Consommation budgétaire des dossiers en cours du périmètre (Control Tower « Budget à risque »). */
  async budgetAtRisk(user: AuthUser) {
    const rows = await this.perDossier(user);
    const alertPercent = await this.settings.getNumber('finance.budget_alert_percent');
    return rows
      .filter((r) => r.status === 'EN_COURS' && r.budget > 0)
      .map((r) => ({ dossierId: r.dossierId, reference: r.reference, title: r.title, budget: r.budget, projectedCost: round2(r.totalCost + r.committedOutstanding), consumptionPercent: round2(((r.totalCost + r.committedOutstanding) / r.budget) * 100) }))
      .filter((r) => r.consumptionPercent >= alertPercent)
      .sort((a, b) => b.consumptionPercent - a.consumptionPercent);
  }

  /** Export comptable CSV des factures émises (et de leurs règlements). */
  async exportInvoicesCsv(user: AuthUser, from?: Date, to?: Date): Promise<string> {
    const scope = await this.scope.forUser(user);
    const invoices = await this.prisma.invoice.findMany({ where: { AND: [{ dossier: this.scope.dossierWhere(scope, user) }, { status: { in: [...BILLED_STATUSES, 'ANNULEE'] } }, from ? { issuedAt: { gte: from } } : {}, to ? { issuedAt: { lte: to } } : {}] }, include: { client: true, dossier: { select: { reference: true } }, payments: { where: { cancelledAt: null } } }, orderBy: { number: 'asc' } });
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['type;numero;date;echeance;dossier;client_code;client;statut;ht;tva;ttc;encaisse;reste_du;reglement_date;reglement_mode;reglement_montant;reglement_reference'];
    for (const i of invoices) {
      const base = [esc('FACTURE'), esc(i.number), esc(i.issuedAt?.toISOString().slice(0, 10)), esc(i.dueAt?.toISOString().slice(0, 10)), esc(i.dossier.reference), esc(i.client.code), esc(`${i.client.name}${i.client.firstName ? ' ' + i.client.firstName : ''}`), esc(i.status), num(i.subtotal), num(i.taxAmount), num(i.total), num(i.paidAmount), round2(num(i.total) - num(i.paidAmount))];
      lines.push([...base, '', '', '', ''].join(';'));
      for (const p of i.payments) lines.push([esc('REGLEMENT'), esc(i.number), '', '', esc(i.dossier.reference), esc(i.client.code), '', '', '', '', '', '', '', esc(p.paidAt.toISOString().slice(0, 10)), esc(p.method), num(p.amount), esc(p.reference)].join(';'));
    }
    return '﻿' + lines.join('\r\n');
  }

  // --- Internes -----------------------------------------------------------------------

  private async perDossier(user: AuthUser, from?: Date, to?: Date) {
    const scope = await this.scope.forUser(user);
    const dossiers = await this.prisma.dossier.findMany({
      where: { AND: [this.scope.dossierWhere(scope, user), from ? { createdAt: { gte: from } } : {}, to ? { createdAt: { lte: to } } : {}] },
      select: { id: true, reference: true, title: true, status: true, client: { select: { id: true, name: true, firstName: true } }, serviceType: { select: refSelect }, branch: { select: refSelect }, orgUnit: { select: refSelect }, owner: { select: { id: true, firstName: true, lastName: true } }, origin: { select: { code: true } } },
      take: 5000,
    });
    const ids = dossiers.map((d) => d.id);
    if (!ids.length) return [];
    const [lines, costs, times, invoices] = await Promise.all([
      this.prisma.budgetLine.findMany({ where: { dossierId: { in: ids } } }),
      this.prisma.costEntry.findMany({ where: { dossierId: { in: ids }, cancelledAt: null }, select: { id: true, dossierId: true, type: true, amount: true, engagementId: true } }),
      this.prisma.timeEntry.groupBy({ by: ['dossierId'], where: { dossierId: { in: ids }, cancelledAt: null }, _sum: { cost: true, hours: true } }),
      this.prisma.invoice.groupBy({ by: ['dossierId'], where: { dossierId: { in: ids }, status: { in: BILLED_STATUSES } }, _sum: { total: true, paidAmount: true } }),
    ]);
    const settled = new Map<string, number>();
    for (const c of costs) if (c.type === 'DEPENSE' && c.engagementId) settled.set(c.engagementId, (settled.get(c.engagementId) ?? 0) + num(c.amount));
    return dossiers.map((d) => {
      const dl = lines.filter((l) => l.dossierId === d.id);
      const dc = costs.filter((c) => c.dossierId === d.id);
      const t = times.find((x) => x.dossierId === d.id);
      const inv = invoices.find((x) => x.dossierId === d.id);
      const spent = round2(dc.filter((c) => c.type === 'DEPENSE').reduce((s, c) => s + num(c.amount), 0));
      const committed = round2(dc.filter((c) => c.type === 'ENGAGEMENT').reduce((s, c) => s + num(c.amount), 0));
      const committedOutstanding = round2(dc.filter((c) => c.type === 'ENGAGEMENT').reduce((s, c) => s + Math.max(0, num(c.amount) - (settled.get(c.id) ?? 0)), 0));
      const laborCost = num(t?._sum.cost);
      const totalCost = round2(spent + laborCost);
      return {
        dossierId: d.id,
        reference: d.reference,
        title: d.title,
        status: d.status,
        budget: round2(dl.reduce((s, l) => s + num(l.revisedAmount ?? l.initialAmount), 0)),
        committed,
        committedOutstanding,
        spent,
        laborCost,
        totalCost,
        invoiced: num(inv?._sum.total),
        collected: num(inv?._sum.paidAmount),
        groups: {
          client: [d.client.id, `${d.client.name}${d.client.firstName ? ' ' + d.client.firstName : ''}`],
          serviceType: [d.serviceType.id, d.serviceType.name],
          branch: [d.branch.id, d.branch.name],
          origin: [d.origin?.code ?? 'INCONNUE', d.origin?.code ?? 'Inconnue'],
          orgUnit: [d.orgUnit.id, d.orgUnit.name],
          owner: [d.owner.id, `${d.owner.firstName} ${d.owner.lastName}`],
          status: [d.status, d.status],
        } as Record<GroupBy, [string, string]>,
      };
    });
  }

  /** Alerte de dépassement budgétaire (CDC §14) : propriétaire + N+1, une seule fois par palier. */
  private async checkBudgetAlert(tx: Tx, actor: AuthUser, dossierId: string): Promise<void> {
    const s = await this.summary(tx, dossierId);
    const alertPercent = await this.settings.getNumber('finance.budget_alert_percent');
    const band = budgetAlertBand(s.consumptionPercent, alertPercent);
    if (band === 0) return;
    const dossier = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { ownerId: true, reference: true, title: true } });
    const created = await this.notifications.notify(tx, {
      userIds: [dossier.ownerId, await this.notifications.managerOf(tx, dossier.ownerId)],
      category: 'FINANCE',
      type: band === 2 ? 'BUDGET.OVERRUN' : 'BUDGET.WARNING',
      title: `${band === 2 ? 'Budget dépassé' : 'Budget à risque'} (${s.consumptionPercent} %) — ${dossier.reference}`,
      body: `${dossier.title}\nBudget ${s.budgetRevised.toLocaleString('fr-FR')} · réel ${s.totalCost.toLocaleString('fr-FR')} · engagé restant ${s.committedOutstanding.toLocaleString('fr-FR')} · projeté ${s.projectedCost.toLocaleString('fr-FR')}.`,
      link: `/dossiers/${dossierId}?tab=finance`,
      priority: band === 2 ? 'CRITIQUE' : 'HAUTE',
      dossierId,
      dedupKey: `budget:${dossierId}:${band}`,
    });
    if (created > 0) {
      await this.events.append(tx, { eventType: EventTypes.BUDGET_ALERT, entityType: 'DOSSIER', entityId: dossierId, dossierId, newState: { band, consumptionPercent: s.consumptionPercent, budget: s.budgetRevised, projectedCost: s.projectedCost } });
    }
  }
}
