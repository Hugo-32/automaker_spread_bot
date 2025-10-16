import { Controller, Get,Post } from '@nestjs/common';
import { MexcService } from '../exchanges/mexc.service';
import { DexScreenerService } from './dexscreener.service';

@Controller('dexscreener')
export class DexScreenerController {
  constructor(
    private readonly dexscreener: DexScreenerService,
    private readonly mexc: MexcService,
  ) {}

  @Get('dexscreenerTickers')
  async dexscreenerTickers() {
    const mexcData = await this.mexc.getConfigFilteredByFutures();
    const sortedTokens = this.mexc.groupByNetworks(mexcData);
    return this.dexscreener.getAllDexData(sortedTokens);
  }

  @Get('forceCheck')
  async forceCheck() {
    const mexcData = await this.mexc.getConfigFilteredByFutures();
    const sortedTokens = this.mexc.groupByNetworks(mexcData);
    return this.dexscreener.getAllDexData(sortedTokens);
  }

  @Post('clearSentSpreads')
  async clearSentSpreads() {
    this.dexscreener.clearSentSpreads();
    return { message: 'Sent spreads cleared' };
  }

  @Get('sentSpreadsStats')
  async getSentSpreadsStats() {
    return this.dexscreener.getSentSpreadsStats();
  }
}