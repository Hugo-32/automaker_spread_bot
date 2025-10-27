// src/telegram/telegram.module.ts
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TelegramService } from './telegram.service';
import { TelegramUIService } from './telegram-ui.service';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { MexcModule } from '../exchanges/mexc.module';

@Module({
  imports: [ConfigModule, MexcModule],
  providers: [
    TelegramService,      // Существующий сервис для уведомлений
    TelegramUIService,    // Новый сервис для UI бота
    PrismaService,
    UsersService
  ],
  exports: [TelegramService, TelegramUIService],
})
export class TelegramModule {}