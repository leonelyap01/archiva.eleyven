import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { ZodPipe } from '../../common/validation/zod';
import { loadEnv } from '../../config/env';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { generateCalendarToken } from '../integrations/integration-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';
import { ChannelsService } from './channels.service';

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'Le service push doit être en HTTPS'),
  keys: z.object({ p256dh: z.string().min(80).max(120), auth: z.string().min(16).max(40) }),
  userAgent: z.string().max(300).optional(),
});
const endpointSchema = z.object({ endpoint: z.string().url().max(1000) });

/** Mobile (L9) : tâches de terrain, appareils abonnés aux notifications push, agenda personnel. */
@Controller('me')
export class MobileController {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tâches ouvertes de l'utilisateur avec ce qu'il faut sur le terrain (lieu, contact, consignes). */
  @Get('field')
  async field(@CurrentUser() user: AuthUser) {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const [tasks, hoursToday] = await Promise.all([
      this.prisma.assignment.findMany({
        where: { userId: user.id, active: true, status: { notIn: TERMINAL_STATUSES } },
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }],
        take: 100,
        select: {
          id: true, role: true, status: true, statusReason: true, instructions: true, dueAt: true, receivedAt: true, lastActivityAt: true, correctionCycles: true,
          step: { select: { id: true, position: true, name: true } },
          dossier: {
            select: {
              id: true, reference: true, title: true, priority: true, urgent: true, landReference: true, locality: true, district: true, department: true, latitude: true, longitude: true,
              client: { select: { name: true, firstName: true, phone: true } },
              landObjects: { where: { role: 'PRINCIPAL' }, take: 1, select: { landObject: { select: { reference: true, centroidLat: true, centroidLng: true } } } },
              _count: { select: { documents: { where: { deletedAt: null } } } },
            },
          },
        },
      }),
      this.prisma.timeEntry.aggregate({ where: { userId: user.id, workDate: today, cancelledAt: null }, _sum: { hours: true } }),
    ]);
    return {
      generatedAt: new Date(),
      hoursToday: Number(hoursToday._sum.hours ?? 0),
      tasks: tasks.map((t) => {
        const parcel = t.dossier.landObjects[0]?.landObject;
        const lat = parcel?.centroidLat ?? t.dossier.latitude;
        const lng = parcel?.centroidLng ?? t.dossier.longitude;
        return { ...t, dossier: { ...t.dossier, landObjects: undefined, parcel: parcel?.reference ?? null, position: lat !== null && lng !== null ? { lat: Number(lat), lng: Number(lng) } : null, documents: t.dossier._count.documents, _count: undefined } };
      }),
    };
  }

  // --- Notifications push ---

  @Get('push')
  async pushStatus(@CurrentUser() user: AuthUser) {
    const devices = await this.prisma.pushSubscription.findMany({ where: { userId: user.id, revokedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true, endpoint: true, userAgent: true, createdAt: true, lastSuccessAt: true } });
    return { configured: this.channels.pushConfigured, publicKey: this.env.WEB_PUSH_PUBLIC_KEY ?? null, sms: this.channels.smsConfigured, devices: devices.map((d) => ({ ...d, endpoint: undefined, endpointHost: new URL(d.endpoint).host })) };
  }

  @Post('push/subscriptions')
  @HttpCode(201)
  async subscribe(@CurrentUser() user: AuthUser, @Body(new ZodPipe(subscriptionSchema)) body: z.infer<typeof subscriptionSchema>) {
    if (!this.channels.pushConfigured) throw new BadRequestException({ error: 'PUSH_DISABLED', message: 'Les notifications push ne sont pas configurées sur la plateforme' });
    // Un même appareil peut changer d'utilisateur : l'abonnement suit le dernier compte connecté.
    const sub = await this.prisma.pushSubscription.upsert({
      where: { endpoint: body.endpoint },
      create: { userId: user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: body.userAgent ?? null },
      update: { userId: user.id, p256dh: body.keys.p256dh, auth: body.keys.auth, userAgent: body.userAgent ?? null, revokedAt: null, failures: 0 },
      select: { id: true, createdAt: true },
    });
    return sub;
  }

  @Post('push/subscriptions/remove')
  @HttpCode(200)
  async unsubscribe(@CurrentUser() user: AuthUser, @Body(new ZodPipe(endpointSchema)) body: z.infer<typeof endpointSchema>) {
    const r = await this.prisma.pushSubscription.updateMany({ where: { endpoint: body.endpoint, userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    return { removed: r.count };
  }

  /** Envoie une notification de test à ses propres appareils (et la distribue immédiatement). */
  @Post('push/test')
  @HttpCode(200)
  async test(@CurrentUser() user: AuthUser) {
    await this.prisma.$transaction((tx) => this.notifications.notify(tx, { userIds: [user.id], category: 'SYSTEME', type: 'PUSH.TEST', title: 'Notifications activées sur cet appareil', body: 'Vous recevrez ici vos affectations, relances et alertes ARCHIVA.', link: '/terrain' }));
    return this.channels.flush({ userId: user.id });
  }

  // --- Agenda (ICS) ---

  @Get('calendar')
  async calendar(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { calendarTokenHash: true } });
    return { active: !!u.calendarTokenHash };
  }

  /** Crée (ou remplace) le lien d'abonnement agenda ; il n'est affiché qu'une fois. */
  @Post('calendar')
  @HttpCode(201)
  async createCalendar(@CurrentUser() user: AuthUser) {
    const { token, hash } = generateCalendarToken(currentTenant().slug);
    await this.prisma.user.update({ where: { id: user.id }, data: { calendarTokenHash: hash } });
    const url = `${this.env.PUBLIC_API_URL.replace(/\/$/, '')}/v1/calendar/${token}.ics`;
    return { url, webcal: url.replace(/^https?:/, 'webcal:') };
  }

  @Delete('calendar')
  @HttpCode(204)
  async revokeCalendar(@CurrentUser() user: AuthUser) {
    await this.prisma.user.update({ where: { id: user.id }, data: { calendarTokenHash: null } });
  }
}
