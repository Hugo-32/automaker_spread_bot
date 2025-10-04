import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { AppService } from './app.service';
import { MexcController } from './exchanges/mexc.controller';
import { MexcService } from './exchanges/mexc.service';
import { config } from 'process';
import { DexScreenerController } from './dex/dexsreener.controller';
import { DexScreenerService } from './dex/dexscreener.service';

@Module({
  imports: [ConfigModule.forRoot()],
  controllers: [AppController, MexcController, DexScreenerController],
  providers: [AppService, MexcService, DexScreenerService],
})
export class AppModule {}
