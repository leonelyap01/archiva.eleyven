import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AuthUser } from './auth.types';

export const IS_PUBLIC = 'sigtaf:isPublic';
export const PERMISSIONS = 'sigtaf:permissions';

/** Route accessible sans authentification (login, santé). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Permission(s) requise(s) — toutes doivent être détenues. */
export const RequirePermission = (...codes: string[]) => SetMetadata(PERMISSIONS, codes);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<{ user: AuthUser }>().user;
});
