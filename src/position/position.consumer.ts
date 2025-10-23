// src/position/position.consumer.ts
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitterService } from '../event-emitter/event-emmiter.service';
import { SpreadEventPayload } from '../realtime/events';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PositionWsConsumer implements OnModuleInit {
  private readonly logger = new Logger(PositionWsConsumer.name);

  constructor(
    private readonly mexcService: MexcService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitterService, // Добавляем EventEmitter
  ) {
    this.logger.log('🔧 PositionWsConsumer constructor called');
    this.logger.log('🔧 MexcService injected:', !!this.mexcService);
    this.logger.log('🔧 PrismaService injected:', !!this.prisma);
    this.logger.log('🔧 EventEmitter injected:', !!this.eventEmitter);
  }

  onModuleInit() {
    this.logger.log('🚀 PositionWsConsumer: Starting EventEmitter listener...');
    
    // Слушаем события spread
    this.eventEmitter.on('spread', (payload: SpreadEventPayload) => {
      this.logger.log(`📊 Received spread event: ${payload.symbol}`);
      this.handleSpread(payload).catch(err => this.logger.error(err));
    });
    
    // Слушаем тестовые события
    this.eventEmitter.on('test', (data: any) => {
      this.logger.log(`🧪 Test event received:`, data);
    });
    
    this.logger.log('✅ PositionWsConsumer: EventEmitter listener started');
  }

  private async handleSpread(payload: SpreadEventPayload) {
    this.logger.log(`[${payload.event}] ${payload.symbol} ${payload.direction} spread=${payload.spread.toFixed(2)}%`);

    try {
      const activeUsers = await this.prisma.user.findMany({
        where: { active: true },
      });

      for (const user of activeUsers) {
        console.log('userTGGGG', user);
        await this.processUserSpread(user, payload);
      }
    } catch (error) {
      this.logger.error('Ошибка обработки спреда:', error);
    }
  }

  private async processUserSpread(user: any, payload: SpreadEventPayload) {
    if (!this.checkUserFilters(user, payload)) {
      return;
    }

    try {
      if (payload.event === 'SPREAD_ALERT') {
        console.log('payload123', payload);
        await this.openPositionForUser(user, payload);
      } else if (payload.event === 'SPREAD_CLOSED') {
        await this.closePositionForUser(user, payload);
      }
    } catch (error) {
      this.logger.error(`Ошибка обработки для пользователя ${user.tg_id}:`, error);
    }
  }

  private checkUserFilters(user: any, payload: SpreadEventPayload): boolean {
    this.logger.log(`Проверка фильтров для ${user.tg_id}:`);
    
    const absSpread = Math.abs(payload.spread);
    this.logger.log(`- Спред: ${payload.spread}% (абсолютный: ${absSpread}%), Мин: ${user.min_spread}%, Макс: ${user.max_spread || 'не установлен'}%`);
    
    if (absSpread < user.min_spread) {
      this.logger.log(`❌ Абсолютный спред ${absSpread}% меньше минимального ${user.min_spread}%`);
      return false;
    }
  
    if (user.max_spread && absSpread > user.max_spread) {
      this.logger.log(`❌ Абсолютный спред ${absSpread}% больше максимального ${user.max_spread}%`);
      return false;
    }
  
    this.logger.log(`✅ Фильтры пройдены для ${user.tg_id}`);
    return true;
  }

  private async openPositionForUser(user: any, payload: SpreadEventPayload) {
    const orderData = {
      symbol: payload.symbol.replace('-', '_'), // Форматируем символ для MEXC
      side: payload.direction === 'LONG' ? 1 : 3, // 1 - long, 3 - short
      openType: 1, // isolated
      type: 5, // market order
      vol: this.calculatePositionSize(user, payload),
      leverage: user.leverage,
    };
  
    this.logger.log(`Открытие позиции для ${user.tg_id}:`, orderData);
    
    try {
      const result = await this.mexcService.openPosition(
        orderData,
        user.webkey,
        user.proxy,
      );
  
      this.logger.log(`✅ Позиция открыта для ${user.tg_id}:`, result);
    } catch (error) {
      this.logger.error(`❌ Ошибка открытия позиции для ${user.tg_id}:`, error.message);
      this.logger.error(`❌ Детали ошибки:`, error);
    }
  }

  private async closePositionForUser(user: any, payload: SpreadEventPayload) {
    // Получаем открытые позиции пользователя
    const positions = await this.mexcService.getOpenPositions(
      user.webkey,
      user.proxy,
      payload.symbol.replace('-', '_'),
    );

    if (positions?.data?.length > 0) {
      // Закрываем позицию
      const closeOrder = {
        symbol: payload.symbol.replace('-', '_'),
        side: payload.direction === 'LONG' ? 2 : 4, // 2 - close long, 4 - close short
        openType: 1,
        type: 5, // market order
        vol: positions.data[0].vol, // Закрываем весь объем
        leverage: user.leverage,
      };

      this.logger.log(`Закрытие позиции для ${user.tg_id}:`, closeOrder);
      
      const result = await this.mexcService.openPosition(
        closeOrder,
        user.webkey,
        user.proxy,
      );

      this.logger.log(`Позиция закрыта для ${user.tg_id}:`, result);
    }
  }

  private calculatePositionSize(user: any, payload: SpreadEventPayload): number {

    const baseSize = user.value_in_position / user.leverage;
    

    const spreadMultiplier = Math.min(payload.spread / user.min_spread, 2);
    
    return Math.round(baseSize * spreadMultiplier);
  }
}