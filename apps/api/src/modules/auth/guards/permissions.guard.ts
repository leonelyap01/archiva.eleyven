import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthUser, hasPermission } from '../auth.types';
import { PERMISSIONS } from '../decorators';

/** RBAC : vérifie les permissions déclarées par @RequirePermission (PN-08). */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user) return false;
    const missing = required.filter((p) => !hasPermission(user, p));
    if (missing.length > 0) {
      throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Permission insuffisante', missing });
    }
    return true;
  }
}
