import { Module } from '@nestjs/common';
import { DossiersModule } from '../dossiers/dossiers.module';
import { MobileModule } from '../mobile/mobile.module';
import { ReferentialsModule } from '../referentials/referentials.module';
import { AccountingService } from './accounting.service';
import { ApiClientsService } from './api-clients.service';
import { ApiKeyGuard } from './api-key.guard';
import { IntegrationsController } from './integrations.controller';
import { PublicApiController } from './public-api.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [DossiersModule, ReferentialsModule, MobileModule],
  controllers: [IntegrationsController],
  providers: [ApiClientsService, WebhooksService, AccountingService, ApiKeyGuard],
  exports: [ApiClientsService, AccountingService, ApiKeyGuard],
})
export class IntegrationsModule {}

/** API d'intégration publique (/v1) : module distinct pour sa documentation OpenAPI dédiée. */
@Module({
  imports: [IntegrationsModule, DossiersModule, ReferentialsModule],
  controllers: [PublicApiController],
})
export class PublicApiModule {}
