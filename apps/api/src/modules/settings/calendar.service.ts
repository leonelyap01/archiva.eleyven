import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { addWorkingDays, addWorkingHours, ciDefaultHolidays, isoDay } from './calendar-rules';
import { SettingsService } from './settings.service';

/**
 * Calendrier des jours fériés ivoiriens et échéances en jours ouvrés (CDC ARCHIVA v2.2 ADM-CB-06).
 */
@Injectable()
export class CalendarService {
  private cache = new Map<string, { set: Set<string>; expires: number }>();
  private static readonly TTL_MS = 60_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventLogService,
  ) {}

  private cacheKey(): string {
    return currentTenant().dbName;
  }

  private invalidate(): void {
    this.cache.delete(this.cacheKey());
  }

  async activeHolidaySet(): Promise<Set<string>> {
    const key = this.cacheKey();
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.set;
    const rows = await this.prisma.holiday.findMany({ where: { active: true }, select: { date: true } });
    const set = new Set(rows.map((r) => isoDay(r.date)));
    this.cache.set(key, { set, expires: Date.now() + CalendarService.TTL_MS });
    return set;
  }

  /** Ajoute `days` jours à `start` : en jours ouvrés si `calendar.use_business_days` est actif, sinon calendaires. */
  async addDays(start: Date, days: number): Promise<Date> {
    const business = await this.settings.get<boolean>('calendar.use_business_days');
    if (business === false) return new Date(start.getTime() + days * 86_400_000);
    return addWorkingDays(start, days, await this.activeHolidaySet());
  }

  /** Ajoute `hours` heures à `start` (SLA d'étape) : saute week-ends et jours fériés si `calendar.use_business_days` est actif. */
  async addHours(start: Date, hours: number): Promise<Date> {
    const business = await this.settings.get<boolean>('calendar.use_business_days');
    if (business === false) return new Date(start.getTime() + hours * 3_600_000);
    return addWorkingHours(start, hours, await this.activeHolidaySet());
  }

  async list(year?: number) {
    const where = year
      ? { date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } }
      : {};
    const rows = await this.prisma.holiday.findMany({ where, orderBy: { date: 'asc' } });
    return rows.map((r) => ({ ...r, date: isoDay(r.date) }));
  }

  async create(input: { date: string; name: string; category?: 'NATIONAL' | 'RELIGIEUX' | 'CABINET' }) {
    const dt = new Date(`${input.date}T00:00:00Z`);
    const existing = await this.prisma.holiday.findUnique({ where: { date: dt } });
    if (existing) throw new ConflictException({ error: 'HOLIDAY_EXISTS', message: `Un jour férié est déjà enregistré à la date du ${input.date}` });
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.holiday.create({
        data: { date: dt, name: input.name.trim(), category: input.category ?? 'CABINET', active: true },
      });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'HOLIDAY', entityId: created.id, newState: { date: input.date, name: created.name, category: created.category } });
      return created;
    });
    this.invalidate();
    return { ...row, date: isoDay(row.date) };
  }

  async update(id: string, input: { name?: string; category?: 'NATIONAL' | 'RELIGIEUX' | 'CABINET'; active?: boolean }) {
    const before = await this.prisma.holiday.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Jour férié introuvable' });
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.holiday.update({
        where: { id },
        data: { ...(input.name !== undefined ? { name: input.name.trim() } : {}), ...(input.category ? { category: input.category } : {}), ...(input.active !== undefined ? { active: input.active } : {}) },
      });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'HOLIDAY', entityId: id, oldState: { name: before.name, active: before.active }, newState: { name: updated.name, active: updated.active } });
      return updated;
    });
    this.invalidate();
    return { ...row, date: isoDay(row.date) };
  }

  async remove(id: string) {
    const before = await this.prisma.holiday.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Jour férié introuvable' });
    await this.prisma.holiday.delete({ where: { id } });
    this.invalidate();
    return { deleted: true };
  }

  /** Génère de manière idempotente les jours fériés légaux de Côte d'Ivoire pour une année. */
  async seedYear(year: number) {
    const seeds = ciDefaultHolidays(year);
    let added = 0;
    for (const h of seeds) {
      const dt = new Date(`${h.date}T00:00:00Z`);
      const exists = await this.prisma.holiday.findUnique({ where: { date: dt }, select: { id: true } });
      if (!exists) {
        await this.prisma.holiday.create({ data: { date: dt, name: h.name, category: h.category, active: true } });
        added++;
      }
    }
    this.invalidate();
    return { year, added, items: await this.list(year) };
  }
}
