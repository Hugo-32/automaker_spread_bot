import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { MexcController } from './exchanges/mexc.controller';
import { MexcService } from './exchanges/mexc.service';
import { TelegramService } from './telegram/telegram.service'; // добавьте этот импорт
import { TelegramModule } from './telegram/telegram.module';
import { config } from 'process';
import { DexScreenerController } from './dex/dexsreener.controller';
import { DexScreenerService } from './dex/dexscreener.service';
import { RealtimeModule } from './realtime/realtime.module';
import { PositionModule } from './position/position.module';

@Module({
  imports: [ConfigModule.forRoot(),RealtimeModule,PositionModule,TelegramModule],
  controllers: [AppController, MexcController, DexScreenerController],
  providers: [AppService, MexcService, DexScreenerService],
})
export class AppModule {}
