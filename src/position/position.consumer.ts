// src/position/position.consumer.ts
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitterService } from '../event-emitter/event-emmiter.service';
import { SpreadEventPayload } from '../realtime/events';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';
import { LockService } from '../common/lock.service';
import { ConfigService } from '@nestjs/config';
import { PositionTrackerService } from './position-tracker.service';
import { networkMapping } from '../market-data/constants';
import axios from 'axios';
import { json } from 'stream/consumers';
type WebkeyStatus = 'valid' | 'invalid' | 'error';

@Injectable()
export class PositionWsConsumer implements OnModuleInit {
  private readonly logger = new Logger(PositionWsConsumer.name);
  private readonly pendingOpen = new Map<number, number>(); // userId -> кол-во "в процессе"
  private readonly uiBotToken: string;
  private readonly webkeyValidationCache = new Map<number, { isValid: boolean; timestamp: number }>();
  private readonly WEBKEY_CACHE_TTL = 3 * 60 * 1000; 

  constructor(
    private readonly mexcService: MexcService,
    private configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitterService, // Добавляем EventEmitter
    private readonly lock: LockService,   
    private readonly positionTracker: PositionTrackerService,

  ) {
    this.logger.log('🔧 PositionWsConsumer constructor called');
    this.logger.log('🔧 MexcService injected:', !!this.mexcService);
    this.logger.log('🔧 PrismaService injected:', !!this.prisma);
    this.logger.log('🔧 EventEmitter injected:', !!this.eventEmitter);
    this.uiBotToken = this.configService.get<string>('TELEGRAM_UI_BOT_TOKEN');
    this.positionTracker.cleanupOldPositions();
  }

  onModuleInit() {
    this.logger.log('🚀 PositionWsConsumer: Starting EventEmitter listener...');
    
    // Слушаем события spread
    this.eventEmitter.on('spread', (payload: SpreadEventPayload) => {
      this.logger.log(`📊 Received spread event: ${payload.symbol}`);
      this.handleSpread(payload).catch(err => this.logger.error(err));
    });
    
    
    this.logger.log('✅ PositionWsConsumer: EventEmitter listener started');
  }

private async handleSpread(payload: SpreadEventPayload) {
  this.logger.log(`[${payload.event}] ${payload.symbol} ${payload.direction} spread=${payload.spread.toFixed(2)}%`);

  try {
    const users = await this.prisma.user.findMany({ where: { active: true } });


    const results = await Promise.allSettled(
      users.map(user => this.processUserSpread(user, payload))
    );


    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        this.logger.error(`processUserSpread fail for tg=${users[i].tg_id}: ${r.reason?.message || r.reason}`);
      }
    });
  } catch (err) {
    this.logger.error('Ошибка обработки спреда:', err);
  }
}


private async sendMessage(message: string, chatId: string, replyMarkup?: any): Promise<number | null> {
  if (!chatId) {
    this.logger.warn('Chat ID not provided');
    return null;
  }

  // Используйте конфигурируемый токен вместо хардкода
  const botToken = this.uiBotToken || '8122087337:AAF5WeZh9PHGFtvfiHnl-jGS6ewzGHEnEpY';
  
  if (!botToken) {
    this.logger.warn('Telegram bot token not configured');
    return null;
  }

  try {
    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const payload: Record<string, any> = {
      chat_id: chatId,
      text: message,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };

    if (replyMarkup) {
      payload.reply_markup = replyMarkup;
    }

    const response = await axios.post(url, payload);

    const msgId = Number(response?.data?.result?.message_id ?? null);
    this.logger.log(`Telegram message sent to ${chatId}: ${response.status}, id=${msgId}`);
    return Number.isFinite(msgId) ? msgId : null;
  } catch (error: any) {
    this.logger.error(
      `Failed to send Telegram message to ${chatId}: ${error.response?.data?.description || error.message}`
    );
    
    // Дополнительная диагностика
    if (error.response?.data?.description?.includes('chat not found')) {
      this.logger.error(`Chat ${chatId} not found for bot`);
    }
    
    return null;
  }
}
 public normalizeSymbolKey(s: string): string {
  return (s || '').trim().toUpperCase().replace(/_USDT$/, '');
}

