import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { DossierStateService } from './dossier-state.service';
import { WorkflowController } from './workflow.controller';
import { WorkflowService } from './workflow.service';

@Module({
  imports: [ScopeModule],
  controllers: [WorkflowController],
  providers: [WorkflowService, DossierStateService],
  exports: [WorkflowService, DossierStateService],
})
export class WorkflowModule {}
