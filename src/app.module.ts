import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { MexcModule } from './exchanges/mexc.module'; // Импортируем модуль вместо сервиса
import { TelegramModule } from './telegram/telegram.module';
import { DexScreenerController } from './dex/dexsreener.controller';
import { DexScreenerService } from './dex/dexscreener.service';
import { RealtimeModule } from './realtime/realtime.module';
import { PositionModule } from './position/position.module';
import { HttpModule } from '@nestjs/axios';

@Module({
  imports: [
    ConfigModule.forRoot(),
    HttpModule,
    RealtimeModule,
    PositionModule,
    TelegramModule,
    MexcModule, // Добавляем модуль
  ],
  controllers: [AppController, DexScreenerController], // Убираем MexcController отсюда
  providers: [AppService, DexScreenerService], // Убираем MexcService отсюда
})
export class AppModule {}