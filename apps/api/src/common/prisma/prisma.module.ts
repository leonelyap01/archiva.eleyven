import { Global, Module } from '@nestjs/common';
import { PlatformPrismaService } from '../platform/platform-prisma.service';
import { QuotaService } from '../tenancy/quota.service';
import { TenantDatabases } from '../tenancy/tenant-databases.service';
import { TenantRegistry } from '../tenancy/tenant-registry.service';
import { PrismaService } from './prisma.service';

/** Accès aux données : base plateforme, bases des cabinets, registre et quotas. */
@Global()
@Module({
  providers: [TenantDatabases, PrismaService, PlatformPrismaService, TenantRegistry, QuotaService],
  exports: [TenantDatabases, PrismaService, PlatformPrismaService, TenantRegistry, QuotaService],
})
export class PrismaModule {}
