import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { BinanceTradingError, type ExchangePosition, type ExchangeTradingAdapter } from "@of/exchange";
import type { PlaceOrderRequest } from "@of/shared";

// Isolated DB and config; must be set before the modules are imported.
const originalCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-exec-"));

/** In-memory one-way Binance account. */
class FakeExchange implements ExchangeTradingAdapter {
  readonly id = "fake";
  wallet = 1_000;
  hedge = false;
  positions: ExchangePosition[] = [];
  stops = new Map<string, number>();
  orders = new Map<string, { orderId: string; status: string; executedQty: number; avgPrice: number }>();
  log: string[] = [];
  stopError: Error | null = null;
  loseResponse = false;
  offline = false;
  refuseReduce = false;

  async placeMarketOrder(symbol: string, side: "BUY" | "SELL", quantity: number, opts: { clientOrderId: string; reduceOnly?: boolean }) {
    this.log.push(`${opts.reduceOnly ? "reduce" : "entry"} ${side} ${quantity}`);
    if (opts.reduceOnly && this.refuseReduce) throw new BinanceTradingError("refused", -1, false);
    if (opts.reduceOnly) this.positions = this.positions.filter((p) => p.symbol !== symbol);
    else this.positions.push({ symbol, side, quantity, entryPrice: 100, unrealizedPnl: 0 });
    const result = { orderId: String(this.orders.size + 1), status: "FILLED", executedQty: quantity, avgPrice: 100.1 };
    this.orders.set(opts.clientOrderId, result);
    if (this.loseResponse) throw new BinanceTradingError("timeout", null, true);
    return { ...result, avgPrice: 0 }; // placement response carries no average price
  }
  async getOrder(_symbol: string, id: string) {
    if (this.offline) throw new BinanceTradingError("offline", null, true);
    const order = this.orders.get(id);
    if (!order) throw new BinanceTradingError("missing", -2013, false);
    return order;
  }
  async placeProtectiveStop(_symbol: string, side: "BUY" | "SELL", price: number, id: string) {
    this.log.push(`stop ${side} ${price}`);
    if (this.stopError) throw this.stopError;
    this.stops.set(id, price);
    return { algoId: "a1" };
  }
  async cancelProtectiveStop(id: string) {
    this.log.push("cancel stop");
    if (!this.stops.delete(id)) throw new BinanceTradingError("unknown algo", -2011, false);
  }
  async cancelOrder() {}
  async getPositions() {
    return this.positions;
  }
  async isHedgeMode() {
    return this.hedge;
  }
  async getBalance() {
    return [{ asset: "USDT", free: this.wallet, locked: 0 }];
  }
}

