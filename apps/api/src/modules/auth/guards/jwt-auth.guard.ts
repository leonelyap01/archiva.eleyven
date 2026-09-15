import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { RequestContextStore } from '../../../common/context/request-context';
import { AuthService } from '../auth.service';
import { JwtPayload } from '../auth.types';
import { IS_PUBLIC } from '../decorators';

export const ACCESS_COOKIE = 'sigtaf_at';
export const REFRESH_COOKIE = 'sigtaf_rt';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request & { user?: unknown }>();
    const token = extractToken(req);
    if (!token) throw new UnauthorizedException({ error: 'UNAUTHENTICATED', message: 'Authentification requise' });

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException({ error: 'TOKEN_INVALID', message: 'Jeton invalide ou expiré' });
    }

    const user = await this.auth.loadAuthUser(payload.sub, payload.sid);
    if (!user) throw new UnauthorizedException({ error: 'SESSION_INVALID', message: 'Session expirée ou révoquée' });

    req.user = user;
    RequestContextStore.assign({ actorId: user.id, sessionId: user.sessionId });
    return true;
  }
}

function extractToken(req: Request): string | undefined {
  const header = req.header('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return cookies?.[ACCESS_COOKIE];
}
