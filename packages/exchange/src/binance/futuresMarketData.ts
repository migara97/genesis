import WebSocket from "ws";
import type { Candle, ConnectionHealth, OrderBookSnapshot, TradeTick } from "@of/shared";
import type { ExchangeMarketDataAdapter, MarketDataHandlers } from "../types.js";

const REST = "https://fapi.binance.com";
/**
 * Binance USD-M now routes streams by tier:
 * - /public  → high-freq book (@depth, @bookTicker)
 * - /market  → aggTrade, kline, markPrice, …
 * Unrouted /stream only receives /public data, so TradFi perps (UVXY, TSLA, …)
 * never get @aggTrade there — Footprint/CVD/VP stay empty while DOM still moves.
 */
const WS_HOSTS = [
  "wss://fstream.binance.com",
  "wss://fstream.binancefuture.com",
] as const;
/** Only treat missing trades as a routing failure when depth is clearly alive. */
const TRADE_WATCHDOG_MS = 12_000;
const TRADE_WATCHDOG_MIN_DEPTH = 5;
/** Sockets can stay "open" with zero frames — reconnect so OF panels do not freeze together. */
const STALE_FEED_MS = 45_000;
const BOOK_RESYNC_RETRY_MS = 5_000;

interface DepthEvent {
  e: string;
  E: number;
  T: number;
  s: string;
  U: number;
  u: number;
  pu: number;
  b: [string, string][];
  a: [string, string][];
}

interface AggTradeEvent {
  e: string;
  E: number;
  a: number;
  s: string;
  p: string;
  q: string;
  T: number;
  m: boolean;
}

type SocketKind = "market" | "public";

/**
 * Binance USD-M Futures public market data adapter.
 * Aggressor side is exchange-reported via aggTrade.m (buyer is maker => seller aggressor).
 */
export class BinanceFuturesMarketDataAdapter implements ExchangeMarketDataAdapter {
  readonly id = "binance-futures";
  private marketWs: WebSocket | null = null;
  private publicWs: WebSocket | null = null;
  private handlers: MarketDataHandlers | null = null;
  private symbols: string[] = [];
  private reconnectAttempts = 0;
  private shouldRun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private books = new Map<string, LocalBook>();
  private connId = 0;
  private wsHostIndex = 0;
  private lastTradeAt = 0;
  private lastMessageAt = 0;
  private depthMsgCount = 0;
  private tradeWatchdog: NodeJS.Timeout | null = null;
  private staleWatchdog: NodeJS.Timeout | null = null;
  private marketOpen = false;
  private publicOpen = false;
  private health: ConnectionHealth = {
    exchange: this.id,
    connected: false,
    reconnectAttempts: 0,
    symbols: [],
  };

  async connect(symbols: string[], handlers: MarketDataHandlers): Promise<void> {
    this.symbols = symbols.map((s) => s.toUpperCase());
    this.handlers = handlers;
    this.shouldRun = true;
    await this.openSockets();
  }

  async disconnect(opts?: { quiet?: boolean }): Promise<void> {
    this.connId += 1;
    this.shouldRun = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearTradeWatchdog();
    this.clearStaleWatchdog();
    this.closeSockets();
    this.marketOpen = false;
    this.publicOpen = false;
    this.health = { ...this.health, connected: false };
    // Focus switches reconnect immediately — don't flash the desk pill to "down".
    if (!opts?.quiet) this.emitHealth();
  }

  getHealth(): ConnectionHealth {
    return { ...this.health };
  }

