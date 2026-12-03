import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { MailService } from './mail.service';
import { OriginalsService } from './originals.service';
import { RegistryController } from './registry.controller';

/** Gestion du papier : originaux des dossiers et registre du courrier. */
@Module({
  imports: [ScopeModule],
  controllers: [RegistryController],
  providers: [OriginalsService, MailService],
  exports: [OriginalsService, MailService],
})
export class RegistryModule {}
