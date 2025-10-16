import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import axios from 'axios';
import { networkMapping } from '../market-data/constants';
import { Spread } from '../market-data/types';
import { TelegramService } from '../telegram/telegram.service';
import { MexcService } from '../exchanges/mexc.service';

const exceptions = ["TRUMP","X"];

interface SentSpread {
  symbol: string;
  contract: string;
  spread: number;
  timestamp: number;
  sentMessages: number; // счетчик отправленных сообщений
}

@Injectable()
export class DexScreenerService implements OnModuleInit {
  private readonly logger = new Logger(DexScreenerService.name);
  private readonly dexscreenerUrl = 'https://api.dexscreener.com/tokens/v1/';
  private isProcessing = false;
  private intervalId: NodeJS.Timeout;
  
  // Хранилище уже отправленных спредов
  private sentSpreads: Map<string, SentSpread> = new Map();
  private readonly SPREAD_CHANGE_THRESHOLD = 5; // 5% изменение для повторной отправки
  private readonly MAX_MESSAGES_PER_TOKEN = 3; // максимум сообщений на один токен
  private readonly CLEANUP_INTERVAL = 60 * 60 * 1000; // очистка каждые 60 минут

  constructor(
    private readonly telegramService: TelegramService,
    private readonly mexcService: MexcService,
  ) {}

  onModuleInit() {
    this.startIntervalProcessing();
    this.startCleanupInterval();
  }

  onModuleDestroy() {
    this.stopIntervalProcessing();
  }

