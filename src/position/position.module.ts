import { Module } from '@nestjs/common';
import { PositionWsConsumer } from './position.consumer';

@Module({
  providers: [PositionWsConsumer],
})
export class PositionModule {}
