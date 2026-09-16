import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { TenantContext } from '../tenancy/tenant-context';

/**
 * Contexte technique d'une requête (CDC §21) : request_id / correlation_id, cabinet courant,
 * session, acteur, IP et user-agent. Alimenté par le middleware puis complété par le garde
 * d'authentification ; lu par l'Event Log et par l'accès aux bases de données des cabinets.
 */
export interface RequestContext {
  requestId: string;
  correlationId: string;
  ip?: string;
  userAgent?: string;
  /** Cabinet (tenant) courant : détermine la base de données utilisée. */
  tenant?: TenantContext;
  /** Code cabinet indiqué par le client (sous-domaine transmis par le web, en-tête x-tenant). */
  tenantHint?: string;
  actorId?: string;
  sessionId?: string;
  /** Opérateur de la plateforme (console d'administration SaaS). */
  platformUserId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  /** Exécute `fn` dans un contexte explicite (jobs, scripts, tests, opérations plateforme sur un cabinet). */
  run<T>(ctx: Partial<RequestContext>, fn: () => T): T {
    const parent = storage.getStore();
    const requestId = ctx.requestId ?? parent?.requestId ?? randomUUID();
    return storage.run({ ...parent, correlationId: ctx.correlationId ?? parent?.correlationId ?? requestId, ...ctx, requestId }, fn);
  },
  /** Complète le contexte courant (ex. acteur après authentification). */
  assign(patch: Partial<RequestContext>): void {
    const store = storage.getStore();
    if (store) Object.assign(store, patch);
  },
};

const HEADER_REQUEST_ID = 'x-request-id';
const HEADER_CORRELATION_ID = 'x-correlation-id';
const HEADER_TENANT = 'x-tenant';

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(HEADER_REQUEST_ID);
  const requestId = incoming && incoming.length <= 64 ? incoming : randomUUID();
  const correlation = req.header(HEADER_CORRELATION_ID);
  const correlationId = correlation && correlation.length <= 64 ? correlation : requestId;
  res.setHeader(HEADER_REQUEST_ID, requestId);
  res.setHeader(HEADER_CORRELATION_ID, correlationId);
  const hint = req.header(HEADER_TENANT)?.trim().toLowerCase();
  const ctx: RequestContext = {
    requestId,
    correlationId,
    ip: req.ip,
    userAgent: req.header('user-agent')?.slice(0, 512),
    tenantHint: hint && hint.length <= 40 ? hint : undefined,
  };
  storage.run(ctx, () => next());
}
