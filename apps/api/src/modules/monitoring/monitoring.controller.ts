import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { EscalationTrigger } from '@prisma/client';
import { z } from 'zod';
import { pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { EmailService } from '../notifications/email.service';
import { MonitoringService } from './monitoring.service';

const listSchema = pagination.extend({
  active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  dossierId: uuid.optional(),
  trigger: z.nativeEnum(EscalationTrigger).optional(),
});
const ackSchema = z.object({ comment: requiredText.max(1000) });

@Controller()
export class MonitoringController {
  constructor(
    private readonly monitoring: MonitoringService,
    private readonly email: EmailService,
  ) {}

  @Get('supervision/escalations')
  @RequirePermission('supervision.view')
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.monitoring.list(user, q);
  }

  @Post('supervision/escalations/:id/acknowledge')
  acknowledge(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ackSchema)) body: z.infer<typeof ackSchema>) {
    return this.monitoring.acknowledge(user, id, body.comment);
  }

  /** Exécution immédiate du job (démo, recette, exploitation). */
  @Post('admin/monitoring/run')
  @RequirePermission('setting.manage')
  async run() {
    const report = await this.monitoring.run();
    const emails = await this.email.flush();
    return { ...report, emails };
  }

  @Get('admin/monitoring/status')
  @RequirePermission('setting.manage')
  async status() {
    return { lastRun: this.monitoring.lastRun, email: await this.email.stats(), thresholds: await this.monitoring.thresholds() };
  }
}
