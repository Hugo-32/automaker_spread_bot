import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MexcController } from './exchanges/mexc.controller';
import { MexcService } from './exchanges/mexc.service';

@Module({
  imports: [],
  controllers: [AppController, MexcController],
  providers: [AppService, MexcService],
})
export class AppModule {}
