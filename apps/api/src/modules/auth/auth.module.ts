import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { loadEnv } from '../../config/env';
import { ScopeModule } from '../scope/scope.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({ secret: loadEnv().JWT_ACCESS_SECRET, signOptions: { issuer: 'sigtaf' }, verifyOptions: { issuer: 'sigtaf' } }),
    }),
    ScopeModule,
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
