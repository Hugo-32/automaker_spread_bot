import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac } from 'crypto';
import { networkMapping } from '../market-data/constants';
import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import * as md5 from 'md5';
import { firstValueFrom } from 'rxjs';
import { getRandomHeaders } from '../mexc-api/user-emulation';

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
export class MexcService {
  private readonly apiKey: string;
  private readonly logger = new Logger(MexcService.name);
  private readonly apiSecret: string;
  private readonly futuresConfigUrl =
    'https://api.mexc.com/api/v3/capital/config/getall';
  private readonly futuresUrl =
    'https://contract.mexc.com/api/v1/contract/ticker';
  private readonly recvWindow = Number(5000);

  constructor(private configService: ConfigService,private readonly httpService: HttpService) {
    this.apiKey = this.configService.get<string>('MEXC_API_KEY') ?? '';
    this.apiSecret = this.configService.get<string>('MEXC_SECRET_KEY') ?? '';
  }

  private buildQuery(params: Record<string, string | number | boolean>) {
    const entries = Object.entries(params).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return entries
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
  }

  private sign(totalParams: string) {
    return createHmac('sha256', this.apiSecret)
      .update(totalParams)
      .digest('hex');
  }

  async getAllTickers(): Promise<
    Record<string, { price: number; ts: number }>
  > {
    const now = Date.now();
    const { data } = await axios.get(this.futuresUrl, { timeout: 5000 });

    //console.log('getAllTickers', data);

    const arr = Array.isArray(data?.data) ? data.data : [];
    const out: Record<string, { price: number; ts: number }> = {};
    for (const it of arr) {
      if (!/_USDT$/i.test(it.symbol)) continue;
      const base = it.symbol.replace('_USDT', '');
      out[base] = {
        price: Number(it.lastPrice),
        ts: Number(it.timestamp ?? now),
      };
    }
    return out;
  }

  async getAllConfig(): Promise<any> {
    if (!this.apiKey || !this.apiSecret) {
      throw new Error('MEXC_API_KEY/MEXC_API_SECRET not set');
    }
    const params = { timestamp: Date.now(), recvWindow: this.recvWindow };
    const qs = this.buildQuery(params);
    const signature = this.sign(qs);
    const url = `${this.futuresConfigUrl}?${qs}&signature=${signature}`;

    const { data } = await axios.get(url, {
      headers: { 'X-MEXC-APIKEY': this.apiKey },
      timeout: 5000,
      validateStatus: () => true,
    });

    //console.log('getAllConfig', data);

    return data;
  }

  async getConfigFilteredByFutures(): Promise<any[]> {
    const [tickers, config] = await Promise.all([
      this.getAllTickers(),
      this.getAllConfig(),
    ]);

    const byBase = new Map(
      Object.entries(tickers).map(([base, v]) => [base.toUpperCase(), v]),
    );

    const targetNetworks = new Set(networkMapping.keys());

    const arr = Array.isArray(config) ? config : [];

    const result = arr
      .map((item: any) => {
        const coin = String(item?.coin ?? '').toUpperCase();
        const t = byBase.get(coin);
        if (!t) return null;

        const networks = Array.isArray(item?.networkList)
          ? item.networkList
          : [];

          const filteredNetworks = networks.filter((n: any) => {
            const hasContract =
              typeof n?.contract === 'string' && n.contract.trim() !== '';
            const key = String(n?.netWork ?? n?.network ?? '').toLowerCase();
            const isTargetNetwork = targetNetworks.has(key);
            return hasContract && isTargetNetwork;
          });
      
          if (filteredNetworks.length === 0) return null;
      
          return {
            ...item,
            networkList: filteredNetworks,
            futurePrice: t.price,
            ts: t.ts,
          };
      })
      .filter(Boolean) as any[];

    return result;
  }

