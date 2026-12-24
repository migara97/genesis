import type { Candle, ConnectionHealth, OrderBookSnapshot, TradeTick } from "@of/shared";

export interface ExchangeCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface MarketDataHandlers {
  onTrade: (trade: TradeTick) => void;
  onBook: (book: OrderBookSnapshot) => void;
  onCandle?: (candle: Candle) => void;
  onHealth?: (health: ConnectionHealth) => void;
  onError?: (error: Error) => void;
}

export interface ExchangeMarketDataAdapter {
  readonly id: string;
  connect(symbols: string[], handlers: MarketDataHandlers): Promise<void>;
  /** quiet: skip connected=false health emit (used during intentional symbol focus switch). */
  disconnect(opts?: { quiet?: boolean }): Promise<void>;
  getHealth(): ConnectionHealth;
  fetchKlines(symbol: string, interval: string, limit?: number): Promise<Candle[]>;
  fetchOrderBookSnapshot(symbol: string, limit?: number): Promise<OrderBookSnapshot>;
  /** Optional REST tape seed so Footprint/CVD/VP are not empty until the first live tick. */
  fetchRecentTrades?(symbol: string, limit?: number): Promise<TradeTick[]>;
}

export interface ExchangeOrderResult {
  orderId: string;
  status: string;
  executedQty: number;
  /** 0 when the exchange did not report it yet. */
  avgPrice: number;
}

export interface ExchangePosition {
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  entryPrice: number;
  unrealizedPnl: number;
}

export interface ExchangeTradingAdapter {
  readonly id: string;
  placeMarketOrder(
    symbol: string,
    side: "BUY" | "SELL",
    quantity: number,
    opts: { clientOrderId: string; reduceOnly?: boolean },
  ): Promise<ExchangeOrderResult>;
  getOrder(symbol: string, clientOrderId: string): Promise<ExchangeOrderResult>;
  /** Stop that closes the whole position; side is opposite to the position. */
  placeProtectiveStop(
    symbol: string,
    side: "BUY" | "SELL",
    triggerPrice: number,
    clientAlgoId: string,
  ): Promise<{ algoId: string }>;
  cancelProtectiveStop(clientAlgoId: string): Promise<void>;
  cancelOrder(symbol: string, orderId: string): Promise<void>;
  /** Non-zero positions only. */
  getPositions(): Promise<ExchangePosition[]>;
  isHedgeMode(): Promise<boolean>;
  getBalance(): Promise<{ asset: string; free: number; locked: number }[]>;
}
