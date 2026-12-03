import { Module } from '@nestjs/common';
import { MobileModule } from '../mobile/mobile.module';
import { ScopeModule } from '../scope/scope.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { BoundaryController } from './boundary.controller';
import { BoundaryService } from './boundary.service';

/** Bornage contradictoire (CDC ARCHIVA v2.2 §30.4, EF-FO-11 à 13). */
@Module({
  imports: [ScopeModule, WorkflowModule, MobileModule],
  controllers: [BoundaryController],
  providers: [BoundaryService],
  exports: [BoundaryService],
})
export class BoundaryModule {}
