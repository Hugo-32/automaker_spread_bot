import { Injectable }  from "@nestjs/common";
import axios from 'axios';
import { PriceSource, SidePrice } from "src/market-data/types";
import crypto from 'crypto';
import { createHmac } from 'crypto';

@Injectable()
export class MexcService { 
    private readonly apiKey = 'mx0vgl13fyCd2U6zMp';
    private readonly apiSecret = '8942c292ab584a49a69cf3144a87ae30';
    private readonly futuresConfigUrl = 'https://api.mexc.com/api/v3/capital/config/getall';
    private readonly futuresUrl = 'https://contract.mexc.com/api/v1/contract/ticker';
    private readonly recvWindow = Number(5000);

    private buildQuery(params: Record<string, string | number | boolean>) {
        const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
        return entries.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
      }
      
      private sign(totalParams: string) {
        return createHmac('sha256', this.apiSecret).update(totalParams).digest('hex'); // lowercase hex
      }

    async getAllTickers(): Promise<Record<string, { price: number; ts: number }>> {
        const now = Date.now();
        const { data } = await axios.get(this.futuresUrl, { timeout: 5000 });
        const arr = Array.isArray(data?.data) ? data.data : [];
        const out: Record<string, { price: number; ts: number }> = {};
        for (const it of arr) {
            if (!/_USDT$/i.test(it.symbol)) continue;
            const base = it.symbol.replace('_USDT', '')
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
      
        const { data, status } = await axios.get(url, {
          headers: { 'X-MEXC-APIKEY': this.apiKey },
          timeout: 5000,
          validateStatus: () => true,
        });
      
        return data;
      } 

      async getConfigFilteredByFutures(): Promise<any[]> {
        const [tickers, config] = await Promise.all([
          this.getAllTickers(),  
          this.getAllConfig(),    
        ]);
      
        const byBase = new Map(
          Object.entries(tickers).map(([base, v]) => [base.toUpperCase(), v])
        );
      
        const arr = Array.isArray(config) ? config : [];
        return arr
            .map((item: any) => {
                const coin = String(item?.coin ?? '').toUpperCase();
                const t = byBase.get(coin);
                if (!t) return null;

                const networks = Array.isArray(item?.networkList) ? item.networkList : [];
                const filteredNetworks = networks.filter((n: any) => typeof n?.contract === 'string' && n.contract.trim() !== '');
                if (filteredNetworks.length === 0) return null;

                return {
                    ...item,
                    networkList: filteredNetworks,
                    futurePrice: t.price,
                    ts: t.ts,
                };
            })
            .filter(Boolean) as any[];
    }
}