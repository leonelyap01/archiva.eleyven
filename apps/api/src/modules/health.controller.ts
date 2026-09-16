import { Controller, Get } from '@nestjs/common';
import { PlatformPrismaService } from '../common/platform/platform-prisma.service';
import { Public } from './auth/decorators';

@Controller('health')
export class HealthController {
  constructor(private readonly platform: PlatformPrismaService) {}

  @Public()
  @Get()
  async check() {
    await this.platform.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date() };
  }
}
