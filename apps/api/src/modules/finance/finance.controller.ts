import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CostEntryType, CostKind, InvoiceStatus, PaymentMethod } from '@prisma/client';
import { z } from 'zod';
import { isoDate, money, optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { FinanceService, GroupBy } from './finance.service';

const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/);
const categorySchema = z.object({ code, name: requiredText.max(120), kind: z.nativeEnum(CostKind), position: z.number().int().min(0).optional() });
const budgetSchema = z.object({ lines: z.array(z.object({ categoryCode: code, initialAmount: money, revisedAmount: money.nullable().optional(), comment: optionalText })), reason: optionalText });
const costSchema = z.object({ type: z.nativeEnum(CostEntryType), categoryCode: code, label: requiredText.max(200), amount: money.positive(), incurredAt: isoDate, supplier: optionalText, reference: optionalText, documentVersionId: uuid.nullable().optional(), engagementId: uuid.nullable().optional(), stepId: uuid.nullable().optional() });
const timeSchema = z.object({ userId: uuid.nullable().optional(), workDate: isoDate, hours: z.coerce.number().positive().max(24), description: optionalText, stepId: uuid.nullable().optional(), assignmentId: uuid.nullable().optional() });
const lineSchema = z.object({ label: requiredText.max(200), quantity: z.coerce.number().positive().default(1), unitPrice: money });
const invoiceSchema = z.object({ lines: z.array(lineSchema).min(1), taxRate: z.coerce.number().min(0).max(100).nullable().optional(), dueAt: isoDate.nullable().optional(), notes: optionalText });
const paymentSchema = z.object({ amount: money.positive(), paidAt: isoDate, method: z.nativeEnum(PaymentMethod), reference: optionalText, notes: optionalText });
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const rangeSchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const invoiceListSchema = pagination.extend({ status: z.nativeEnum(InvoiceStatus).optional(), clientId: uuid.optional(), dossierId: uuid.optional(), overdue: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), from: isoDate.optional(), to: isoDate.optional() });
const reportSchema = rangeSchema.extend({ groupBy: z.enum(['client', 'serviceType', 'branch', 'origin', 'orgUnit', 'owner', 'status']).default('serviceType') });

@Controller()
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  // --- Référentiel ---
  @Get('cost-categories') @RequirePermission('referential.read')
  listCategories(@Query('includeInactive') includeInactive?: string) { return this.finance.listCategories(includeInactive === 'true'); }

  @Post('cost-categories') @RequirePermission('referential.manage')
  createCategory(@Body(new ZodPipe(categorySchema)) body: z.infer<typeof categorySchema>) { return this.finance.createCategory(body); }

  @Patch('cost-categories/:id') @RequirePermission('referential.manage')
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(categorySchema.omit({ code: true }).partial().extend({ active: z.boolean().optional() }))) body: Partial<z.infer<typeof categorySchema>> & { active?: boolean }) { return this.finance.updateCategory(id, body); }

  // --- Dossier ---
  @Get('dossiers/:dossierId/finance') @RequirePermission('finance.read')
  dossierFinance(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string) { return this.finance.dossierFinance(user, dossierId); }

  @Put('dossiers/:dossierId/budget') @RequirePermission('finance.budget')
  setBudget(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(budgetSchema)) body: z.infer<typeof budgetSchema>) { return this.finance.setBudget(user, dossierId, body); }

  @Post('dossiers/:dossierId/costs') @RequirePermission('finance.cost')
  addCost(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(costSchema)) body: z.infer<typeof costSchema>) { return this.finance.addCost(user, dossierId, body); }

  @Post('costs/:id/cancel') @RequirePermission('finance.cost')
  cancelCost(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.finance.cancelCost(user, id, body.reason); }

  @Post('dossiers/:dossierId/time') @RequirePermission('workflow.execute')
  addTime(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(timeSchema)) body: z.infer<typeof timeSchema>) { return this.finance.addTime(user, dossierId, body); }

  @Post('time/:id/cancel') @RequirePermission('workflow.execute')
  cancelTime(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.finance.cancelTime(user, id, body.reason); }

  @Get('me/time')
  myTime(@CurrentUser() user: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) { return this.finance.myTime(user, q.from, q.to); }

  // --- Factures ---
  @Get('invoices') @RequirePermission('finance.read')
  listInvoices(@CurrentUser() user: AuthUser, @Query(new ZodPipe(invoiceListSchema)) q: z.infer<typeof invoiceListSchema>) { return this.finance.listInvoices(user, q); }

  @Get('invoices/:id') @RequirePermission('finance.read')
  getInvoice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.finance.getInvoice(user, id); }

  @Post('dossiers/:dossierId/invoices') @RequirePermission('finance.invoice')
  createInvoice(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(invoiceSchema)) body: z.infer<typeof invoiceSchema>) { return this.finance.createInvoice(user, dossierId, body); }

  @Patch('invoices/:id') @RequirePermission('finance.invoice')
  updateInvoice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(invoiceSchema.partial())) body: Partial<z.infer<typeof invoiceSchema>>) { return this.finance.updateInvoice(user, id, body); }

  @Post('invoices/:id/issue') @RequirePermission('finance.invoice')
  issueInvoice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.finance.issueInvoice(user, id); }

  @Post('invoices/:id/cancel') @RequirePermission('finance.invoice')
  cancelInvoice(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.finance.cancelInvoice(user, id, body.reason); }

  @Post('invoices/:id/payments') @RequirePermission('finance.payment')
  recordPayment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(paymentSchema)) body: z.infer<typeof paymentSchema>) { return this.finance.recordPayment(user, id, body); }

  @Post('payments/:id/cancel') @RequirePermission('finance.payment')
  cancelPayment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.finance.cancelPayment(user, id, body.reason); }

  // --- Reporting & export ---
  @Get('finance/overview') @RequirePermission('finance.report')
  overview(@CurrentUser() user: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) { return this.finance.overview(user, q.from, q.to); }

  @Get('finance/report') @RequirePermission('finance.report')
  report(@CurrentUser() user: AuthUser, @Query(new ZodPipe(reportSchema)) q: z.infer<typeof reportSchema>) { return this.finance.report(user, q.groupBy as GroupBy, q.from, q.to); }

  @Get('finance/budget-at-risk') @RequirePermission('finance.read')
  budgetAtRisk(@CurrentUser() user: AuthUser) { return this.finance.budgetAtRisk(user); }

  @Get('finance/export/invoices.csv') @RequirePermission('finance.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="factures-archiva.csv"')
  exportInvoices(@CurrentUser() user: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) { return this.finance.exportInvoicesCsv(user, q.from, q.to); }
}