  private startIntervalProcessing() {
    this.processSpreadCheck();
    
    this.intervalId = setInterval(() => {
      this.processSpreadCheck();
    }, 10000);

    this.logger.log('Запущен интервальный мониторинг спреда (10 секунд)');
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

  // Новый метод для проверки нужно ли отправлять спред
  private shouldSendSpread(spread: Spread): boolean {
    const key = `${spread.contract}_${spread.network}`;
    const previousSpread = this.sentSpreads.get(key);
    const now = Date.now();

    // Если это новый спред - отправляем
    if (!previousSpread) {
      this.sentSpreads.set(key, {
        symbol: spread.symbol,
        contract: spread.contract,
        spread: spread.spread,
        timestamp: now,
        sentMessages: 1
      });
      return true;
    }

    // Проверяем изменение спреда более чем на 5%
    const spreadChange = Math.abs(spread.spread - previousSpread.spread);
    const shouldSendDueToChange = spreadChange >= this.SPREAD_CHANGE_THRESHOLD;

    // Проверяем не превышен ли лимит сообщений
    const underMessageLimit = previousSpread.sentMessages < this.MAX_MESSAGES_PER_TOKEN;

    if (shouldSendDueToChange && underMessageLimit) {
      // Обновляем запись
      this.sentSpreads.set(key, {
        ...previousSpread,
        spread: spread.spread,
        timestamp: now,
        sentMessages: previousSpread.sentMessages + 1
      });
      return true;
    }

    // Логируем почему не отправляем
    if (!shouldSendDueToChange) {
      this.logger.debug(`Пропускаем ${spread.symbol}: изменение спреда ${spreadChange.toFixed(2)}% < ${this.SPREAD_CHANGE_THRESHOLD}%`);
    } else if (!underMessageLimit) {
      this.logger.debug(`Пропускаем ${spread.symbol}: превышен лимит сообщений (${this.MAX_MESSAGES_PER_TOKEN})`);
    }

    return false;
  }

  // Обновите метод analyzeAndNotifySpreads
  private async analyzeAndNotifySpreads(
    data: Record<string, any[]>,
  ): Promise<void> {
    const significantSpreads: Spread[] = [];
    const SPREAD_THRESHOLD = 7;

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
          });
        }
      }
    }

    if (significantSpreads.length > 0) {
      significantSpreads.sort(
        (a, b) => Math.abs(b.spread) - Math.abs(a.spread),
      );

      // Фильтруем спреды которые нужно отправить
      const spreadsToSend = significantSpreads.filter(spread => 
        this.shouldSendSpread(spread)
      );

      if (spreadsToSend.length > 0) {
        const messages = spreadsToSend.map((spread) =>
          this.formatSpreadMessage(spread),
        );

        await this.telegramService.sendMultipleMessages(messages);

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
    const emoji = absoluteSpread > 10 ? ' 👍' : '';

    const slug = networkMapping.get(spread.network.toLowerCase()) ?? spread.network.toLowerCase();

    const mexcUrl = `https://futures.mexc.com/exchange/${spread.symbol}_USDT`;
    const dexUrl = `https://dexscreener.com/${slug}/${spread.contract}`;

    let message = `${spread.symbol} | ${absoluteSpread.toFixed(2)}% | ${direction}${emoji}\n\n`;
    message += `Price <a href="${mexcUrl}">MEXC</a>: ${spread.futurePrice}\n`;
    message += `Price <a href="${dexUrl}">Dexscreener</a>: ${spread.spotPrice}\n\n`;
    message += `CA: ${spread.contract}\n`;
    message += `Chain: ${spread.network.toLowerCase()}`;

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

      const { data, status } = await axios.get(url, {
        timeout: 5000,
        validateStatus: () => true,
      });

      if (status !== 200) {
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
  ): Promise<Record<string, any>> {
    const networkPromises = Object.entries(groupedByNetworks).map(
      async ([networkKey, tokens]) => {
        const chainId = networkMapping.get(networkKey);
        if (!chainId || tokens.length === 0) return { networkKey, data: [] };

        const contracts = tokens.map((t) => t.contract).filter(Boolean);
        
        if (contracts.length === 0) return { networkKey, data: [] };

        this.logger.log(
          `Requesting DexScreener data for ${networkKey} (${contracts.length} contracts)`,
        );

        try {
          const batchPromises = [];
          for (let i = 0; i < contracts.length; i += 30) {
            const sliceContracts = contracts.slice(i, i + 30);

            if (sliceContracts.length > 0) {
              batchPromises.push(this.getTokenDexInfo(chainId, sliceContracts));
            }
          }

          const batchResults = await Promise.all(batchPromises);

          const dexData = batchResults.flat();

          const combinedTokens = this.combineTokensWithDexData(
            tokens,
            dexData,
            networkKey,
          );

          this.logger.log(
            `Found ${combinedTokens.length} tokens for ${networkKey}`,
          );
          return { networkKey, data: combinedTokens };
        } catch (error) {
          this.logger.error(`Failed for ${networkKey}: ${error}`);
          return { networkKey, data: [] };
        }
      },
    );

    let results = await Promise.all(networkPromises);

    const resultData = Object.fromEntries(
      results.map(({ networkKey, data }) => [networkKey, data]),
    );

    await this.analyzeAndNotifySpreads(resultData);

    return resultData;
  }

  private combineTokensWithDexData(
    mexcTokens: any[],
    dexData: any[],
    network: string,
  ): any[] {
    return mexcTokens
      .map((mexcToken) => {
        const lc = (s: string | undefined) => (s ? s.toLowerCase() : s);
        const dexToken = dexData.find(
          (t: any) => lc(t?.baseToken?.address) === lc(mexcToken.contract),
        );

        if (!dexToken) return null;

        const spotPrice = parseFloat(dexToken.priceUsd);
        const futurePrice = parseFloat(mexcToken.futurePrice);

        if (
          !Number.isFinite(spotPrice) ||
          spotPrice <= 0 ||
          !Number.isFinite(futurePrice)
        ) {
          return null;
        }

        const spread = this.calculateSpread(
          mexcToken.futurePrice,
          dexToken.priceUsd,
        );

        return {
          futurePrice: mexcToken.futurePrice,
          ts: mexcToken.ts,
          dexId: dexToken?.dexId || null,
          symbol:
            dexToken?.baseToken?.symbol ??
            dexToken?.quoteToken?.symbol ??
            mexcToken.coin,
          priceUsd: dexToken.priceUsd,
          spotPrice: spotPrice,
          futurePriceNum: futurePrice,
          spread: spread,
          network: network,
          contract: mexcToken.contract,
        };
      })
      .filter(Boolean);
  }
}