// src/position/position-tracker.service.ts
import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

interface OpenPosition {
  symbol: string;
  contract: string;
  network: string;
  openedAt: number;
  userId: number; // ← Должно быть number
  tgId: string;
}

function normalizeSymbolKey(s: string): string {
  return (s || '').trim().toUpperCase().replace(/_USDT$/, '');
}

interface PositionsData {
  [userId: string]: { 
    [symbol: string]: OpenPosition;
  };
}

@Injectable()
export class PositionTrackerService {
  private readonly logger = new Logger(PositionTrackerService.name);
  private readonly positionsFile = path.join(process.cwd(), 'open-positions.json');
  private positions: PositionsData = {};

  constructor() {
    this.loadPositions();
  }

  private loadPositions() {
    try {
      if (fs.existsSync(this.positionsFile)) {
        const data = fs.readFileSync(this.positionsFile, 'utf8');
        this.positions = JSON.parse(data);
        this.logger.log(`Загружено ${Object.keys(this.positions).length} пользователей с открытыми позициями`);
      } else {
        this.positions = {};
        this.savePositions();
      }
    } catch (error) {
      this.logger.error('Ошибка загрузки позиций:', error);
      this.positions = {};
    }
  }

  private savePositions() {
    try {
      fs.writeFileSync(this.positionsFile, JSON.stringify(this.positions, null, 2));
    } catch (error) {
      this.logger.error('Ошибка сохранения позиций:', error);
    }
  }

  addPosition(userId: number, tgId: string, symbol: string, contract: string, network: string) {
    const userIdStr = userId.toString(); // ← Конвертируем число в строку для ключа

    console.log('ДОБАВЛЯЕМ СИМВОЛ',symbol)
    
    if (!this.positions[userIdStr]) {
      this.positions[userIdStr] = {};
    }
    const symbolKey = normalizeSymbolKey(symbol);

    this.positions[userIdStr][symbolKey] = {
      symbol,
      contract,
      network,
      openedAt: Date.now(),
      userId: userId, // ← Сохраняем как число
      tgId
    };

    this.savePositions();
    this.logger.log(`✅ Добавлена позиция для пользователя ${tgId} (id: ${userId}): ${symbol}`);
  }

  removePosition(userId: number, symbol: string) {
  const userIdStr = userId.toString();
  const key = normalizeSymbolKey(symbol);
  if (this.positions[userIdStr]?.[key]) {
      delete this.positions[userIdStr][symbol];
      
      // Если у пользователя не осталось позиций, удаляем его запись
      if (Object.keys(this.positions[userIdStr]).length === 0) {
        delete this.positions[userIdStr];
      }
      
      this.savePositions();
      this.logger.log(`❌ Удалена позиция для пользователя ${userId}: ${symbol}`);
    }
  }

  hasPosition(userId: number, symbol: string): boolean {
  const userIdStr = userId.toString();
  const key = normalizeSymbolKey(symbol);
  return !!(this.positions[userIdStr] && this.positions[userIdStr][key]);
}

  getUserPositions(userId: number): OpenPosition[] {
    const userIdStr = userId.toString();
    if (!this.positions[userIdStr]) return [];
    return Object.values(this.positions[userIdStr]);
  }

  getAllPositions(): PositionsData {
    return { ...this.positions };
  }

  // Очистка старых позиций
  cleanupOldPositions(maxAgeHours: number = 24) {
    const now = Date.now();
    const maxAge = maxAgeHours * 60 * 60 * 1000;
    let cleanedCount = 0;

    for (const [userIdStr, userPositions] of Object.entries(this.positions)) {
      for (const [symbol, position] of Object.entries(userPositions)) {
        if (now - position.openedAt > maxAge) {
          delete this.positions[userIdStr][symbol];
          cleanedCount++;
          this.logger.log(`🧹 Очищена старая позиция: ${symbol} для пользователя ${userIdStr}`);
        }
      }

      // Удаляем пустые записи пользователей
      if (Object.keys(this.positions[userIdStr]).length === 0) {
        delete this.positions[userIdStr];
      }
    }

    if (cleanedCount > 0) {
      this.savePositions();
      this.logger.log(`Очищено ${cleanedCount} старых позиций`);
    }
  }
}