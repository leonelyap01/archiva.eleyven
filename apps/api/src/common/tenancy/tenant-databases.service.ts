import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../../config/env';
import { currentTenant } from './tenant-context';

const DB_NAME = /^[a-z0-9_]{1,63}$/;

export function tenantDatabaseUrl(template: string, dbName: string): string {
  if (!DB_NAME.test(dbName)) throw new Error(`Nom de base cabinet invalide : ${dbName}`);
  return template.replace('{db}', dbName);
}

/**
 * Une base PostgreSQL par cabinet : ce service tient un client Prisma par base (cache LRU borné)
 * et fournit celui du cabinet de la requête courante.
 */
@Injectable()
export class TenantDatabases implements OnModuleDestroy {
  private readonly logger = new Logger('TenantDatabases');
  private readonly env = loadEnv();
  private readonly clients = new Map<string, PrismaClient>();

  urlFor(dbName: string): string {
    return tenantDatabaseUrl(this.env.TENANT_DATABASE_URL_TEMPLATE, dbName);
  }

  client(dbName: string): PrismaClient {
    const hit = this.clients.get(dbName);
    if (hit) {
      // Réinsertion : l'ordre d'insertion sert d'ordre LRU.
      this.clients.delete(dbName);
      this.clients.set(dbName, hit);
      return hit;
    }
    const client = new PrismaClient({ datasourceUrl: this.urlFor(dbName), log: this.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
    this.clients.set(dbName, client);
    while (this.clients.size > this.env.TENANT_CLIENT_CACHE_SIZE) {
      const [oldest, old] = this.clients.entries().next().value as [string, PrismaClient];
      this.clients.delete(oldest);
      // Déconnexion différée : des requêtes en cours peuvent encore l'utiliser.
      setTimeout(() => void old.$disconnect().catch(() => undefined), 60_000).unref();
      this.logger.debug(`Client cabinet évincé : ${oldest}`);
    }
    return client;
  }

  /** Client de la base du cabinet courant (contexte de requête ou de job). */
  current(): PrismaClient {
    return this.client(currentTenant().dbName);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.clients.values()].map((c) => c.$disconnect().catch(() => undefined)));
    this.clients.clear();
  }
}
