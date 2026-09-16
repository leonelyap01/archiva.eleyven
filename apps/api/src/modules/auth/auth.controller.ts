import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ZodPipe } from '../../common/validation/zod';
import { cookieSecure, loadEnv } from '../../config/env';
import { ScopeService } from '../scope/scope.service';
import { AuthService, TokenPair } from './auth.service';
import { AuthUser } from './auth.types';
import { CurrentUser, Public } from './decorators';
import { ACCESS_COOKIE, REFRESH_COOKIE } from './guards/jwt-auth.guard';

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(200) });
const refreshSchema = z.object({ refreshToken: z.string().optional() }).optional();

@Controller('auth')
export class AuthController {
  private readonly env = loadEnv();

  constructor(
    private readonly auth: AuthService,
    private readonly scope: ScopeService,
  ) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: process.env.NODE_ENV === 'test' ? 1000 : 10 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const { tokens, user } = await this.auth.login(body.email, body.password);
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

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const scope = await this.scope.forUser(user);
    return { user, scope: { global: scope.global, userCount: scope.userIds.length, orgUnitCount: scope.orgUnitIds.length, branchIds: scope.branchIds } };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>) {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword);
  }

  private setCookies(res: Response, tokens: TokenPair): void {
    const secure = cookieSecure(this.env);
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
