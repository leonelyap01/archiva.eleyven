import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ControlItemResult, ObservationStatus, Severity } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { WorkflowService } from '../workflow/workflow.service';
import { QualityService } from './quality.service';

const itemsSchema = z.array(z.object({ position: z.number().int().min(1), label: requiredText.max(300), mandatory: z.boolean().default(true), severity: z.nativeEnum(Severity).default('MAJEURE'), guidance: optionalText }));
const checklistSchema = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/), name: requiredText.max(120), description: optionalText, serviceTypeId: uuid.nullable().optional(), stepCode: z.string().trim().max(30).nullable().optional(), requiresReport: z.boolean().default(false), active: z.boolean().default(true), items: itemsSchema.optional() });
const startSchema = z.object({ checklistId: uuid.nullable().optional() }).optional();
const setItemsSchema = z.array(z.object({ id: uuid, result: z.nativeEnum(ControlItemResult), comment: optionalText })).min(1);
const observationSchema = z.object({ description: requiredText.max(2000), severity: z.nativeEnum(Severity), location: optionalText, proofVersionId: uuid.nullable().optional(), itemId: uuid.nullable().optional(), correctionResponsibleId: uuid.nullable().optional(), correctionDueAt: isoDate.nullable().optional() });
const completeSchema = z.object({ comment: optionalText, reportVersionId: uuid.nullable().optional() });
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const correctSchema = z.object({ action: requiredText.max(2000), documentVersionId: uuid.nullable().optional() });
const verifySchema = z.object({ result: z.enum(['CONFORME', 'NON_CONFORME']), comment: optionalText, controlId: uuid.nullable().optional() });
const listObsSchema = z.object({ stepId: uuid.optional(), status: z.nativeEnum(ObservationStatus).optional() });

@Controller()
export class QualityController {
  constructor(
    private readonly quality: QualityService,
    private readonly workflow: WorkflowService,
  ) {}

  // --- Référentiel ---
  @Get('control-checklists')
  @RequirePermission('referential.read')
  listChecklists(@Query('includeInactive') includeInactive?: string) {
    return this.quality.listChecklists(includeInactive === 'true');
  }

  @Post('control-checklists')
  @RequirePermission('referential.manage')
  createChecklist(@Body(new ZodPipe(checklistSchema)) body: z.infer<typeof checklistSchema>) {
    return this.quality.createChecklist(body);
  }

  @Patch('control-checklists/:id')
  @RequirePermission('referential.manage')
  updateChecklist(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(checklistSchema.partial())) body: Partial<z.infer<typeof checklistSchema>>) {
    return this.quality.updateChecklist(id, body);
  }

  // --- Sessions de contrôle ---
  @Post('assignments/:id/controls')
  @RequirePermission('workflow.control')
  start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(startSchema)) body?: z.infer<typeof startSchema>) {
    return this.quality.startControl(user, id, body?.checklistId);
  }

  @Get('controls/:id')
  @RequirePermission('dossier.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.quality.getControl(user, id);
  }

  @Put('controls/:id/items')
  @RequirePermission('workflow.control')
  setItems(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(setItemsSchema)) body: z.infer<typeof setItemsSchema>) {
    return this.quality.setItems(user, id, body);
  }

  @Post('controls/:id/observations')
  @RequirePermission('workflow.control')
  addObservation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(observationSchema)) body: z.infer<typeof observationSchema>) {
    return this.quality.addObservation(user, id, body);
  }

  @Post('controls/:id/complete')
  @RequirePermission('workflow.control')
  complete(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(completeSchema)) body: z.infer<typeof completeSchema>) {
    return this.quality.completeControl(user, id, body);
  }

  @Post('controls/:id/cancel')
  @RequirePermission('workflow.control')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.quality.cancelControl(user, id, body.reason);
  }

  // --- Lectures par dossier ---
  @Get('dossiers/:dossierId/controls')
  @RequirePermission('dossier.read')
  listControls(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string) {
    return this.quality.listControls(user, dossierId);
  }

  @Get('dossiers/:dossierId/observations')
  @RequirePermission('dossier.read')
  listObservations(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Query(new ZodPipe(listObsSchema)) q: z.infer<typeof listObsSchema>) {
    return this.quality.listObservations(user, dossierId, q);
  }

  @Get('dossiers/:dossierId/closure-check')
  @RequirePermission('dossier.read')
  closureCheck(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string) {
    return this.workflow.closureCheck(user, dossierId);
  }

  // --- Observations ---
  @Post('observations/:id/correct')
  @RequirePermission('workflow.execute')
  correct(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(correctSchema)) body: z.infer<typeof correctSchema>) {
    return this.quality.correctObservation(user, id, body);
  }

  @Post('observations/:id/verify')
  @RequirePermission('workflow.control')
  verify(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(verifySchema)) body: z.infer<typeof verifySchema>) {
    return this.quality.verifyObservation(user, id, body);
  }

  @Post('observations/:id/close')
  close(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.quality.closeObservation(user, id, body.reason);
  }
}
