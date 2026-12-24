import { randomUUID } from "node:crypto";
import {
  BINANCE_FUTURES_REST,
  BINANCE_FUTURES_TESTNET_REST,
  BINANCE_ORDER_NOT_FOUND,
  BinanceFuturesTradingAdapter,
  BinanceTradingError,
  type ExchangeOrderResult,
  type ExchangeTradingAdapter,
} from "@of/exchange";
import { resolveBinanceCredentials } from "./secrets/store.js";
import { applySizingProfile, validateOrderRisk } from "@of/orderflow";
import type {
  ExecutionMode,
  OrderRecord,
  OrderStatus,
  PlaceOrderRequest,
  Position,
  RiskConfig,
  SizingProfile,
} from "@of/shared";
import { DEFAULT_RISK_CONFIG } from "@of/shared";
import { config } from "./config.js";
import { getMeta, listOrders, saveOrder, setMeta } from "./db.js";
import { appendLiveAudit } from "./execution/liveAudit.js";
import { marketHub } from "./marketHub.js";
import { getInstrument } from "./markets/store.js";

const FEE_BPS = 4; // 0.04% taker assumption
const POLL_TRIES = 4;
const POLL_MS = 250;
const TERMINAL_ORDER = new Set(["FILLED", "CANCELED", "REJECTED", "EXPIRED", "EXPIRED_IN_MATCH"]);

type AccountKey = "PAPER" | "LIVE";

/** Per-mode equity baselines; paper equity must never be compared with the live wallet. */
interface AccountState {
  equity: number;
  peakEquity: number;
  /** UTC date the daily-loss baseline belongs to. */
  day: string;
  dayStartEquity: number;
}

/** Binance USD-M linear symbols look like BTCUSDT — not OKX BTC-USDT-SWAP. */
export function isBinanceLinearSymbol(symbol: string): boolean {
  const s = symbol.toUpperCase().trim();
  if (!s || s.includes("-") || s.includes("_") || s.includes("/")) return false;
  if (s.includes("SWAP")) return false;
  return /^[A-Z0-9]{5,25}$/.test(s);
}

function toStep(value: number, step: number, round: (n: number) => number): number {
  const digits = step.toFixed(10).replace(/0+$/, "").split(".")[1]?.length ?? 0;
  return Number((round(Number((value / step).toFixed(6))) * step).toFixed(digits));
}

