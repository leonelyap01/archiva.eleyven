import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { z } from 'zod';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { ZodPipe } from '../../common/validation/zod';
import { RequirePermission } from '../auth/decorators';
import { DEFAULT_SETTINGS, SettingsService } from './settings.service';

const setSchema = z.object({ value: z.unknown(), description: z.string().max(500).optional() });

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly events: EventLogService,
  ) {}

  @Get()
  @RequirePermission('setting.manage')
  list() {
    return this.settings.list();
  }

  @Put(':key')
  @RequirePermission('setting.manage')
  async set(@Param('key') key: string, @Body(new ZodPipe(setSchema)) body: z.infer<typeof setSchema>) {
    if (!(key in DEFAULT_SETTINGS)) {
      // Clés inconnues acceptées (extensibilité) mais tracées.
    }
    const before = await this.settings.get<unknown>(key);
    const row = await this.settings.set(key, body.value, body.description);
    await this.events.appendNow({
      eventType: EventTypes.ADMIN_UPDATED,
      entityType: 'SETTING',
      entityId: '00000000-0000-0000-0000-000000000000',
      oldState: { key, value: before },
      newState: { key, value: body.value },
    });
    return row;
  }
}
