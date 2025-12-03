import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { MexcService } from './mexc.service';
import { MexcController } from './mexc.controller';
import { MexcWebSocketService } from './mexc-websocket.service';

@Module({
  imports: [
    ConfigModule, // Для ConfigService
    HttpModule,   // Для HttpService
  ],
  controllers: [MexcController],
  providers: [MexcService, MexcWebSocketService],
  exports: [MexcService],
})
export class MexcModule {}