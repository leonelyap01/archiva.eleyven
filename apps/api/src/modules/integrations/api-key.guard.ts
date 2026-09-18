import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiClient } from '@prisma/client';
import type { Request } from 'express';
import { RequestContextStore } from '../../common/context/request-context';
import { TenantAccessException, TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { ApiClientsService } from './api-clients.service';
import { ApiScope, parseApiKey } from './integration-rules';

export const API_SCOPES_KEY = 'sigtaf:apiScopes';
/** Portées requises par une route de l'API d'intégration (/v1). */
export const RequireScope = (...scopes: ApiScope[]) => SetMetadata(API_SCOPES_KEY, scopes);

export type ApiRequest = Request & { user?: unknown; apiClient?: ApiClient };

const READ = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Authentifie un client d'intégration par sa clé (`Authorization: Bearer sgt_<cabinet>.<secret>`
 * ou `X-Api-Key`) : cabinet déduit de la clé, clé vérifiée par son empreinte, portées contrôlées ;
 * la requête s'exécute ensuite avec le compte de service de la clé (traçabilité de l'acteur).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenants: TenantRegistry,
    private readonly clients: ApiClientsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ApiRequest>();
    const header = req.header('authorization');
    const raw = header?.startsWith('Bearer ') ? header.slice(7) : req.header('x-api-key');
    const parsed = parseApiKey(raw);
    if (!parsed) throw new UnauthorizedException({ error: 'API_KEY_INVALID', message: 'Clé d’API absente ou mal formée' });

    const { tenant, state } = await this.tenants.resolve(parsed.tenant, { allowExpired: true });
    if (state !== 'OK' && !READ.has(req.method)) throw new TenantAccessException(state as 'TRIAL_EXPIRED' | 'SUBSCRIPTION_EXPIRED', tenant.slug);
    RequestContextStore.assign({ tenant });

    const found = await this.clients.authenticate(parsed.hash);
    if (!found) throw new UnauthorizedException({ error: 'API_KEY_INVALID', message: 'Clé d’API inconnue, révoquée ou expirée' });
    const required = this.reflector.getAllAndOverride<ApiScope[] | undefined>(API_SCOPES_KEY, [context.getHandler(), context.getClass()]) ?? [];
    const missing = required.filter((s) => !found.client.scopes.includes(s));
    if (missing.length) throw new ForbiddenException({ error: 'SCOPE_MISSING', message: 'Portée insuffisante pour cette clé', missing });

    req.user = found.user;
    req.apiClient = found.client;
    RequestContextStore.assign({ actorId: found.user.id });
    return true;
  }
}
