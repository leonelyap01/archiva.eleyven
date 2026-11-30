import { Controller, Get, Header, Query } from '@nestjs/common';
import { z } from 'zod';
import { isoDate, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { DIMENSIONS } from './reporting-rules';
import { ReportingService } from './reporting.service';

/** Une date seule (« 2026-09-30 ») comme borne de fin inclut toute la journée. */
const endOfDay = (d: Date) => (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0 ? new Date(d.getTime() + 86_399_999) : d);

const filtersSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.transform(endOfDay).optional(),
  branchId: uuid.optional(),
  orgUnitId: uuid.optional(),
  serviceTypeId: uuid.optional(),
});
const summarySchema = filtersSchema.extend({ granularity: z.enum(['week', 'month']).optional() });
const breakdownSchema = filtersSchema.extend({ dimension: z.enum(DIMENSIONS).default('branch') });
const drillSchema = filtersSchema
  .extend({ metric: z.enum(['closed', 'late-steps', 'blocked', 'non-conforming', 'inactive']), dimension: z.enum(DIMENSIONS).optional(), key: z.string().trim().min(1).max(60).optional() })
  .refine((q) => !q.key || q.dimension, { message: 'dimension requise avec key', path: ['dimension'] });

/** Reporting & Control Tower consolidée (M12, écran E14, KPI du CDC §18). */
@Controller('reporting')
export class ReportingController {
  constructor(private readonly reporting: ReportingService) {}

  @Get('summary')
  @RequirePermission('reporting.view')
  summary(@CurrentUser() user: AuthUser, @Query(new ZodPipe(summarySchema)) q: z.infer<typeof summarySchema>) {
    return this.reporting.summary(user, q, q.granularity);
  }

  @Get('breakdown')
  @RequirePermission('reporting.view')
  breakdown(@CurrentUser() user: AuthUser, @Query(new ZodPipe(breakdownSchema)) q: z.infer<typeof breakdownSchema>) {
    return this.reporting.breakdown(user, q, q.dimension);
  }

  @Get('drilldown')
  @RequirePermission('reporting.view')
  drilldown(@CurrentUser() user: AuthUser, @Query(new ZodPipe(drillSchema)) q: z.infer<typeof drillSchema>) {
    return this.reporting.drilldown(user, q, q.metric, q.dimension && q.key ? { dimension: q.dimension, key: q.key } : undefined);
  }

  @Get('export.csv')
  @RequirePermission('reporting.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="reporting-archiva.csv"')
  exportCsv(@CurrentUser() user: AuthUser, @Query(new ZodPipe(breakdownSchema)) q: z.infer<typeof breakdownSchema>) {
    return this.reporting.exportCsv(user, q, q.dimension);
  }
}
