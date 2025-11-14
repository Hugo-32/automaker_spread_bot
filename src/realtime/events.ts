export type SpreadEventType = 'SPREAD_ALERT' | 'SPREAD_CLOSED' | 'HEARTBEAT';

export interface SpreadEventPayload {
  event: SpreadEventType;
  id: string;                 // UUID для идемпотентности
  symbol: string;
  contract: string;
  network: string;            // eth|bsc|base|...
  spread: number;
  direction: 'LONG' | 'SHORT';
  futurePrice: number;
  spotPrice: number;
  volume?: Record<string, number>;
  liquidity?: number;
  marketCap?: number;
  dexId?: string;
  mexcTicker?: string;
  ts: number;                 // epoch ms
  meta?: Record<string, any>;
  whitelisted_size?:number;
  whitelisted_min_spread?:number;
}