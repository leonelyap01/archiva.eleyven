import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { EventLogModule } from './common/events/event-log.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { StorageModule } from './common/storage/storage.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { FinanceModule } from './modules/finance/finance.module';
import { QualityModule } from './modules/quality/quality.module';
import { SigModule } from './modules/sig/sig.module';
import { PartiesModule } from './modules/parties/parties.module';
import { CoordinationModule } from './modules/coordination/coordination.module';
import { RegistryModule } from './modules/registry/registry.module';
import { BoundaryModule } from './modules/boundary/boundary.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { PermissionsGuard } from './modules/auth/guards/permissions.guard';
import { DossiersModule } from './modules/dossiers/dossiers.module';
import { HealthController } from './modules/health.controller';
import { OrgModule } from './modules/org/org.module';
import { PlatformModule } from './modules/platform/platform.module';
import { ReferentialsModule } from './modules/referentials/referentials.module';
import { ReportingModule } from './modules/reporting/reporting.module';
import { AiModule } from './modules/ai/ai.module';
import { IdempotencyInterceptor } from './common/idempotency/idempotency.interceptor';
import { IntegrationsModule, PublicApiModule } from './modules/integrations/integrations.module';
import { MobileModule } from './modules/mobile/mobile.module';
import { ScopeModule } from './modules/scope/scope.module';
import { SettingsModule } from './modules/settings/settings.module';
import { SupervisionModule } from './modules/supervision/supervision.module';
import { UsersModule } from './modules/users/users.module';
import { WorkflowModule } from './modules/workflow/workflow.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    EventLogModule,
    SettingsModule,
    NotificationsModule,
    MonitoringModule,
    AuthModule,
    ScopeModule,
    UsersModule,
    OrgModule,
    ReferentialsModule,
    DossiersModule,
    WorkflowModule,
    SupervisionModule,
    ReportingModule,
    AiModule,
    MobileModule,
    IntegrationsModule,
    PublicApiModule,
    AuditModule,
    StorageModule,
    DocumentsModule,
    QualityModule,
    FinanceModule,
    SigModule,
    PartiesModule,
    CoordinationModule,
    RegistryModule,
    BoundaryModule,
    PlatformModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