  async fetchKlines(symbol: string, interval: string, limit = 200): Promise<Candle[]> {
    const url = `${REST}/fapi/v1/klines?symbol=${symbol.toUpperCase()}&interval=${interval}&limit=${limit}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Binance klines failed: ${res.status}`);
    const raw = (await res.json()) as (string | number)[][];
    return raw.map((k) => ({
      symbol: symbol.toUpperCase(),
      interval,
      openTime: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
      closeTime: Number(k[6]),
    }));
  }

  async fetchOrderBookSnapshot(symbol: string, limit = 1000): Promise<OrderBookSnapshot> {
    const url = `${REST}/fapi/v1/depth?symbol=${symbol.toUpperCase()}&limit=${limit}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Binance depth failed: ${res.status}`);
    const raw = (await res.json()) as {
      lastUpdateId: number;
      bids: [string, string][];
      asks: [string, string][];
    };
    return {
      exchange: this.id,
      symbol: symbol.toUpperCase(),
      lastUpdateId: raw.lastUpdateId,
      timestamp: Date.now(),
      bids: raw.bids.map(([p, q]) => ({ price: Number(p), quantity: Number(q) })),
      asks: raw.asks.map(([p, q]) => ({ price: Number(p), quantity: Number(q) })),
    };
  }

  async fetchRecentTrades(symbol: string, limit = 500): Promise<TradeTick[]> {
    const capped = Math.min(Math.max(1, limit), 1000);
    const url = `${REST}/fapi/v1/aggTrades?symbol=${symbol.toUpperCase()}&limit=${capped}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Binance aggTrades failed: ${res.status} (${symbol.toUpperCase()})`);
    }
    const raw = (await res.json()) as {
      a: number;
      p: string;
      q: string;
      T: number;
      m: boolean;
    }[];
    return raw.map((ev) => ({
      exchange: this.id,
      symbol: symbol.toUpperCase(),
      tradeId: String(ev.a),
      price: Number(ev.p),
      quantity: Number(ev.q),
      buyerAggressor: !ev.m,
      aggressorSource: "exchange_flag" as const,
      timestamp: ev.T,
    }));
  }

  private async openSockets(): Promise<void> {
    const connId = ++this.connId;
    const host = WS_HOSTS[this.wsHostIndex % WS_HOSTS.length]!;
    const ids = this.symbols.map((s) => s.toLowerCase());
    const tradeStreams = ids.map((id) => `${id}@aggTrade`).join("/");
    const depthStreams = ids.map((id) => `${id}@depth@100ms`).join("/");

    this.lastTradeAt = 0;
    this.lastMessageAt = 0;
    this.depthMsgCount = 0;
    this.clearTradeWatchdog();
    this.clearStaleWatchdog();
    this.closeSockets();
    this.marketOpen = false;
    this.publicOpen = false;

    try {
      await Promise.all([
        this.openOneSocket(connId, "market", `${host}/market/stream?streams=${tradeStreams}`),
        this.openOneSocket(connId, "public", `${host}/public/stream?streams=${depthStreams}`),
      ]);
    } catch (err) {
      if (connId === this.connId) {
        this.closeSockets();
        this.marketOpen = false;
        this.publicOpen = false;
      }
      throw err;
    }

    if (connId !== this.connId) return;

    // Fresh dual-socket session — clear backoff so a blip does not keep the desk dark.
    this.reconnectAttempts = 0;
    this.health = {
      ...this.health,
      connected: this.marketOpen && this.publicOpen,
      lastError: undefined,
      reconnectAttempts: 0,
      symbols: this.symbols,
      lastMessageAt: Date.now(),
    };
    this.emitHealth();
    this.armTradeWatchdog(connId);
    this.armStaleWatchdog(connId);
    void this.bootstrapBooks().catch((err) => this.handlers?.onError?.(err as Error));
  }

  private openOneSocket(connId: number, kind: SocketKind, url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      if (kind === "market") this.marketWs = ws;
      else this.publicWs = ws;
      let settled = false;

      ws.on("open", () => {
        if (connId !== this.connId) {
          ws.close();
          return;
        }
        if (kind === "market") this.marketOpen = true;
        else this.publicOpen = true;
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      ws.on("message", (data) => {
        if (connId === this.connId) this.onMessage(data.toString());
      });

      ws.on("error", (err) => {
        if (connId !== this.connId) return;
        this.health = { ...this.health, lastError: `${kind}: ${err.message}` };
        this.emitHealth();
        this.handlers?.onError?.(err);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      ws.on("close", () => {
        if (connId !== this.connId) return;
        if (kind === "market") this.marketOpen = false;
        else this.publicOpen = false;
        this.clearTradeWatchdog();
        this.clearStaleWatchdog();
        this.health = { ...this.health, connected: false };
        this.emitHealth();
        // Tear peer down so we never run half-connected (trades without depth or vice versa).
        this.connId += 1;
        this.closeSockets();
        if (this.shouldRun) this.scheduleReconnect();
      });
    });
  }

  private closeSockets(): void {
    this.marketWs?.close();
    this.publicWs?.close();
    this.marketWs = null;
    this.publicWs = null;
  }

  private scheduleReconnect(rotateHost = false): void {
    if (!this.shouldRun) return;
    if (this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    if (rotateHost) this.wsHostIndex = (this.wsHostIndex + 1) % WS_HOSTS.length;
    // Keep recovery fast so Footprint/CVD/VP do not sit empty for long after a socket drop.
    const delay = Math.min(8_000, 500 * 2 ** Math.min(this.reconnectAttempts, 4));
    this.health = {
      ...this.health,
      connected: false,
      reconnectAttempts: this.reconnectAttempts,
      lastError: `Reconnecting Futures WS (attempt ${this.reconnectAttempts})…`,
    };
    this.emitHealth();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldRun) return;
      void this.openSockets().catch((err) => {
        this.handlers?.onError?.(err as Error);
        this.health = { ...this.health, lastError: (err as Error).message, connected: false };
        this.emitHealth();
        // Never give up — tape panels share this feed; a stuck adapter stops everything at once.
        this.scheduleReconnect(true);
      });
    }, delay);
  }

  private armTradeWatchdog(connId: number): void {
    this.clearTradeWatchdog();
    this.tradeWatchdog = setTimeout(() => {
      if (connId !== this.connId || !this.shouldRun) return;
      if (this.lastTradeAt > 0) return;
      // Quiet / invalid / illiquid symbols get depth-or-nothing with zero trades.
      // Only rotate when the book is clearly alive — that means /market routing is wrong.
      if (this.depthMsgCount < TRADE_WATCHDOG_MIN_DEPTH) {
        this.health = {
          ...this.health,
          lastError: `No aggTrade yet for ${this.symbols.join(",")} (market may be quiet or invalid)`,
        };
        this.emitHealth();
        // Keep sockets up; re-arm so a later routing failure can still be detected.
        this.armTradeWatchdog(connId);
        return;
      }
      const host = WS_HOSTS[this.wsHostIndex % WS_HOSTS.length];
      const err = new Error(
        `Depth flowing but no aggTrade from ${host}/market within ${TRADE_WATCHDOG_MS}ms; rotating Futures WS host`,
      );
      this.health = { ...this.health, lastError: err.message };
      this.emitHealth();
      this.handlers?.onError?.(err);
      this.wsHostIndex = (this.wsHostIndex + 1) % WS_HOSTS.length;
      this.connId += 1;
      this.clearTradeWatchdog();
      this.closeSockets();
      this.marketOpen = false;
      this.publicOpen = false;
      this.scheduleReconnect(false);
    }, TRADE_WATCHDOG_MS);
  }

  private clearTradeWatchdog(): void {
    if (this.tradeWatchdog) {
      clearTimeout(this.tradeWatchdog);
      this.tradeWatchdog = null;
    }
  }

  private armStaleWatchdog(connId: number): void {
    this.clearStaleWatchdog();
    this.staleWatchdog = setInterval(() => {
      if (connId !== this.connId || !this.shouldRun) return;
      if (!this.lastMessageAt) return;
      const age = Date.now() - this.lastMessageAt;
      if (age < STALE_FEED_MS) return;
      const err = new Error(
        `Futures WS silent for ${age}ms — reconnecting so Footprint/CVD/VP recover together`,
      );
      this.health = { ...this.health, lastError: err.message, connected: false };
      this.emitHealth();
      this.handlers?.onError?.(err);
      this.connId += 1;
      this.clearTradeWatchdog();
      this.clearStaleWatchdog();
      this.closeSockets();
      this.marketOpen = false;
      this.publicOpen = false;
      this.scheduleReconnect(true);
    }, 5_000);
  }

  private clearStaleWatchdog(): void {
    if (this.staleWatchdog) {
      clearInterval(this.staleWatchdog);
      this.staleWatchdog = null;
    }
  }

  private async bootstrapBooks(): Promise<void> {
    // One symbol's failure must not leave the others without a book.
    for (const symbol of this.symbols) await this.resyncBook(symbol);
  }

  private onMessage(raw: string): void {
    try {
      const msg = JSON.parse(raw) as { stream?: string; data?: unknown };
      const data = (msg.data ?? msg) as Record<string, unknown>;
      this.lastMessageAt = Date.now();
      this.health = { ...this.health, lastMessageAt: this.lastMessageAt, connected: true };
      if (data.e === "aggTrade") {
        this.handleTrade(data as unknown as AggTradeEvent);
      } else if (data.e === "depthUpdate") {
        this.handleDepth(data as unknown as DepthEvent);
      }
    } catch (err) {
      this.handlers?.onError?.(err as Error);
    }
  }

  private handleTrade(ev: AggTradeEvent): void {
    this.lastTradeAt = Date.now();
    this.clearTradeWatchdog();
    // m = buyer is maker => seller was aggressor
    const buyerAggressor = !ev.m;
    const trade: TradeTick = {
      exchange: this.id,
      symbol: ev.s,
      tradeId: String(ev.a),
      price: Number(ev.p),
      quantity: Number(ev.q),
      buyerAggressor,
      aggressorSource: "exchange_flag",
      timestamp: ev.T,
    };
    this.handlers?.onTrade(trade);
  }

  private handleDepth(ev: DepthEvent): void {
    this.depthMsgCount += 1;
    let book = this.books.get(ev.s);
    if (!book) {
      book = new LocalBook(ev.s);
      this.books.set(ev.s, book);
    }
    const ok = book.applyDiff(ev);
    if (!ok) {
      void this.resyncBook(ev.s);
      return;
    }
    this.handlers?.onBook(book.toSnapshot(this.id));
  }

  private async resyncBook(symbol: string): Promise<void> {
    const connId = this.connId;
    try {
      const snap = await this.fetchOrderBookSnapshot(symbol, 1000);
      const book = this.books.get(symbol) ?? new LocalBook(symbol);
      book.resetFromSnapshot(snap);
      this.books.set(symbol, book);
      this.handlers?.onBook(book.toSnapshot(this.id));
    } catch (err) {
      this.handlers?.onError?.(err as Error);
      // An unsynced book only buffers, so nothing else would ask for a new snapshot.
      setTimeout(() => {
        if (this.shouldRun && connId === this.connId) void this.resyncBook(symbol);
      }, BOOK_RESYNC_RETRY_MS);
    }
  }

  private emitHealth(): void {
    this.handlers?.onHealth?.(this.getHealth());
  }
}

