import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SchedulerRegistry } from '@nestjs/schedule';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { MexcService } from '../exchanges/mexc.service';
import { Interval, Timeout } from '@nestjs/schedule';

@Injectable()
export class PnlReportService {
  private readonly logger = new Logger(PnlReportService.name);
  private readonly reportDir = path.join(process.cwd(), 'repo');

  @Timeout(3000)
  public onBoot() {
    this.logger.log('onBoot timeout сработал');
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly mexc: MexcService,
    private readonly scheduler: SchedulerRegistry,
  ) {
    if (!fs.existsSync(this.reportDir)) fs.mkdirSync(this.reportDir, { recursive: true });
    this.logger.log(`PnlReportService инициализирован, reportDir=${this.reportDir}`);
  }


  onModuleInit() {
    // поднимем интервал 60 сек (для теста можете поставить 5000)
    const interval = setInterval(() => {
      this.makeDailyReport().catch(e => this.logger.error(`interval error: ${e?.message}`));
    }, 60000 * 60 * 24);
    this.scheduler.addInterval('pnl-report-interval', interval);
    this.logger.log('pnl-report-interval зарегистрирован');
  }

  public async makeDailyReport() {
    this.logger.log('makeDailyReport начат');
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const hhmm = `${String(now.getHours()).padStart(2,'0')}-${String(now.getMinutes()).padStart(2,'0')}`;
    const outPath = path.join(this.reportDir, `report-${dateStr}_${hhmm}.json`);

    try {
      const users = await this.prisma.user.findMany({ where: { active: true } });
      const result: Record<string, any> = {};

      for (const u of users) {
        try {
          // Открытые позиции
          const open = await this.mexc.getOpenPositions(u.webkey, u.proxy);
          const openPositions = Array.isArray(open?.data) ? open.data : [];

          // История (закрытые) — берём страницу побольше
          const hist = await this.mexc.getHistoryPositions(u.webkey, u.proxy, 1, 200);
          const closedPositions = Array.isArray(hist?.data) ? hist.data : [];

          // Фильтруем закрытые сделки за текущий день и суммируем реализованный PnL
          const nowTs = Date.now();
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          const fromTs = startOfDay.getTime();

          const closedToday = closedPositions.filter((p: any) => {
            const ts = Number(p?.updateTime ?? p?.createTime ?? 0);
            return Number.isFinite(ts) && ts >= fromTs && ts <= nowTs;
          });

          const sumClosedPnl = closedToday.reduce((acc: number, p: any) => {
            const realised = Number(p?.realised);
            if (Number.isFinite(realised)) return acc + realised;

            const cpl = Number(p?.closeProfitLoss ?? 0);
            const fee = Number(p?.fee ?? 0);
            const safeCpl = Number.isFinite(cpl) ? cpl : 0;
            const safeFee = Number.isFinite(fee) ? fee : 0;
            return acc + safeCpl + safeFee;
          }, 0);

          // Отчёт по пользователю
          result[String(u.id)] = {
            userId: u.id,
            tgId: u.tg_id,
            date: dateStr,
            pnl: {
              closedSum: Number(sumClosedPnl.toFixed(6)),
              // при желании можно добавить оценку нереализованной прибыли:
              // unrealizedEstimate: ...,
            },
            openPositions,   // как есть с биржи
            closedPositions, // как есть с биржи (история)
          };
        } catch (e) {
          this.logger.error(`Ошибка сбора по user=${u.id}: ${e?.message}`);
        }
      }

      fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
      this.logger.log(`✅ Отчёт сохранён: ${outPath}`);
    } catch (e) {
      this.logger.error(`❌ Ошибка генерации отчёта: ${e?.message}`);
    }
  }
}