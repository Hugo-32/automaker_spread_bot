import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac } from 'crypto';
import { networkMapping } from '../market-data/constants';
import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import * as md5 from 'md5';
import { firstValueFrom } from 'rxjs';
import { getRandomHeaders } from '../mexc-api/user-emulation';
import { MexcWebSocketService } from './mexc-websocket.service';

const exceptions = {
  arc: 'ARCSOL',
  TRUMP: 'TRUMPOFFICIAL',
  AVA: 'AVAAI',
  MUMU: '1000MUMU',
  $WIF: 'WIF',
  $michi: 'MICHI',
  Bonk: '1000BONK',
  $COLLAT: 'COLLAT',
  Verse: 'VERSEWORLD',
  aura: 'AURASOL',
};

const coefficients = {
  MUMU: 1000,
  Bonk: 1000,
};

const obj_template = {
  symbol: 'FARTCOIN_USDT',
  side: 1,
  openType: 1,
  type: 5,
  vol: 5,
  leverage: 5,
};

@Injectable()
export class MexcService implements OnModuleInit, OnModuleDestroy {
  private readonly apiKey: string;
  private readonly logger = new Logger(MexcService.name);
  private readonly apiSecret: string;
  private readonly futuresConfigUrl = 'https://api.mexc.com/api/v3/capital/config/getall';
  private readonly futuresUrl = 'https://contract.mexc.com/api/v1/contract/ticker';
  private readonly recvWindow = Number(5000);

  // Система кэширования
  private tickersCache: Record<string, { price: number; ts: number }> = {};
  private configCache: any = null;
  private lastUpdateTime = 0;
  private isUpdating = false;
  private updatePromise: Promise<void> | null = null;
  
  // Настройки кэширования
  private readonly CACHE_TTL = 60000; // 60 секунд
  private readonly CACHE_RETRY_DELAY = 10000; // 10 секунд при ошибке

  constructor(
    private configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly mexcWebSocketService: MexcWebSocketService
  ) {
    this.apiKey = this.configService.get<string>('MEXC_API_KEY') ?? '';
    this.apiSecret = this.configService.get<string>('MEXC_SECRET_KEY') ?? '';
  }

  // ============ LIFECYCLE METHODS ============

  async onModuleInit() {
    try {
      // Начальная загрузка кэша
      await this.updateCache(true);
    } catch (error) {
      this.logger.error('Ошибка инициализации MexcService:', error);
    }
  }

  async onModuleDestroy() {
    this.logger.log('MexcService завершает работу...');
  }

  // ============ CORE CACHING SYSTEM ============

  private async ensureCacheFresh(): Promise<void> {
    const now = Date.now();
    const cacheAge = now - this.lastUpdateTime;
    
    // Если кэш свежий - ничего не делаем
    if (cacheAge < this.CACHE_TTL) {
      return;
    }
    
    // Если уже идет обновление - ждем его
    if (this.isUpdating && this.updatePromise) {
      await this.updatePromise;
      return;
    }
    
    // Если была ошибка, добавляем задержку перед повторной попыткой
    if (cacheAge < this.CACHE_TTL + this.CACHE_RETRY_DELAY) {
      return;
    }
    
    // Запускаем обновление кэша
    this.isUpdating = true;
    this.updatePromise = this.updateCache(false)
      .finally(() => {
        this.isUpdating = false;
        this.updatePromise = null;
      });
    
    await this.updatePromise;
  }

