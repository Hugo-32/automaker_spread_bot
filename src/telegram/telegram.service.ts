import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly botToken = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private readonly chatId = '-1003156224934';

  async sendMessage(message: string): Promise<void> {
    if (!this.botToken || !this.chatId) {
      this.logger.warn('Telegram bot token or chat ID not configured');
      return;
    }

    try {
      const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;

      const response = await axios.post(url, {
        chat_id: this.chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      });

      this.logger.log(`Telegram message sent: ${response.status}`);
    } catch (error: any) {
      this.logger.error(
        `Failed to send Telegram message: ${error.response?.data?.description || error.message}`,
      );
    }
  }

  async sendMultipleMessages(
    messages: string[],
    delayMs: number = 300,
  ): Promise<void> {
    for (let i = 0; i < messages.length; i++) {
      try {
        await this.sendMessage(messages[i]);

        if (i < messages.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      } catch (error) {
        this.logger.error(
          `Failed to send message ${i + 1}/${messages.length}: ${error}`,
        );
      }
    }

    this.logger.log(`Sent ${messages.length} Telegram messages`);
  }
}
