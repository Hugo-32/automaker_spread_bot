import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly botToken = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private readonly chatId = '-1003156224934';
  private readonly MAX_MESSAGE_LENGTH = 4096; // Вернем нормальный лимит

  async sendMessage(message: string): Promise<void> {
    if (!this.botToken || !this.chatId) {
      this.logger.warn('Telegram bot token or chat ID not configured');
      return;
    }

    try {
      // Разбиваем сообщение на части если оно слишком длинное
      const messages = this.splitMessage(message);
      
      for (const msg of messages) {
        const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
        
        const response = await axios.post(url, {
          chat_id: this.chatId,
          text: msg,
          parse_mode: 'HTML'
        });
        
        this.logger.log(`Telegram message sent: ${response.status}`);
        
        // Небольшая задержка между сообщениями
        if (messages.length > 1) {
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }
      
      this.logger.log(`Telegram messages sent successfully (${messages.length} parts)`);
    } catch (error: any) {
      this.logger.error(`Failed to send Telegram message: ${error.response?.data?.description || error.message}`);
    }
  }

  private splitMessage(message: string): string[] {
    if (message.length <= this.MAX_MESSAGE_LENGTH) {
      return [message];
    }

    const messages: string[] = [];
    const blocks = message.split('\n\n'); // Разбиваем по блокам (между токенами)
    
    let currentMessage = '';

    for (const block of blocks) {
      // Если блок сам по себе слишком большой, пропускаем его
      if (block.length > this.MAX_MESSAGE_LENGTH) {
        continue;
      }

      // Если добавление блока превысит лимит, сохраняем текущее сообщение
      if (currentMessage.length + block.length + 2 > this.MAX_MESSAGE_LENGTH) {
        if (currentMessage) {
          messages.push(currentMessage.trim());
          currentMessage = '';
        }
      }

      if (currentMessage === '') {
        currentMessage = block;
      } else {
        currentMessage += '\n\n' + block;
      }
    }

    // Добавляем последнее сообщение
    if (currentMessage.trim()) {
      messages.push(currentMessage.trim());
    }

    return messages;
  }
}