import { Body, Controller, Get, Post } from '@nestjs/common';
import { z } from 'zod';
import { isoDate, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { SupervisionService } from './supervision.service';

const attentionSchema = z.object({
  targetUserId: uuid,
  dossierId: uuid,
  assignmentId: uuid.optional(),
  message: requiredText.max(1000),
  priority: z.enum(['BASSE', 'NORMALE', 'HAUTE', 'CRITIQUE']).default('NORMALE'),
  dueAt: isoDate.nullable().optional(),
});

@Controller()
export class SupervisionController {
  constructor(private readonly supervision: SupervisionService) {}

  @Get('supervision/overview')
  @RequirePermission('supervision.view')
  overview(@CurrentUser() user: AuthUser) {
    return this.supervision.overview(user);
  }

  @Get('supervision/team')
  @RequirePermission('supervision.view')
  team(@CurrentUser() user: AuthUser) {
    return this.supervision.team(user);
  }

  @Post('supervision/attention')
  @RequirePermission('supervision.attention')
  attention(@CurrentUser() user: AuthUser, @Body(new ZodPipe(attentionSchema)) body: z.infer<typeof attentionSchema>) {
    return this.supervision.requestAttention(user, body);
  }

  @Get('me/attentions')
  myAttentions(@CurrentUser() user: AuthUser) {
    return this.supervision.myAttentions(user);
  }
}
