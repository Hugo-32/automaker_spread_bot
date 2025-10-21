import { Module } from '@nestjs/common';
import { SignalsGateway } from './ws.gateway';
import { RealtimeService } from './realtime.service';

@Module({
  providers: [SignalsGateway, RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
