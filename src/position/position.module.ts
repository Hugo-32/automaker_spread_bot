import { Module } from '@nestjs/common';
import { PositionWsConsumer } from './position.consumer';
import { MexcModule } from '../exchanges/mexc.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { LockService } from '../common/lock.service';
 
@Module({
  imports: [MexcModule, PrismaModule, RealtimeModule], // Импортируем модули с нужными сервисами
  providers: [PositionWsConsumer,LockService],
})
export class PositionModule {}