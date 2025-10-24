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
    
    // Проверка спреда < меньше настроек пользователя
    if (absSpread < user.min_spread) {
      this.logger.log(`❌ Абсолютный спред ${absSpread}% меньше минимального ${user.min_spread}%`);
      return false;
    }
    
    // Проверка спреда > настроек пользователя
    if (user.max_spread && absSpread > user.max_spread) {
      this.logger.log(`❌ Абсолютный спред ${absSpread}% больше максимального ${user.max_spread}%`);
      return false;
    }

    // Проверка ликивдности
    if (payload.liquidity !== undefined && user.liquidity > 0) {
      this.logger.log(`- Ликвидность: ${payload.liquidity}, Мин: ${user.liquidity}`);
      if (payload.liquidity < user.liquidity) {
        this.logger.log(`❌ Ликвидность ${payload.liquidity} меньше минимальной ${user.liquidity}`);
        return false;
      }
    }

    // Проверка mcap
    if (payload.marketCap !== undefined && user.mcap > 0) {
      this.logger.log(`- Mcap: ${payload.marketCap}, Мин: ${user.mcap}`);
      if (payload.marketCap < user.mcap) {
        this.logger.log(`❌ Mcap ${payload.marketCap} меньше минимальной ${user.mcap}`);
        return false;
      }
    }

    // Проверка объемов торгов
    if (payload.volume && user.vol_5m !== null && user.vol_5m > 0) {
      const vol5m = payload.volume['m5'] || 0;
      this.logger.log(`- Объем 5м: ${vol5m}, Мин: ${user.vol_5m}`);
      if (vol5m < user.vol_5m) {
        this.logger.log(`❌ Объем 5м ${vol5m} меньше минимального ${user.vol_5m}`);
        return false;
      }
    }

    if (payload.volume && user.vol_1h !== null && user.vol_1h > 0) {
      const vol1h = payload.volume['h1'] || 0;
      this.logger.log(`- Объем 1ч: ${vol1h}, Мин: ${user.vol_1h}`);
      if (vol1h < user.vol_1h) {
        this.logger.log(`❌ Объем 1ч ${vol1h} меньше минимального ${user.vol_1h}`);
        return false;
      }
    }

    if (payload.volume && user.vol_24h !== null && user.vol_24h > 0) {
      const vol24h = payload.volume['h24'] || 0;
      this.logger.log(`- Объем 24ч: ${vol24h}, Мин: ${user.vol_24h}`);
      if (vol24h < user.vol_24h) {
        this.logger.log(`❌ Объем 24ч ${vol24h} меньше минимального ${user.vol_24h}`);
        return false;
      }
    }
  
    this.logger.log(`✅ Фильтры пройдены для ${user.tg_id}`);
    return true;
  }

  private async openPositionForUser(user: any, payload: SpreadEventPayload) {
    await new Promise(resolve => setTimeout(resolve, 2000));

    const orderData = {
      symbol: payload.symbol + '_USDT', // Форматируем символ для MEXC
      side: payload.direction === 'LONG' ? 1 : 3, // 1 - long, 3 - short
      openType: 1, // isolated
      type: 5, // market order
      vol: await this.calculatePositionSize(user, payload),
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

      if (user.take_profit || user.stop_loss) {
        await this.setTakeProfitStopLoss(user, payload, result)
      }
    } catch (error) {
      this.logger.error(`❌ Ошибка открытия позиции для ${user.tg_id}:`, error.message);
      this.logger.error(`❌ Детали ошибки:`, error);
    }
  }

  private async setTakeProfitStopLoss(user: any, payload: SpreadEventPayload, positionResult: any) {
    try {
      const webKey = user.webkey;
      const proxyConfig = user.proxy;
      const symbol = payload.symbol + '_USDT';
      const need_symbol = symbol;
      const leverage = user.leverage;
  
      // Получаем детали символа для точности цены
      const detail = await this.mexcService.getDetail(webKey, proxyConfig, symbol);
      
      // Получаем открытые позиции для расчета средней цены
      const tpPositions = await this.mexcService.getOpenPositions(
        webKey,
        proxyConfig,
        need_symbol
      );
  
      let avgPrice;
  
      if (tpPositions?.data && Array.isArray(tpPositions.data)) {
        const position = tpPositions.data.find(
          item =>
            item.symbol.trim().toUpperCase() ===
            need_symbol.trim().toUpperCase()
        );
  
        avgPrice = position ? position.openAvgPrice : null;
        this.logger.log(`Средняя цена открытия позиции: ${avgPrice}`);
      } else {
        this.logger.error('Неправильный формат данных или пустой ответ:', tpPositions);
        return;
      }
  
      if (!avgPrice) {
        this.logger.error('Не удалось получить среднюю цену позиции');
        return;
      }
  
      // Устанавливаем Take Profit если настроен
      if (user.take_profit) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        await this.setTakeProfit(user, payload, avgPrice, leverage, detail, symbol, webKey, proxyConfig);
      }
  
      // Устанавливаем Stop Loss если настроен
      if (user.stop_loss) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        await this.setStopLoss(user, payload, avgPrice, leverage, detail, symbol, webKey, proxyConfig);
      }
  
    } catch (error) {
      this.logger.error(`❌ Ошибка установки TP/SL для ${user.tg_id}:`, error.message);
    }
  }
  
  private async setTakeProfit(user: any, payload: SpreadEventPayload, avgPrice: number, leverage: number, detail: any, symbol: string, webKey: string, proxyConfig: string) {
    try {
      await new Promise(resolve => setTimeout(resolve, 1000));
      // Получаем объем позиции для закрытия
      const positions = await this.mexcService.getOpenPositions(webKey, proxyConfig, symbol);
      const position = positions?.data?.find(
        item => item.symbol.trim().toUpperCase() === symbol.trim().toUpperCase()
      );
      
      if (!position) {
        this.logger.error('Позиция не найдена для установки TP');
        return;
      }
  
      const closeVol = position.vol;
  
      // Рассчитываем цену Take Profit
      let tpPrice = avgPrice + (avgPrice * (user.take_profit / 100)) / leverage;
  
      // Определяем сторону закрытия (4 = Close Long, 2 = Close Short)
      const closeSide = payload.direction === 'LONG' ? 4 : 2;
  
      const tpObj = {
        symbol: symbol,
        side: closeSide,
        type: 1, // 1 = limit order
        price: this.fixPrice(tpPrice, detail.data[0].ps), // Используем функцию fixPrice
        vol: closeVol,
        openType: 1,
        leverage: leverage,
      };
  
      this.logger.log(`🎯 Установка Take Profit для ${user.tg_id}:`, tpObj);

      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const tpRes = await this.mexcService.openPosition(tpObj, webKey, proxyConfig);
  
      if (!tpRes || !tpRes.success) {
        this.logger.error(`❌ Не удалось выставить TP для ${symbol}:`, tpRes);
      } else {
        this.logger.log(`✅ Take Profit установлен для ${user.tg_id}`);
      }
  
    } catch (error) {
      this.logger.error(`❌ Ошибка установки Take Profit:`, error.message);
    }
  }
  
  private async setStopLoss(user: any, payload: SpreadEventPayload, avgPrice: number, leverage: number, detail: any, symbol: string, webKey: string, proxyConfig: string) {
    try {
      // Получаем открытые ордера для изменения Stop Loss
      const slPositions = await this.mexcService.getOpenOrders(webKey, proxyConfig, symbol);
  
      let order;
  
      if (slPositions?.data && Array.isArray(slPositions.data)) {
        const position = slPositions.data.find(
          item =>
            item.symbol.trim().toUpperCase() ===
            symbol.trim().toUpperCase()
        );
  
        order = position;
      } else {
        this.logger.error('Неправильный формат данных или пустой ответ:', slPositions);
        return;
      }
  
      if (order) {
        // Рассчитываем цену Stop Loss
        const slPriceChange = avgPrice - (avgPrice * (user.stop_loss / 100)) / leverage;
  
        const slObj = {
          orderId: order.id,
          stopLossPrice: this.fixPrice(slPriceChange, detail.data[0].ps),
          stopLossVolume: order.stopLossVol,
          stopLossReverse: order.stopLossReverse,
          lossTrend: order.lossTrend,
        };
  
        this.logger.log(`🛑 Установка Stop Loss для ${user.tg_id}:`, slObj);
        
        // Здесь нужно вызвать метод для изменения Stop Loss
        // const slRes = await this.mexcService.modifyStopLoss(slObj, webKey, proxyConfig);
        
      } else {
        this.logger.log(`⚠️ Ордер не найден для установки Stop Loss для ${symbol}`);
      }
  
    } catch (error) {
      this.logger.error(`❌ Ошибка установки Stop Loss:`, error.message);
    }
  }
  
  // Вспомогательная функция для фиксации цены (адаптируйте под ваши нужды)
  private fixPrice(price: number, precision: number): number {
    return Math.round(price * Math.pow(10, precision)) / Math.pow(10, precision);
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

  private async calculatePositionSize(user: any, payload: SpreadEventPayload): Promise<number> {
    await new Promise(resolve => setTimeout(resolve, 1000));

    const detail = await this.mexcService.getDetail(user.webkey, user.proxy, payload.symbol + '_USDT');

    await new Promise(resolve => setTimeout(resolve, 1000));

    const price = await this.mexcService.getPrice(user.webkey, user.proxy, payload.symbol + '_USDT');

    let leverage = user.leverage

		if (leverage > detail.data[0].maxL) leverage = detail.data[0].maxL
		if (leverage < detail.data[0].minL) leverage = detail.data[0].minL

		// Считаем фиксу и процент, проверяем на maxVol
		const volFixRaw = (user.value_in_position * leverage) / (price.data.indexPrice * detail.data[0].cs)


		const rate_fix = detail.data[0].maxV < volFixRaw ? detail.data[0].maxV : volFixRaw

		const openVol = Math.round(user.value_in_position !== 0 ? rate_fix : 0) 

    return openVol;
  }
}