import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { RequestContextStore } from '../context/request-context';
import { TenantDatabases } from '../tenancy/tenant-databases.service';

/** Client de transaction Prisma (utilisé par les services pour composer des opérations atomiques). */
export type Tx = Prisma.TransactionClient;

/** Délégués de modèles de PrismaClient (user, dossier…) : ils exigent une base. */
const DELEGATES = new Set(Object.values(Prisma.ModelName).map((m) => m.charAt(0).toLowerCase() + m.slice(1)));

// Le service expose l'API complète de PrismaClient (fusion de déclaration) …
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging
export interface PrismaService extends PrismaClient {}

/**
 * … mais chaque accès est délégué au client de la base du **cabinet courant** (une base par cabinet).
 * Les services métier restent inchangés : `this.prisma.dossier.findMany()` lit la base du cabinet
 * résolu par le garde d'authentification (ou par le job qui itère sur les cabinets).
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
@Injectable()
export class PrismaService {
  constructor(databases: TenantDatabases) {
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
        // Sondes diverses (cycle de vie Nest, sérialisation, then…) : rien à exposer.
        if (!prop.startsWith('$') && !DELEGATES.has(prop)) return undefined;
        if (!RequestContextStore.get()?.tenant) {
          throw new Error(`Accès à la base cabinet hors contexte de cabinet (${prop})`);
        }
        const client = databases.current();
        const value = Reflect.get(client, prop, client) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(client) : value;
      },
    });
  }
}
