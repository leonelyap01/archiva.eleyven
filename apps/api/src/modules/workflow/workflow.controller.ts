import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AssignmentRole } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { WorkflowService } from './workflow.service';

const assignSchema = z.object({
  userId: uuid,
  role: z.nativeEnum(AssignmentRole),
  instructions: optionalText,
  dueAt: isoDate.nullable().optional(),
  /** Candidat retenu parmi les suggestions de l'assistant IA (tracé dans le journal). */
  suggestion: z.object({ rank: z.number().int().min(1).max(20), score: z.number().min(0).max(100) }).nullable().optional(),
});
const responsibleSchema = z.object({ userId: uuid, reason: optionalText });
const reassignSchema = z.object({ toUserId: uuid, reason: requiredText });
const transitionSchema = z.object({ action: z.enum(['RECEIVE', 'START', 'WAIT', 'BLOCK', 'SUBMIT', 'CANCEL']), reason: optionalText, comment: optionalText });
const controlSchema = z.object({ result: z.enum(['CONFORME', 'NON_CONFORME']), comment: optionalText });
const validateSchema = z.object({ result: z.enum(['VALIDE', 'REJETE']), comment: optionalText });
const mineSchema = z.object({ includeClosed: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });

@Controller()
export class WorkflowController {
  constructor(private readonly workflow: WorkflowService) {}

  @Post('dossiers/:dossierId/steps/:stepId/assignments')
  @RequirePermission('workflow.assign')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('dossierId', ParseUUIDPipe) dossierId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body(new ZodPipe(assignSchema)) body: z.infer<typeof assignSchema>,
  ) {
    return this.workflow.assign(user, { dossierId, stepId, ...body });
  }

  @Put('steps/:stepId/responsible')
  @RequirePermission('workflow.assign')
  setResponsible(@CurrentUser() user: AuthUser, @Param('stepId', ParseUUIDPipe) stepId: string, @Body(new ZodPipe(responsibleSchema)) body: z.infer<typeof responsibleSchema>) {
    return this.workflow.setStepResponsible(user, stepId, body.userId, body.reason);
  }

  @Get('me/assignments')
  @RequirePermission('workflow.execute')
  mine(@CurrentUser() user: AuthUser, @Query(new ZodPipe(mineSchema)) q: z.infer<typeof mineSchema>) {
    return this.workflow.myAssignments(user, q.includeClosed ?? false);
  }

  @Get('assignments/:id')
  @RequirePermission('dossier.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflow.get(user, id);
  }

  @Post('assignments/:id/reassign')
  @RequirePermission('workflow.reassign')
  reassign(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reassignSchema)) body: z.infer<typeof reassignSchema>) {
    return this.workflow.reassign(user, id, body.toUserId, body.reason);
  }

  @Post('assignments/:id/transition')
  @RequirePermission('workflow.execute')
  transition(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(transitionSchema)) body: z.infer<typeof transitionSchema>) {
    return this.workflow.transition(user, id, body.action, body.reason, body.comment);
  }

  @Post('assignments/:id/control')
  @RequirePermission('workflow.control')
  control(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(controlSchema)) body: z.infer<typeof controlSchema>) {
    return this.workflow.decide(user, id, 'CONTROLE', body.result, body.comment);
  }

  @Post('assignments/:id/validate')
  @RequirePermission('workflow.validate')
  validate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(validateSchema)) body: z.infer<typeof validateSchema>) {
    return this.workflow.decide(user, id, 'VALIDATION', body.result, body.comment);
  }
}
