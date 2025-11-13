import { Injectable, Logger,OnApplicationBootstrap   } from '@nestjs/common';
import { Cron, CronExpression,SchedulerRegistry,Interval } from '@nestjs/schedule';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';
import axios from 'axios';
import * as cron from 'node-cron';


interface PnlObject {
      startTime: number,
      endTime: number,
      includeUnrealisedPnl:number,
      reverse:number
}

@Injectable()
export class ReportsService  {
  private readonly logger = new Logger(ReportsService.name);
    private readonly botToken = '8157144535:AAGf9kcOyDgHgjqxv8jhaCYfuQfXABRGrBs';

  constructor(
    private readonly mexcService: MexcService,
    private readonly prismaService: PrismaService,
    private readonly scheduler: SchedulerRegistry,
  ) {}
onModuleInit() {

  const interval = setInterval(async () => {
    const now = new Date();


    const day = now.getDay(); 
    const hour = now.getHours();
    const minute = now.getMinutes();

    if (day === 0 && hour === 19 && minute === 0) {
      this.logger.log('🗓️ Наступило воскресенье 19:00 — запускаем отчёт!');
      try {
        await this.handlePositionTracking();
        await this.handlePositionTrackingForAdmins("week");
      } catch (e: any) {
        this.logger.error(`Ошибка при выполнении еженедельного отчёта: ${e.message}`);
      }
    }

    if(hour === 19 && minute === 0)
    {
      console.log('test')
      try {
        await this.handlePositionTrackingForAdmins("day");
      } catch (e: any) {
        this.logger.error(`Ошибка при выполнении еженедельного отчёта: ${e.message}`);
      }

    }


  }, 40_000); 

  this.scheduler.addInterval('weekly-report-check', interval);
  this.logger.log('✅ weekly-report-check запущен (проверка каждую минуту)');
}
    async sendMessageGetId(message: string,chatId:string='-1003156224934'): Promise<number | null> {
    if (!this.botToken || !chatId) {
      this.logger.warn('Telegram bot token or chat ID not configured');
      return null;
    }

    try {
      const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
      const response = await axios.post(url, {
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });

      const msgId = Number(response?.data?.result?.message_id ?? null);
      this.logger.log(`Telegram message sent: ${response.status}, id=${msgId}`);
      return Number.isFinite(msgId) ? msgId : null;
    } catch (error: any) {
      this.logger.error(
        `Failed to send Telegram message: ${error.response?.data?.description || error.message}`,
      );
      return null;
    }
  }


    async handlePositionTrackingForAdmins(range:string) {
    this.logger.log('Запуск ежеминутной проверки PNL для всех пользователей');
    
    try {

      const users = await this.prismaService.user.findMany({
        select: {
          id: true,
          tg_id: true,
          webkey: true,
          proxy: true,
          leverage: true,
          value_in_position: true,

        }
      });

      this.logger.log(`Найдено ${users.length} пользователей`);
      let msg = ''
      for (const user of users) {
        const responseUser = await this.processUserPNL(user,range);
        const summ = responseUser.data.dailyPnlList.reduce((first,second)=>first+second)
        const commission = summ * 0.2
        msg +=`${user.tg_id}\n\nЗаработано за сегодня: ${summ.toFixed(0)}$\nДолжен в казну: ${commission.toFixed(0)}$\n\n\n`
      }

      this.sendMessageGetId(`Статистика:\n${msg}`,'-1003350743436')



      this.logger.log('Ежеминутная проверка PNL завершена');


    } catch (error) {
      this.logger.error('Ошибка при выполнении ежеминутной проверки PNL:', error);
    }
  }

  async handlePositionTracking() {
    this.logger.log('Запуск ежеминутной проверки PNL для всех пользователей');
    
    try {

      const users = await this.prismaService.user.findMany({
        select: {
          id: true,
          tg_id: true,
          webkey: true,
          proxy: true,
          leverage: true,
          value_in_position: true,

        }
      });

      this.logger.log(`Найдено ${users.length} пользователей`);

      for (const user of users) {
        const responseUser = await this.processUserPNL(user,'week');
        const summ = responseUser.data.dailyPnlList.reduce((first,second)=>first+second)
        const commission = summ * 0.2
        this.sendMessageGetId(`Всего заработано за неделю - ${summ.toFixed(0)}\nК оплате - ${commission.toFixed(0)}`,user.tg_id)
      }



      this.logger.log('Ежеминутная проверка PNL завершена');


    } catch (error) {
      this.logger.error('Ошибка при выполнении ежеминутной проверки PNL:', error);
    }
  }

  private async processUserPNL(user: any,range:string) {
    try {
      this.logger.log(`Обработка PNL для пользователя ${user.tg_id} (ID: ${user.id})`);
      
      const pnlObj: PnlObject = await this.generatePnlObject(user,range);
      

      const pnlResult = await this.mexcService.getWeekPNL(
        pnlObj, 
        user.webkey, 
        user.proxy || undefined 
      );
      this.logger.log(`PNL успешно получен для пользователя ${user.tg_id}`);
    

      return pnlResult;
    } catch (error) {
      this.logger.error(`Ошибка при обработке PNL для пользователя ${user.tg_id}:`, error);
      // Можно добавить логику повторных попыток или уведомлений
    }
  }

  private async generatePnlObject(user: any,range:string): Promise<PnlObject> {
    const now = new Date();
    const endTime = Math.floor(now.getTime()); // Текущее время в миллисекундах
    let startTime
    if(range === 'week')
    {
    const weekAgo = new Date(now);
    weekAgo.setDate(now.getDate() - 7);
     startTime = Math.floor(weekAgo.getTime()); // Время неделю назад в миллисекундах
    }
    else
    {
          const dayAgo = new Date(now);
    dayAgo.setDate(now.getDate() - 1);
     startTime = Math.floor(dayAgo.getTime()); // Время неделю назад в миллисекундах
    }


    return {
      startTime,
      endTime,
      includeUnrealisedPnl:1,
      reverse:0
    };
  }


  async manualTriggerPNLCheck() {
    this.logger.log('Ручной запуск проверки PNL');
    await this.handlePositionTracking();
  }

  // async checkUserPNL(userId: number) {
  //   try {
  //     const user = await this.prismaService.user.findUnique({
  //       where: { id: userId },
  //       select: {
  //         id: true,
  //         tg_id: true,
  //         webkey: true,
  //         proxy: true,
  //       }
  //     });

  //     if (!user) {
  //       throw new Error(`Пользователь с ID ${userId} не найден`);
  //     }

  //     return await this.processUserPNL(user);
  //   } catch (error) {
  //     this.logger.error(`Ошибка при ручной проверке PNL для пользователя ${userId}:`, error);
  //     throw error;
  //   }
  // }
}