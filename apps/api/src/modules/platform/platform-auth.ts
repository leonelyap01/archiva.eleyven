import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { verify as argonVerify } from '@node-rs/argon2';
import type { Request } from 'express';
import { RequestContextStore } from '../../common/context/request-context';
import { PlatformPrismaService } from '../../common/platform/platform-prisma.service';
import { PlatformEventsService, PlatformEventTypes } from './platform-events.service';

export const PLATFORM_COOKIE = 'sigtaf_pt';
export const PLATFORM_TOKEN_TTL = 8 * 3600;
const AUDIENCE = 'sigtaf-platform';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export interface PlatformOperator {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

interface PlatformJwt {
  sub: string;
  typ: 'platform';
}

export const PLATFORM_PUBLIC = 'sigtaf:platformPublic';
/** Route de la plateforme accessible sans session opérateur (inscription, connexion). */
export const PlatformPublic = () => SetMetadata(PLATFORM_PUBLIC, true);

export const CurrentOperator = createParamDecorator((_d: unknown, ctx: ExecutionContext): PlatformOperator => {
  return ctx.switchToHttp().getRequest<{ operator: PlatformOperator }>().operator;
});

@Injectable()
export class PlatformAuthService {
  private readonly cache = new Map<string, { op: PlatformOperator | null; expires: number }>();

  constructor(
    private readonly platform: PlatformPrismaService,
    private readonly jwt: JwtService,
    private readonly events: PlatformEventsService,
  ) {}

  async login(email: string, password: string): Promise<{ token: string; operator: PlatformOperator }> {
    const normalized = email.toLowerCase().trim();
    const user = await this.platform.platformUser.findUnique({ where: { email: normalized } });
    const invalid = new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Identifiants incorrects' });
    if (!user || !user.active) {
      if (user) await this.events.appendNow({ eventType: PlatformEventTypes.OPERATOR_LOGIN_FAILED, entityType: 'OPERATOR', entityId: user.id, actorId: null, newState: { reason: 'INACTIVE' } });
      throw invalid;
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException({ error: 'ACCOUNT_LOCKED', message: 'Compte temporairement verrouillé', lockedUntil: user.lockedUntil }, HttpStatus.LOCKED);
    }
    const ok = await argonVerify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLogins + 1;
      const locked = failed >= MAX_FAILED;
      await this.platform.platformUser.update({ where: { id: user.id }, data: { failedLogins: locked ? 0 : failed, lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      await this.events.appendNow({ eventType: locked ? PlatformEventTypes.OPERATOR_LOCKED : PlatformEventTypes.OPERATOR_LOGIN_FAILED, entityType: 'OPERATOR', entityId: user.id, actorId: user.id, newState: { failedLogins: failed, locked } });
      throw invalid;
    }
    await this.platform.platformUser.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.events.appendNow({ eventType: PlatformEventTypes.OPERATOR_LOGIN_SUCCESS, entityType: 'OPERATOR', entityId: user.id, actorId: user.id });
    const payload: PlatformJwt = { sub: user.id, typ: 'platform' };
    const token = await this.jwt.signAsync(payload, { expiresIn: PLATFORM_TOKEN_TTL, audience: AUDIENCE });
    return { token, operator: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName } };
  }

  async authenticate(token: string): Promise<PlatformOperator | null> {
    let payload: PlatformJwt;
    try {
      payload = await this.jwt.verifyAsync<PlatformJwt>(token, { audience: AUDIENCE });
    } catch {
      return null;
    }
    if (payload.typ !== 'platform') return null;
    const hit = this.cache.get(payload.sub);
    if (hit && hit.expires > Date.now()) return hit.op;
    const user = await this.platform.platformUser.findUnique({ where: { id: payload.sub } });
    const op = user && user.active ? { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName } : null;
    this.cache.set(payload.sub, { op, expires: Date.now() + 15_000 });
    return op;
  }

  invalidate(id: string): void {
    this.cache.delete(id);
  }
}

/** Garde des routes de la console plateforme (session opérateur distincte des sessions cabinet). */
@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: PlatformAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<Request & { operator?: PlatformOperator; cookies?: Record<string, string> }>();
    const header = req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.[PLATFORM_COOKIE];
    if (!token) throw new UnauthorizedException({ error: 'UNAUTHENTICATED', message: 'Connexion opérateur requise' });
    const op = await this.auth.authenticate(token);
    if (!op) throw new UnauthorizedException({ error: 'SESSION_INVALID', message: 'Session opérateur expirée' });
    req.operator = op;
    RequestContextStore.assign({ platformUserId: op.id });
    return true;
  }
}
