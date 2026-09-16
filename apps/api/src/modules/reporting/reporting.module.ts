import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ScopeModule } from '../scope/scope.module';
import { ReportingController } from './reporting.controller';
import { ReportingService } from './reporting.service';

@Module({
  imports: [ScopeModule, MonitoringModule],
  controllers: [ReportingController],
  providers: [ReportingService],
})
export class ReportingModule {}
