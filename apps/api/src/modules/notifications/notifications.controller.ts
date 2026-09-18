import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { NotificationCategory } from '@prisma/client';
import { z } from 'zod';
import { pagination, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { NotificationsService } from './notifications.service';

const listSchema = pagination.extend({
  unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  category: z.nativeEnum(NotificationCategory).optional(),
});
const prefsSchema = z.array(z.object({ category: z.nativeEnum(NotificationCategory), internal: z.boolean(), email: z.boolean(), push: z.boolean().optional(), sms: z.boolean().optional() })).min(1);

@Controller('me')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.notifications.list(user.id, q);
  }

  @Get('notifications/count')
  count(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Post('notifications/read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Post('notifications/:id/read')
  read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(user.id, id);
  }

  @Get('notification-preferences')
  preferences(@CurrentUser() user: AuthUser) {
    return this.notifications.preferences(user.id);
  }

  @Put('notification-preferences')
  setPreferences(@CurrentUser() user: AuthUser, @Body(new ZodPipe(prefsSchema)) body: z.infer<typeof prefsSchema>) {
    return this.notifications.setPreferences(user.id, body);
  }
}