class LocalBook {
  bids = new Map<number, number>();
  asks = new Map<number, number>();
  lastUpdateId = 0;
  private buffer: DepthEvent[] = [];
  private synced = false;

  constructor(readonly symbol: string) {}

  resetFromSnapshot(snap: OrderBookSnapshot): void {
    this.bids.clear();
    this.asks.clear();
    for (const l of snap.bids) this.bids.set(l.price, l.quantity);
    for (const l of snap.asks) this.asks.set(l.price, l.quantity);
    this.lastUpdateId = snap.lastUpdateId;
    this.synced = true;
    this.buffer = [];
  }

  applyDiff(ev: DepthEvent): boolean {
    if (!this.synced) {
      this.buffer.push(ev);
      return true;
    }
    // Drop old events
    if (ev.u <= this.lastUpdateId) return true;
    // Detect gap (Binance futures uses pu previous final update id)
    if (ev.pu !== this.lastUpdateId && ev.U > this.lastUpdateId + 1) {
      this.synced = false;
      return false;
    }
    for (const [p, q] of ev.b) this.setLevel(this.bids, Number(p), Number(q));
    for (const [p, q] of ev.a) this.setLevel(this.asks, Number(p), Number(q));
    this.lastUpdateId = ev.u;
    return true;
  }

  private setLevel(side: Map<number, number>, price: number, qty: number): void {
    if (qty === 0) side.delete(price);
    else side.set(price, qty);
  }

  toSnapshot(exchange: string): OrderBookSnapshot {
    const bids = [...this.bids.entries()]
      .map(([price, quantity]) => ({ price, quantity }))
      .sort((a, b) => b.price - a.price)
      .slice(0, 50);
    const asks = [...this.asks.entries()]
      .map(([price, quantity]) => ({ price, quantity }))
      .sort((a, b) => a.price - b.price)
      .slice(0, 50);
    return {
      exchange,
      symbol: this.symbol,
      bids,
      asks,
      lastUpdateId: this.lastUpdateId,
      timestamp: Date.now(),
    };
  }
}
