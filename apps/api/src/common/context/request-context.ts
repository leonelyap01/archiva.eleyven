import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Contexte technique d'une requête (CDC §21) : request_id / correlation_id, session, acteur,
 * IP et user-agent. Alimenté par le middleware puis complété par le garde d'authentification,
 * et lu par l'Event Log pour horodater et attribuer chaque événement.
 */
export interface RequestContext {
  requestId: string;
  correlationId: string;
  ip?: string;
  userAgent?: string;
  actorId?: string;
  sessionId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  /** Exécute `fn` dans un contexte explicite (jobs, seed, tests). */
  run<T>(ctx: Partial<RequestContext>, fn: () => T): T {
    const requestId = ctx.requestId ?? randomUUID();
    return storage.run({ requestId, correlationId: ctx.correlationId ?? requestId, ...ctx }, fn);
  },
  /** Complète le contexte courant (ex. acteur après authentification). */
  assign(patch: Partial<RequestContext>): void {
    const store = storage.getStore();
    if (store) Object.assign(store, patch);
  },
};

const HEADER_REQUEST_ID = 'x-request-id';
const HEADER_CORRELATION_ID = 'x-correlation-id';

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header(HEADER_REQUEST_ID);
  const requestId = incoming && incoming.length <= 64 ? incoming : randomUUID();
  const correlation = req.header(HEADER_CORRELATION_ID);
  const correlationId = correlation && correlation.length <= 64 ? correlation : requestId;
  res.setHeader(HEADER_REQUEST_ID, requestId);
  res.setHeader(HEADER_CORRELATION_ID, correlationId);
  const ctx: RequestContext = {
    requestId,
    correlationId,
    ip: req.ip,
    userAgent: req.header('user-agent')?.slice(0, 512),
  };
  storage.run(ctx, () => next());
}
