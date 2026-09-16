import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ScopeModule } from '../scope/scope.module';
import { SupervisionController } from './supervision.controller';
import { SupervisionService } from './supervision.service';

@Module({
  imports: [ScopeModule, MonitoringModule, FinanceModule],
  controllers: [SupervisionController],
  providers: [SupervisionService],
})
export class SupervisionModule {}
