import { Module } from '@nestjs/common';
import { PositionWsConsumer } from './position.consumer';
import { MexcModule } from '../exchanges/mexc.module';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [MexcModule, PrismaModule], // Импортируем модули с нужными сервисами
  providers: [PositionWsConsumer],
})
export class PositionModule {}