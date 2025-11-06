import { Module } from '@nestjs/common';
import { PositionWsConsumer } from './position.consumer';
import { MexcModule } from '../exchanges/mexc.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { LockService } from '../common/lock.service';
import { ConfigModule } from '@nestjs/config'; 
import { PositionTrackerService } from './position-tracker.service';

 
@Module({
  imports: [MexcModule, PrismaModule, RealtimeModule, ConfigModule], 
  providers: [PositionWsConsumer,LockService,PositionTrackerService],
  exports:[PositionTrackerService,PositionWsConsumer]
})
export class PositionModule {}