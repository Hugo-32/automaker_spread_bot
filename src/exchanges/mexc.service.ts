import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac } from 'crypto';
import { networkMapping } from '../market-data/constants';

@Injectable()
export class MexcService {
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly futuresConfigUrl =
    'https://api.mexc.com/api/v3/capital/config/getall';
  private readonly futuresUrl =
    'https://contract.mexc.com/api/v1/contract/ticker';
  private readonly recvWindow = Number(5000);

  constructor(private configService: ConfigService) {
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
}
