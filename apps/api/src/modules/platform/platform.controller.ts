import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { PlatformPrismaService } from '../../common/platform/platform-prisma.service';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { pagination, ZodPipe } from '../../common/validation/zod';
import { cookieSecure, loadEnv } from '../../config/env';
import { Public } from '../auth/decorators';
import { OperatorsService } from './operators.service';
import { CurrentOperator, PLATFORM_COOKIE, PLATFORM_TOKEN_TTL, PlatformAuthGuard, PlatformAuthService, PlatformOperator, PlatformPublic } from './platform-auth';
import { PlatformEventsService } from './platform-events.service';
import { PLANS } from './tenant-rules';
import { SECTOR_LIST } from './sector-profiles';
import { TenantsService } from './tenants.service';

const PLAN = z.enum(['ESSAI', 'ESSENTIEL', 'PROFESSIONNEL', 'ENTREPRISE']);
const SECTOR = z.enum(['FONCIER', 'BTP_ARCHITECTURE', 'NOTARIAT_JURIDIQUE', 'GENERIQUE']);
const STATUS = z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'ARCHIVED']);
const phone = z.string().trim().min(6).max(30);
const text = (max = 200) => z.string().trim().min(1).max(max);
const optional = (max = 200) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const TEST = process.env.NODE_ENV === 'test';