describe("execution", () => {
  let Service: typeof import("./execution.js").ExecutionService;
  let hub: typeof import("./marketHub.js").marketHub;
  let database: typeof import("./db.js");
  let fx: FakeExchange;
  let signal: Record<string, unknown>;

  const buy: PlaceOrderRequest = { symbol: "BTCUSDT", side: "BUY", type: "MARKET", quantity: 5, stopPrice: 98.04 };
  const close: PlaceOrderRequest = { symbol: "BTCUSDT", side: "SELL", type: "MARKET", quantity: 99, reduceOnly: true };
  const live = async () => {
    const svc = new Service(() => fx);
    await svc.setMode("LIVE", true);
    return svc;
  };

  before(async () => {
    process.chdir(tmp);
    process.env.EXCHANGE = "binance";
    process.env.EXECUTION_MODE = "PAPER";
    database = await import("./db.js");
    assert.equal(path.dirname(path.dirname(database.db.name)), process.cwd());
    ({ ExecutionService: Service } = await import("./execution.js"));
    ({ marketHub: hub } = await import("./marketHub.js"));
    const { syncInstruments } = await import("./markets/store.js");
    syncInstruments("binance", [
      { exchange: "binance", symbol: "BTCUSDT", baseAsset: "BTC", quoteAsset: "USDT", status: "live", tickSize: 0.1, lotSize: 0.01, contractType: "PERPETUAL" },
    ]);
    hub.getSnapshot = (() => ({ lastPrice: 100, signal })) as never;
  });

  after(() => {
    database.db.close();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  beforeEach(() => {
    database.db.exec("DELETE FROM meta");
    fx = new FakeExchange();
    signal = { direction: "LONG", lifecycle: "ACTIVE", entryGrade: "A+", stopLoss: 98, takeProfit: [104] };
  });

  it("LIVE entry: lot-sized quantity, real fill price, stop rounded toward entry", async () => {
    const order = await (await live()).placeOrder(buy);
    // 0.25% of 1000 = 2.5 risk over a 1.96 stop = 1.2755 → 1.27
    assert.deepEqual(fx.log, ["entry BUY 1.27", "stop SELL 98.1"]);
    assert.equal(order.status, "FILLED");
    assert.equal(order.avgFillPrice, 100.1);
  });

  it("does not mistake a small wallet for a drawdown from paper equity", async () => {
    const svc = await live();
    assert.equal(svc.getRisk().accountEquity, 1_000);
    assert.equal((await svc.placeOrder(buy)).status, "FILLED");
    await svc.setMode("PAPER");
    assert.equal(svc.getRisk().accountEquity, 100_000);
  });

  it("flattens when the stop is refused", async () => {
    fx.stopError = new BinanceTradingError("no", -4120, false);
    const svc = await live();
    const order = await svc.placeOrder(buy);
    assert.equal(order.status, "REJECTED");
    assert.match(order.rejectReason!, /STOP_FAILED.*flattened/);
    assert.equal(fx.positions.length, 0);
    assert.equal(svc.getRisk().emergencyShutdown, false);
  });

  it("halts loudly when it cannot flatten", async () => {
    fx.stopError = new BinanceTradingError("no", -4120, false);
    fx.refuseReduce = true;
    const svc = await live();
    assert.match((await svc.placeOrder(buy)).rejectReason!, /WITHOUT A STOP/);
    assert.equal(svc.getRisk().emergencyShutdown, true);
  });

  it("recovers a lost entry response by client id and still protects it", async () => {
    fx.loseResponse = true;
    const order = await (await live()).placeOrder(buy);
    assert.equal(order.status, "FILLED");
    assert.equal(fx.stops.size, 1);
    assert.equal(fx.log.filter((l) => l.startsWith("entry")).length, 1);
  });

  it("halts when an order's status cannot be determined", async () => {
    fx.loseResponse = true;
    fx.offline = true;
    const svc = await live();
    assert.match((await svc.placeOrder(buy)).rejectReason!, /STATUS UNKNOWN/);
    assert.equal(svc.getRisk().emergencyShutdown, true);
  });

  it("closes under emergency shutdown and removes the stop afterwards", async () => {
    const svc = await live();
    await svc.placeOrder(buy);
    svc.emergencyShutdown();
    const order = await svc.placeOrder(close);
    assert.equal(order.status, "FILLED");
    assert.deepEqual(fx.log.slice(-2), ["reduce SELL 1.27", "cancel stop"]);
  });

  it("sees exchange positions after a restart and clears a leftover stop", async () => {
    await (await live()).placeOrder(buy);
    const restarted = await live();
    assert.equal((await restarted.getPositions())[0]?.mode, "LIVE");
    assert.match((await restarted.placeOrder(buy)).rejectReason!, /already has an open position/);
    fx.positions = []; // closed on the exchange, old stop still resting
    await restarted.placeOrder(buy);
    assert.deepEqual(fx.log.slice(-3), ["cancel stop", "entry BUY 1.27", "stop SELL 98.1"]);
  });

  it("two simultaneous clicks open one position", async () => {
    const svc = await live();
    const results = await Promise.all([svc.placeOrder(buy), svc.placeOrder(buy)]);
    assert.deepEqual(results.map((r) => r.status), ["FILLED", "REJECTED"]);
  });

  it("blocks after the daily loss limit, measured from the wallet", async () => {
    const svc = await live();
    fx.wallet = 970;
    assert.match((await svc.placeOrder(buy)).rejectReason!, /Max daily loss/);
  });

  it("refuses hedge mode, resting LIVE entries, trigger types and opposite signals", async () => {
    fx.hedge = true;
    await assert.rejects(live(), /Hedge Mode/);
    fx.hedge = false;
    const svc = await live();
    assert.match((await svc.placeOrder({ ...buy, type: "LIMIT", price: 99 })).rejectReason!, /MARKET orders only/);
    assert.match((await svc.placeOrder({ ...buy, type: "STOP" })).rejectReason!, /not supported/);
    signal = { ...signal, direction: "SHORT" };
    assert.match((await svc.placeOrder(buy)).rejectReason!, /WAIT entry grade/);
    assert.deepEqual(fx.log, []);
  });

  it("paper: flips, persists across restart, and closes", async () => {
    const svc = new Service(() => fx);
    assert.equal((await svc.placeOrder({ ...buy, quantity: 1 })).status, "FILLED");
    signal = { ...signal, direction: "SHORT", stopLoss: 102, takeProfit: [96] };
    await svc.placeOrder({ ...buy, side: "SELL", quantity: 3, stopPrice: 102 });
    const restarted = new Service(() => fx);
    const [pos] = await restarted.getPositions();
    assert.deepEqual([pos?.side, pos?.quantity], ["SELL", 2]);
    await restarted.placeOrder({ ...close, side: "BUY" });
    assert.equal((await restarted.getPositions()).length, 0);
    assert.deepEqual(fx.log, []);
  });
});
