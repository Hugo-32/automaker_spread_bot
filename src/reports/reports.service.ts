import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';
import axios from 'axios';

interface PnlObject {
  currency:string;
  startTime: number;
  endTime: number;
  includeUnrealisedPnl: number;
  reverse: number;
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private readonly botToken = '8157144535:AAGf9kcOyDgHgjqxv8jhaCYfuQfXABRGrBs';
  private readonly botTokenTop = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private readonly botTokenTop = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private isProcessing = false;

  constructor(
    private readonly mexcService: MexcService,
    private readonly prismaService: PrismaService,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onModuleInit() {
    const interval = setInterval(async () => {
      if (this.isProcessing) {
        this.logger.log('⚠️ Процесс уже выполняется, пропускаем...');
        return;
      }

      const now = new Date();
      const day = now.getDay(); 
      const hour = now.getHours();
      const minute = now.getMinutes();

      // Еженедельный отчет (воскресенье 19:00)
      if (day === 0 && hour === 21 && minute === 31) {
        try {
          this.isProcessing = true;
          await this.handlePositionTracking();
          await this.handlePositionTrackingForAdmins("week");
        } catch (e: any) {
          this.logger.error(`Ошибка при выполнении еженедельного отчёта: ${e.message}`);
        } finally {
          this.isProcessing = false;
        }
      }

      // Ежедневный отчет (19:00)
      if (hour === 21  && minute === 0) {
        this.logger.log('📊 Запуск ежедневного отчёта!');
        try {
          this.isProcessing = true;
          await this.handlePositionTrackingForAdmins("day");
        } catch (e: any) {
          this.logger.error(`Ошибка при выполнении ежедневного отчёта: ${e.message}`);
        } finally {
          this.isProcessing = false;
        }
      }
    }, 40_000); 

    this.scheduler.addInterval('weekly-report-check', interval);
    this.logger.log('✅ weekly-report-check запущен (проверка каждые 5 секунд)');
  }

  async sendMessageGetId(message: string, chatId: string = '387687069'): Promise<number | null> {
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

    async sendMessageGetIdForTop(message: string, chatId: string = '-3350743436'): Promise<number | null> {
  async sendMessageGetId(message: string, chatId: string = '387687069'): Promise<number | null> {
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

    async sendMessageGetIdForTop(message: string, chatId: string = '-3350743436'): Promise<number | null> {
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

  async handlePositionTrackingForAdmins(range: string) {
    this.logger.log(`Запуск проверки PNL для всех пользователей (период: ${range})`);
    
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
      
      let msg = '';
      let problemUsers = '';
      let top3 = [];
      let top3 = [];
      for (const user of users) {
        try {
          const responseUser = await this.processUserPNL(user, range);
          
          // Проверяем, является ли responseUser ошибкой
          if (responseUser && typeof responseUser === 'object' && responseUser.data) {
            const summ = responseUser.data.historyDailyData.dailyPnlList.reduce((first, second) => first + second, 0);
            const commission = summ * 0.2;
            
            msg += `👤 ${user.tg_id}\n`;
            msg += `💰 Заработано: ${summ.toFixed(0)}$\n`;
            msg += `🎯 Должен в казну: ${commission.toFixed(0)}$\n\n`;
            top3.push(summ.toFixed(0))
            top3.push(summ.toFixed(0))
          } else {
            // Если это ошибка, добавляем в список проблемных пользователей
            problemUsers += `❌ ${user.tg_id} - ${responseUser || 'Неизвестная ошибка'}\n`;
          }
        } catch (error) {
          this.logger.error(`Ошибка обработки пользователя ${user.tg_id}:`, error);
          problemUsers += `❌ ${user.tg_id} - Ошибка обработки\n`;
        }
      }
      console.log('1ffff',top3)
      top3 = top3.sort((a,b)=> b - a)
            console.log(top3)
      top3 = top3.slice(0,3)
            console.log(top3)
      let top3Msg ;
      console.log('1ffff',top3)
      top3 = top3.sort((a,b)=> b - a)
            console.log(top3)
      top3 = top3.slice(0,3)
            console.log(top3)
      let top3Msg ;
      // Формируем итоговое сообщение
      let finalMessage = '';
      
      if (range === 'week') {
        finalMessage += '📈 <b>ЕЖЕНЕДЕЛЬНЫЙ ОТЧЕТ</b>\n\n';
        top3Msg+='📈 <b>ЕЖЕНЕДЕЛЬНЫЙ ТОП</b>\n\n';
        top3Msg+='📈 <b>ЕЖЕНЕДЕЛЬНЫЙ ТОП</b>\n\n';
      } else {
        finalMessage += '📊 <b>ЕЖЕДНЕВНЫЙ ОТЧЕТ</b>\n\n';
        top3Msg+='📊 <b>ЕЖЕНЕДНЕВНЫЙ ТОП</b>\n\n';
      }

      for (let i =0;i<3;i++)
      {
        top3Msg+=`${i+1} место - ${(top3[i])}\n`
        top3Msg+='📊 <b>ЕЖЕНЕДНЕВНЫЙ ТОП</b>\n\n';
      }

      for (let i =0;i<3;i++)
      {
        top3Msg+=`${i+1} место - ${(top3[i])}\n`
      }

      if (msg) {
        finalMessage += '<b>✅ Успешные отчеты:</b>\n' + msg + '\n';
      }

      if (problemUsers) {
        finalMessage += '<b>🚨 Проблемные пользователи:</b>\n' + problemUsers;
      }

      if (!msg && !problemUsers) {
        finalMessage += 'ℹ️ Нет данных для отчета';
      }
      
      
      await this.sendMessageGetId(finalMessage, '-1003350743436');
      await this.sendMessageGetIdForTop(top3Msg, '-1003318608594');
      this.logger.log(`Проверка PNL завершена. Успешно: ${msg ? msg.split('👤').length - 1 : 0}, Проблемы: ${problemUsers ? problemUsers.split('❌').length - 1 : 0}`);

    } catch (error) {
      this.logger.error('Ошибка при выполнении проверки PNL:', error);
      await this.sendMessageGetId(
        `🚨 <b>КРИТИЧЕСКАЯ ОШИБКА ОТЧЕТА</b>\n\nОшибка: ${error.message}`,
        '-1003350743436'
      );
    }
  }

  async handlePositionTracking() {
    this.logger.log('Запуск еженедельной рассылки PNL для пользователей');
    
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

      this.logger.log(`Найдено ${users.length} пользователей для рассылки`);

      for (const user of users) {
        try {
          const responseUser = await this.processUserPNL(user, 'week');
          
          if (responseUser && typeof responseUser === 'object' && responseUser.data) {
            const summ = responseUser.data.historyDailyData.dailyPnlList.reduce((first, second) => first + second, 0);
            const commission = summ * 0.2;
            
            await this.sendMessageGetId(
              `📈 <b>Еженедельный отчет</b>\n\n` +
              `Всего заработано за неделю: ${summ.toFixed(0)}$\n` +
              `К оплате: ${commission.toFixed(0)}$`,
              user.tg_id
            );
          } else {
            // Отправляем пользователю сообщение об ошибке
            await this.sendMessageGetId(
              `🚨 <b>Проблема с отчетом</b>\n\n` +
              `Не удалось сформировать еженедельный отчет.\n` +
              `Возможно, проблема с API ключом или прокси.\n` +
              `Обратитесь к администратору.`,
              user.tg_id
            );
          }
        } catch (error) {
          this.logger.error(`Ошибка отправки отчета пользователю ${user.tg_id}:`, error);
        }
      }

      this.logger.log('Еженедельная рассылка PNL завершена');

    } catch (error) {
      this.logger.error('Ошибка при выполнении еженедельной рассылки PNL:', error);
    }
  }

  private async processUserPNL(user: any, range: string): Promise<any> {
    try {
      this.logger.log(`Обработка PNL для пользователя ${user.tg_id} (ID: ${user.id})`);
      
      const pnlObj: PnlObject = await this.generatePnlObject(user, range);
      
      const pnlResult = await this.mexcService.getWeekPNL(
        pnlObj, 
        user.webkey, 
        user.proxy || undefined 
      );
      
      this.logger.log(`PNL успешно получен для пользователя ${user.tg_id}`);
      return pnlResult;
      
    } catch (error: any) {
      this.logger.error(`Ошибка при обработке PNL для пользователя ${user.tg_id}:`, error.message);
      
      // Обработка различных типов ошибок
      if (error.response?.status === 401) {
        return `Ошибка 401 - Неверный API ключ для пользователя ${user.tg_id}`;
      } else if (error.code === 'ECONNREFUSED' || error.message?.includes('proxy')) {
        return `Проблема с прокси для пользователя ${user.tg_id}`;
      } else if (error.response?.status === 429) {
        return `Лимит запросов для пользователя ${user.tg_id}`;
      } else if (error.message?.includes('timeout')) {
        return `Таймаут запроса для пользователя ${user.tg_id}`;
      } else {
        return `Неизвестная ошибка: ${error.message} для пользователя ${user.tg_id}`;
      }
    }
  }

private async generatePnlObject(user: any, range: string): Promise<PnlObject> {
  const now = new Date();
  
  // Функция для создания даты с московским временем
  const createMskDate = (date: Date, hours: number, minutes: number, seconds: number): Date => {
    // Создаем копию даты и устанавливаем время по МСК
    const mskDate = new Date(date);
    mskDate.setHours(hours, minutes, seconds, 0);
    return mskDate;
  };

  // Текущая дата с временем 18:59:59 по МСК для endTime
  const endTimeDate = createMskDate(now, 18, 59, 59);
  
  let startTimeDate;

  if (range === 'week') {
    // Неделю назад с временем 19:00:00 по МСК
    const weekAgo = new Date(now);
    weekAgo.setDate(now.getDate() - 8);
    startTimeDate = createMskDate(weekAgo, 19, 0, 0);
  } else {
    // Вчера с временем 19:00:00 по МСК
    const dayAgo = new Date(now);
    dayAgo.setDate(now.getDate() - 1);
    startTimeDate = createMskDate(dayAgo, 19, 0, 0);
  }

  return {
    currency: "USDT",
    startTime: Math.floor(startTimeDate.getTime()),
    endTime: Math.floor(endTimeDate.getTime()),
    includeUnrealisedPnl: 1,
    reverse: 0
  };
}
  async manualTriggerPNLCheck() {
    this.logger.log('Ручной запуск проверки PNL');
    await this.handlePositionTracking();
  }
}