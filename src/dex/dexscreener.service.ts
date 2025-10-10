import { Injectable, Logger } from "@nestjs/common";
import { TelegramService } from '../telegram/telegram.service'; // добавьте этот импорт
import axios from 'axios';

@Injectable()
export class DexScreenerService {
  private readonly logger = new Logger(DexScreenerService.name);
  private readonly dexscreenerUrl = 'https://api.dexscreener.com/tokens/v1/';
  constructor(private readonly telegramService: TelegramService) {} // добавьте в конструктор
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

    private calculateSpread(futurePrice: string, spotPrice: string): number {
    const future = parseFloat(futurePrice);
    const spot = parseFloat(spotPrice);
    
    if (!future || !spot || spot === 0) return 0;
    
    return ((future - spot) / spot) * 100;
  }

  private formatSpreadMessage(spreads: Array<{
    network: string;
    symbol: string;
    futurePrice: number;
    spotPrice: number;
    spread: number;
    dexId?: string;
  }>): string {
    if (spreads.length === 0) return '';

    let message = `📊 <b>Обнаружены спреды >4%</b>\n\n`;
    
    spreads.forEach((item, index) => {
      const spreadIcon = item.spread > 0 ? '📈' : '📉';
      const spreadSign = item.spread > 0 ? '+' : '';
      
      message += `${spreadIcon} <b>${item.symbol}</b> (${item.network})\n`;
      message += `Фьючерс: $${item.futurePrice.toFixed(4)}\n`;
      message += `Спот: $${item.spotPrice.toFixed(4)}\n`;
      message += `Спред: <b>${spreadSign}${item.spread.toFixed(2)}%</b>\n`;
      
      if (item.dexId) {
        message += `DEX: ${item.dexId}\n`;
      }
      
      if (index < spreads.length - 1) {
        message += `\n`;
      }
    });

    return message;
  }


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
    console.time('all-networks-parallel');
    
    const networkPromises = Object.entries(groupedByNetworks).map(async ([networkKey, tokens]) => {
      const chainId = this.networkMapping.get(networkKey);
      if (!chainId || tokens.length === 0) return { networkKey, data: [] };

      const contracts = tokens.map(t => t.contract).filter(Boolean);
      if (contracts.length === 0) return { networkKey, data: [] };

      this.logger.log(`Requesting DexScreener data for ${networkKey} (${contracts.length} contracts)`);
      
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

        const combinedTokens = this.combineTokensWithDexData(tokens, dexData, networkKey);
        
        this.logger.log(`Found ${combinedTokens.length} tokens for ${networkKey}`);
        return { networkKey, data: combinedTokens };
        
      } catch (error) {
        this.logger.error(`Failed for ${networkKey}: ${error}`);
        return { networkKey, data: [] };
      }
    });

    const results = await Promise.all(networkPromises);
    console.timeEnd('all-networks-parallel');

    const resultData = Object.fromEntries(results.map(({ networkKey, data }) => [networkKey, data]));
    
    // Анализируем спреды и отправляем уведомления
    await this.analyzeAndNotifySpreads(resultData);
    
    return resultData;
  }

    private async analyzeAndNotifySpreads(data: Record<string, any[]>): Promise<void> {
    const significantSpreads = [];
    const SPREAD_THRESHOLD = 4; // 4%

    // Собираем все значительные спреды
    for (const [network, tokens] of Object.entries(data)) {
      for (const token of tokens) {
        if (Math.abs(token.spread) >= SPREAD_THRESHOLD) {
          significantSpreads.push({
            network: network.toUpperCase(),
            symbol: token.symbol,
            futurePrice: token.futurePriceNum,
            spotPrice: token.spotPrice,
            spread: token.spread,
            dexId: token.dexId
          });
        }
      }
    }

    // Отправляем сообщение если есть значительные спреды
    if (significantSpreads.length > 0) {
      // Сортируем по абсолютному значению спреда (по убыванию)
      significantSpreads.sort((a, b) => Math.abs(b.spread) - Math.abs(a.spread));
      
      const message = this.formatSpreadMessage(significantSpreads);
      await this.telegramService.sendMessage(message);
      
      this.logger.log(`Sent Telegram notification for ${significantSpreads.length} tokens with spread >${SPREAD_THRESHOLD}%`);
    } else {
      this.logger.log(`No tokens found with spread >${SPREAD_THRESHOLD}%`);
    }
  }

  private combineTokensWithDexData(mexcTokens: any[], dexData: any[], network: string): any[] {
    return mexcTokens.map(mexcToken => {
      const lc = (s: string | undefined) => (s ? s.toLowerCase() : s);
      const dexToken = dexData.find((t: any) =>
        lc(t?.baseToken?.address) === lc(mexcToken.contract)
      );
      
      if (!dexToken) return null;

      const spotPrice = parseFloat(dexToken.priceUsd);
      const futurePrice = parseFloat(mexcToken.futurePrice);
      
      if (!Number.isFinite(spotPrice) || spotPrice <= 0 || !Number.isFinite(futurePrice)) {
        return null;
      }
      
      const spread = this.calculateSpread(mexcToken.futurePrice, dexToken.priceUsd);
      
      return {
        futurePrice: mexcToken.futurePrice,
        ts: mexcToken.ts,
        dexId: dexToken?.dexId || null,
        symbol: dexToken?.baseToken?.symbol ?? dexToken?.quoteToken?.symbol ?? mexcToken.coin,
        priceUsd: dexToken.priceUsd,
        spotPrice: spotPrice,
        futurePriceNum: futurePrice,
        spread: spread,
        network: network
      };
    }).filter(Boolean);


    
  }
}