  private async updateCache(isInitial: boolean = false): Promise<void> {
    try {
      // Параллельно загружаем тикеры и конфигурацию
      const [tickers, config] = await Promise.all([
        this.fetchTickersFromApi(),
        this.fetchConfigFromApi(),
      ]);
      
      // Обновляем кэш
      this.tickersCache = tickers;
      this.configCache = config;
      this.lastUpdateTime = Date.now();
      
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      
      if (isInitial) {
        this.logger.error(`Ошибка начальной загрузки кэша: ${errorMsg}`);
      }
      
      // При ошибке увеличиваем время до следующего обновления
      this.lastUpdateTime = Date.now() - this.CACHE_TTL + this.CACHE_RETRY_DELAY;
      
      if (isInitial && Object.keys(this.tickersCache).length === 0) {
        throw new Error(`Не удалось загрузить начальный кэш: ${errorMsg}`);
      }
    }
  }

private async fetchTickersFromApi(): Promise<Record<string, { price: number; ts: number }>> {
  try {
    const now = Date.now();
    const { data } = await axios.get(this.futuresUrl, { 
      timeout: 8000,
      validateStatus: (status) => {
        // Логируем статус для отладки
        console.log(`Tickers API статус: ${status}`);
        return status >= 200 && status < 500;
      }
    });

    // ВРЕМЕННЫЙ ЛОГ ДЛЯ ДИАГНОСТИКИ
    console.log('='.repeat(80));
    console.log('API RESPONSE FOR TICKERS:');
    console.log('URL:', this.futuresUrl);
    console.log('Response keys:', Object.keys(data || {}));
    console.log('Response code:', data?.code);
    console.log('Response message:', data?.msg || data?.message);
    
    if (data?.data) {
      console.log('data is array?', Array.isArray(data.data));
      if (Array.isArray(data.data)) {
        console.log('Array length:', data.data.length);
        if (data.data.length > 0) {
          console.log('First item:', JSON.stringify(data.data[0]));
        }
      } else {
        console.log('data.data type:', typeof data.data);
        console.log('data.data:', JSON.stringify(data.data).substring(0, 500));
      }
    }
    console.log('='.repeat(80));

    if (!data) {
      throw new Error('Пустой ответ от API');
    }

    // Пробуем разные форматы ответа
    let tickersArray: any[] = [];
    
    if (Array.isArray(data)) {
      tickersArray = data;
    } else if (Array.isArray(data.data)) {
      tickersArray = data.data;
    } else if (data.data && typeof data.data === 'object') {
      // Возможно, это объект с ключами
      tickersArray = Object.values(data.data);
    } else {
      console.error('Неизвестный формат ответа:', typeof data, data);
      throw new Error(`Неизвестный формат ответа API`);
    }

    const out: Record<string, { price: number; ts: number }> = {};
    let processed = 0;
    
    for (const it of tickersArray) {
      if (!it?.symbol) continue;
      
      // Принимаем только _USDT (как в оригинале)
      if (!/_USDT$/i.test(it.symbol)) {
        continue;
      }
      
      const base = it.symbol.replace(/_USDT$/i, '');
      const price = Number(it.lastPrice || it.price || it.close);
      const timestamp = Number(it.timestamp || it.time || now);
      
      if (!isNaN(price) && !isNaN(timestamp)) {
        out[base] = {
          price,
          ts: timestamp,
        };
        processed++;
      }
    }

    console.log(`Обработано тикеров: ${processed} из ${tickersArray.length}`);
    
    if (processed === 0) {
      console.error('Все тикеры пропущены! Пример первого тикера:', tickersArray[0]);
    }
    
    return out;
    
  } catch (error) {
    console.error('Полная ошибка загрузки тикеров:', error);
    if (axios.isAxiosError(error)) {
      console.error('Axios error status:', error.response?.status);
      console.error('Axios error data:', error.response?.data);
      console.error('Axios error config:', error.config?.url);
    }
    throw error;
  }
}

  private async fetchConfigFromApi(): Promise<any> {
    if (!this.apiKey || !this.apiSecret) {
      throw new Error('MEXC_API_KEY или MEXC_SECRET_KEY не настроены');
    }
    
    try {
      const params = { 
        timestamp: Date.now(), 
        recvWindow: this.recvWindow 
      };
      
      const qs = this.buildQuery(params);
      const signature = this.sign(qs);
      const url = `${this.futuresConfigUrl}?${qs}&signature=${signature}`;

      const { data } = await axios.get(url, {
        headers: { 'X-MEXC-APIKEY': this.apiKey },
        timeout: 8000,
        validateStatus: (status) => status >= 200 && status < 500,
      });

      if (data?.code && data.code !== 200) {
        throw new Error(`API Error: ${data.msg || data.message}`);
      }

      return data;
      
    } catch (error) {
      this.logger.error('Ошибка загрузки конфигурации из API');
      throw error;
    }
  }

  // ============ PUBLIC API METHODS ============

  async getConfigFilteredByFutures(): Promise<any[]> {
    // Гарантируем свежесть кэша
    await this.ensureCacheFresh().catch(error => {
      // Тихий fail - используем существующие данные
    });

    const targetNetworks = new Set(networkMapping.keys());
    const arr = Array.isArray(this.configCache) ? this.configCache : [];

    const result = arr
      .map((item: any) => {
        const coin = String(item?.coin ?? '').toUpperCase();
        
        // Пропускаем если нет тикера в кэше
        const cachedTicker = this.tickersCache[coin];
        if (!cachedTicker) {
          return null;
        }

        // Фильтрация сетей
        const networks = Array.isArray(item?.networkList) ? item.networkList : [];
        const filteredNetworks = networks.filter((n: any) => {
          const hasContract = typeof n?.contract === 'string' && n.contract.trim() !== '';
          const key = String(n?.netWork ?? n?.network ?? '').toLowerCase();
          return hasContract && targetNetworks.has(key);
        });
    
        if (filteredNetworks.length === 0) {
          return null;
        }

        // Получаем цену с приоритетом WebSocket
        const wsPrice = this.mexcWebSocketService.getPrice(coin);
        const futurePrice = wsPrice ?? cachedTicker.price;
    
        return {
          ...item,
          networkList: filteredNetworks,
          futurePrice,
          ts: cachedTicker.ts,
        };
      })
      .filter(Boolean) as any[];

    return result;
  }