private formatSpreadMessage(payload: SpreadEventPayload): string {
  const absoluteSpread = Math.abs(payload.spread);
  const direction = payload.direction;
  const emoji = absoluteSpread > 10 ? ' 🔥' : '';

  const slug = networkMapping.get(payload.network.toLowerCase()) ?? payload.network.toLowerCase();

  const mexcUrl = `https://futures.mexc.com/exchange/${payload.symbol}_USDT`;
  const dexUrl = `https://dexscreener.com/${slug}/${payload.contract}`;
  const swapUrl = this.getSwapUrl(payload.network, payload.dexId, payload.contract);

  const vol = payload.volume ?? {};
  const v24 = Number(vol.h24 ?? 0);
  const v6  = Number(vol.h6  ?? 0);
  const v1  = Number(vol.h1  ?? 0);
  const v5m = Number(vol.m5  ?? 0);

  let message = `<code>${payload.symbol}</code> | ${absoluteSpread.toFixed(2)}% | ${direction}${emoji}\n\n`;
  message += `<b>Price <a href="${mexcUrl}">MEXC</a>:</b> $${payload.futurePrice}\n`;
  message += `<b>Price <a href="${dexUrl}">Dexscreener</a>:</b> $${payload.spotPrice}\n\n`;
  message += `<b>CA:</b> <code>${payload.contract}</code>\n`;
  message += `<b>Chain:</b> <code>${payload.network.toLowerCase()}</code>\n`;
  if (swapUrl) message += `<b>Swap:</b> <a href="${swapUrl}">${payload.dexId || 'DEX'}</a>\n\n`;

  const volParts: string[] = [];
  if (v5m > 0) volParts.push(`5m - $${v5m.toLocaleString('en-US')}`);
  if (v1  > 0) volParts.push(`1h - $${v1.toLocaleString('en-US')}`);
  if (v6  > 0) volParts.push(`6h - $${v6.toLocaleString('en-US')}`);
  if (v24 > 0) volParts.push(`24h - $${v24.toLocaleString('en-US')}`);

  const lines: string[] = [];
  if (volParts.length) lines.push(`<b>DEX Vol: </b>${volParts.join(' | ')}`);
  if (payload.liquidity) lines.push(`<b>DEX Liq: </b>$${Number(payload.liquidity).toLocaleString('en-US')}`);
  if (payload.marketCap) lines.push(`<b>DEX MCap: </b>$${Number(payload.marketCap).toLocaleString('en-US')}`);
  
  message += `<blockquote>${lines.join('\n')}</blockquote>\n\n`;

  message += `<b>Links:</b> <a href="https://t.me/dca_track">DCA Tracker</a> | <a href="https://t.me/automaker_main">Channel</a>`

  return message;
}

private getSwapUrl(network: string, dexId?: string, contract?: string): string {
  if (!contract) return '';
  const net = String(network).toLowerCase();
  const chainSlug = {
    eth: 'ethereum',
    arb: 'arbitrum',
    base: 'base',
    matic: 'polygon',
    bsc: 'bsc',
  }[net] ?? net;

  // Uniswap v2/v3 на основных EVM сетях
  if (dexId && /uniswap/i.test(dexId)) {
    return `https://app.uniswap.org/swap?outputCurrency=${contract}&chain=${chainSlug}`;
  }

  // PancakeSwap (BSC)
  if (dexId && /pancake|pcs/i.test(dexId)) {
    return `https://pancakeswap.finance/swap?outputCurrency=${contract}`;
  }

  // QuickSwap (Polygon)
  if (dexId && /quickswap/i.test(dexId)) {
    return `https://quickswap.exchange/#/swap?outputCurrency=${contract}`;
  }

  // Sushi (универсально, при необходимости)
  if (dexId && /sushi/i.test(dexId)) {
    return `https://www.sushi.com/swap?outputCurrency=${contract}`;
  }

  // Fallback — страница пары на Dexscreener
  const slug = networkMapping.get(net) ?? net;
  return `https://dexscreener.com/${slug}/${contract}`;
}

private readonly allowCloseIfExchangeHasPosition = true;