const signupSchema = z.object({
  slug: z.string().trim().toLowerCase().min(4).max(40),
  plan: PLAN.default('ESSAI'),
  sector: SECTOR.default('FONCIER'),
  cabinet: z.object({
    name: text(),
    legalName: optional(),
    orderNumber: optional(60),
    taxNumber: optional(60),
    tradeRegister: optional(60),
    city: text(100),
    address: optional(300),
    phone,
    email: z.string().trim().email(),
  }),
  admin: z.object({
    firstName: text(100),
    lastName: text(100),
    email: z.string().trim().email(),
    phone: optional(30),
    password: z.string().min(1).max(200),
  }),
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Vous devez accepter les conditions d’utilisation' }) }),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const optionalReasonSchema = z.object({ reason: z.string().trim().max(1000).optional() });
const approveSchema = z.object({ plan: PLAN.optional(), paidUntil: z.coerce.date().optional().nullable(), notes: optional(2000).optional() });
const quota = z.coerce.number().int().min(1).max(1_000_000).nullable().optional();
const patchSchema = z
  .object({
    name: text().optional(),
    legalName: optional().optional(),
    sector: SECTOR.optional(),
    orderNumber: optional(60).optional(),
    taxNumber: optional(60).optional(),
    tradeRegister: optional(60).optional(),
    city: optional(100).optional(),
    address: optional(300).optional(),
    phone: optional(30).optional(),
    contactEmail: z.string().trim().email().optional(),
    plan: PLAN.optional(),
    maxUsers: quota,
    storageQuotaMb: quota,
    trialEndsAt: z.coerce.date().nullable().optional(),
    paidUntil: z.coerce.date().nullable().optional(),
    notes: optional(2000).optional(),
  })
  .strict();
const listSchema = z.object({ status: STATUS.optional(), q: z.string().trim().max(100).optional() });
const eventsSchema = pagination.extend({ tenantId: z.string().uuid().optional() });
const operatorSchema = z.object({ email: z.string().trim().email(), firstName: text(100), lastName: text(100), password: z.string().min(1).max(200) });
const activeSchema = z.object({ active: z.boolean() });

/**
 * Plateforme SaaS : inscription des cabinets (public), connexion des opérateurs et console
 * d'administration (validation, formules, suspension, consommation, journal).
 * Les routes sont hors du périmètre des sessions cabinet (@Public) et protégées par leur propre garde.
 */
@Public()
@UseGuards(PlatformAuthGuard)
@Controller('platform')
export class PlatformController {
  private readonly env = loadEnv();

  constructor(
    private readonly tenants: TenantsService,
    private readonly auth: PlatformAuthService,
    private readonly events: PlatformEventsService,
    private readonly operators: OperatorsService,
    private readonly registry: TenantRegistry,
    private readonly platform: PlatformPrismaService,
  ) {}

  // --- Public --------------------------------------------------------------------

  @PlatformPublic()
  @Get('plans')
  plans() {
    return Object.entries(PLANS).map(([code, p]) => ({ code, ...p }));
  }

  @PlatformPublic()
  @Get('sectors')
  sectors() {
    return SECTOR_LIST;
  }

  @PlatformPublic()
  @Throttle({ default: { ttl: 60_000, limit: TEST ? 1000 : 30 } })
  @Get('signup/check-slug')
  checkSlug(@Query(new ZodPipe(z.object({ slug: z.string().max(60).default(''), name: z.string().max(200).optional() }))) q: { slug: string; name?: string }) {
    return this.tenants.checkSlug(q.slug, q.name);
  }

  @PlatformPublic()
  @Throttle({ default: { ttl: 60_000, limit: TEST ? 1000 : 5 } })
  @Post('signup')
  signup(@Body(new ZodPipe(signupSchema)) body: z.infer<typeof signupSchema>) {
    return this.tenants.signup(body);
  }

  /** Nom public d'un cabinet actif (écran de connexion par sous-domaine). */
  @PlatformPublic()
  @Throttle({ default: { ttl: 60_000, limit: TEST ? 1000 : 60 } })
  @Get('lookup/:slug')
  async lookup(@Param('slug') slug: string) {
    const t = await this.registry.findBySlug(slug.slice(0, 40));
    if (!t || t.status !== 'ACTIVE') throw new NotFoundException({ error: 'TENANT_UNKNOWN', message: 'Cabinet inconnu' });
    return { slug: t.slug, name: t.name, city: t.city };
  }

  @PlatformPublic()
  @Throttle({ default: { ttl: 60_000, limit: TEST ? 1000 : 10 } })
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const { token, operator } = await this.auth.login(body.email, body.password);
    res.cookie(PLATFORM_COOKIE, token, { httpOnly: true, secure: cookieSecure(this.env), sameSite: 'strict', path: '/', maxAge: PLATFORM_TOKEN_TTL * 1000 });
    return { operator, accessToken: token, expiresIn: PLATFORM_TOKEN_TTL };
  }

  @PlatformPublic()
  @Post('auth/logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(PLATFORM_COOKIE, { path: '/' });
  }

  // --- Console (opérateurs) ------------------------------------------------------

  @Get('auth/me')
  me(@CurrentOperator() operator: PlatformOperator) {
    return { operator };
  }

  @Get('stats')
  stats() {
    return this.tenants.stats();
  }

  @Get('tenants')
  list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.tenants.list(q);
  }

  @Get('tenants/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.tenants.get(id);
  }

  @Patch('tenants/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(patchSchema)) body: z.infer<typeof patchSchema>) {
    return this.tenants.update(id, body);
  }

  @Post('tenants/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(approveSchema)) body: z.infer<typeof approveSchema>, @CurrentOperator() op: PlatformOperator) {
    return this.tenants.approve(id, body, op.id);
  }

  @Post('tenants/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.tenants.reject(id, body.reason);
  }

  @Post('tenants/:id/suspend')
  @HttpCode(200)
  suspend(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.tenants.suspend(id, body.reason);
  }

  @Post('tenants/:id/reactivate')
  @HttpCode(200)
  reactivate(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(optionalReasonSchema)) body: z.infer<typeof optionalReasonSchema>) {
    return this.tenants.reactivate(id, body.reason);
  }

  @Post('tenants/:id/archive')
  @HttpCode(200)
  archive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.tenants.archive(id, body.reason);
  }

  /** Débloque le gérant d'un cabinet : mot de passe provisoire affiché une seule fois. */
  @Post('tenants/:id/reset-admin-access')
  @HttpCode(200)
  resetAdminAccess(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.tenants.resetAdminAccess(id, body.reason);
  }

  @Post('tenants/:id/provision')
  @HttpCode(200)
  provision(@Param('id', ParseUUIDPipe) id: string) {
    return this.tenants.reprovision(id);
  }

  @Get('events')
  listEvents(@Query(new ZodPipe(eventsSchema)) q: z.infer<typeof eventsSchema>) {
    return this.events.list(q);
  }

  @Get('events/verify')
  verify() {
    return this.events.verify();
  }

  @Get('operators')
  listOperators() {
    return this.operators.list();
  }

  @Post('operators')
  createOperator(@Body(new ZodPipe(operatorSchema)) body: z.infer<typeof operatorSchema>) {
    return this.operators.create(body);
  }

  @Patch('operators/:id')
  setOperatorActive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(activeSchema)) body: z.infer<typeof activeSchema>, @CurrentOperator() op: PlatformOperator) {
    return this.operators.setActive(id, body.active, op.id);
  }

  @Get('health')
  async health() {
    await this.platform.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}
