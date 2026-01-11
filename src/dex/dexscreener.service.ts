import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import axios from 'axios';
import { networkMapping } from '../market-data/constants';
import { Spread } from '../market-data/types';
import { TelegramService } from '../telegram/telegram.service';
import { MexcService } from '../exchanges/mexc.service';
import { RealtimeService } from '../realtime/realtime.service';
import { EventEmitterService } from '../event-emitter/event-emmiter.service';
import { HttpsProxyAgent } from 'https-proxy-agent';
import pLimit from 'p-limit';

const exceptions = ["TRUMP","X","GAS","SHELL","COS","FIS","FLUX","ARPA","PUNDIX","D","CYBER","A2Z","LA","DEGO"];

interface SentSpread {
  symbol: string;
  contract: string;
  spread: number;
  timestamp: number;
  sentMessages: number; // счетчик отправленных сообщений
  messageId?: number;
  lastMessageId?: number;
  closed?: boolean;
  originalText?: string;
  messages?: Array<{ id: number; text: string, ts: number }>;
}

@Injectable()
export class DexScreenerService implements OnModuleInit {
  private readonly logger = new Logger(DexScreenerService.name);
  private readonly dexscreenerUrl = 'https://api.dexscreener.com/tokens/v1/';
  private isProcessing = false;
  private intervalId: NodeJS.Timeout;
  
  // Хранилище уже отправленных спредов
  private sentSpreads: Map<string, SentSpread> = new Map();
  private readonly SPREAD_CHANGE_THRESHOLD = 3; // 5% изменение для повторной отправки
  private readonly MAX_MESSAGES_PER_TOKEN = 9; // максимум сообщений на один токен
  private readonly CLEANUP_INTERVAL = 60 * 60 * 1000; // очистка каждые 60 минут
  private readonly END_SPREAD_THRESHOLD = 1.5; // значение, при котором спред сравнялся

    private proxyIndex = 0;
  private readonly DexProxies = [
    'http://user74328:xrh7ce@213.134.20.68:5713',
    'http://user74328:xrh7ce@194.61.234.140:3976',
    'http://user74328:xrh7ce@176.103.82.192:5075',
    'http://user74328:xrh7ce@194.26.193.25:3169',
    'http://user74328:xrh7ce@46.174.199.135:1377',
    'http://user74328:xrh7ce@89.36.140.30:7268',
    'http://user74328:xrh7ce@45.39.104.225:2380'
  ];

  private getNextProxy(): string | null {
    if (!this.DexProxies.length) return null;

    const proxy = this.DexProxies[this.proxyIndex];
    this.proxyIndex = (this.proxyIndex + 1) % this.DexProxies.length;

    return proxy;
  }

  constructor(
    private readonly telegramService: TelegramService,
    private readonly mexcService: MexcService,
    private readonly eventEmitter: EventEmitterService, // Добавляем EventEmitter
  ) {}

  onModuleInit() {
    this.startIntervalProcessing();
    this.startCleanupInterval();
  }

  onModuleDestroy() {
    this.stopIntervalProcessing();
  }

  private async startIntervalProcessing() {
    while (true) {
      const start = Date.now();
      await this.processSpreadCheck();
      const elapsed = Date.now() - start;
      await new Promise(res => setTimeout(res, Math.max(4000 - elapsed, 0)));
    }
  }

  private startCleanupInterval() {
    // Очистка старых записей каждые 60 минут
    setInterval(() => {
      this.cleanupOldSpreads();
    }, this.CLEANUP_INTERVAL);
  }

  private cleanupOldSpreads() {
    const now = Date.now();
    const oneHourAgo = now - (60 * 60 * 1000);
    
    let cleanedCount = 0;
    for (const [key, spread] of this.sentSpreads.entries()) {
      if (spread.timestamp < oneHourAgo) {
        this.sentSpreads.delete(key);
        cleanedCount++;
      }
    }
    
    if (cleanedCount > 0) {
      this.logger.log(`Очищено ${cleanedCount} старых записей о спредах`);
    }
  }
  private publishSpreadWS(spread: Spread) {
    console.log('SPREAD1234', spread);
    this.eventEmitter.emitSpreadEvent({
      id: `${spread.contract}_${spread.network}_${Date.now()}`,
      ts: Date.now(),
      event: 'SPREAD_ALERT',
      symbol: spread.symbol,
      contract: spread.contract,
      network: spread.network,
      spread: spread.spread,
      direction: spread.spread < 0 ? 'LONG' : 'SHORT',
      futurePrice: Number(spread.futurePrice),
      spotPrice: Number(spread.spotPrice),
      volume: (spread as any).volume,
      liquidity: Number(spread.liquidity),
      marketCap: spread.marketCap ? Number(spread.marketCap) : undefined,
      dexId: spread.dexId,
      mexcTicker: `${spread.symbol}_USDT`
    });
  }

