import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { networkMapping } from '../market-data/constants';
import { Spread } from '../market-data/types';
import { TelegramService } from '../telegram/telegram.service';

@Injectable()
export class DexScreenerService {
  private readonly logger = new Logger(DexScreenerService.name);
  private readonly dexscreenerUrl = 'https://api.dexscreener.com/tokens/v1/';
  constructor(private readonly telegramService: TelegramService) {}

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

    const slug = networkMapping[spread.network.toLowerCase()];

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

      console.log(data.length);

      if (status !== 200) {
        return [];
      }

      const filteredData = data.filter((d: any) => {
        const liquidityRatio = (d.liquidity.usd / d.marketCap) * 100;
        return liquidityRatio >= 5 || d.liquidity.usd >= 10_000;
      });

      console.log('getTokenDexInfo', filteredData);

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

    const results = await Promise.all(networkPromises);

    const resultData = Object.fromEntries(
      results.map(({ networkKey, data }) => [networkKey, data]),
    );

    await this.analyzeAndNotifySpreads(resultData);

    return resultData;
  }

  private async analyzeAndNotifySpreads(
    data: Record<string, any[]>,
  ): Promise<void> {
    const significantSpreads: Spread[] = [];
    const SPREAD_THRESHOLD = 4;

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

      const messages = significantSpreads.map((spread) =>
        this.formatSpreadMessage(spread),
      );

      await this.telegramService.sendMultipleMessages(messages);

      this.logger.log(
        `Sent Telegram notification for ${significantSpreads.length} tokens with spread >${SPREAD_THRESHOLD}%`,
      );
    } else {
      this.logger.log(`No tokens found with spread >${SPREAD_THRESHOLD}%`);
    }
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
