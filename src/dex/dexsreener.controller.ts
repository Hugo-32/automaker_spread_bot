import { Controller, Get } from '@nestjs/common';
import { DexScreenerService } from './dexscreener.service';
import { MexcService } from 'src/exchanges/mexc.service';

@Controller('dexscreener')
export class DexScreenerController {
  constructor(private readonly dexscreener: DexScreenerService, private readonly mexc: MexcService) {}

  @Get('dexscreenerTickers')
  async dexscreenerTickers() {
    //return await this.dexscreener.getTokenDexInfo('tron', 'TSSMHYeV2uE9qYH95DqyoCuNCzEL1NvU3S');
    const mexcData = await this.mexc.getConfigFilteredByFutures();
    const sortedTokens = this.mexc.groupByNetworks(mexcData);
    return this.dexscreener.getAllDexData(sortedTokens);
  }
}