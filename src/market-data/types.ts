export type SidePrice = {
    lastPrice: number | null;
    ts: number;
};

export interface PriceSource {
    getPrice: (symbol: string) => Promise<SidePrice>;
}
