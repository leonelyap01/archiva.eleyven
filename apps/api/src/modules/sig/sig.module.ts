import { Module } from '@nestjs/common';
import { ScopeModule } from '../scope/scope.module';
import { SigController } from './sig.controller';
import { SigService } from './sig.service';

@Module({
  imports: [ScopeModule],
  controllers: [SigController],
  providers: [SigService],
  exports: [SigService],
})
export class SigModule {}