const newClientId = () => `gx${randomUUID().replaceAll("-", "")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const utcDay = () => new Date().toISOString().slice(0, 10);
const opposite = (side: "BUY" | "SELL"): "BUY" | "SELL" => (side === "BUY" ? "SELL" : "BUY");

function defaultTradingAdapter(): ExchangeTradingAdapter | null {
  const creds = resolveBinanceCredentials();
  if (!creds.apiKey || !creds.apiSecret) return null;
  return new BinanceFuturesTradingAdapter(
    creds,
    config.binanceTestnet ? BINANCE_FUTURES_TESTNET_REST : BINANCE_FUTURES_REST,
  );
}

export class ExecutionService {
  private mode: ExecutionMode = config.executionMode === "LIVE" ? "PAPER" : config.executionMode;
  private liveConfirmed = false;
  private risk: RiskConfig = getMeta("risk", { ...DEFAULT_RISK_CONFIG });
  /** Paper only. Live positions are always read from the exchange. */
  private paperPositions = new Map<string, Position>(
    getMeta<Position[]>("paperPositions", []).map((p) => [p.symbol, p]),
  );
  private accounts: Partial<Record<AccountKey, AccountState>> = getMeta("accounts", {});
  /** Symbol → client id of the protective stop we left on the exchange. */
  private liveStops: Record<string, string> = getMeta("liveStops", {});
  /** Orders run one at a time so two clicks cannot both pass the risk checks. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly tradingAdapter = defaultTradingAdapter) {
    // Boot is never LIVE; if the last session was, risk still holds the live wallet.
    const paper = this.accounts.PAPER;
    if (paper && this.risk.accountEquity !== paper.equity) {
      this.risk = { ...this.risk, accountEquity: paper.equity };
      setMeta("risk", this.risk);
    }
  }

  getMode(): ExecutionMode {
    return this.mode;
  }

  getRisk(): RiskConfig {
    return { ...this.risk };
  }

  setRisk(patch: Partial<RiskConfig>): RiskConfig {
    let next = { ...this.risk, ...patch };
    if (patch.sizingProfile != null) {
      next = applySizingProfile(next, patch.sizingProfile as SizingProfile);
      // Re-apply explicit overrides that came with the same patch.
      if (patch.riskPercentPerTrade != null) {
        next.riskPercentPerTrade = patch.riskPercentPerTrade;
      }
      if (patch.minEntryGrade != null) {
        next.minEntryGrade = patch.minEntryGrade;
      }
    }
    this.risk = next;
    setMeta("risk", this.risk);
    if (patch.accountEquity != null) {
      // Declared equity is a new starting point, not a profit or a loss.
      delete this.accounts[this.accountKey()];
      this.account();
    }
    return this.getRisk();
  }

  async setMode(mode: ExecutionMode, confirmLiveTrading = false): Promise<ExecutionMode> {
    let wallet: number | null = null;
    if (mode === "LIVE") {
      if (!confirmLiveTrading) {
        throw new Error("LIVE mode requires confirmLiveTrading=true");
      }
      if (config.exchange !== "binance") {
        throw new Error(
          `LIVE mode requires EXCHANGE=binance (current: ${config.exchange}). OKX/Bybit are market-data only.`,
        );
      }
      const trading = this.tradingAdapter();
      if (!trading) {
        throw new Error(
          "LIVE mode requires Binance keys via encrypted secrets store or BINANCE_API_KEY/SECRET env",
        );
      }
      try {
        wallet = await readWallet(trading);
        // Hedge mode would need positionSide on every order; refuse rather than guess.
        if (await trading.isHedgeMode()) {
          throw new Error("account is in Hedge Mode; switch Binance Futures to One-way Mode");
        }
      } catch (err) {
        throw new Error(`LIVE mode could not verify the Binance account: ${(err as Error).message}`);
      }
      if (!(wallet > 0)) throw new Error("LIVE mode requires a USDT futures balance");
    }

    this.account(); // remember the outgoing mode's equity before switching
    this.liveConfirmed = mode === "LIVE";
    this.mode = mode;
    if (wallet != null) {
      // Small-size go-live defaults: conservative (0.25% · A+) + single position.
      this.setRisk({ sizingProfile: "conservative", maxOpenPositions: 1 });
      this.updateEquity(wallet);
    } else {
      const paper = this.accounts.PAPER;
      if (paper) this.updateEquity(paper.equity);
    }
    setMeta("executionMode", mode);
    appendLiveAudit({
      action: "mode",
      mode,
      reason:
        mode === "LIVE"
          ? `LIVE enabled with confirmation${config.binanceTestnet ? " (TESTNET)" : ""}; equity=${this.risk.accountEquity}; profile=conservative`
          : `Switched to ${mode}`,
    });
    return this.mode;
  }

  emergencyShutdown(): void {
    this.risk = { ...this.risk, emergencyShutdown: true, tradingEnabled: false };
    setMeta("risk", this.risk);
  }

  clearEmergency(): void {
    this.risk = { ...this.risk, emergencyShutdown: false, tradingEnabled: true };
    setMeta("risk", this.risk);
  }

  /** Paper positions, plus the exchange's own view while LIVE. */
  async getPositions(): Promise<Position[]> {
    for (const pos of this.paperPositions.values()) {
      const snap = marketHub.getSnapshot(pos.symbol);
      if (!snap) continue;
      const dir = pos.side === "BUY" ? 1 : -1;
      pos.unrealizedPnl = (snap.lastPrice - pos.entryPrice) * pos.quantity * dir;
      pos.updatedAt = Date.now();
    }
    const paper = [...this.paperPositions.values()];
    if (this.mode !== "LIVE") return paper;
    const trading = this.tradingAdapter();
    if (!trading) throw new Error("LIVE credentials missing");
    return [...paper, ...(await livePositions(trading))];
  }

  listOrders(limit = 100): OrderRecord[] {
    return listOrders(limit) as OrderRecord[];
  }

  placeOrder(request: PlaceOrderRequest): Promise<OrderRecord> {
    const run = this.queue.then(() => this.executeOrder(request));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async executeOrder(request: PlaceOrderRequest): Promise<OrderRecord> {
    if (this.mode === "ANALYSIS_ONLY") {
      return this.reject(request, "ANALYSIS_ONLY mode — order blocked");
    }
    if (request.type !== "MARKET" && request.type !== "LIMIT") {
      return this.reject(request, `${request.type} orders are not supported`);
    }
    if (this.mode === "LIVE") return this.executeLive(request);

    const symbol = request.symbol.toUpperCase();
    const snap = marketHub.getSnapshot(symbol);
    if (!snap?.lastPrice) {
      return this.reject(request, "No market data for symbol");
    }
    const entry =
      request.type === "LIMIT" && request.price != null ? request.price : snap.lastPrice;

    if (request.reduceOnly) {
      const pos = this.paperPositions.get(symbol);
      if (!pos || pos.side === request.side) {
        return this.reject(request, "No open position to reduce");
      }
      const quantity = Math.min(request.quantity, pos.quantity);
      return this.fillPaper(this.newOrder(request, quantity), entry);
    }

    const decision = this.checkEntry(request, entry, [...this.paperPositions.values()]);
    if (!decision.allowed) {
      return this.reject(request, decision.reason ?? "Risk rejected");
    }
    return this.fillPaper(this.newOrder(request, decision.quantity, decision.stop), entry);
  }

  /** Shared entry gate. A signal only lends its plan to an order on its own side. */
  private checkEntry(request: PlaceOrderRequest, entry: number, openPositions: Position[]) {
    const signal = marketHub.getSnapshot(request.symbol.toUpperCase())?.signal;
    const aligned =
      signal != null &&
      signal.direction === (request.side === "BUY" ? "LONG" : "SHORT") &&
      (signal.lifecycle === "CONFIRMED" || signal.lifecycle === "ACTIVE");
    const stop = request.stopPrice ?? (aligned ? signal.stopLoss : undefined);
    const account = this.account();
    const decision = validateOrderRisk({
      config: this.risk,
      request,
      entry,
      stop,
      takeProfit: aligned ? signal.takeProfit?.[0] : undefined,
      openPositions,
      dayPnl: account.equity - account.dayStartEquity,
      peakEquity: account.peakEquity,
      entryGrade: aligned ? signal.entryGrade : signal ? "WAIT" : undefined,
    });
    return { ...decision, stop };
  }

  private async executeLive(request: PlaceOrderRequest): Promise<OrderRecord> {
    const symbol = request.symbol.toUpperCase();
    if (!request.confirmLiveTrading && !this.liveConfirmed) {
      return this.reject(request, "Live trading not confirmed");
    }
    if (config.exchange !== "binance") {
      return this.reject(
        request,
        `LIVE orders require EXCHANGE=binance (current: ${config.exchange})`,
      );
    }
    if (!isBinanceLinearSymbol(symbol)) {
      return this.reject(
        request,
        `LIVE symbol must be Binance-style (e.g. BTCUSDT), got ${request.symbol}`,
      );
    }
    if (request.type !== "MARKET") {
      // A resting entry could fill later with no stop behind it.
      return this.reject(request, "LIVE supports MARKET orders only");
    }
    const trading = this.tradingAdapter();
    if (!trading) return this.reject(request, "LIVE credentials missing");
    const instrument = getInstrument(config.exchange, symbol);
    if (!instrument || instrument.status !== "live") {
      return this.reject(request, `${symbol} is not tradable on Binance`);
    }
    try {
      return request.reduceOnly
        ? await this.closeLive(trading, request, instrument.lotSize)
        : await this.openLive(trading, request, instrument);
    } catch (err) {
      return this.reject(request, (err as Error).message);
    }
  }

  private async openLive(
    trading: ExchangeTradingAdapter,
    request: PlaceOrderRequest,
    instrument: { tickSize: number; lotSize: number },
  ): Promise<OrderRecord> {
    const symbol = request.symbol.toUpperCase();
    const lastPrice = marketHub.getSnapshot(symbol)?.lastPrice;
    if (!lastPrice) return this.reject(request, "No market data for symbol");

    // Judge risk on the exchange's state, not on what this process remembers.
    const open = await livePositions(trading);
    if (open.some((p) => p.symbol === symbol)) {
      return this.reject(request, `${symbol} already has an open position — close it first`);
    }
    this.updateEquity(await readWallet(trading));

    const decision = this.checkEntry(request, lastPrice, open);
    if (!decision.allowed || decision.stop == null) {
      return this.reject(request, decision.reason ?? "LIVE orders require a stop-loss");
    }
    const quantity = toStep(decision.quantity, instrument.lotSize, Math.floor);
    if (!(quantity > 0)) {
      return this.reject(request, `Risk-sized quantity is below the ${instrument.lotSize} lot size`);
    }
    // Round toward entry so rounding never adds risk.
    const stop = toStep(
      decision.stop,
      instrument.tickSize,
      request.side === "BUY" ? Math.ceil : Math.floor,
    );
    if (request.side === "BUY" ? stop >= lastPrice : stop <= lastPrice) {
      return this.reject(request, "Stop is too close to price for this tick size");
    }

    // A stop left from an earlier position would close this one at the old level.
    await this.clearStop(trading, symbol);

    const order = this.newOrder(request, quantity, stop);
    const entryId = newClientId();
    const fill = await this.submitMarket(trading, order, entryId, false);
    applyFill(order, fill, lastPrice);
    if (order.filledQuantity === 0 && TERMINAL_ORDER.has(fill.status)) {
      return this.reject(request, `Entry ${fill.orderId} ended ${fill.status} with no fill`);
    }

    const stopId = newClientId();
    // Remember it first: if we crash or time out here the stop can still be found.
    this.setStop(symbol, stopId);
    try {
      const { algoId } = await trading.placeProtectiveStop(
        symbol,
        opposite(order.side),
        stop,
        stopId,
      );
      saveOrder(order);
      this.audit("place", order, `entry=${fill.orderId}; stop algo=${algoId}@${stop}`);
      return order;
    } catch (stopErr) {
      const note = await this.flatten(trading, order);
      order.status = "REJECTED";
      order.rejectReason = `STOP_FAILED after entry ${fill.orderId}: ${(stopErr as Error).message}; ${note}`;
      order.updatedAt = Date.now();
      saveOrder(order);
      this.audit("reject", order, order.rejectReason);
      return order;
    }
  }

  /** Allowed during emergency shutdown: it can only reduce risk. */
  private async closeLive(
    trading: ExchangeTradingAdapter,
    request: PlaceOrderRequest,
    lotSize: number,
  ): Promise<OrderRecord> {
    const symbol = request.symbol.toUpperCase();
    const pos = (await trading.getPositions()).find((p) => p.symbol === symbol);
    if (!pos || pos.side === request.side) {
      return this.reject(request, "No open position to reduce");
    }
    const quantity = toStep(Math.min(request.quantity, pos.quantity), lotSize, Math.floor);
    if (!(quantity > 0)) return this.reject(request, "Quantity is below the lot size");

    const order = this.newOrder(request, quantity);
    const fill = await this.submitMarket(trading, order, newClientId(), true);
    applyFill(order, fill, pos.entryPrice);
    let note = `reduce-only close=${fill.orderId}`;
    // Stop comes off only after the exchange confirms the position is gone.
    try {
      if (!(await trading.getPositions()).some((p) => p.symbol === symbol)) {
        await this.clearStop(trading, symbol);
      }
    } catch (err) {
      note += `; stop cleanup pending: ${(err as Error).message}`;
    }
    saveOrder(order);
    this.audit("place", order, note);
    return order;
  }

  /**
   * Submit and wait for the final fill. A lost response is resolved by client id;
   * if it cannot be, trading halts because a position may exist that we cannot see.
   */
  private async submitMarket(
    trading: ExchangeTradingAdapter,
    order: OrderRecord,
    clientId: string,
    reduceOnly: boolean,
  ): Promise<ExchangeOrderResult> {
    let result: ExchangeOrderResult | null = null;
    let submitError: Error | null = null;
    try {
      result = await trading.placeMarketOrder(order.symbol, order.side, order.quantity, {
        clientOrderId: clientId,
        reduceOnly,
      });
    } catch (err) {
      if (!(err instanceof BinanceTradingError) || !err.unknown) throw err;
      submitError = err;
    }
    let notFound = 0;
    for (let i = 0; i < POLL_TRIES; i += 1) {
      if (result && TERMINAL_ORDER.has(result.status) && (result.avgPrice > 0 || !result.executedQty)) {
        return result;
      }
      await sleep(POLL_MS * (i + 1));
      try {
        result = await trading.getOrder(order.symbol, clientId);
      } catch (err) {
        if (err instanceof BinanceTradingError && err.code === BINANCE_ORDER_NOT_FOUND) notFound += 1;
      }
    }
    if (result) return result;
    if (notFound === POLL_TRIES) throw submitError ?? new Error("Order not found on Binance");
    this.emergencyShutdown();
    throw new Error(
      `ORDER STATUS UNKNOWN (${clientId}) — check ${order.symbol} on Binance now. Trading halted. ${submitError?.message ?? ""}`,
    );
  }

  private async flatten(trading: ExchangeTradingAdapter, entry: OrderRecord): Promise<string> {
    try {
      let note: string;
      try {
        const exit = { ...entry, side: opposite(entry.side) };
        note = `flattened orderId=${(await this.submitMarket(trading, exit, newClientId(), true)).orderId}`;
      } catch (err) {
        note = `flatten order: ${(err as Error).message}`;
      }
      // Only the exchange's position decides whether we are flat.
      if ((await trading.getPositions()).some((p) => p.symbol === entry.symbol)) {
        throw new Error(`position still open; ${note}`);
      }
      // The stop may have been accepted even though we saw an error.
      await this.clearStop(trading, entry.symbol).catch(() => undefined);
      return note;
    } catch (err) {
      this.emergencyShutdown();
      return `FLATTEN FAILED: ${(err as Error).message}. ${entry.symbol} MAY BE OPEN WITHOUT A STOP — close it on Binance now. Trading halted.`;
    }
  }

  private setStop(symbol: string, clientAlgoId: string | null): void {
    if (clientAlgoId) this.liveStops[symbol] = clientAlgoId;
    else delete this.liveStops[symbol];
    setMeta("liveStops", this.liveStops);
  }

  private async clearStop(trading: ExchangeTradingAdapter, symbol: string): Promise<void> {
    const id = this.liveStops[symbol];
    if (!id) return;
    try {
      await trading.cancelProtectiveStop(id);
    } catch (err) {
      // An explicit refusal means it already triggered or was cancelled.
      if (!(err instanceof BinanceTradingError) || err.unknown) throw err;
    }
    this.setStop(symbol, null);
  }

  async cancelOrder(orderId: string): Promise<OrderRecord | null> {
    const orders = this.listOrders(500);
    const order = orders.find((o) => o.id === orderId);
    if (!order) return null;
    if (order.status !== "NEW" && order.status !== "PARTIALLY_FILLED") return order;
    if (order.mode === "LIVE" && order.exchangeOrderId) {
      const trading = this.tradingAdapter();
      if (!trading) throw new Error("LIVE credentials missing");
      await trading.cancelOrder(order.symbol, order.exchangeOrderId);
    }
    order.status = "CANCELED";
    order.updatedAt = Date.now();
    saveOrder(order);
    if (order.mode === "LIVE") this.audit("cancel", order);
    return order;
  }

  private accountKey(): AccountKey {
    return this.mode === "LIVE" ? "LIVE" : "PAPER";
  }

  /** Current account baselines, rolling the daily one at UTC midnight. */
  private account(): AccountState {
    const key = this.accountKey();
    const equity = this.risk.accountEquity;
    const day = utcDay();
    const prev = this.accounts[key];
    const next: AccountState = {
      equity,
      peakEquity: Math.max(prev?.peakEquity ?? equity, equity),
      day,
      dayStartEquity: prev?.day === day ? prev.dayStartEquity : (prev?.equity ?? equity),
    };
    this.accounts[key] = next;
    setMeta("accounts", this.accounts);
    return next;
  }

  private updateEquity(equity: number): void {
    this.risk = { ...this.risk, accountEquity: equity };
    setMeta("risk", this.risk);
    this.account();
  }

  private newOrder(request: PlaceOrderRequest, quantity: number, stop?: number): OrderRecord {
    const now = Date.now();
    return {
      id: randomUUID(),
      clientOrderId: request.clientOrderId,
      mode: this.mode,
      symbol: request.symbol.toUpperCase(),
      side: request.side,
      type: request.type,
      quantity,
      filledQuantity: 0,
      price: request.price,
      stopPrice: stop,
      status: "NEW",
      fees: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  private fillPaper(order: OrderRecord, fillPrice: number): OrderRecord {
    applyFill(
      order,
      { orderId: "", status: "FILLED", executedQty: order.quantity, avgPrice: fillPrice },
      fillPrice,
    );
    delete order.exchangeOrderId;
    this.applyPaperFill(order, fillPrice);
    saveOrder(order);
    return order;
  }

  private applyPaperFill(order: OrderRecord, price: number): void {
    const existing = this.paperPositions.get(order.symbol);
    let equity = this.risk.accountEquity - order.fees;
    const open = (quantity: number, fees: number): Position => ({
      symbol: order.symbol,
      mode: order.mode,
      side: order.side,
      quantity,
      entryPrice: price,
      unrealizedPnl: 0,
      realizedPnl: 0,
      fees,
      updatedAt: Date.now(),
    });

    if (!existing) {
      this.paperPositions.set(order.symbol, open(order.filledQuantity, order.fees));
    } else if (existing.side === order.side) {
      const total = existing.quantity + order.filledQuantity;
      existing.entryPrice =
        (existing.entryPrice * existing.quantity + price * order.filledQuantity) / total;
      existing.quantity = total;
      existing.fees += order.fees;
      existing.updatedAt = Date.now();
    } else {
      const closed = Math.min(existing.quantity, order.filledQuantity);
      const pnl = (price - existing.entryPrice) * closed * (existing.side === "BUY" ? 1 : -1);
      equity += pnl;
      const flipped = order.filledQuantity - closed;
      if (flipped > 0) {
        this.paperPositions.set(order.symbol, open(flipped, 0));
      } else if (existing.quantity === closed) {
        this.paperPositions.delete(order.symbol);
      } else {
        existing.quantity -= closed;
        existing.realizedPnl += pnl;
        existing.fees += order.fees;
        existing.updatedAt = Date.now();
      }
    }
    setMeta("paperPositions", [...this.paperPositions.values()]);
    this.updateEquity(equity);
  }

  private audit(
    action: "place" | "cancel" | "reject",
    order: OrderRecord,
    reason?: string,
  ): void {
    appendLiveAudit({
      action,
      mode: "LIVE",
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      quantity: order.quantity,
      status: order.status,
      exchangeOrderId: order.exchangeOrderId,
      reason,
    });
  }

  private reject(request: PlaceOrderRequest, reason: string): OrderRecord {
    const order: OrderRecord = {
      ...this.newOrder(request, request.quantity, request.stopPrice),
      status: "REJECTED",
      rejectReason: reason,
    };
    saveOrder(order);
    if (this.mode === "LIVE") this.audit("reject", order, reason);
    return order;
  }
}

function applyFill(order: OrderRecord, fill: ExchangeOrderResult, fallbackPrice: number): void {
  order.exchangeOrderId = fill.orderId;
  order.filledQuantity = fill.executedQty;
  order.avgFillPrice = fill.avgPrice > 0 ? fill.avgPrice : undefined;
  order.fees = ((fill.avgPrice || fallbackPrice) * fill.executedQty * FEE_BPS) / 10_000;
  const status: OrderStatus =
    fill.executedQty >= order.quantity
      ? "FILLED"
      : fill.executedQty > 0
        ? "PARTIALLY_FILLED"
        : TERMINAL_ORDER.has(fill.status)
          ? "EXPIRED"
          : "NEW";
  order.status = status;
  order.updatedAt = Date.now();
}

async function readWallet(trading: ExchangeTradingAdapter): Promise<number> {
  const usdt = (await trading.getBalance()).find((b) => b.asset === "USDT");
  return usdt ? usdt.free + usdt.locked : 0;
}

async function livePositions(trading: ExchangeTradingAdapter): Promise<Position[]> {
  return (await trading.getPositions()).map((p) => ({
    ...p,
    mode: "LIVE" as const,
    realizedPnl: 0,
    fees: 0,
    updatedAt: Date.now(),
  }));
}

export const executionService = new ExecutionService();
