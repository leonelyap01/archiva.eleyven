import { Module } from '@nestjs/common';
import { OperatorsService } from './operators.service';
import { PlatformAuthGuard, PlatformAuthService } from './platform-auth';
import { PlatformController } from './platform.controller';
import { PlatformEventsService } from './platform-events.service';
import { PlatformMailer } from './platform-mailer.service';
import { ProvisioningService } from './provisioning.service';
import { TenantsService } from './tenants.service';

/** Plan de contrôle SaaS : inscription, provisionnement et console des cabinets. */
@Module({
  controllers: [PlatformController],
  providers: [PlatformEventsService, PlatformAuthService, PlatformAuthGuard, PlatformMailer, ProvisioningService, TenantsService, OperatorsService],
  exports: [ProvisioningService, PlatformEventsService],
})
export class PlatformModule {}
