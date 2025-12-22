import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { MexcService } from '../exchanges/mexc.service';
import { PrismaService } from '../../prisma/prisma.service';
import axios from 'axios';

interface PnlObject {
  currency: string;
  startTime: number;
  endTime: number;
  includeUnrealisedPnl: number;
  reverse: number;
}

interface BalanceErrorStats {
  tg_id: string;
  error_days: number;
  last_check_date: string; // YYYY-MM-DD
}

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private readonly botToken = '8157144535:AAGf9kcOyDgHgjqxv8jhaCYfuQfXABRGrBs';
  private readonly botTokenTop = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private readonly adminChatId = '-1003350743436'; // ID группы для админов
  private readonly topChatId = '-1003350743436'; // ID группы для топ-3
  
  // Храним статистику ошибок в памяти
  private balanceErrorStats: Map<string, BalanceErrorStats> = new Map();
  private isProcessing = false;

  constructor(
    private readonly mexcService: MexcService,
    private readonly prismaService: PrismaService,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onModuleInit() {
    this.logger.log('ReportsService инициализирован');
    
    // Восстанавливаем статистику из памяти (или начинаем с нуля)
    this.loadErrorStatsFromMemory();
    
    const interval = setInterval(async () => {
      if (this.isProcessing) {
        this.logger.log('⚠️ Процесс уже выполняется, пропускаем...');
        return;
      }

      // Получаем московское время (UTC+3)
      const now = new Date();
      const mskTime = new Date(now.getTime() + (3 * 60 * 60 * 1000));
      const day = mskTime.getUTCDay();
      const hour = mskTime.getUTCHours();
      const minute = mskTime.getUTCMinutes();

      this.logger.log(`Проверка времени: МСК=${mskTime.toISOString()}, день=${day}, час=${hour}, минута=${minute}`);

      // Еженедельный отчет (воскресенье 19:00 по МСК)
      if (day === 0 && hour === 19 && minute === 0) {
        this.logger.log('📈 Запуск ЕЖЕНЕДЕЛЬНОГО отчёта!');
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

      // Ежедневный отчет (19:00 по МСК)
      if (hour === 19 && minute === 0) {
        this.logger.log('📊 Запуск ЕЖЕДНЕВНОГО отчёта!');
        try {
          this.isProcessing = true;
          await this.handlePositionTrackingForAdmins("day");
        } catch (e: any) {
          this.logger.error(`Ошибка при выполнении ежедневного отчёта: ${e.message}`);
        } finally {
          this.isProcessing = false;
        }
      }
    }, 60000); // Проверка каждую минуту

    this.scheduler.addInterval('report-check-interval', interval);
    this.logger.log('✅ Планировщик отчетов запущен');
  }

  private loadErrorStatsFromMemory() {
    try {
      // Можно загрузить из файла, если нужно сохранять между перезапусками
      // Пока просто инициализируем пустую мапу
      this.balanceErrorStats = new Map();
      this.logger.log('Статистика ошибок инициализирована');
    } catch (error) {
      this.logger.warn('Не удалось загрузить статистику ошибок, начинаем с нуля');
      this.balanceErrorStats = new Map();
    }
  }

  private saveErrorStatsToMemory() {
    try {
      // Можно сохранить в файл для persistence
      // Пока просто логируем текущее состояние
      this.logger.log(`Текущая статистика ошибок: ${this.balanceErrorStats.size} записей`);
    } catch (error) {
      this.logger.error('Ошибка сохранения статистики:', error);
    }
  }

  async sendMessageToChat(message: string, chatId: string): Promise<number | null> {
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
      const response = await axios.post(url, {
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });

      const msgId = Number(response?.data?.result?.message_id ?? null);
      this.logger.log(`Сообщение отправлено в чат ${chatId}: ${response.status}, id=${msgId}`);
      return Number.isFinite(msgId) ? msgId : null;
    } catch (error: any) {
      this.logger.error(
        `Не удалось отправить сообщение в чат ${chatId}: ${error.response?.data?.description || error.message}`
      );
      
      // Детальная диагностика ошибок
      if (error.response?.data?.description?.includes('chat not found') || 
          error.response?.data?.description?.includes('Chat not found')) {
        this.logger.error(`❗ ЧАТ НЕ НАЙДЕН ${chatId}! Проверьте:
          1. Бот добавлен в группу: @${this.getBotUsername()}
          2. ID чата правильный? (должен начинаться с -100 для супергрупп)
          3. Бот имеет права администратора?
          4. Группа преобразована в супергруппу?`);
          
        // Попробуем получить информацию о боте
        await this.checkBotStatus();
      }
      
      return null;
    }
  }

  private async checkBotStatus() {
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/getMe`;
      const response = await axios.get(url);
      this.logger.log(`Информация о боте: ${JSON.stringify(response.data)}`);
    } catch (error) {
      this.logger.error('Не удалось получить информацию о боте:', error);
    }
  }

  private getBotUsername(): string {
    // Извлечь username из токена или настроить вручную
    return 'YourBotUsername'; // Замените на реальный username бота
  }

  private async checkBotStatus() {
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/getMe`;
      const response = await axios.get(url);
      this.logger.log(`Информация о боте: ${JSON.stringify(response.data)}`);
    } catch (error) {
      this.logger.error('Не удалось получить информацию о боте:', error);
    }
  }

  private getBotUsername(): string {
    // Извлечь username из токена или настроить вручную
    return 'YourBotUsername'; // Замените на реальный username бота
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
      const topUsers = [];
      const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
      
      for (const user of users) {
        try {
          const responseUser = await this.processUserPNL(user, range);
          
          if (responseUser && typeof responseUser === 'object' && responseUser.data) {
            const summ = responseUser.data.historyDailyData.dailyPnlList.reduce((first, second) => first + second, 0);
            const commission = summ * 0.2;
            
            // Обновляем статистику ошибок (сбрасываем при успехе)
            this.updateBalanceErrorStat(user.tg_id, false, today);
            
            msg += `👤 ${user.tg_id}\n`;
            msg += `💰 Заработано: ${summ.toFixed(0)}$\n`;
            msg += `🎯 Должен в казну: ${commission.toFixed(0)}$\n\n`;
            
            topUsers.push({
              tg_id: user.tg_id,
              pnl: summ,
              commission: commission
            });
          } else {
            // Если это ошибка, добавляем в список проблемных пользователей
            const errorMsg = responseUser || 'Неизвестная ошибка';
            problemUsers += `❌ ${user.tg_id} - ${errorMsg}\n`;
            
            // Увеличиваем счетчик дней с ошибкой баланса
            this.updateBalanceErrorStat(user.tg_id, true, today);
          }
        } catch (error) {
          this.logger.error(`Ошибка обработки пользователя ${user.tg_id}:`, error);
          problemUsers += `❌ ${user.tg_id} - Ошибка обработки\n`;
          
          // Увеличиваем счетчик дней с ошибкой баланса
          this.updateBalanceErrorStat(user.tg_id, true, today);
        }
      }

      // Формируем топ-3
      topUsers.sort((a, b) => b.pnl - a.pnl);
      const top3 = topUsers.slice(0, 3);
      
      // Получаем пользователей с проблемами баланса
      const usersWithBalanceErrors = this.getUsersWithBalanceErrors();

      // Формируем итоговое сообщение
      let finalMessage = '';
      if (range === 'week') {
        finalMessage += '📈 <b>ЕЖЕНЕДЕЛЬНЫЙ ОТЧЕТ</b>\n\n';
      } else {
        finalMessage += '📊 <b>ЕЖЕДНЕВНЫЙ ОТЧЕТ</b>\n\n';
      }

      // Добавляем пользователей с проблемами получения баланса
      if (usersWithBalanceErrors.length > 0) {
        finalMessage += '<b>🚨 Пользователи с проблемами баланса:</b>\n';
        usersWithBalanceErrors.forEach(user => {
          finalMessage += `👤 ${user.tg_id} - ${user.error_days} дней подряд\n`;
        });
        finalMessage += '\n';
      }

      if (msg) {
        finalMessage += '<b>✅ Успешные отчеты:</b>\n' + msg + '\n';
      }

      if (problemUsers) {
        finalMessage += '<b>🚨 Проблемные пользователи (сегодня):</b>\n' + problemUsers;
      }

      if (!msg && !problemUsers && usersWithBalanceErrors.length === 0) {
        finalMessage += 'ℹ️ Нет данных для отчета';
      }

      // Отправляем отчет админам
      const sent = await this.sendMessageToChat(finalMessage, this.adminChatId);
      
      // Отправляем топ-3 отдельным сообщением
      if (top3.length > 0) {
        let top3Msg = range === 'week' 
          ? '🏆 <b>ТОП-3 ЗА НЕДЕЛЮ</b>\n\n'
          : '🏆 <b>ТОП-3 ЗА ДЕНЬ</b>\n\n';
        
        top3.forEach((user, index) => {
          top3Msg += `${this.getMedal(index)} ${user.tg_id}\n`;
          top3Msg += `  📈 PnL: ${user.pnl.toFixed(0)}$\n`;
          top3Msg += `  💰 К оплате: ${user.commission.toFixed(0)}$\n\n`;
        });
        
        // Отправляем топ в ту же или другую группу
        const topChat = this.topChatId || this.adminChatId;
        await this.sendMessageToChat(top3Msg, topChat);
      }

      // Сохраняем статистику
      this.saveErrorStatsToMemory();
      
      this.logger.log(`Проверка PNL завершена. Успешно: ${topUsers.length}, Проблемы: ${problemUsers ? problemUsers.split('❌').length - 1 : 0}`);

    } catch (error) {
      this.logger.error('Ошибка при выполнении проверки PNL:', error);
      await this.sendMessageToChat(
        `🚨 <b>КРИТИЧЕСКАЯ ОШИБКА ОТЧЕТА</b>\n\nОшибка: ${error.message}`,
        this.adminChatId
      );
    }
  }

  private getMedal(index: number): string {
    switch(index) {
      case 0: return '🥇';
      case 1: return '🥈';
      case 2: return '🥉';
      default: return `${index + 1}.`;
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
            
            await this.sendMessageToChat(
              `📈 <b>Еженедельный отчет</b>\n\n` +
              `Всего заработано за неделю: ${summ.toFixed(0)}$\n` +
              `К оплате: ${commission.toFixed(0)}$`,
              user.tg_id
            );
          } else {
            await this.sendMessageToChat(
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
      
      if (error.response?.status === 401) {
        return `Ошибка 401 - Неверный API ключ`;
      } else if (error.code === 'ECONNREFUSED' || error.message?.includes('proxy')) {
        return `Проблема с прокси`;
      } else if (error.response?.status === 429) {
        return `Лимит запросов`;
      } else if (error.message?.includes('timeout')) {
        return `Таймаут запроса`;
      } else {
        return `Неизвестная ошибка: ${error.message}`;
      }
    }
  }

  private async generatePnlObject(user: any, range: string): Promise<PnlObject> {
    const now = new Date();
    
    // Рассчитываем время в UTC
    const endTimeDate = new Date(now);
    endTimeDate.setUTCHours(16, 59, 59, 0); // 16:59 UTC = 19:59 МСК
    
    let startTimeDate;

    if (range === 'week') {
      // Неделю назад
      startTimeDate = new Date(now);
      startTimeDate.setDate(now.getDate() - 8);
      startTimeDate.setUTCHours(17, 0, 0, 0); // 17:00 UTC = 20:00 МСК
    } else {
      // Вчера
      startTimeDate = new Date(now);
      startTimeDate.setDate(now.getDate() - 1);
      startTimeDate.setUTCHours(17, 0, 0, 0); // 17:00 UTC = 20:00 МСК
    }

    return {
      currency: "USDT",
      startTime: Math.floor(startTimeDate.getTime()),
      endTime: Math.floor(endTimeDate.getTime()),
      includeUnrealisedPnl: 1,
      reverse: 0
    };
  }

  // Методы для работы со статистикой ошибок в памяти

  private updateBalanceErrorStat(tg_id: string, hadError: boolean, today: string): void {
    const existingStat = this.balanceErrorStats.get(tg_id);
    
    if (hadError) {
      // Если была ошибка
      if (existingStat && existingStat.last_check_date === today) {
        // Уже сегодня была ошибка, счетчик не меняем
      } else if (existingStat && existingStat.last_check_date === this.getYesterdayDate()) {
        // Вчера была ошибка, продолжаем счетчик
        this.balanceErrorStats.set(tg_id, {
          tg_id,
          error_days: existingStat.error_days + 1,
          last_check_date: today
        });
      } else {
        // Новая ошибка или перерыв был
        this.balanceErrorStats.set(tg_id, {
          tg_id,
          error_days: 1,
          last_check_date: today
        });
      }
    } else {
      // Успешная проверка - сбрасываем счетчик
      if (existingStat) {
        existingStat.error_days = 0;
        existingStat.last_check_date = today;
        this.balanceErrorStats.set(tg_id, existingStat);
      } else {
        this.balanceErrorStats.set(tg_id, {
          tg_id,
          error_days: 0,
          last_check_date: today
        });
      }
    }
  }

  private getUsersWithBalanceErrors(): BalanceErrorStats[] {
    const result: BalanceErrorStats[] = [];
    
    for (const stat of this.balanceErrorStats.values()) {
      if (stat.error_days > 0 && stat.last_check_date === new Date().toISOString().split('T')[0]) {
        result.push(stat);
      }
    }
    
    // Сортируем по количеству дней с ошибками
    return result.sort((a, b) => b.error_days - a.error_days);
  }

  private getYesterdayDate(): string {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return yesterday.toISOString().split('T')[0];
  }

  // Метод для сброса статистики (можно вызывать вручную)
  resetAllBalanceErrorStats(): void {
    this.balanceErrorStats.clear();
    this.logger.log('Статистика ошибок баланса сброшена');
  }

  // Метод для получения текущей статистики (для отладки)
  getCurrentErrorStats(): BalanceErrorStats[] {
    return Array.from(this.balanceErrorStats.values());
  }

  async manualTriggerPNLCheck() {
    this.logger.log('Ручной запуск проверки PNL');
    await this.handlePositionTracking();
  }

  // Метод для тестирования отправки в группу
  async testGroupMessage() {
    try {
      const testMessage = `🧪 <b>ТЕСТОВОЕ СООБЩЕНИЕ</b>\n\n` +
        `Время сервера: ${new Date().toISOString()}\n` +
        `Чат ID: ${this.adminChatId}\n` +
        `Бот токен: ${this.botToken?.substring(0, 10)}...\n\n` +
        `Если вы видите это сообщение, значит бот может писать в группу!`;
      
      const result = await this.sendMessageToChat(testMessage, this.adminChatId);
      
      if (result) {
        this.logger.log(`✅ Тестовое сообщение успешно отправлено в чат ${this.adminChatId}`);
      } else {
        this.logger.error(`❌ Не удалось отправить тестовое сообщение в чат ${this.adminChatId}`);
      }
    } catch (error) {
      this.logger.error('Ошибка тестирования отправки в группу:', error);
    }
  }
}