  groupByNetworks(mexcResult: any[]): Record<string, any[]> {
    const result: Record<string, any[]> = {};
    let pushed = 0;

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
        pushed++;
      }
    }

    //console.log('groupByNetworks', { networks: Object.keys(result), items: pushed });
    return result;
  }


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
  
        this.logger.log('Данные получены InfoUser');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при запросе getInfoUser:', error.message);
        throw error;
      }
    }
  
    async submitBatchOrders(orders: any[], webKey: string, proxyConfig: string) {
      try {
        this.logger.log('Отправка батч-ордеров:', orders.length);
  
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
  
        this.logger.log('Ответ от /submit_batch получен');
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
  
        this.logger.log(`Risk limits для ${symbol} получены`);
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
  
        this.logger.log(`Цена для ${symbol} получена`);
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
  
        this.logger.log(`Детали для ${symbol} получены`);
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при получении деталей:', error.message);
        throw error;
      }
    }


    async modifyStopLoss(obj: any, web_key: string, proxyConfig: string) {
      try {
        this.logger.log(
          `Открытие позиции: ${obj.side === 1 ? 'BUY' : 'SELL'} ${obj.symbol}`,
        );
  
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
  
        this.logger.log('Позиция успешно открыта');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при открытии позиции:', error.message);
        throw error;
      }
    }


  
    async openPosition(obj: any, web_key: string, proxyConfig: string) {
      try {
        this.logger.log(
          `Открытие позиции: ${obj.side === 1 ? 'BUY' : 'SELL'} ${obj.symbol}`,
        );
  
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
  
        this.logger.log('Позиция успешно открыта');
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
  
        this.logger.log('Открытые позиции получены');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при получении позиций:', error.message);
        throw error;
      }
    }

    async getOpenOrders(web_key: string, proxyConfig: string, symbol: string) {
      try {
        if (!proxyConfig) {
          console.error('Прокси не найден. Запрос отменён.')
          return null
        }
    
        console.log('Используем прокси:', proxyConfig)
    
        const proxyUrl = `http://${proxyConfig}`
        const agent = this.createProxyAgent(proxyConfig);
        const sign = this.mexc_crypto(web_key, { symbol });
    
        let response = await axios({
          method: 'GET',
          url: 'https://futures.mexc.com/api/v1/private/stoporder/open_orders',
          headers: getRandomHeaders(web_key, sign),
          httpsAgent: agent,
          timeout: 5000,
        })
    
        if (response.data.code === 510) {
          response = await axios({
            method: 'GET',
            url: 'https://futures.mexc.com/api/v1/private/position/list/history_positions',
            headers: getRandomHeaders(web_key, sign),
            httpsAgent: agent,
            params: symbol ? { symbol } : {},
            timeout: 5000,
          })
        }
    
        this.logger.log('Данные об ордерах:', response?.data)
        return response?.data
      } catch (error) {
        this.logger.log('Ошибка при получении списка ордеров:', error.message)
        this.logger.log(
          'Детали ошибки:',
          error.response ? error.response.data : 'Нет данных'
        )
        return null
      }
    }
  
    async placePlanOrder(planObj: any, web_key: string, proxyConfig: string) {
      try {
        this.logger.log('Выставление план-ордера:', planObj.symbol);
  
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
  
        this.logger.log('План-ордер успешно выставлен');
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
            'https://futures.mexc.com/api/v1/private/account/asset/analysis/calendar/daily/v3',
            pnlObj,
            {
              headers: getRandomHeaders(web_key, sign),
              httpsAgent: agent,
              timeout: 5000,
            },
          ),
        );
  
        this.logger.log('Успешное получение данных о пнл');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при получении данных о пнл:', error.message);
        throw error;
      }
    }
  
    async placeTrackOrder(trackObj: any, webKey: string, proxyConfig: string) {
      try {
        this.logger.log('Выставление трейлинг-стопа:', trackObj.symbol);
  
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
  
        this.logger.log('Трейлинг-стоп успешно выставлен');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при выставлении трейлинг-стопа:', error.message);
        throw error;
      }
    }

    // Добавьте этот метод в MexcService
  async getCurrentPrice(symbol: string, proxyConfig: string): Promise<{ symbol: string; price: number }> {
  try {
    const agent = this.createProxyAgent(proxyConfig);
    
    // Используем endpoint для получения текущей цены фьючерса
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
        this.logger.log(`Цена для ${symbol}: ${price}`);
        return {
          symbol,
          price
        };
      }
    }
    
    throw new Error(`Не удалось получить цену для ${symbol}`);
  } catch (error) {
    this.logger.error(`Ошибка получения цены для ${symbol}:`, error.message);
    
    // Резервный вариант - используем другой endpoint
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
          this.logger.log(`Цена для ${symbol} (резервный): ${price}`);
          return {
            symbol,
            price
          };
        }
      }
    } catch (backupError) {
      this.logger.error(`Резервный метод также не сработал для ${symbol}:`, backupError.message);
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
    
        this.logger.log('История позиций получена');
        return response.data;
      } catch (error) {
        this.logger.error('Ошибка при получении истории позиций:', error.message);
        throw error;
      }
    }
  
    // Вспомогательные методы для работы с исключениями и коэффициентами
    getSymbolException(symbol: string): string {
      return exceptions[symbol] || symbol;
    }
  
    getCoefficient(symbol: string): number {
      return coefficients[symbol] || 1;
    }
  
}
