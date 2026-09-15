import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { RequestContextStore } from '../context/request-context';

/**
 * Normalise toutes les erreurs en { statusCode, error, message, requestId }.
 * Les erreurs Prisma usuelles sont traduites (unicité → 409, introuvable → 404).
 * Aucune donnée sensible n'est renvoyée ni journalisée en clair (ENF-09).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = RequestContextStore.get()?.requestId;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: Record<string, unknown> = { error: 'INTERNAL_ERROR', message: 'Erreur interne' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      body = typeof resp === 'string' ? { error: exception.name, message: resp } : { ...(resp as object) };
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        body = { error: 'UNIQUE_CONSTRAINT', message: 'Cette valeur existe déjà', target: exception.meta?.target };
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        body = { error: 'NOT_FOUND', message: 'Ressource introuvable' };
      } else if (exception.code === 'P2003') {
        status = HttpStatus.BAD_REQUEST;
        body = { error: 'INVALID_REFERENCE', message: 'Référence vers un objet inexistant' };
      } else {
        this.logger.error(`Prisma ${exception.code} [${requestId}] ${exception.message}`);
      }
    } else {
      const err = exception as Error;
      this.logger.error(`[${requestId}] ${err?.message ?? String(exception)}`, err?.stack);
    }

    res.status(status).json({ statusCode: status, ...body, requestId });
  }
}
