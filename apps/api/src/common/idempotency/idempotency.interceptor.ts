import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { from, lastValueFrom, Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

/**
 * Requêtes d'écriture rejouables (en-tête `Idempotency-Key`) : la première exécution est mémorisée
 * par acteur et par clé ; un nouvel envoi de la même requête renvoie la même réponse sans refaire
 * l'action. Sert à la synchronisation hors ligne de l'application terrain et aux intégrations (API).
 * Réutiliser une clé pour une autre requête est refusé (422).
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { user?: { id: string } }>();
    const key = req.header('idempotency-key');
    if (!key || !WRITE.has(req.method) || !req.user) return next.handle();
    if (!KEY.test(key)) throw new BadRequestException({ error: 'IDEMPOTENCY_KEY_INVALID', message: 'Clé d’idempotence invalide (8 à 100 caractères alphanumériques)' });
    return from(this.handle(context, next, req.user.id, key));
  }

  private async handle(context: ExecutionContext, next: CallHandler, actorId: string, key: string): Promise<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const path = req.originalUrl.split('?')[0].slice(0, 300);
    // Corps multipart : non encore analysé à ce stade ; la clé suffit alors à identifier l'envoi.
    const bodyHash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const existing = await this.prisma.idempotencyRecord.findUnique({ where: { actorId_key: { actorId, key } } });
    if (existing) {
      if (existing.method !== req.method || existing.path !== path || existing.bodyHash !== bodyHash) {
        throw new UnprocessableEntityException({ error: 'IDEMPOTENCY_KEY_REUSED', message: 'Cette clé d’idempotence a déjà servi pour une autre requête' });
      }
      res.status(existing.statusCode);
      res.setHeader('Idempotent-Replayed', 'true');
      return existing.response ?? undefined;
    }
    const body = await lastValueFrom(next.handle(), { defaultValue: undefined });
    const response = body === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) as Prisma.InputJsonValue);
    await this.prisma.idempotencyRecord
      .create({ data: { actorId, key, method: req.method, path, bodyHash, statusCode: res.statusCode, response } })
      .catch(() => undefined); // envoi concurrent de la même clé : le premier enregistrement fait foi
    return body;
  }
}
