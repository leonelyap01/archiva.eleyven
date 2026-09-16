import { BadRequestException, Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ZodPipe } from '../../common/validation/zod';
import { cookieSecure, loadEnv } from '../../config/env';
import { RequestContextStore } from '../../common/context/request-context';
import { QuotaService } from '../../common/tenancy/quota.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { daysLeft, PLANS } from '../platform/tenant-rules';
import { ScopeService } from '../scope/scope.service';
import { AuthService, TokenPair } from './auth.service';
import { AuthUser } from './auth.types';
import { CurrentUser, Public } from './decorators';
import { ACCESS_COOKIE, REFRESH_COOKIE, TENANT_COOKIE } from './guards/jwt-auth.guard';

const loginSchema = z.object({
  /** Code cabinet ; facultatif si le sous-domaine l'indique déjà. */
  tenant: z.string().trim().toLowerCase().max(40).optional(),
  email: z.string().email(),
  password: z.string().min(1).max(200),
});
const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(200) });
const refreshSchema = z.object({ refreshToken: z.string().optional() }).optional();

@Controller('auth')
export class AuthController {
  private readonly env = loadEnv();

  constructor(
    private readonly auth: AuthService,
    private readonly scope: ScopeService,
    private readonly tenants: TenantRegistry,
    private readonly quotas: QuotaService,
  ) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: process.env.NODE_ENV === 'test' ? 1000 : 10 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const hint = RequestContextStore.get()?.tenantHint;
    if (hint && body.tenant && hint !== body.tenant) {
      throw new BadRequestException({ error: 'TENANT_MISMATCH', message: 'Le code cabinet ne correspond pas à l’adresse utilisée' });
    }
    const { tokens, user } = await this.auth.login(body.tenant || hint, body.email, body.password);
    this.setCookies(res, tokens);
    return { user, accessToken: tokens.accessToken, expiresIn: tokens.accessExpiresIn, refreshToken: tokens.refreshToken };
  }

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(refreshSchema)) body?: z.infer<typeof refreshSchema>,
  ) {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies ?? {};
    const tokens = await this.auth.refresh(body?.refreshToken ?? cookies[REFRESH_COOKIE]);
    this.setCookies(res, tokens);
    return { accessToken: tokens.accessToken, expiresIn: tokens.accessExpiresIn, refreshToken: tokens.refreshToken };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user);
    res.clearCookie(ACCESS_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_COOKIE, { path: '/' });
  }

  /** Efface les cookies de session sans exiger de session valide (cabinet suspendu, session d'un autre cabinet…). */
  @Public()
  @Post('clear')
  @HttpCode(204)
  clear(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(ACCESS_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_COOKIE, { path: '/' });
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const scope = await this.scope.forUser(user);
    return {
      user,
      tenant: await this.tenantSummary(),
      scope: { global: scope.global, userCount: scope.userIds.length, orgUnitCount: scope.orgUnitIds.length, branchIds: scope.branchIds },
    };
  }

  /** Cabinet courant : formule, échéances, quotas et consommation. */
  @Get('tenant')
  async tenant() {
    return { ...(await this.tenantSummary()), usage: await this.quotas.usage() };
  }

  private async tenantSummary() {
    const t = currentTenant();
    const row = await this.tenants.findBySlug(t.slug);
    const now = new Date();
    return {
      slug: t.slug,
      name: t.name,
      city: t.city,
      plan: t.plan,
      planLabel: PLANS[t.plan].label,
      maxUsers: t.maxUsers,
      storageQuotaMb: t.storageQuotaMb,
      trialEndsAt: t.trialEndsAt,
      paidUntil: t.paidUntil,
      trialDaysLeft: t.plan === 'ESSAI' ? daysLeft(t.trialEndsAt, now) : null,
      subscriptionDaysLeft: t.plan !== 'ESSAI' ? daysLeft(t.paidUntil, now) : null,
      access: row ? this.tenants.stateOf(row, now) : 'OK',
    };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>) {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword);
  }

  private setCookies(res: Response, tokens: TokenPair): void {
    const secure = cookieSecure(this.env);
    res.cookie(TENANT_COOKIE, currentTenant().slug, { httpOnly: false, secure, sameSite: 'lax', path: '/', maxAge: 365 * 86_400_000 });
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: tokens.accessExpiresIn * 1000,
    });
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      expires: tokens.refreshExpiresAt,
    });
  }
}
