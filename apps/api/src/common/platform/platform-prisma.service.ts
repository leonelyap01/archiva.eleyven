import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient as PlatformPrismaClient } from '.prisma/platform-client';
import { loadEnv } from '../../config/env';

export { Prisma as PlatformPrisma } from '.prisma/platform-client';
export type { BusinessSector, Plan, Tenant, TenantStatus, PlatformUser } from '.prisma/platform-client';

/** Client de la base « plateforme » (registre des cabinets, opérateurs, audit plateforme). */
@Injectable()
export class PlatformPrismaService extends PlatformPrismaClient implements OnModuleDestroy {
  constructor() {
    const env = loadEnv();
    super({ datasourceUrl: env.PLATFORM_DATABASE_URL, log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
