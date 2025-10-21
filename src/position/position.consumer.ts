import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { io, Socket } from 'socket.io-client';
import { SpreadEventPayload } from '../realtime/events';

@Injectable()
export class PositionWsConsumer implements OnModuleInit {
  private readonly logger = new Logger(PositionWsConsumer.name);
  private socket: Socket;

  onModuleInit() {
    // локально к этому же приложению (порт = порт вашего Nest HTTP, по умолчанию 3000)
    this.socket = io('http://localhost:3000/signals', {
      transports: ['websocket'],
      // без аутентификации, локально
      query: { /* можно ограничить поток: network: 'eth', symbol: 'ABC' */ }
    });

    this.socket.on('connect', () => this.logger.log(`WS connected: ${this.socket.id}`));
    this.socket.on('disconnect', (reason) => this.logger.warn(`WS disconnected: ${reason}`));

    this.socket.on('spread', (payload: SpreadEventPayload) => {
      // Здесь ваша логика открытия позиций
      this.handleSpread(payload).catch(err => this.logger.error(err));
    });
  }

  private async handleSpread(payload: SpreadEventPayload) {
    this.logger.log(`[${payload.event}] ${payload.symbol} ${payload.direction} spread=${payload.spread.toFixed(2)}%`);

    // Примеры базовых фильтров/правил:
    if (payload.event !== 'SPREAD_ALERT') return;

    // TODO: идемпотентность (проверить payload.id в БД)
    // TODO: риск-чеки (ликвидность/объём, лимиты)
    // TODO: рассчитать размер позиции, затем вызвать MexcService/Adapter

    // Пример заглушки:
    // await this.orderExecutor.openPosition({ symbol: payload.symbol, side: payload.direction === 'LONG' ? 'BUY' : 'SELL', ... });
  }
}
