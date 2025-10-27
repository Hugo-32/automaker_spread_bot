// src/position/position.consumer.ts
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitterService } from '../event-emitter/event-emmiter.service';
import { SpreadEventPayload } from '../realtime/events';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';
import { LockService } from '../common/lock.service';

@Injectable()
export class PositionWsConsumer implements OnModuleInit {
  private readonly logger = new Logger(PositionWsConsumer.name);
  private readonly pendingOpen = new Map<number, number>(); // userId -> кол-во "в процессе"
  

  constructor(
    private readonly mexcService: MexcService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitterService, // Добавляем EventEmitter
    private readonly lock: LockService,   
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
  // Проверка белых/черных списков - самый первый фильтр
  const symbolCheck = await this.checkSymbolLists(user.id, payload.symbol, payload.contract, payload.network);
  if (!symbolCheck.allowed) {
      this.logger.log(`⛔️ Символ ${payload.symbol} не разрешен для ${user.tg_id}: ${symbolCheck.reason}`);
      return;
  }

  // Остальные дешёвые фильтры (спред/ликвидность/объёмы)
  const baseOk = await this.checkUserFilters(user, payload);
  if (!baseOk) return;

  if (payload.event === 'SPREAD_ALERT') {
    const lockKey = `open:user:${user.id}`;
    await this.lock.withLock(lockKey, async () => {
      // ДОП. проверка лимита уже внутри замка с учётом "в процессе"
      const ok = await this.recheckMaxPositionsWithPending(user);
      if (!ok) {
        this.logger.log(`⛔️ Лимит позиций исчерпан для ${user.tg_id} (после recheck)`);
        return;
      }

      // Регистрируем "открытие в процессе"
      this.incPending(user.id);
      try {
        await this.openPositionForUser(user, payload);
      } finally {
        this.decPending(user.id);
      }
    });
  } else if (payload.event === 'SPREAD_CLOSED') {
    await this.closePositionForUser(user, payload);
  }
}

private async recheckMaxPositionsWithPending(user: any): Promise<boolean> {
  try {
    const openPositions = await this.mexcService.getOpenPositions(user.webkey, user.proxy);
    const count = openPositions?.data?.length ?? 0;
    const pending = this.getPending(user.id);
    const totalIfOpenNow = count + pending + 1; // если сейчас откроем ещё одну

    if (user.max_count_positions !== null && user.max_count_positions >= 0) {
      if (totalIfOpenNow > user.max_count_positions) {
        this.logger.log(`❌ Лимит: открыто=${count}, в процессе=${pending}, максимум=${user.max_count_positions}`);
        return false;
      }
    }
    return true;
  } catch (e) {
    this.logger.error(`recheckMaxPositionsWithPending error: ${e?.message}`);
    // При ошибке безопаснее не открывать
    return false;
  }
}
  private incPending(userId: number) {
  this.pendingOpen.set(userId, (this.pendingOpen.get(userId) ?? 0) + 1);
}
private decPending(userId: number) {
  const v = (this.pendingOpen.get(userId) ?? 1) - 1;
  if (v <= 0) this.pendingOpen.delete(userId); else this.pendingOpen.set(userId, v);
}
private getPending(userId: number) {
  return this.pendingOpen.get(userId) ?? 0;
}

private async checkUserFilters(user: any, payload: SpreadEventPayload): Promise<boolean> {
    this.logger.log(`Проверка фильтров для ${user.tg_id}:`);
    
    const absSpread = Math.abs(payload.spread);
    this.logger.log(`- Спред: ${payload.spread}% (абсолютный: ${absSpread}%), Мин: ${user.min_spread}%, Макс: ${user.max_spread || 'не установлен'}%`);
    
    // Проверка спреда
    if (absSpread < user.min_spread) {
        this.logger.log(`❌ Абсолютный спред ${absSpread}% меньше минимального ${user.min_spread}%`);
        return false;
    }
    
    if (user.max_spread && absSpread > user.max_spread) {
        this.logger.log(`❌ Абсолютный спред ${absSpread}% больше максимального ${user.max_spread}%`);
        return false;
    }

    // Проверка ликвидности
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
    if (payload.volume) {
        if (user.vol_5m !== null && user.vol_5m > 0) {
            const vol5m = payload.volume['m5'] || 0;
            this.logger.log(`- Объем 5м: ${vol5m}, Мин: ${user.vol_5m}`);
            if (vol5m < user.vol_5m) {
                this.logger.log(`❌ Объем 5м ${vol5m} меньше минимального ${user.vol_5m}`);
                return false;
            }
        }

        if (user.vol_1h !== null && user.vol_1h > 0) {
            const vol1h = payload.volume['h1'] || 0;
            this.logger.log(`- Объем 1ч: ${vol1h}, Мин: ${user.vol_1h}`);
            if (vol1h < user.vol_1h) {
                this.logger.log(`❌ Объем 1ч ${vol1h} меньше минимального ${user.vol_1h}`);
                return false;
            }
        }

        if (user.vol_24h !== null && user.vol_24h > 0) {
            const vol24h = payload.volume['h24'] || 0;
            this.logger.log(`- Объем 24ч: ${vol24h}, Мин: ${user.vol_24h}`);
            if (vol24h < user.vol_24h) {
                this.logger.log(`❌ Объем 24ч ${vol24h} меньше минимального ${user.vol_24h}`);
                return false;
            }
        }
    }

    this.logger.log(`✅ Фильтры пройдены для ${user.tg_id}`);
    return true;
}

/**
 * Проверяет символ по белым и черным спискам пользователя
 */
private async checkSymbolLists(userId: number, symbol: string, contract?: string, network?: string): Promise<{ allowed: boolean; reason?: string }> {
    try {
        // Сначала проверяем черный список - имеет высший приоритет
        const blacklisted = await this.prisma.blacklist.findFirst({
            where: {
                userId: userId,
                OR: [
                    // Проверка по символу
                    { symbol: symbol.toUpperCase() },
                    // Если есть контракт, проверяем и по нему
                    ...(contract ? [{ contract: contract.toLowerCase() }] : [])
                ]
            }
        });

        if (blacklisted) {
            return { 
                allowed: false, 
                reason: `символ ${symbol} находится в черном списке` 
            };
        }

        // Проверяем, есть ли у пользователя белый список
        const hasWhitelist = await this.prisma.whitelist.findFirst({
            where: { userId: userId }
        });

        // Если белый список существует, проверяем вхождение символа
        if (hasWhitelist) {
            const whitelisted = await this.prisma.whitelist.findFirst({
                where: {
                    userId: userId,
                    OR: [
                        // Проверка по символу
                        { symbol: symbol.toUpperCase() },
                        // Если есть контракт, проверяем и по нему
                        ...(contract ? [{ contract: contract.toLowerCase() }] : [])
                    ]
                }
            });

            if (!whitelisted) {
                return { 
                    allowed: false, 
                    reason: `символ ${symbol} отсутствует в белом списке` 
                };
            }
        }

        return { allowed: true };
    } catch (error) {
        this.logger.error(`Ошибка проверки списков для пользователя ${userId}:`, error);
        // В случае ошибки лучше не пропускать символ для безопасности
        return { 
            allowed: false, 
            reason: 'ошибка проверки списков' 
        };
    }
}
  private async openPositionForUser(user: any, payload: SpreadEventPayload) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    let orderType = 5;
    let entryPrice = null;

