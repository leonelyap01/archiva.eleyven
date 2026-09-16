import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { QualityController } from './quality.controller';
import { QualityService } from './quality.service';

@Module({
  imports: [ScopeModule, WorkflowModule],
  controllers: [QualityController],
  providers: [QualityService],
  exports: [QualityService],
})
export class QualityModule {}