  private stopIntervalProcessing() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.logger.log('Интервальный мониторинг остановлен');
    }
  }

  private async processSpreadCheck() {
    if (this.isProcessing) {
      this.logger.log('Пропускаем выполнение - предыдущий процесс еще активен');
      return;
    }

    this.isProcessing = true;

    try {
      this.logger.log('Запуск проверки спреда...');
      
      const mexcData = await this.mexcService.getConfigFilteredByFutures();
      const sortedTokens = this.mexcService.groupByNetworks(mexcData);
      
      await this.getAllDexData(sortedTokens);
      
      this.logger.log('Проверка спреда завершена');
    } catch (error) {
      this.logger.error(`Ошибка при проверке спреда: ${error.message}`);
    } finally {
      this.isProcessing = false;
    }
  }


private shouldSendSpread(spread: Spread): boolean {
  const key = `${spread.contract}_${spread.network}`;
  const prev = this.sentSpreads.get(key);
  const now = Date.now();

  // если была закрыта — начинаем новый трек
  if (prev?.closed) this.sentSpreads.delete(key);

  // Новый спред — шлём
  if (!prev || prev.closed) {
    this.sentSpreads.set(key, {
      symbol: spread.symbol,
      contract: spread.contract,
      spread: spread.spread,
      timestamp: now,
      sentMessages: 1,
      closed: false,
      messages: [],
    });
    return true;
  }

  const prevVal = prev.spread;
  const currVal = spread.spread;
  const prevAbs = Math.abs(prevVal);
  const currAbs = Math.abs(currVal);

  // 1) Если схлопнулся — не шлём алерт (replyOnSpreadEnd это обработает)
  if (currAbs <= this.END_SPREAD_THRESHOLD) {
    this.logger.debug(`↔ ${spread.symbol}: схлопывание ${currAbs.toFixed(2)}% ≤ ${this.END_SPREAD_THRESHOLD}% — не шлём`);
    return false;
  }

  // 2) Если знак поменялся:
  if (Math.sign(prevVal) !== Math.sign(currVal)) {
    // маленькая величина — тоже считаем как схлопывание
    if (currAbs <= this.END_SPREAD_THRESHOLD) {
      this.logger.debug(`↔ ${spread.symbol}: смена знака, но величина мала — не шлём`);
      return false;
    }
    // Значимая смена направления: разрешаем отправку (при лимите сообщений)
    if (prev.sentMessages < this.MAX_MESSAGES_PER_TOKEN) {
      this.sentSpreads.set(key, {
        ...prev,
        spread: currVal,
        timestamp: now,
        sentMessages: prev.sentMessages + 1,
      });
      return true;
    }
    this.logger.debug(`Пропускаем ${spread.symbol}: лимит сообщений (${this.MAX_MESSAGES_PER_TOKEN})`);
    return false;
  }

  // 3) Тот же знак: шлём ТОЛЬКО если модуль ВЫРОС на порог
  const deltaAbs = currAbs - prevAbs;            // рост по модулю
  const underLimit = prev.sentMessages < this.MAX_MESSAGES_PER_TOKEN;

  if (deltaAbs >= this.SPREAD_CHANGE_THRESHOLD && underLimit) {
    this.sentSpreads.set(key, {
      ...prev,
      spread: currVal,
      timestamp: now,
      sentMessages: prev.sentMessages + 1,
    });
    return true;
  }

  // Если стало МЕНЬШЕ по модулю — молчим
  if (deltaAbs < 0) {
    this.logger.debug(`↓ ${spread.symbol}: ${prevAbs.toFixed(2)}% → ${currAbs.toFixed(2)}% (уменьшение) — не шлём`);
  } else {
    this.logger.debug(`≈ ${spread.symbol}: рост по модулю ${deltaAbs.toFixed(2)}п.п. < ${this.SPREAD_CHANGE_THRESHOLD} — не шлём`);
  }
  return false;
}


  private async replyOnSpreadEnd(
    data: Record<string, any[]>,
  ): Promise<void> {
    // Индекс текущих токенов по ключу `${contract}_${network}`
    const currentByKey = new Map<string, any>();
    for (const [network, tokens] of Object.entries(data)) {
      for (const t of tokens) {
        const key = `${t.contract}_${network.toUpperCase()}`;
        currentByKey.set(key, t);
      }
    }
  
    let replies = 0;
  
    for (const [key, sent] of this.sentSpreads.entries()) {
      if (sent.closed) continue;

      const current = currentByKey.get(key);
      if (!current) continue;

      const absSpread = Math.abs(current.spread);

      if (absSpread <= this.END_SPREAD_THRESHOLD) {
        const symbol = current.symbol ?? sent.symbol;

        let didReply = false;
        const replyTargetId = sent.lastMessageId ?? sent.messageId;
        if (replyTargetId) {
          const slug = networkMapping.get(String(current.network).toLowerCase()) ?? String(current.network).toLowerCase();
          const mexcUrl = `https://futures.mexc.com/exchange/${symbol}_USDT`;
          const dexUrl  = `https://dexscreener.com/${slug}/${current.contract}`;

          const msg =
`⚖️ <code>${symbol}</code> prices have leveled off to ${absSpread.toFixed(2)}%\n\n` +
`<b> <a href="${mexcUrl}">MEXC</a>:</b> $${Number(current.futurePriceNum).toFixed(4)} | ` +
`<b><a href="${dexUrl}">Dexscreener</a>:</b> $${Number(current.spotPrice).toFixed(4)}\n\n` +
`<b>Links:</b> <a href="https://t.me/automaker_main">Channel</a> | <a href="https://t.me/dca_track">DCA Tracker</a>`;

          const replyId = await this.telegramService.sendReply(msg, replyTargetId);
          if (replyId !== null) {
            const link = this.telegramService.getMessageLink(replyId);

            const msgs = sent.messages ?? [];
            for (const m of msgs) {
              const ageSec = Math.max(1, Math.floor((Date.now() - m.ts) / 1000));
              const age =
                ageSec < 60 ? `${ageSec}s` :
                ageSec < 3600 ? `${Math.floor(ageSec/60)}m ${ageSec % 60}s` :
                `${Math.floor(ageSec / 3600)}h ${Math.floor((ageSec % 3600) / 60)}m`;

              const addition = `<blockquote>✅ <a href="${link}">Arbitrage</a> with ${symbol} ended ${age}</blockquote>\n\n`;
              const newText = m.text.includes(link) ? m.text : (addition + m.text);
              await this.telegramService.editMessageText(m.id, newText);
              m.text = newText;
            }

            this.sentSpreads.set(key, {
              ...sent,
              closed: true,
              timestamp: Date.now(),
              messages: msgs,
            });

            didReply = true;
            console.log('CURRENT123', current);
          }
        }

        // Даже если нет messageId/реплая — всё равно закрываем и эмитим событие
        if (!didReply) {
          this.sentSpreads.set(key, {
            ...sent,
            closed: true,
            timestamp: Date.now(),
          });
        }
        console.log('Отправляем событие закрытия спреда',symbol)
        this.eventEmitter.emitSpreadEvent({
          id: `${current.contract}_${current.network}_${Date.now()}`,
          event: 'SPREAD_CLOSED',
          symbol: symbol,
          contract: current.contract,
          network: String(current.network).toLowerCase(),
          spread: absSpread,
          direction: current.spread < 0 ? 'LONG' : 'SHORT',
          futurePrice: Number(current.futurePriceNum),
          spotPrice: Number(current.spotPrice),
          volume: (current as any).volume,
          liquidity: Number(current.liquidity),
          marketCap: Number(current.marketCap),
          dexId: current.dexId,
          mexcTicker: `${symbol}_USDT`,
          ts: Date.now(),
        });

        if (didReply) replies++;
      }
    }
  
    if (replies > 0) {
      this.logger.log(`Отправлено ${replies} ответных сообщений о схлопывании спреда`);
    }
  }

  // Обновите метод analyzeAndNotifySpreads
  private async analyzeAndNotifySpreads(
    data: Record<string, any[]>,
  ): Promise<void> {
    const significantSpreads: Spread[] = [];
    const SPREAD_THRESHOLD = 4;

    this.logger.log(`Analyzing spreads with threshold >= ${SPREAD_THRESHOLD}%`);


    // Собираем все значимые спреды
    for (const [network, tokens] of Object.entries(data)) {
      for (const token of tokens) {
        if (Math.abs(token.spread) >= SPREAD_THRESHOLD) {
          significantSpreads.push({
            network: network.toUpperCase(),
            symbol: token.symbol,
            futurePrice: token.futurePriceNum,
            spotPrice: token.spotPrice,
            spread: token.spread,
            dexId: token.dexId,
            contract: token.contract,
            volume: token.volume,
            liquidity: token.liquidity,
            marketCap: token.marketCap,
          });
        }
      }
    }

    this.logger.log(`Significant spreads found: ${significantSpreads.length}`);

    if (significantSpreads.length > 0) {
      significantSpreads.sort(
        (a, b) => Math.abs(b.spread) - Math.abs(a.spread),
      );

      // Фильтруем спреды которые нужно отправить
      const spreadsToSend = significantSpreads.filter(spread => 
        this.shouldSendSpread(spread)
      );

      this.logger.log(`To send (new/changed): ${spreadsToSend.length}`);

      if (spreadsToSend.length > 0) {
        // Отправляем по одному, сохраняем message_id
        this.logger.log(`Sending ${spreadsToSend.length} messages to Telegram...`);
        for (const spread of spreadsToSend) {
          const message = this.formatSpreadMessage(spread);
        
          const key = `${spread.contract}_${spread.network}`;
          const prev = this.sentSpreads.get(key);
          this.publishSpreadWS(spread);
          // если уже есть предыдущее сообщение, реплаим на него
          const replyTargetId = prev?.lastMessageId ?? prev?.messageId;
          let replyId: number | null;
          if (replyTargetId) {
            replyId = await this.telegramService.sendReply(message, replyTargetId);
          } else {
            replyId = await this.telegramService.sendMessageGetId(message);
          }
        
          const now = Date.now();

          // копим все отправленные сообщения по монете
          const msgs = prev?.messages ?? [];
          if (replyId) msgs.push({ id: replyId, text: message, ts: now});

          this.sentSpreads.set(key, {
            ...prev,
            symbol: spread.symbol,
            contract: spread.contract,
            spread: spread.spread,
            timestamp: now,
            sentMessages: prev?.sentMessages ?? 1,
            messageId: prev?.messageId ?? (replyId ?? undefined), // корневой, если ещё не был
            lastMessageId: replyId ?? prev?.lastMessageId,        // всегда последнее
            closed: false,
            originalText: prev?.originalText ?? message,
            messages: msgs,
          });
        
          this.logger.debug(`Sent ${prev ? 'reply' : 'root'} for ${spread.symbol}: msgId=${replyId}, replyTo=${replyTargetId ?? 'none'}`);
        }        

        this.logger.log(
          `Отправлено ${spreadsToSend.length} уведомлений (из ${significantSpreads.length} найденных) с spread >${SPREAD_THRESHOLD}%`,
        );
        
        // Логируем статистику
        this.logSentSpreadsStats();
      } else {
        this.logger.log(`Найдено ${significantSpreads.length} спредов, но нет новых для отправки`);
      }
    } else {
      this.logger.log(`Не найдено токенов с spread >${SPREAD_THRESHOLD}%`);
    }
    
        // Проверяем схлопывание спредов и отправляем реплай
    this.logger.debug(`Checking spread leveling with threshold <= ${this.END_SPREAD_THRESHOLD}%`);
    await this.replyOnSpreadEnd(data);
}

  // Метод для логирования статистики
  private logSentSpreadsStats() {
    const now = Date.now();
    const oneHourAgo = now - (60 * 60 * 1000);
    
    const recentSpreads = Array.from(this.sentSpreads.values()).filter(
      spread => spread.timestamp > oneHourAgo
    );
    
    this.logger.log(`Активных отслеживаемых спредов: ${recentSpreads.length}`);
  }

  // Добавьте метод для ручной очистки (опционально)
  clearSentSpreads() {
    const previousSize = this.sentSpreads.size;
    this.sentSpreads.clear();
    this.logger.log(`Очищено ${previousSize} записей об отправленных спредах`);
  }

  // Добавьте метод для получения статистики (опционально)
  getSentSpreadsStats() {
    return {
      totalTracked: this.sentSpreads.size,
      spreads: Array.from(this.sentSpreads.values()).map(spread => ({
        symbol: spread.symbol,
        contract: spread.contract,
        lastSpread: spread.spread,
        sentMessages: spread.sentMessages,
        lastSent: new Date(spread.timestamp).toISOString()
      }))
    };
  }

  // Остальные методы остаются без изменений
  private calculateSpread(futurePrice: string, dexPrice: string): number {
    const future = parseFloat(futurePrice);
    const dex = parseFloat(dexPrice);

    if (!future || future === 0 || !dex || dex === 0) return 0;

    return ((future - dex) / dex) * 100;
  }

  private formatSpreadMessage(spread: Spread): string {
    const absoluteSpread = Math.abs(spread.spread);
    const direction = spread.spread < 0 ? 'Long' : 'Short';
    const emoji = absoluteSpread > 10 ? ' 🔥' : '';
    const circle = direction === 'Long' 
      ? absoluteSpread > 30 ? '🟢🟢🟢 ' : absoluteSpread > 20 ? '🟢🟢 ' : absoluteSpread > 10 ? '🟢 ' : ''
      : absoluteSpread > 30 ? '🔴🔴🔴 ' : absoluteSpread > 20 ? '🔴🔴 ' : absoluteSpread > 10 ? '🔴 ' : '';

    const slug = networkMapping.get(spread.network.toLowerCase()) ?? spread.network.toLowerCase();

    const mexcUrl = `https://futures.mexc.com/exchange/${spread.symbol}_USDT`;
    const dexUrl = `https://dexscreener.com/${slug}/${spread.contract}`;

    const vol = (spread as any).volume ?? {};
    const v24 = Number(vol.h24 ?? 0);
    const v6  = Number(vol.h6  ?? 0);
    const v1  = Number(vol.h1  ?? 0);
    const v5m = Number(vol.m5  ?? 0);

    let message = `${circle}<code>${spread.symbol}</code> | ${absoluteSpread.toFixed(2)}% | ${direction}${emoji}\n\n`;
    message += `<b>Price <a href="${mexcUrl}">MEXC</a>:</b> $${spread.futurePrice}\n`;
    message += `<b>Price <a href="${dexUrl}">Dexscreener</a>:</b> $${spread.spotPrice}\n\n`;
    message += `<b>CA:</b> <code>${spread.contract}</code>\n`;
    message += `<b>Chain:</b> <code>${spread.network.toLowerCase()}</code>\n`;

    const volParts: string[] = [];
    if (v5m > 0) volParts.push(`5m - $${v5m.toLocaleString('en-US')}`);
    if (v1  > 0) volParts.push(`1h - $${v1.toLocaleString('en-US')}`);
    if (v6  > 0) volParts.push(`6h - $${v6.toLocaleString('en-US')}`);
    if (v24 > 0) volParts.push(`24h - $${v24.toLocaleString('en-US')}`);

    const lines: string[] = [];
    if (volParts.length) lines.push(`<b>DEX Vol: </b>${volParts.join(' | ')}`);
    lines.push(`<b>DEX Liq: </b>$${Number(spread.liquidity).toLocaleString('en-US')}`);
    lines.push(`<b>DEX MCap: </b>$${Number(spread.marketCap).toLocaleString('en-US')}`);
    
    message += `<blockquote>${lines.join('\n')}</blockquote>\n\n`;

    message += `<b>Links:</b> <a href="https://t.me/automaker_main">Channel</a> | <a href="https://t.me/dca_track">DCA Tracker</a>`

    return message;
  }

  async getTokenDexInfo(
    chainId: string,
    tokenAddresses: string | string[],
  ): Promise<any> {
    try {
      const addresses = Array.isArray(tokenAddresses)
        ? tokenAddresses.join(',')
        : tokenAddresses;

      const url = `${this.dexscreenerUrl}/${chainId}/${addresses}`;

      const proxyUrl = this.getNextProxy();
      const agent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;

      const { data, status } = await axios.get(url, {
        timeout: 5000,
        validateStatus: () => true,
        httpsAgent: agent,
      });

      if (status !== 200) {
        this.logger.warn(
          `[DexScreener] ${chainId} | status=${status} | proxy=${proxyUrl}`
        );
        return [];
      }

      const tokensWithoutExceptions = data.filter(coin => {
        const isExcluded = exceptions.includes(coin.baseToken.symbol);
        if (isExcluded) {
          console.log(`Исключаем токен: ${coin.baseToken.symbol}`);
        }
        return !isExcluded;
      });

      const filteredData = tokensWithoutExceptions.filter((d: any) => {
        const liquidityRatio = (d.liquidity.usd / d.marketCap) * 100;
        return liquidityRatio >= 5 || d.liquidity.usd >= 10_000;
      });

      return filteredData;
    } catch (error) {
      return [];
    }
  }

  async getAllDexData(
    groupedByNetworks: Record<string, any[]>,
  ): Promise<Record<string, any[]>> {

    const result: Record<string, any[]> = {};

    const networkLimit = pLimit(5); // максимум 5 сетей одновременно

    const networkPromises = Object.entries(groupedByNetworks).map(
      ([networkKey, tokens]) =>
        networkLimit(async () => {
          const chainId = networkMapping.get(networkKey);
          if (!chainId || !tokens.length) {
            return { networkKey, data: [] };
          }

          const contracts = tokens.map(t => t.contract).filter(Boolean);
          if (!contracts.length) {
            return { networkKey, data: [] };
          }

          this.logger.log(
            `DexScreener → ${networkKey}: ${contracts.length} contracts`,
          );

          const batches: string[][] = [];
          for (let i = 0; i < contracts.length; i += 30) {
            batches.push(contracts.slice(i, i + 30));
          }

          const batchLimit = pLimit(5);

          const batchResults = await Promise.all(
            batches.map(batch =>
              batchLimit(() => this.getTokenDexInfo(chainId, batch)),
            ),
          );

          const dexData = batchResults.flat();

          const combinedTokens = this.combineTokensWithDexData(
            tokens,
            dexData,
            networkKey,
          );

          this.logger.log(
            `DexScreener ${networkKey}: ${combinedTokens.length} tokens`,
          );

          return { networkKey, data: combinedTokens };
        }),
    );

    const networkResults = await Promise.all(networkPromises);

    for (const r of networkResults) {
      if (r) result[r.networkKey] = r.data;
    }

    await this.analyzeAndNotifySpreads(result);

    return result;
  }

  private combineTokensWithDexData(
    mexcTokens: any[],
    dexData: any[],
    network: string,
  ): any[] {
    const dexMap = new Map(
      dexData.map(t => [t.baseToken.address.toLowerCase(), t])
    );

    return mexcTokens
      .map((mexcToken) => {
        const dexToken = dexMap.get(mexcToken.contract.toLowerCase());
        if (!dexToken) return null;

        const spotPrice = parseFloat(dexToken.priceUsd);
        const futurePrice = parseFloat(mexcToken.futurePrice);

        if (!Number.isFinite(spotPrice) || spotPrice <= 0 ||
            !Number.isFinite(futurePrice)) return null;

        const spread = this.calculateSpread(mexcToken.futurePrice, dexToken.priceUsd);

        return {
          futurePrice: mexcToken.futurePrice,
          ts: mexcToken.ts,
          dexId: dexToken.dexId || null,
          symbol: mexcToken.coin ?? dexToken?.baseToken?.symbol ?? dexToken?.quoteToken?.symbol,
          priceUsd: dexToken.priceUsd,
          spotPrice,
          futurePriceNum: futurePrice,
          spread,
          network,
          contract: mexcToken.contract,
          volume: dexToken?.volume,
          liquidity: dexToken?.liquidity?.usd,
          marketCap: dexToken?.marketCap,
        };
      })
      .filter(Boolean);
  }
}