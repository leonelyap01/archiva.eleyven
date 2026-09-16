import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ScopeModule } from '../scope/scope.module';
import { AiAssistService } from './ai-assist.service';
import { AiInsightsService } from './ai-insights.service';
import { AiSearchService } from './ai-search.service';
import { AiController } from './ai.controller';
import { LlmService } from './llm.service';

@Module({
  imports: [ScopeModule, MonitoringModule],
  controllers: [AiController],
  providers: [AiInsightsService, AiAssistService, AiSearchService, LlmService],
})
export class AiModule {}
