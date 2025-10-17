export type SidePrice = {
  lastPrice: number | null;
  ts: number;
};

export interface PriceSource {
  getPrice: (symbol: string) => Promise<SidePrice>;
}

export type Spread = {
  network: string;
  symbol: string;
  futurePrice: number;
  spotPrice: number;
  spread: number;
  dexId?: string;
  contract?: string;
  volume?: any;
  liquidity?: number;
  marketCap?: number;
};
