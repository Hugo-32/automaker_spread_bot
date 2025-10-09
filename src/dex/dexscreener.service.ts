import { Injectable, Logger } from "@nestjs/common";
import axios from 'axios';

@Injectable()
export class DexScreenerService {
  private readonly logger = new Logger(DexScreenerService.name);
  private readonly dexscreenerUrl = 'https://api.dexscreener.com/tokens/v1/';

  // Маппинг сетей MEXC -> DexScreener chainId
  private readonly networkMapping = new Map([
    ['sol', 'solana'],
    ['bsc', 'bsc'], 
    ['eth', 'ethereum'],
    ['arb', 'arbitrum'],
    ['base', 'base'],
    ['matic', 'polygon'],
    ['scroll', 'scroll'],
    ['trx', 'tron'],
    ['sui', 'sui'],
    ['near', 'near']
  ]);

  async getTokenDexInfo(chainId: string, tokenAddresses: string | string[]): Promise<any> {
    try {
      const addresses = Array.isArray(tokenAddresses) 
        ? tokenAddresses.join(',') 
        : tokenAddresses;  
      
      const url = `${this.dexscreenerUrl}/${chainId}/${addresses}`;

      const { data, status } = await axios.get(url, {
        timeout: 5000,
        validateStatus: () => true,
      });

      console.log(data.length)
    
      if (status !== 200) {
        return [];
      }

    return data ;
    } catch (error) {
      return  [] ;
    }
  }

  async getAllDexData(groupedByNetworks: Record<string, any[]>): Promise<Record<string, any>> {
    const result: Record<string, any> = {};
    
    for (const [networkKey, tokens] of Object.entries(groupedByNetworks)) {
      const chainId = this.networkMapping.get(networkKey);
      
      if (!chainId) {
        this.logger.warn(`Unknown network: ${networkKey}`);
        continue;
      }

      if (tokens.length === 0) {
        this.logger.warn(`No tokens for network: ${networkKey}`);
        continue;
      }

      const contracts = tokens
        .map(t => t.contract)
        .filter(contract => contract && contract.trim() !== '');

      if (contracts.length === 0) {
        this.logger.warn(`No valid contracts for network: ${networkKey}`);
        continue;
      }

      this.logger.log(`Requesting DexScreener data for ${networkKey} (${contracts.length} contracts)`);
      
      try {
        let dexData: any[] = [];
        for (let i = 0; i < contracts.length; i += 30) {
          const sliceContracts = contracts.slice(i, i + 30);
          if (sliceContracts.length === 0) continue;
          const tmp = await this.getTokenDexInfo(chainId, sliceContracts);
          dexData.push(...tmp); 
        }
        dexData.filter(e => {
          const n = Number(e?.priceUsd);
          return Number.isFinite(n) && n > 0;
        })
        const combinedTokens = tokens.map(mexcToken => {
          const lc = (s: string | undefined) => (s ? s.toLowerCase() : s);

        const dexToken = dexData.find((t: any) =>
          lc(t?.baseToken?.address) === lc(mexcToken.contract)
        );
        if (!dexToken) return null;

        const n = Number(dexToken.priceUsd);
        if (!Number.isFinite(n) || n <= 0) return null;
      return {
        futurePrice: String(mexcToken.futurePrice),
        ts: String(mexcToken.ts),
        dexId: dexToken?.dexId || null,
        symbol: dexToken?.baseToken?.symbol ?? dexToken?.quoteToken?.symbol ?? mexcToken.coin,
        priceUsd: dexToken?.priceUsd,
      };
})
.filter(Boolean);

result[networkKey] = combinedTokens;
        
        this.logger.log(`Found ${dexData.length || 0} tokens for ${networkKey}`);
      } catch (error) {
        this.logger.error(`Failed to get DexScreener data for ${networkKey}: ${String(error)}`);
        result[networkKey] = {
          tokens: [],
          error: String(error)
        };
      }
    }
    
    return result;
  }
}