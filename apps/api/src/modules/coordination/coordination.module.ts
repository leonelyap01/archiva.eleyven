import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { CoordinationController } from './coordination.controller';
import { MilestonesService } from './milestones.service';
import { TransmittalsService } from './transmittals.service';

@Module({
  imports: [ScopeModule, WorkflowModule],
  controllers: [CoordinationController],
  providers: [MilestonesService, TransmittalsService],
  exports: [MilestonesService, TransmittalsService],
})
export class CoordinationModule {}
