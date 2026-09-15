import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { isoDate, pagination, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { AuditService } from './audit.service';

const querySchema = pagination.extend({
  dossierId: uuid.optional(),
  entityType: z.string().max(40).optional(),
  entityId: uuid.optional(),
  actorId: uuid.optional(),
  eventType: z.string().max(80).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('events')
  @RequirePermission('audit.read')
  search(@CurrentUser() user: AuthUser, @Query(new ZodPipe(querySchema)) q: z.infer<typeof querySchema>) {
    return this.audit.search(user, q);
  }

  @Get('verify')
  @RequirePermission('audit.verify')
  verify() {
    return this.audit.verify();
  }
}