    if (user.max_diff && user.max_diff > 0) {
      orderType = 1;

      const mexcPrice = payload.futurePrice;

      if (payload.direction === 'LONG') {
        entryPrice = mexcPrice * (1 + user.max_diff / 100)
      } else {
        entryPrice = mexcPrice * (1 - user.max_diff / 100)
      }

      const detail = await this.mexcService.getDetail(user.webkey, user.proxy, payload.symbol + '_USDT')
      console.log("DETAIL123", detail)
      entryPrice = this.fixPrice(entryPrice, detail.data[0].ps)

      this.logger.log(`⚙️ Используется max_diff=${user.max_diff}%, entryPrice=${entryPrice}`);
    }


    const orderData = {
      symbol: payload.symbol + '_USDT', // Форматируем символ для MEXC
      side: payload.direction === 'LONG' ? 1 : 3, // 1 - long, 3 - short
      openType: 1, // isolated
      type: orderType, 
      price: entryPrice,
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
  

      const detail = await this.mexcService.getDetail(webKey, proxyConfig, symbol);
      
      const tpPositions = await this.mexcService.getOpenPositions(
        webKey,
        proxyConfig,
        need_symbol
      );
  
      let avgPrice;

      console.log("tpPositions333",tpPositions)
  
      if (tpPositions?.data && Array.isArray(tpPositions.data)) {
        const position = tpPositions.data.find(
          item =>
            item.symbol.trim().toUpperCase() ===
            need_symbol.trim().toUpperCase()
        );
        console.log("position in if111",position)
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
      console.log("POS123",position)
      
      if (!position) {
        this.logger.error('Позиция не найдена для установки TP');
        return;
      }
  
      const closeVol = position.holdVol;
  
      let tpPrice;

      if (user.max_diff && user.max_diff > 0) {
        const dexPrice = payload.spotPrice;

        if (payload.direction === 'LONG') {
          tpPrice = dexPrice * (1 - user.max_diff / 100)
        } else {
          tpPrice = dexPrice * (1 + user.max_diff / 100)
        }

        this.logger.log(`⚙️ Используется max_diff для TP: ${user.max_diff}%, dexPrice=${dexPrice}, tpPrice=${tpPrice}`);
      } else if (user.take_profit) {
        tpPrice = avgPrice + (avgPrice * (user.take_profit / 100 )) / leverage;
        this.logger.log(`⚙️ Используется take_profit: ${user.take_profit}%`);
      } else {
        this.logger.log(`⚠️ Не установлены max_diff или take_profit, TP не выставляется`);
        return;
      }
  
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
      const slPositions = await this.mexcService.getOpenPositions(webKey, proxyConfig, symbol);
      console.log("payload",payload)
      let order;
  
      if (slPositions?.data && Array.isArray(slPositions.data)) {
        const position = slPositions.data.find(
          item =>
            item.symbol.trim().toUpperCase() ===
            symbol.trim().toUpperCase()
        );
        console.log("SL POSITIONS",slPositions)
  
        order = position;
      } else {
        this.logger.error('Неправильный формат данных или пустой ответ:', slPositions);
        return;
      }
  
      if (order) {
        // Рассчитываем цену Stop Loss
        const slPriceChange = avgPrice - (avgPrice * (user.stop_loss / 100)) / leverage;
        console.log("ORDER DATA -",order)
        const slObj = {
          positionId: order.positionId,
          stopLossPrice: this.fixPrice(slPriceChange, detail.data[0].ps),
          stopLossVolume: order.holdVol,
          lossTrend: payload.direction === "LONG"? "1":"2",
          stopLossReverse: "2",
          volType:"2"
        };
        
        this.logger.log(`🛑 Установка Stop Loss для ${user.tg_id}:`, slObj);
        
        // Здесь нужно вызвать метод для изменения Stop Loss
        const slRes = await this.mexcService.modifyStopLoss(slObj, webKey, proxyConfig);
        console.log("ОТВЕТ СТОП-ЛОСС",slRes)
        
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