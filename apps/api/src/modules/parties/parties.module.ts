import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { SigModule } from '../sig/sig.module';
import { PartiesController } from './parties.controller';
import { PartiesService } from './parties.service';

@Module({
  imports: [ScopeModule, SigModule],
  controllers: [PartiesController],
  providers: [PartiesService],
  exports: [PartiesService],
})
export class PartiesModule {}
