// src/reports/reports.module.ts
import { Module } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { MexcModule } from '../exchanges/mexc.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [MexcModule, PrismaModule,ScheduleModule],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