  async getFuturePrice(symbol: string): Promise<number | null> {
    const upperSymbol = symbol.toUpperCase();
    
    // 1. Приоритет: WebSocket (реальное время)
    const wsPrice = this.mexcWebSocketService.getPrice(upperSymbol);
    if (wsPrice !== undefined) {
      return wsPrice;
    }
    
    // 2. Резерв: кэш REST API
    try {
      await this.ensureCacheFresh();
      const cachedPrice = this.tickersCache[upperSymbol]?.price;
      if (cachedPrice !== undefined) {
        return cachedPrice;
      }
    } catch (error) {
      // Тихий fail
    }
    
    // 3. Не найдено
    return null;
  }

  async getAllTickers(): Promise<Record<string, { price: number; ts: number }>> {
    await this.ensureCacheFresh();
    return { ...this.tickersCache };
  }

  async getAllConfig(): Promise<any> {
    await this.ensureCacheFresh();
    return this.configCache;
  }

  // ============ UTILITY METHODS ============

  groupByNetworks(mexcResult: any[]): Record<string, any[]> {
    const result: Record<string, any[]> = {};

    for (const coin of mexcResult) {
      if (!Array.isArray(coin?.networkList)) continue;

      for (const network of coin.networkList) {
        const networkKey = String(network?.netWork ?? network?.network ?? '').toLowerCase();
        if (!networkKey) continue;

        if (!result[networkKey]) {
          result[networkKey] = [];
        }

        result[networkKey].push({
          coin: coin.coin,
          name: coin.name,
          contract: network.contract,
          network: networkKey,
          futurePrice: coin.futurePrice,
          ts: coin.ts,
          depositEnable: network.depositEnable,
          withdrawEnable: network.withdrawEnable,
          withdrawFee: network.withdrawFee,
          withdrawMin: network.withdrawMin,
          withdrawMax: network.withdrawMax,
        });
      }
    }

    return result;
  }

  // ============ SIGNATURE & QUERY BUILDING ============

  private buildQuery(params: Record<string, string | number | boolean>): string {
    const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
    return entries
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
  }

  private sign(totalParams: string): string {
    return createHmac('sha256', this.apiSecret)
      .update(totalParams)
      .digest('hex');
  }

  // ============ TRADING METHODS ============

  private mexc_crypto(key: string, obj: any) {
    const date_now = String(Date.now());
    const g = md5(key + date_now).substring(7);
    const s = JSON.stringify(obj);
    const sign = md5(date_now + s + g);
    return { time: date_now, sign };
  }

  private createProxyAgent(proxyConfig: string) {
    if (!proxyConfig) {
      throw new Error('Прокси не настроен');
    }
    const proxyUrl = `http://${proxyConfig}`;
    return new HttpsProxyAgent(proxyUrl);
  }

  async getInfoUser(web_key: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj_template);
      const headers = getRandomHeaders(web_key, sign);

