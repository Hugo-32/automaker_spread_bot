import { Module } from '@nestjs/common';
import { SignalsGateway } from './ws.gateway';
import { RealtimeService } from './realtime.service';
import { EventEmitterService } from '../event-emitter/event-emmiter.service';

@Module({
  providers: [SignalsGateway,RealtimeService, EventEmitterService], // Убираем SignalsGateway
  exports: [RealtimeService, EventEmitterService],
})
export class RealtimeModule {}