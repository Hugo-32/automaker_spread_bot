import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { MexcModule } from './exchanges/mexc.module'; // Импортируем модуль вместо сервиса
import { TelegramService } from './telegram/telegram.service';
import { TelegramUIService } from './telegram/telegram-ui.service';
import { DexScreenerController } from './dex/dexsreener.controller';
import { DexScreenerService } from './dex/dexscreener.service';
import { RealtimeModule } from './realtime/realtime.module';
import { PositionModule } from './position/position.module';
import { HttpModule } from '@nestjs/axios';
import { UsersModule } from './users/users.module';
import { ScheduleModule } from '@nestjs/schedule';
import { ReportsModule } from './report/report.module';

@Module({
  imports: [
    ConfigModule.forRoot(),
    HttpModule,
    RealtimeModule, // EventEmitterService будет доступен через RealtimeModule
    PositionModule,
    MexcModule,
    UsersModule,
    ScheduleModule.forRoot(),
    ReportsModule,
  ],
  controllers: [AppController, DexScreenerController],
  providers: [AppService, DexScreenerService, TelegramService, TelegramUIService],
})
export class AppModule {}