      const response = await firstValueFrom(
        this.httpService.get(
          'https://futures.mexc.com/api/v1/private/account/asset/USDT',
          {
            headers: headers,
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при запросе getInfoUser:', error.message);
      throw error;
    }
  }

  async submitBatchOrders(orders: any[], webKey: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(webKey, orders);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/order/submit_batch',
          orders,
          {
            headers: getRandomHeaders(webKey, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при отправке батч-ордеров:', error.message);
      throw error;
    }
  }

  async getRiskLimits(web_key: string, proxyConfig: string, symbol: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj_template);

      const response = await firstValueFrom(
        this.httpService.get(
          'https://futures.mexc.com/api/v1/private/account/risk_limit',
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            params: { symbol },
            timeout: 5000,
          },
        ),
      );

      return response.data.data[symbol] ?? response.data.data[symbol.toUpperCase()];
    } catch (error) {
      this.logger.error('Ошибка при запросе risk limits:', error.message);
      throw error;
    }
  }

  async getPrice(web_key: string, proxyConfig: string, symbol: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj_template);

      const response = await firstValueFrom(
        this.httpService.get(
          `https://futures.mexc.com/api/v1/contract/index_price/${symbol}`,
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при получении цены:', error.message);
      throw error;
    }
  }

  async getDetail(web_key: string, proxyConfig: string, symbol: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj_template);

      const response = await firstValueFrom(
        this.httpService.get(
          'https://futures.mexc.com/api/v1/contract/detailV2?client=web',
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            params: { symbol },
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при получении деталей:', error.message);
      throw error;
    }
  }

  async modifyStopLoss(obj: any, web_key: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/stoporder/place/v2',
          obj,
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при модификации стоп-лосса:', error.message);
      throw error;
    }
  }

  async openPosition(obj: any, web_key: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, obj);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/order/submit',
          obj,
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при открытии позиции:', error.message);
      throw error;
    }
  }

  async getOpenPositions(web_key: string, proxyConfig: string, symbol?: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, { symbol });

      const response = await firstValueFrom(
        this.httpService.get(
          'https://futures.mexc.com/api/v1/private/position/open_positions',
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            params: symbol ? { symbol } : {},
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при получении позиций:', error.message);
      throw error;
    }
  }

  async getOpenOrders(web_key: string, proxyConfig: string, symbol: string) {
    try {
      if (!proxyConfig) {
        return null;
      }
  
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, { symbol });
  
      let response = await axios({
        method: 'GET',
        url: 'https://futures.mexc.com/api/v1/private/stoporder/open_orders',
        headers: getRandomHeaders(web_key, sign),
        httpsAgent: agent,
        timeout: 5000,
      });
  
      if (response.data.code === 510) {
        response = await axios({
          method: 'GET',
          url: 'https://futures.mexc.com/api/v1/private/position/list/history_positions',
          headers: getRandomHeaders(web_key, sign),
          httpsAgent: agent,
          params: symbol ? { symbol } : {},
          timeout: 5000,
        });
      }
  
      return response?.data;
    } catch (error) {
      return null;
    }
  }

  async placePlanOrder(planObj: any, web_key: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, planObj);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/planorder/place',
          planObj,
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при выставлении план-ордера:', error.message);
      throw error;
    }
  }

  async getWeekPNL(pnlObj: any, web_key: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, pnlObj);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/account/asset/analysis/v3',
          pnlObj,
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при получении данных о PnL:', error.message);
      throw error;
    }
  }

  async placeTrackOrder(trackObj: any, webKey: string, proxyConfig: string) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(webKey, trackObj);

      const response = await firstValueFrom(
        this.httpService.post(
          'https://futures.mexc.com/api/v1/private/trackorder/place',
          trackObj,
          {
            headers: getRandomHeaders(webKey, sign),
            httpsAgent: agent,
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при выставлении трейлинг-стопа:', error.message);
      throw error;
    }
  }

  async getCurrentPrice(symbol: string, proxyConfig: string): Promise<{ symbol: string; price: number }> {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      
      const response = await firstValueFrom(
        this.httpService.get(
          `https://futures.mexc.com/api/v1/contract/detail`,
          {
            httpsAgent: agent,
            params: { symbol },
            timeout: 5000,
          },
        ),
      );

      if (response.data && response.data.data) {
        const price = Number(response.data.data.fairPrice || response.data.data.indexPrice || response.data.data.lastPrice);
        
        if (price && !isNaN(price)) {
          return {
            symbol,
            price
          };
        }
      }
      
      throw new Error(`Не удалось получить цену для ${symbol}`);
    } catch (error) {
      // Резервный вариант
      try {
        const agent = this.createProxyAgent(proxyConfig);
        const backupResponse = await firstValueFrom(
          this.httpService.get(
            `https://futures.mexc.com/api/v1/contract/ticker`,
            {
              httpsAgent: agent,
              params: { symbol },
              timeout: 5000,
            },
          ),
        );

        if (backupResponse.data && backupResponse.data.data) {
          const price = Number(backupResponse.data.data.lastPrice);
          if (price && !isNaN(price)) {
            return {
              symbol,
              price
            };
          }
        }
      } catch (backupError) {
        // Игнорируем ошибку резервного метода
      }
      
      throw new Error(`Не удалось получить цену для ${symbol} после всех попыток`);
    }
  }

  async getHistoryPositions(web_key: string, proxyConfig: string, page_num = 1, page_size = 1000) {
    try {
      const agent = this.createProxyAgent(proxyConfig);
      const sign = this.mexc_crypto(web_key, { page_num, page_size });

      const response = await firstValueFrom(
        this.httpService.get(
          'https://futures.mexc.com/api/v1/private/position/list/history_positions',
          {
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            params: { page_num, page_size },
            timeout: 5000,
          },
        ),
      );

      return response.data;
    } catch (error) {
      this.logger.error('Ошибка при получении истории позиций:', error.message);
      throw error;
    }
  }

  // ============ HELPER METHODS ============

  getSymbolException(symbol: string): string {
    return exceptions[symbol] || symbol;
  }

  getCoefficient(symbol: string): number {
    return coefficients[symbol] || 1;
  }
}