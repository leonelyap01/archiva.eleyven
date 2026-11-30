import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { isoDate, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { loadEnv } from '../../config/env';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { ChannelsService } from '../mobile/channels.service';
import { AccountingService } from './accounting.service';
import { ApiClientsService } from './api-clients.service';
import { API_SCOPES, ApiScope, WEBHOOK_EVENTS } from './integration-rules';
import { WebhooksService } from './webhooks.service';

const clientSchema = z.object({
  name: requiredText.max(120),
  scopes: z.array(z.enum(Object.keys(API_SCOPES) as [ApiScope, ...ApiScope[]])).min(1),
  defaultOwnerId: uuid,
  defaultBranchId: uuid,
  partnerId: uuid.nullable().optional(),
  expiresAt: isoDate.nullable().optional(),
});
const reasonSchema = z.object({ reason: requiredText.min(3).max(500) });
const webhookSchema = z.object({ name: requiredText.max(120), url: z.string().trim().url().max(500), events: z.array(z.string()).min(1) });
const webhookPatch = webhookSchema.partial().extend({ active: z.boolean().optional() });
const deliveriesSchema = pagination.extend({ endpointId: uuid.optional(), status: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'ABANDONED']).optional() });
const periodSchema = z.object({ from: isoDate, to: isoDate });

/** Administration des intégrations (L9) : clés d'API, webhooks, export comptable, état des canaux. */
@Controller('integrations')
export class IntegrationsController {
  private readonly env = loadEnv();

  constructor(
    private readonly clients: ApiClientsService,
    private readonly webhooks: WebhooksService,
    private readonly accounting: AccountingService,
    private readonly channels: ChannelsService,
  ) {}

  @Get('status')
  @RequirePermission('integration.manage')
  status() {
    const api = this.env.PUBLIC_API_URL.replace(/\/$/, '');
    return {
      publicApiUrl: `${api}/v1`,
      docsUrl: `${api}/v1/docs`,
      scopes: API_SCOPES,
      events: WEBHOOK_EVENTS,
      channels: { push: this.channels.pushConfigured, sms: this.channels.smsConfigured },
    };
  }

  // --- Clés d'API ---
  @Get('api-clients') @RequirePermission('integration.manage')
  listClients() { return this.clients.list(); }

  @Post('api-clients') @RequirePermission('integration.manage')
  createClient(@CurrentUser() user: AuthUser, @Body(new ZodPipe(clientSchema)) body: z.infer<typeof clientSchema>) { return this.clients.create(user, body); }

  @Post('api-clients/:id/revoke') @HttpCode(200) @RequirePermission('integration.manage')
  revokeClient(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.clients.revoke(user, id, body.reason); }

  // --- Webhooks ---
  @Get('webhooks') @RequirePermission('integration.manage')
  listWebhooks() { return this.webhooks.list(); }

  @Post('webhooks') @RequirePermission('integration.manage')
  createWebhook(@CurrentUser() user: AuthUser, @Body(new ZodPipe(webhookSchema)) body: z.infer<typeof webhookSchema>) { return this.webhooks.create(user, body); }

  @Patch('webhooks/:id') @RequirePermission('integration.manage')
  updateWebhook(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(webhookPatch)) body: z.infer<typeof webhookPatch>) { return this.webhooks.update(id, body); }

  @Post('webhooks/:id/rotate-secret') @HttpCode(200) @RequirePermission('integration.manage')
  rotate(@Param('id', ParseUUIDPipe) id: string) { return this.webhooks.rotateSecret(id); }

  @Post('webhooks/:id/test') @HttpCode(200) @RequirePermission('integration.manage')
  test(@Param('id', ParseUUIDPipe) id: string) { return this.webhooks.test(id); }

  @Delete('webhooks/:id') @HttpCode(204) @RequirePermission('integration.manage')
  async removeWebhook(@Param('id', ParseUUIDPipe) id: string) { await this.webhooks.remove(id); }

  @Get('webhook-deliveries') @RequirePermission('integration.manage')
  deliveries(@Query(new ZodPipe(deliveriesSchema)) q: z.infer<typeof deliveriesSchema>) { return this.webhooks.deliveries(q); }

  @Post('webhook-deliveries/:id/retry') @HttpCode(200) @RequirePermission('integration.manage')
  retry(@Param('id', ParseUUIDPipe) id: string) { return this.webhooks.retry(id); }

  /** Traitement immédiat (sans attendre le job) : utile pour vérifier une configuration. */
  @Post('webhooks/run') @HttpCode(200) @RequirePermission('integration.manage')
  run() { return this.webhooks.run(); }

  // --- Export comptable ---
  @Get('accounting/plan') @RequirePermission('finance.export')
  plan() { return this.accounting.plan(); }

  @Get('accounting/journal.csv') @RequirePermission('finance.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="journal-syscohada-archiva.csv"')
  journal(@Query(new ZodPipe(periodSchema)) q: z.infer<typeof periodSchema>) {
    const to = new Date(q.to.getTime() + (q.to.getUTCHours() === 0 && q.to.getUTCMinutes() === 0 ? 86_399_999 : 0));
    if (q.from > to) throw new BadRequestException({ error: 'PERIOD_INVERTED', message: 'La date de début doit précéder la date de fin' });
    return this.accounting.journalCsv(q.from, to, 'WEB');
  }
}
