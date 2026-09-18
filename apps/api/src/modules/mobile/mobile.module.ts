import { Module } from '@nestjs/common';
import { ChannelsService } from './channels.service';
import { MobileController } from './mobile.controller';

@Module({
  controllers: [MobileController],
  providers: [ChannelsService],
  exports: [ChannelsService],
})
export class MobileModule {}
