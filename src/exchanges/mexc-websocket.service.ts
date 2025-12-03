import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import * as WebSocket from 'ws';

@Injectable()
export class MexcWebSocketService implements OnModuleDestroy {
  private readonly logger = new Logger(MexcWebSocketService.name);
  private ws: WebSocket | null = null;
  private readonly socketUrl = 'wss://contract.mexc.com/edge';
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnecting = false;
  private pingInterval: NodeJS.Timeout | null = null;
  private subscribedSymbols = new Set<string>();

  private prices: Record<string, number> = {};

  constructor() {
    setTimeout(() => this.connect(), 1000);
  }

  private connect() {
    if (this.isConnecting || this.ws?.readyState === WebSocket.OPEN) {
      return;
    }

    this.isConnecting = true;
    
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
    }

    try {
      this.logger.log(`Подключение к WebSocket: ${this.socketUrl}`);
      
      this.ws = new WebSocket(this.socketUrl);

      const connectionTimeout = setTimeout(() => {
        if (this.ws?.readyState !== WebSocket.OPEN) {
          this.logger.error('Таймаут подключения WebSocket');
          this.ws?.close();
          this.isConnecting = false;
          this.scheduleReconnect();
        }
      }, 10000);

      this.ws.on('open', () => {
        clearTimeout(connectionTimeout);
        this.logger.log('WebSocket подключен к MEXC Futures');
        this.isConnecting = false;
        
        this.startPing();
        this.resubscribeToSymbols();
      });

      this.ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          this.handleMessage(message);
        } catch (error) {
          this.logger.error('Ошибка парсинга сообщения:', error);
        }
      });

      this.ws.on('error', (err) => {
        clearTimeout(connectionTimeout);
        this.logger.error('Ошибка WebSocket:', err);
        this.isConnecting = false;
        this.scheduleReconnect();
      });

      this.ws.on('close', (code, reason) => {
        clearTimeout(connectionTimeout);
        this.logger.warn(`WebSocket закрыт. Код: ${code}, Причина: ${reason.toString()}`);
        this.isConnecting = false;
        this.stopPing();
        this.scheduleReconnect();
      });

    } catch (error) {
      this.logger.error('Ошибка создания WebSocket:', error);
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  private handleMessage(message: any) {
    if (message?.method === 'ping') {
      this.sendMessage({ method: 'pong' });
      return;
    }
    
    if (message?.channel === 'pong') {
      return; // Убрали лог pong
    }

    // Обработка тикеров
    if (message?.channel === 'push.tickers') {
      this.handleTickers(message.data);
    } else if (message?.channel === 'push.ticker') {
      this.handleSingleTicker(message.data);
    }
    
    // Убрали лог всех сообщений this.logger.debug('Получено сообщение:', message);
  }

  private handleTickers(tickers: any[]) {
    if (!Array.isArray(tickers)) return;
    
    let updatedCount = 0;
    
    for (const ticker of tickers) {
      if (ticker?.symbol && ticker?.lastPrice !== undefined) {
        const symbol = this.extractBaseSymbol(ticker.symbol);
        
        if (symbol) {
          const price = parseFloat(ticker.lastPrice);
          if (!isNaN(price)) {
            this.prices[symbol] = price;
            updatedCount++;
          }
        }
      }
    }
    
    // Логируем только общее количество обновленных тикеров
    if (updatedCount > 0) {
      this.logger.debug(`Обновлено ${updatedCount} тикеров через push.tickers`);
    }
  }

  private handleSingleTicker(ticker: any) {
    if (ticker?.symbol && ticker?.lastPrice !== undefined) {
      const symbol = this.extractBaseSymbol(ticker.symbol);
      
      if (symbol) {
        const price = parseFloat(ticker.lastPrice);
        if (!isNaN(price)) {
          this.prices[symbol] = price;
          this.logger.debug(`Обновлен тикер ${symbol}: ${price}`);
        }
      }
    }
  }

  // Метод для извлечения базового символа из фьючерсного символа
  private extractBaseSymbol(futureSymbol: string): string | null {
    // Убираем суффиксы _USDT, _USDC, _USD
    const suffixes = ['_USDT'];
    
    for (const suffix of suffixes) {
      if (futureSymbol.endsWith(suffix)) {
        return futureSymbol.slice(0, -suffix.length).toUpperCase();
      }
    }
    
    return futureSymbol.toUpperCase();
  }

  private startPing() {
    this.stopPing();
    
    this.pingInterval = setInterval(() => {
      this.sendPing();
    }, 15000);
  }

  private stopPing() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private sendPing() {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendMessage({ method: 'ping' });
    }
  }

  private resubscribeToSymbols() {
    if (this.subscribedSymbols.size > 0) {
      this.logger.log(`Переподписка на ${this.subscribedSymbols.size} символов`);
      
      for (const symbol of this.subscribedSymbols) {
        this.subscribeToTicker(symbol);
      }
    } else {
      // Подписываемся на все тикеры
      this.subscribeToAllTickers();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    
    const delay = 5000;
    this.reconnectTimer = setTimeout(() => {
      this.logger.log('Попытка переподключения...');
      this.connect();
    }, delay);
  }

  getPrice(symbol: string): number | undefined {
    const upperSymbol = symbol.toUpperCase();
    
    // Прямой поиск
    if (this.prices[upperSymbol] !== undefined) {
      return this.prices[upperSymbol];
    }
    
    // Для символов с префиксами (например, 1000BONK)
    for (const key in this.prices) {
      if (key.includes(upperSymbol) || upperSymbol.includes(key)) {
        return this.prices[key];
      }
    }
    
    return undefined;
  }

  getAllPrices(): Record<string, number> {
    return { ...this.prices };
  }

  sendMessage(message: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        const messageStr = JSON.stringify(message);
        this.ws.send(messageStr);
        // Убрали лог отправки сообщений
      } catch (error) {
        this.logger.error('Ошибка отправки сообщения:', error);
      }
    } else {
      this.logger.warn('WebSocket не готов для отправки сообщения');
    }
  }

  private subscribeToAllTickers() {
    const subscribeMessage = {
      method: 'sub.tickers',
      param: {}
    };
    this.sendMessage(subscribeMessage);
    this.logger.log('Подписка на все тикеры');
  }

  subscribeToTicker(symbol: string) {
    const normalizedSymbol = symbol.toUpperCase();
    this.subscribedSymbols.add(normalizedSymbol);
    
    const subscribeMessage = {
      method: 'sub.ticker',
      param: {
        symbol: `${normalizedSymbol}_USDT`
      }
    };
    
    this.sendMessage(subscribeMessage);
    this.logger.log(`Подписка на тикер: ${normalizedSymbol}`);
  }

  unsubscribeFromTicker(symbol: string) {
    const normalizedSymbol = symbol.toUpperCase();
    this.subscribedSymbols.delete(normalizedSymbol);
    
    const unsubscribeMessage = {
      method: 'unsub.ticker',
      param: {
        symbol: `${normalizedSymbol}_USDT`
      }
    };
    
    this.sendMessage(unsubscribeMessage);
    this.logger.log(`Отписка от тикера: ${normalizedSymbol}`);
  }

  onModuleDestroy() {
    this.stopPing();
    
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
    }
    
    this.logger.log('MexcWebSocketService уничтожен');
  }

  // Метод для отладки - показывает только ключевые тикеры
  logKeyPrices(): void {
    const keySymbols = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA'];
    const result: Record<string, number> = {};
    
    for (const symbol of keySymbols) {
      const price = this.getPrice(symbol);
      if (price !== undefined) {
        result[symbol] = price;
      }
    }
    
    if (Object.keys(result).length > 0) {
      this.logger.log('Ключевые цены из WebSocket:', result);
    }
  }
}