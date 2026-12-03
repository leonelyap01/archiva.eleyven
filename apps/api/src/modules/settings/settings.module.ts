import { Global, Module } from '@nestjs/common';
import { CalendarController } from './calendar.controller';
import { CalendarService } from './calendar.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({
  controllers: [SettingsController, CalendarController],
  providers: [SettingsService, CalendarService],
  exports: [SettingsService, CalendarService],
})
export class SettingsModule {}
