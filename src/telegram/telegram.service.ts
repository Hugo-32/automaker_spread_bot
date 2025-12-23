import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly botToken = '8413309374:AAGWQSV27M7p1deYSpEoLIQz_KSOe0DDJaA';
  private readonly chatId = '-1003156224934  ';

  async sendMessage(message: string,chatId:string='-1003156224934  '): Promise<void> {
    await this.sendMessageGetId(message,chatId);
  }

  async editMessageText(messageId: number, text: string): Promise<boolean> {
    if (!this.botToken || !this.chatId) return false;
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/editMessageText`;
      await axios.post(url, {
        chat_id: this.chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      return true;
    } catch (e: any) {
      this.logger.error(`Failed to edit Telegram message: ${e.response?.data?.description || e.message}`);
      return false;
    }
  }
  
  getMessageLink(messageId: number): string {
    const channelId = String(this.chatId).replace('-100', '');
    return `https://t.me/c/${channelId}/${messageId}`;
  }

  async sendMessageGetId(message: string,chatId:string='-1003156224934  '): Promise<number | null> {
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

  async sendReply(message: string, replyToMessageId: number): Promise<number | null> {
    if (!this.botToken || !this.chatId) {
      this.logger.warn('Telegram bot token or chat ID not configured');
      return null;
    }

    try {
      const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
      const response = await axios.post(url, {
        chat_id: this.chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_to_message_id: replyToMessageId,
        allow_sending_without_reply: true,
      });

      const msgId = Number(response?.data?.result?.message_id ?? null);
      this.logger.log(`Telegram reply sent: ${response.status}, id=${msgId}`);
      return Number.isFinite(msgId) ? msgId : null;
    } catch (error: any) {
      this.logger.error(
        `Failed to send Telegram reply: ${error.response?.data?.description || error.message}`,
      );
      return null;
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