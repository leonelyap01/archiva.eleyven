import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { requiredText, ZodPipe } from '../../common/validation/zod';
import { RequirePermission } from '../auth/decorators';
import { CalendarService } from './calendar.service';

const yearSchema = z.object({ year: z.coerce.number().int().min(2020).max(2100).optional() });
const createSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ'),
  name: requiredText.max(160),
  category: z.enum(['NATIONAL', 'RELIGIEUX', 'CABINET']).optional(),
});
const updateSchema = z.object({
  name: requiredText.max(160).optional(),
  category: z.enum(['NATIONAL', 'RELIGIEUX', 'CABINET']).optional(),
  active: z.boolean().optional(),
});
const seedSchema = z.object({ year: z.coerce.number().int().min(2020).max(2100) });

/** Calendrier des jours fériés ivoiriens (CDC ARCHIVA v2.2 ADM-CB-06). */
@Controller('holidays')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  @RequirePermission('dossier.read')
  list(@Query(new ZodPipe(yearSchema)) q: { year?: number }) {
    return this.calendar.list(q.year);
  }

  @Post()
  @RequirePermission('setting.manage')
  create(@Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    return this.calendar.create(body);
  }

  @Post('seed')
  @RequirePermission('setting.manage')
  seed(@Body(new ZodPipe(seedSchema)) body: { year: number }) {
    return this.calendar.seedYear(body.year);
  }

  @Patch(':id')
  @RequirePermission('setting.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    return this.calendar.update(id, body);
  }

  @Delete(':id')
  @RequirePermission('setting.manage')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.calendar.remove(id);
  }
}