private async processUserSpread(user: any, originalPayload: SpreadEventPayload) {
  this.logger.log(`🔍 Начало обработки для ${user.tg_id}: символ=${originalPayload.symbol}, направление=${originalPayload.direction}, спред=${originalPayload.spread.toFixed(2)}%`);
  const webkeyValid = await this.validateWebkey(user);

  if (webkeyValid === 'error') {
  this.logger.warn(`⚠️ Временная ошибка проверки web_key для ${user.tg_id}. Пропускаем сигнал.`);
  return;
}

if (webkeyValid === 'invalid') {
  // отключаем пользователя



    this.logger.log(`⛔️ web_key невалидный для ${user.tg_id}`);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { active: false }
    });

    this.invalidateWebkeyCache(user.id);

    if (user.tg_id) {
      const message =
        `⚠️ Ваш web_key больше не валиден. Бот автоматически остановлен.\n\n` +
        `Нажмите кнопку ниже, чтобы обновить web_key и снова запустить бота.`;
      const keyboard = {
        inline_keyboard: [
          [{ text: '🔄 Обновить web_key', callback_data: 'start_webkey_update' }],
          [{ text: '🏠 Главное меню', callback_data: 'main_menu' }],
        ],
      };
      await this.sendMessage(message, user.tg_id, keyboard);
    }
    return; 
  }

  // Проверка белых/черных списков - самый первый фильтр
    const symbolCheck = await this.checkSymbolLists(
    user,
    originalPayload.symbol,
    originalPayload.spread,
    originalPayload.event,
  );
  if (!symbolCheck.allowed) {
    this.logger.log(`⛔️ Символ ${originalPayload.symbol} не разрешен для ${user.tg_id}: ${symbolCheck.reason}`);
    return;
  }

  // Получаем whitelist данные ТОЛЬКО если whitelist_enabled включён
  let whitelisted: any = null;
  if (user.whitelist_enabled) {
    whitelisted = await this.prisma.whitelist.findFirst({
      where: {
        userId: user.id,
        OR: [{ symbol: originalPayload.symbol.toUpperCase() }]
      }
    });
  }

  // Создаём обогащённый payload
  const userPayload = {
    ...originalPayload,
    whitelisted_size: user.whitelist_enabled ? whitelisted?.size_in_pos : undefined,
    whitelisted_min_spread: user.whitelist_enabled ? whitelisted?.min_spread : undefined,
  };


  if (userPayload.event === 'SPREAD_ALERT') {
    // Используем userPayload с whitelist данными
    const baseOk = await this.checkUserFilters(user, userPayload);
    if (!baseOk) return;

    const directionOk = await this.checkTradeDirection(user, userPayload);
    if (!directionOk) return;
    
    const lockKey = `open:user:${user.id}`;
    await this.lock.withLock(lockKey, async () => {
      const ok = await this.recheckMaxPositionsWithPending(user);
      if (!ok) {
        this.logger.log(`⛔️ Лимит позиций исчерпан для ${user.tg_id} (после recheck)`);
        return;
      }

      this.incPending(user.id);
      try {
        // Передаем обогащенный userPayload
        await this.openPositionForUser(user, userPayload);
      } finally {
        this.decPending(user.id);
      }
    });
  } else if (userPayload.event === 'SPREAD_CLOSED') {
    console.log('key for close',JSON.stringify(userPayload))
    const symbolKey = this.normalizeSymbolKey(userPayload.symbol);
    console.log('key for close2',symbolKey)
    const tracked = this.positionTracker.hasPosition(user.id, symbolKey);
    if (!tracked && !this.allowCloseIfExchangeHasPosition) {
      this.logger.log(`⏭️ Пропускаем закрытие ${userPayload.symbol} для ${user.tg_id} — нет в трекере`);
      return;
    }

    // Если нет в трекере — проверим биржу; если и там нет — выходим.
    if (!tracked) {
      const sx = await this.mexcService.getOpenPositions(user.webkey, user.proxy, userPayload.mexcTicker || userPayload.symbol + '_USDT');
      const hasOnExchange = !!sx?.data?.find((p: any) =>
        this.normalizeSymbolKey(p.symbol) === symbolKey && p.state === 1
      );
      if (!hasOnExchange) {
        this.logger.log(`⏭️ ${userPayload.symbol} для ${user.tg_id}: нет ни в трекере, ни на бирже — ничего не делаем`);
        return;
      }
    }

    // Лок на закрытие (чтобы не слать 2 close одновременно)
    const lockKey = `close:user:${user.id}:${symbolKey}`;
    await this.lock.withLock(lockKey, async () => {
      // Для закрытия whitelist данные не нужны, передаем оригинальный payload
      await this.closePositionForUser(user, { ...userPayload, symbol: symbolKey });
    });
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

private async checkTradeDirection(user: any, payload: SpreadEventPayload): Promise<boolean> {
  const direction = payload.direction.toUpperCase(); 
  
  const positionDirection = (user as any).position_direction ?? 0;
  
  // 0 = Оба (разрешены все направления)
  if (positionDirection === 0) return true;
  
  // 1 = LONG (только лонг позиции)
  if (positionDirection === 1 && direction !== 'LONG') {
    this.logger.log(`⛔️ Направление ${direction} не разрешено для ${user.tg_id} (position_direction=${positionDirection})`);
    return false;
  }
  
  // 2 = SHORT (только шорт позиции)
  if (positionDirection === 2 && direction !== 'SHORT') {
    this.logger.log(`⛔️ Направление ${direction} не разрешено для ${user.tg_id} (position_direction=${positionDirection})`);
    return false;
  }
  
  return true;
}

private async checkUserFilters(user: any, payload: SpreadEventPayload): Promise<boolean> {
    this.logger.log(`Проверка фильтров для ${user.tg_id}:`);
    
    const absSpread = Math.abs(payload.spread);
    this.logger.log(`- Спред: ${payload.spread}% (абсолютный: ${absSpread}%), Мин: ${user.min_spread}%, Макс: ${user.max_spread || 'не установлен'}%`);
    if (payload.whitelisted_min_spread !== undefined && payload.whitelisted_min_spread > 0) {
      if (absSpread < payload.whitelisted_min_spread) {
        this.logger.log(`❌ Абсолютный спред ${absSpread}% меньше минимального из белого списка ${payload.whitelisted_min_spread}%`);
        return false;
      }
    } else {
      // Проверка обычного спреда
      if (absSpread < user.min_spread) {
        this.logger.log(`❌ Абсолютный спред ${absSpread}% меньше минимального ${user.min_spread}%`);
        return false;
      }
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
/**
 * Проверяет символ по белым и чёрным спискам пользователя
 * Учитывает флаг user.whitelist_enabled:
 *  - blacklist работает всегда
 *  - whitelist применяется только если включён
 */
private async checkSymbolLists(
  user: any,
  symbol: string,
  spread: number = 0,
  event: string,
): Promise<{ allowed: boolean; reason?: string }> {
  const userId = user.id;

  try {
    const upperSymbol = symbol.toUpperCase();

    // 1) Чёрный список — ВСЕГДА активен
    const blacklisted = await this.prisma.blacklist.findFirst({
      where: {
        userId,
        symbol: upperSymbol,
      },
    });

    if (blacklisted) {
      return {
        allowed: false,
        reason: `символ ${symbol} находится в черном списке`,
      };
    }

    // 2) Если whitelist выключен — просто выходим, символ разрешён
    if (!user.whitelist_enabled) {
      return { allowed: true };
    }

    // 3) Если whitelist включён — работаем как раньше:
    //    если у пользователя есть записи в WL, то торгуем ТОЛЬКО ими
    const hasWhitelist = await this.prisma.whitelist.findFirst({
      where: { userId },
    });

    if (hasWhitelist) {
      const whitelisted = await this.prisma.whitelist.findFirst({
        where: {
          userId,
          symbol: upperSymbol,
        },
      });

      if (!whitelisted) {
        return {
          allowed: false,
          reason: `символ ${symbol} отсутствует в белом списке`,
        };
      }

      // проверка min_spread из WL (кроме SPREAD_CLOSED)
      const absSpread = Math.abs(spread);
      if (
        event !== 'SPREAD_CLOSED' &&
        whitelisted.min_spread > 0 &&
        absSpread < whitelisted.min_spread
      ) {
        return {
          allowed: false,
          reason: `спред ${absSpread.toFixed(
            2,
          )}% меньше минимального ${whitelisted.min_spread}% в белом списке`,
        };
      }
    }

    return { allowed: true };
  } catch (error) {
    this.logger.error(
      `Ошибка проверки списков для пользователя ${userId}:`,
      error,
    );
    return {
      allowed: false,
      reason: 'ошибка проверки списков',
    };
  }
}



private async validateWebkey(user: any): Promise<WebkeyStatus> {
  const MAX_RETRIES = 3;
  const RETRY_DELAY = 350; // мс

  if (!user.webkey || user.webkey.trim() === '') {
    return 'invalid';
  }

  const cached = this.webkeyValidationCache.get(user.id);
  const now = Date.now();
  
  // используем кеш, если не устарел
  if (cached && (now - cached.timestamp) < this.WEBKEY_CACHE_TTL) {
    return cached.isValid ? 'valid' : 'invalid';
  }

  // Реальные коды mexc, указывающие на неправильную подпись или ключ
  const invalidKeyCodes = [10002, 20022, 20028, 200002, 602];

// 🔁 Функция sleep
  const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

  let lastError: any = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const userInfo = await this.mexcService.getInfoUser(user.webkey, user.proxy);

      if (!userInfo) {
        lastError = 'Empty response';
        throw new Error('Empty response');
      }

      // VALID
      if (userInfo.code === 0) {
        this.webkeyValidationCache.set(user.id, { isValid: true, timestamp: now });
        return 'valid';
      }

      // INVALID KEY (реально неверная подпись)
      if (invalidKeyCodes.includes(userInfo.code)) {
        this.webkeyValidationCache.set(user.id, { isValid: false, timestamp: now });
        return 'invalid';
      }

      // Другие коды mexc → это временная ошибка, пробуем retry
      lastError = userInfo;
      this.logger.warn(
        `⚠️ Временная ошибка mexc при проверке web_key (попытка ${attempt}/${MAX_RETRIES}): code=${userInfo.code}`
      );

    } catch (err: any) {
  lastError = err;

  // 🔥 401 = неверный webkey
  if (err?.response?.status === 401) {
    this.logger.warn(`❗ MEXC вернул 401 — web_key НЕВАЛИДНЫЙ`);

    this.webkeyValidationCache.set(user.id, {
      isValid: false,
      timestamp: Date.now(),
    });

    return 'invalid';
  }

  // 🔁 Ошибка сети/прокси → пробуем retry
  const isNetworkErr =
    err?.message?.includes('timeout') ||
    err?.message?.includes('ECONNRESET') ||
    err?.message?.includes('ECONNREFUSED') ||
    err?.message?.includes('ENOTFOUND') ||
    err?.message?.includes('EAI_AGAIN');

  if (isNetworkErr) {
    this.logger.warn(
      `🌐 Ошибка сети/proxy (попытка ${attempt}/${MAX_RETRIES}): ${err.message}`
    );
  } else {
    this.logger.warn(
      `⚠️ Ошибка mexc (попытка ${attempt}/${MAX_RETRIES}): ${err.message}`
    );
  }
}


    

    // Подождать перед следующей попыткой
    if (attempt < MAX_RETRIES) {
      await delay(RETRY_DELAY);
    }
  }

  // Все попытки не дали ответа → временная ошибка
  this.logger.error(`❌ validateWebkey: все ${MAX_RETRIES} попыток закончились ошибкой`, lastError);

  return 'error'; // ВАЖНО: НЕ отключаем юзера!
}


// Добавьте метод для очистки кеша при обновлении webkey
invalidateWebkeyCache(userId: number) {
  this.webkeyValidationCache.delete(userId);
  this.logger.log(`Кеш web_key очищен для пользователя ${userId}`);
}



private async openPositionForUser(user: any, payload: any) {
  // Проверяем существующие позиции
  if (!user.fill_margin) {
    try {
      const positions = await this.mexcService.getOpenPositions(user.webkey, user.proxy);
      
      if (positions?.data && Array.isArray(positions.data)) {
        const searchSymbol = (payload.symbol + '_USDT').toUpperCase();
        const existingPosition = positions.data.find(
          item => item.symbol?.trim().toUpperCase() === searchSymbol
        );

        if (existingPosition) {
          this.logger.log(`⏭️ Пропускаем открытие ${payload.symbol} для ${user.tg_id}`);
          if (user.tg_id && user.tg_id !== 'undefined') {
            await this.sendMessage(
              `⚠️ Позиция по ${payload.symbol}_USDT не открыта: позиция уже существует и fill_margin выключен`,
              user.tg_id
            );
          }
          return;
        }
      }
    } catch (error) {
      this.logger.error(`❌ Ошибка при проверке существующих позиций для ${user.tg_id}:`, error.message);
      // При ошибке продолжаем попытку открытия
    }
  }

  let orderType = 5;
  let entryPrice = null;

  // Получаем whitelist данные для логирования
  const whitelisted = await this.prisma.whitelist.findFirst({
    where: {
      userId: user.id,
      OR: [
        { symbol: payload.symbol.toUpperCase() },
      ]
    }
  });

  // Логируем информацию о типе символа
  const isWhitelisted = !!whitelisted;
  this.logger.log(`🎯 Открытие позиции для ${user.tg_id}: символ ${payload.symbol}, whitelisted=${isWhitelisted}`);

  // Используем max_diff если настроен
  if (user.max_diff && user.max_diff > 0) {
    const mexcPrice = payload.futurePrice;

    if (payload.direction === 'LONG') {
      entryPrice = mexcPrice * (1 + user.max_diff / 100);
    } else {
      entryPrice = mexcPrice * (1 - user.max_diff / 100);
    }

    try {
      const detail = await this.mexcService.getDetail(user.webkey, user.proxy, payload.symbol + '_USDT');
      
      if (!detail || !detail.data || !detail.data[0]) {
        this.logger.error(`❌ Не удалось получить детали для ${payload.symbol}_USDT`);
        if (user.tg_id && user.tg_id !== 'undefined') {
          await this.sendMessage(
            `❌ Позиция по ${payload.symbol}_USDT не открыта: не удалось получить детали инструмента`,
            user.tg_id
          );
        }
        return;
      }
      
      entryPrice = this.fixPrice(entryPrice, detail.data[0].ps);
      this.logger.log(`⚙️ Используется max_diff=${user.max_diff}%, entryPrice=${entryPrice}`);
    } catch (error) {
      this.logger.error(`❌ Ошибка получения деталей для ${payload.symbol}:`, error.message);
      if (user.tg_id && user.tg_id !== 'undefined') {
        await this.sendMessage(
          `❌ Позиция по ${payload.symbol}_USDT не открыта: ошибка получения деталей - ${error.message}`,
          user.tg_id
        );
      }
      return;
    }
  }

  // Расчет объема с обработкой ошибок
  let volume;
  try {
    volume = await this.calculatePositionSize(user, payload);
    if (volume <= 0) {
      this.logger.error(`❌ Рассчитанный объем равен 0 или отрицательный для ${payload.symbol}`);
      if (user.tg_id && user.tg_id !== 'undefined') {
        await this.sendMessage(
          `❌ Позиция по ${payload.symbol}_USDT не открыта: рассчитанный объем равен 0 или отрицательный`,
          user.tg_id
        );
      }
      return;
    }
  } catch (error) {
    this.logger.error(`❌ Ошибка расчета объема для ${payload.symbol}:`, error.message);
    if (user.tg_id && user.tg_id !== 'undefined') {
      await this.sendMessage(
        `❌ Позиция по ${payload.symbol}_USDT не открыта: ошибка расчета объема - ${error.message}`,
        user.tg_id
      );
    }
    return;
  }

  // Определяем тип ордера
  orderType = user.type_open_position === 1 ? 1 : 3;

  const orderData = {
    symbol: payload.symbol + '_USDT',
    side: payload.direction === 'LONG' ? 1 : 3,
    openType: 1,
    type: entryPrice ? orderType : 5, 
    price: entryPrice,
    vol: volume,
    leverage: user.leverage,
  };

  this.logger.log(`🎯 Открытие позиции для ${user.tg_id}:`, {
    ...orderData,
    whitelisted: isWhitelisted,
    whitelist_size: whitelisted?.size_in_pos
  });

  // Отправляем сообщение о спреде, по которому открывается позиция
  if (user.tg_id && user.tg_id !== 'undefined') {
    const spreadMessage = this.formatSpreadMessage(payload);
    await this.sendMessage(spreadMessage, user.tg_id);
  }

  try {
    const result = await this.mexcService.openPosition(
      orderData,
      user.webkey,
      user.proxy,
    );

    this.logger.log(`✅ Позиция открыта для ${user.tg_id}:`, result);
    
    // Добавляем позицию в трекер
    this.positionTracker.addPosition(
      user.id, 
      user.tg_id, 
      payload.symbol, 
      payload.contract, 
      payload.network
    );

    if (!user.tg_id || user.tg_id === 'undefined') {
      this.logger.warn(`❌ Неверный chat_id для пользователя: ${user.tg_id}`);
      return;
    }
    
    // Проверяем успешность открытия позиции
    const isSuccess = result && (result.success !== false);
    const statusMessage = isSuccess 
      ? `✅ Позиция открыта успешно`
      : `⚠️ Позиция открыта с предупреждением`;
    
    const whitelistInfo = isWhitelisted ? ` (Whitelist)` : '';
    const message = `${statusMessage}${whitelistInfo}\n\n` +
                   `• Символ: ${payload.symbol}_USDT\n` +
                   `• Направление: ${payload.direction}\n` +
                   `• Объем: ${orderData.vol}\n` +
                   `• Плечо: ${user.leverage}x\n` +
                   `• Fill Margin: ${user.fill_margin ? 'ВКЛ' : 'ВЫКЛ'}\n` +
                   (entryPrice ? `• Цена входа: ${entryPrice}\n` : '') +
                   `• Тип: ${isWhitelisted ? 'Whitelist' : 'Обычный'}\n` +
                   `• Результат: ${JSON.stringify(result)}`;
    
    await this.sendMessage(message, user.tg_id);

    // Устанавливаем TP/SL если настроены
    if (user.take_profit || user.stop_loss) {
      await this.setTakeProfitStopLoss(user, payload, result);
    }

  } catch (error) {
    this.logger.error(`❌ Ошибка открытия позиции для ${user.tg_id}:`, error.message);
    
    if (user.tg_id && user.tg_id !== 'undefined') {
      const errorMessage = `❌ Позиция не открыта: ${payload.symbol}_USDT\n\n` +
                          `Причина: ${error.message}`;
      await this.sendMessage(errorMessage, user.tg_id);
    }
  }
}

private async setTakeProfitStopLoss(user: any, payload: SpreadEventPayload, positionResult: any) {
  try {
    const webKey = user.webkey;
    const proxyConfig = user.proxy;
    const symbol = payload.symbol + '_USDT';
    const leverage = user.leverage;


    const detail = await this.mexcService.getDetail(webKey, proxyConfig, symbol);
    
    // Получаем актуальные позиции с повторными попытками
    let position;
    let attempts = 0;
    const maxAttempts = 5;
    
    while (attempts < maxAttempts && !position) {
      const tpPositions = await this.mexcService.getOpenPositions(webKey, proxyConfig, symbol);
      console.log("tpPositions333", tpPositions);
      
      if (tpPositions?.data && Array.isArray(tpPositions.data)) {
        position = tpPositions.data.find(
          item => item.symbol.trim().toUpperCase() === symbol.trim().toUpperCase() && item.state === 1
        );
      }
      
      if (!position) {
        attempts++;
        this.logger.log(`⏳ Позиция не найдена, попытка ${attempts}/${maxAttempts}`);
      }
    }

    if (!position) {
      this.logger.error('❌ Не удалось найти открытую позицию для установки TP/SL');
      await this.sendMessage(
        `❌ Не удалось установить TP/SL для ${symbol} - позиция не найдена или уже закрыта`,
        user.tg_id
      );
      return;
    }

    const avgPrice = position.openAvgPrice;
    this.logger.log(`✅ Найдена позиция, средняя цена: ${avgPrice}`);

    // Устанавливаем Take Profit если настроен
    if (user.take_profit) {

      await this.setTakeProfit(user, payload, avgPrice, leverage, detail, symbol, webKey, proxyConfig);
    }
  
    // Устанавливаем Stop Loss если настроен
    if (user.stop_loss) {
      await this.setStopLoss(user, payload, avgPrice, leverage, detail, symbol, webKey, proxyConfig);
    }
  
  } catch (error) {
    this.logger.error(`❌ Ошибка установки TP/SL для ${user.tg_id}:`, error.message);
    
    // Отправляем сообщение об ошибке
    if (user.tg_id) {
      const errorMessage = `❌ Ошибка установки TP/SL для ${payload.symbol}_USDT:\n${error.message}`;
      await this.sendMessage(errorMessage, user.tg_id);
    }
  }
}
  
private async setTakeProfit(user: any, payload: SpreadEventPayload, avgPrice: number, leverage: number, detail: any, symbol: string, webKey: string, proxyConfig: string) {
  try {
    // Получаем объем позиции для закрытия
    const positions = await this.mexcService.getOpenPositions(webKey, proxyConfig, symbol);
    const position = positions?.data?.find(
      item => item.symbol.trim().toUpperCase() === symbol.trim().toUpperCase()
    );
    console.log("POS123", position)
    
    if (!position) {
      this.logger.error('Позиция не найдена для установки TP');
      return;
    }

    const closeVol = position.holdVol;

    let tpPrice;

    // ПРИОРИТЕТ: если установлен max_diff, используем его для TP
    if (user.take_profit && user.take_profit > 0) {
      const dexPrice = payload.spotPrice;

      if (payload.direction === 'LONG') {
        tpPrice = dexPrice - ((dexPrice- avgPrice) * (user.take_profit / 100)) 

      } else {
        tpPrice = dexPrice + ((avgPrice - dexPrice ) * (user.take_profit / 100)) 
      }

      this.logger.log(`⚙️ Используется max_diff для TP: ${user.max_diff}%, dexPrice=${dexPrice}, tpPrice=${tpPrice}`);
    } else {
      this.logger.log(`⚠️ Не установлены max_diff или take_profit, TP не выставляется`);
      return;
    }

    // Фиксируем цену
    tpPrice = this.fixPrice(tpPrice, detail.data[0].ps);

    // Определяем сторону закрытия
    let closeSide;
    if (payload.direction === 'LONG') {
      closeSide = 4; // Close Long (SELL)
    } else {
      closeSide = 2; // Close Short (BUY)
    }

    const tpObj = {
      symbol: symbol,
      positionId:position.positionId,
      side: closeSide,
      type: 1, // limit order
      price: tpPrice,
      vol: closeVol,
      openType: 1,
      leverage: leverage,
    };

    this.logger.log(`🎯 Установка Take Profit для ${user.tg_id}:`, tpObj);

    const tpRes = await this.mexcService.openPosition(tpObj, webKey, proxyConfig);
    if(tpRes.success === 'false')
    {
          const message = `🎯 Ошибка при установлении тейк профита:\n` +
                   `• Результат: ${JSON.stringify(tpRes) + JSON.stringify(tpObj)}`;

    await this.sendMessage(message, user.tg_id);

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
        const slPriceChange = payload.direction ==='SHORT'?
        avgPrice + (avgPrice * (user.stop_loss / 100)) / leverage:
        avgPrice - (avgPrice * (user.stop_loss / 100)) / leverage;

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
    if(slRes.success === 'false')
    {
                  const message = `🎯 Ошибка при установлении стоп лосса:\n` +
                   `• Результат: ${JSON.stringify(slRes) + JSON.stringify(slObj)}`;
    
    await this.sendMessage(message, user.tg_id);

    }

        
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
    console.log(`🔍 Попытка закрытия позиции для: ${payload.symbol}`);
    
    try {
      const positions = await this.mexcService.getOpenPositions(
        user.webkey,
        user.proxy
      );

      if (!positions?.data?.length) {
        this.logger.log(`⚠️ Нет открытых позиций для пользователя ${user.tg_id}`);
        // ← УДАЛЯЕМ ИЗ ТРЕКЕРА ЕСЛИ ПОЗИЦИЙ НЕТ
        this.positionTracker.removePosition(user.id, payload.symbol);
        return;
      }

      // Более гибкий поиск позиции
      const position = positions.data.find(pos => {
        const posSymbol = pos.symbol?.toUpperCase().replace('_USDT', '');
        const payloadSymbol = payload.symbol?.toUpperCase();
        return posSymbol === payloadSymbol;
      });

      if (!position) {
        this.logger.log(`⚠️ Позиция для ${payload.symbol} не найдена. Доступные позиции:`, 
          positions.data.map(p => p.symbol));
        // ← УДАЛЯЕМ ИЗ ТРЕКЕРА ЕСЛИ ПОЗИЦИЯ НЕ НАЙДЕНА
        this.positionTracker.removePosition(user.id, payload.symbol);
        return;
      }

      if (position.state !== 1) {
        this.logger.log(`⚠️ Позиция ${payload.symbol} уже закрыта (state: ${position.state})`);
        // ← УДАЛЯЕМ ИЗ ТРЕКЕРА ЕСЛИ ПОЗИЦИЯ УЖЕ ЗАКРЫТА
        this.positionTracker.removePosition(user.id, payload.symbol);
        return;
      }

      console.log('pos', position);
      
      const closeVol = position.holdVol || position.vol;
      if (!closeVol || closeVol <= 0) {
        this.logger.error(`❌ Неверный объем для закрытия: ${closeVol}`);
        return;
      }

      let closeSide;
      if (position.positionType === 1) {
        closeSide = 4;
      } else if (position.positionType === 2) {
        closeSide = 2;
      } else {
        this.logger.error(`❌ Неизвестный тип позиции: ${position.positionType}`);
        return;
      }

      let closeType = 1; 
      let closePrice = null;

      if (user.max_diff && user.max_diff > 0) {
        const futuresPrice = payload.futurePrice;

        if (position.positionType === 1) { 
          closePrice = futuresPrice * (1 - user.max_diff / 100);
        } else { 
          closePrice = futuresPrice * (1 + user.max_diff / 100);
        }

        const detail = await this.mexcService.getDetail(
          user.webkey, 
          user.proxy, 
          payload.mexcTicker || payload.symbol + '_USDT'
        );
        
        if (detail?.data?.[0]?.ps) {
          closePrice = this.fixPrice(closePrice, detail.data[0].ps);
        }

        this.logger.log(`⚙️ Используется max_diff=${user.max_diff}% для закрытия, closePrice=${closePrice}`);
      }

      const closeOrder = {
        symbol: payload.mexcTicker || payload.symbol + '_USDT',
        positionId: position.positionId,
        side: closeSide,
        openType: 1,
        type: closeType,
        price: closePrice,
        vol: closeVol,
        leverage: user.leverage,
      };

      console.log("🎯 Ордер на закрытие:", closeOrder);

      try {
        const result = await this.mexcService.openPosition(
          closeOrder,
          user.webkey,
          user.proxy,
        );

        this.logger.log(`✅ Позиция закрыта для ${user.tg_id}:`, result);
        
        // ← УДАЛЯЕМ ПОЗИЦИЮ ИЗ ТРЕКЕРА ПОСЛЕ УСПЕШНОГО ЗАКРЫТИЯ
        this.positionTracker.removePosition(user.id, payload.symbol);
        
        if (!user.tg_id || user.tg_id === 'undefined') {
          this.logger.warn(`❌ Неверный chat_id для пользователя: ${user.tg_id}`);
          return;
        }
        
        const orderTypeText = closeType === 1 ? 'Лимитный' : 'Рыночный';
        const priceInfo = closePrice ? `• Цена: ${closePrice}\n` : '';
        const positionTypeText = position.positionType === 1 ? 'LONG' : 'SHORT';
        
        const message = `🔻 Закрыта позиция (${orderTypeText}):\n` +
                       `• Символ: ${payload.symbol}_USDT\n` +
                       `• Тип: ${positionTypeText}\n` +
                       `• Объем: ${closeVol}\n` +
                       priceInfo +
                       `• Плечо: ${user.leverage}x\n` +
                       `• Результат: ${JSON.stringify(result)}`;
        
        await this.sendMessage(message, user.tg_id);

      } catch (error) {
        this.logger.error(`❌ Ошибка закрытия позиции для ${user.tg_id}:`, error.message);
        
        if (user.tg_id) {
          const errorMessage = `❌ Ошибка закрытия позиции ${payload.symbol}_USDT:\n${error.message}`;
          await this.sendMessage(errorMessage, user.tg_id);
        }
      }
    } catch (error) {
      this.logger.error(`❌ Общая ошибка при закрытии позиции для ${user.tg_id}:`, error.message);
    }
  }

  private async calculatePositionSize(user: any, payload: any): Promise<number> {
    try {
      const detail = await this.mexcService.getDetail(
        user.webkey, 
        user.proxy, 
        payload.symbol + '_USDT'
      );
      
      const price = await this.mexcService.getPrice(
        user.webkey, 
        user.proxy, 
        payload.symbol + '_USDT'
      );

      let leverage = user.leverage;
      if (leverage > detail.data[0].maxL) leverage = detail.data[0].maxL;
      if (leverage < detail.data[0].minL) leverage = detail.data[0].minL;

      // ИСПРАВЛЕННАЯ ЛОГИКА: используем whitelist размер только если он явно задан
      const positionSize = (payload.whitelisted_size !== undefined && payload.whitelisted_size > 0) 
        ? payload.whitelisted_size 
        : user.value_in_position;

      const volFixRaw = (positionSize * leverage) / (price.data.indexPrice * detail.data[0].cs);
      const rate_fix = detail.data[0].maxV < volFixRaw ? detail.data[0].maxV : volFixRaw;
      const openVol = Math.round(positionSize !== 0 ? rate_fix : 0);

      this.logger.log(`📊 Расчет объема: whitelist_size=${payload.whitelisted_size}, user_size=${user.value_in_position}, used=${positionSize}, leverage=${leverage}, vol=${openVol}`);
      
      return openVol;
    } catch (error) {
      this.logger.error(`❌ Ошибка расчета объема позиции:`, error.message);
      throw error;
    }
  }
}