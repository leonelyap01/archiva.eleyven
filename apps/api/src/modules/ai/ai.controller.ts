import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AssignmentRole } from '@prisma/client';
import { z } from 'zod';
import { requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { SettingsService } from '../settings/settings.service';
import { AiAssistService } from './ai-assist.service';
import { AiInsightsService } from './ai-insights.service';
import { AiSearchService } from './ai-search.service';
import { LlmService } from './llm.service';

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const summarySchema = z.object({ narrative: flag.optional() });
const suggestSchema = z.object({ role: z.nativeEnum(AssignmentRole).default('EXECUTANT') });
const searchSchema = z.object({ q: z.string().trim().min(2).max(200), dossierId: uuid.optional(), classCode: z.string().trim().max(30).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });
const risksSchema = z.object({ minProbability: z.coerce.number().min(0).max(100).optional(), dossierId: uuid.optional() });
const anomaliesSchema = z.object({ includeDismissed: flag.optional(), dossierId: uuid.optional() });
const dismissSchema = z.object({ key: z.string().trim().min(3).max(160), reason: requiredText.min(3, 'Motif trop court').max(500) });
const runSchema = z.object({ forceBrief: z.boolean().optional() });

/** Couche IA assistive et explicable (M13, CDC §19). */
@Controller('ai')
export class AiController {
  constructor(
    private readonly assist: AiAssistService,
    private readonly insights: AiInsightsService,
    private readonly search: AiSearchService,
    private readonly llm: LlmService,
    private readonly settings: SettingsService,
  ) {}

  @Get('status')
  @RequirePermission('ai.use')
  async status() {
    const [llmEnabled, coverage, riskPercent, costPercent, briefHour, briefEnabled] = await Promise.all([
      this.llm.enabled(),
      this.search.coverage(),
      this.settings.getNumber('ia.delay_risk_alert_percent'),
      this.settings.getNumber('ia.cost_overrun_alert_percent'),
      this.settings.getNumber('ia.daily_brief_hour'),
      this.settings.get<boolean>('ia.daily_brief_enabled'),
    ]);
    return {
      engine: 'Statistiques explicables sur l’historique du cabinet (aucune donnée transmise à l’extérieur)',
      llm: { configured: this.llm.configured, enabled: llmEnabled },
      search: coverage,
      thresholds: { delayRiskPercent: riskPercent, costOverrunPercent: costPercent },
      dailyBrief: { enabled: briefEnabled !== false, hour: briefHour },
      lastRun: this.insights.lastRun,
    };
  }

  // --- Assistance ---
  @Get('dossiers/:id/summary')
  @RequirePermission('ai.use', 'dossier.read')
  summary(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(summarySchema)) q: z.infer<typeof summarySchema>) {
    return this.assist.summary(user, id, { narrative: q.narrative });
  }

  @Get('dossiers/:dossierId/steps/:stepId/suggestions')
  @RequirePermission('ai.use', 'workflow.assign')
  suggestions(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Query(new ZodPipe(suggestSchema)) q: z.infer<typeof suggestSchema>) {
    return this.assist.suggestAssignees(user, dossierId, stepId, q.role);
  }

  @Get('controls/:id/assist')
  @RequirePermission('ai.use')
  controlAssist(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assist.controlAssistant(user, id);
  }

  @Get('search')
  @RequirePermission('ai.use', 'document.read')
  searchDocuments(@CurrentUser() user: AuthUser, @Query(new ZodPipe(searchSchema)) q: z.infer<typeof searchSchema>) {
    return this.search.search(user, q);
  }

  // --- Analyses ---
  @Get('risks')
  @RequirePermission('ai.insights')
  risks(@CurrentUser() user: AuthUser, @Query(new ZodPipe(risksSchema)) q: z.infer<typeof risksSchema>) {
    return this.insights.delayRisks(user, q);
  }

  @Get('cost-forecasts')
  @RequirePermission('ai.insights', 'finance.read')
  costForecasts(@CurrentUser() user: AuthUser) {
    return this.insights.costForecasts(user);
  }

  @Get('inactivity')
  @RequirePermission('ai.insights')
  inactivity(@CurrentUser() user: AuthUser) {
    return this.insights.inactivityAnomalies(user);
  }

  @Get('anomalies')
  @RequirePermission('ai.insights')
  anomalies(@CurrentUser() user: AuthUser, @Query(new ZodPipe(anomaliesSchema)) q: z.infer<typeof anomaliesSchema>) {
    return this.insights.anomalies(user, q);
  }

  @Post('signals/dismiss')
  @HttpCode(200)
  @RequirePermission('ai.insights')
  dismiss(@CurrentUser() user: AuthUser, @Body(new ZodPipe(dismissSchema)) body: z.infer<typeof dismissSchema>) {
    return this.insights.dismiss(user, body.key, body.reason);
  }

  @Get('trends')
  @RequirePermission('ai.insights')
  trends(@CurrentUser() user: AuthUser) {
    return this.insights.trends(user);
  }

  @Get('daily-brief')
  @RequirePermission('ai.insights')
  dailyBrief(@CurrentUser() user: AuthUser) {
    return this.insights.dailyBrief(user);
  }

  // --- Administration ---
  @Post('run')
  @HttpCode(200)
  @RequirePermission('setting.manage')
  run(@Body(new ZodPipe(runSchema)) body: z.infer<typeof runSchema>) {
    return this.insights.run({ forceBrief: body.forceBrief });
  }

  @Post('reindex')
  @HttpCode(200)
  @RequirePermission('setting.manage')
  async reindex() {
    return { indexed: await this.search.indexPending(5000), coverage: await this.search.coverage() };
  }
}
