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
        return { tokens: [] };
      }

    return  { tokens: data };
    } catch (error) {
      return { tokens: [] };
    }
  }

  // Получение данных DexScreener для всех сетей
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

      // Собираем все контракты для этой сети
      const contracts = tokens
        .map(t => t.contract)
        .filter(contract => contract && contract.trim() !== '');

      if (contracts.length === 0) {
        this.logger.warn(`No valid contracts for network: ${networkKey}`);
        continue;
      }

      this.logger.log(`Requesting DexScreener data for ${networkKey} (${contracts.length} contracts)`);
      
      try {
        const dexData = await this.getTokenDexInfo(chainId, contracts);
    
        // Объединяем данные MEXC с данными DexScreener
        const combinedTokens = tokens.map(mexcToken => {
        // Ищем соответствующий токен в DexScreener по контракту
        const dexToken = dexData.tokens?.find((dex: any) => 
          dex.baseToken?.address?.toLowerCase() === mexcToken.contract?.toLowerCase()
        );
        
        return {
          // Данные из MEXC
          futurePrice: mexcToken.futurePrice.toString(),
          ts: mexcToken.ts.toString(),
          // Данные из DexScreener 
          dexId: dexToken?.dexId || null,
          symbol: dexToken?.symbol || mexcToken.coin,
          priceUsd: dexToken?.priceUsd || '0'
        };
      });

      result[networkKey] = combinedTokens;
        
        this.logger.log(`Found ${dexData.tokens?.length || 0} tokens for ${networkKey}`);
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