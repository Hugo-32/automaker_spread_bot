import { Controller, Get } from '@nestjs/common';
import { MexcService } from './mexc.service';

@Controller('mexc')
export class MexcController {
  constructor(private readonly mexc: MexcService) {}

  @Get('mexcTickers')
  async mexcTickers() {
    return await this.mexc.getConfigFilteredByFutures();
  }
}