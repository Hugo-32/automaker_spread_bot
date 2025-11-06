import { Module } from '@nestjs/common';
import { MexcModule } from '../exchanges/mexc.module';
import { PrismaService } from '../../prisma/prisma.service';
import { PnlReportService } from './pnl-report.service';

@Module({
    imports: [MexcModule],
    providers: [PrismaService, PnlReportService],
  })
  export class ReportsModule {}