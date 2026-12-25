import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { MarketDataHandlers } from "@of/exchange";

// db.ts opens ./data/orderflow.db at import time: use a temp dir, never the real ledger.
const originalCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-hub-"));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("tracked symbols", () => {
  let hub: import("./marketHub.js").MarketHub;
  let database: typeof import("./db.js");
  const connects: string[][] = [];
  let feed: MarketDataHandlers;
  // Test access to internals that own sockets and timers.
  let internals: {
    adapter: unknown;
    states: Map<string, Record<string, unknown>>;
    snapshotTimers: Map<string, NodeJS.Timeout>;
    signalTimers: Map<string, NodeJS.Timeout>;
    recomputeSignal: (symbol: string) => void;
  };

  before(async () => {
    process.env.TRACKED_SYMBOLS = "btcusdt, ETHUSDT,BTCUSDT";
    process.env.EXCHANGE = "binance";
    process.chdir(tmp);
    database = await import("./db.js");
    assert.equal(path.dirname(path.dirname(database.db.name)), process.cwd());
    const { MarketHub } = await import("./marketHub.js");
    hub = new MarketHub();
    internals = hub as unknown as typeof internals;
    internals.adapter = {
      id: "fake",
      connect: async (symbols: string[], handlers: MarketDataHandlers) => {
        connects.push(symbols);
        feed = handlers;
      },
      disconnect: async () => {},
      fetchKlines: async () => [],
    };
    await hub.focus("BTCUSDT", null, { source: "boot" });
  });

  after(() => {
    for (const s of internals.states.values()) {
      clearInterval(s.mtfRefreshTimer as NodeJS.Timeout);
      clearInterval(s.primaryCandleTimer as NodeJS.Timeout);
      clearTimeout(s.footprintCloseTimer as NodeJS.Timeout);
    }
    for (const t of [...internals.snapshotTimers.values(), ...internals.signalTimers.values()]) {
      clearTimeout(t);
    }
    database.db.close();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const trade = (symbol: string, id: string) =>
    feed.onTrade({
      exchange: "binance",
      symbol,
      tradeId: id,
      price: 100,
      quantity: 1,
      buyerAggressor: true,
      aggressorSource: "exchange_flag",
      timestamp: Date.now(),
    });

  it("streams every tracked symbol once from boot", () => {
    assert.deepEqual(connects, [["BTCUSDT", "ETHUSDT"]]);
  });

  it("changes desk symbol without reconnecting", async () => {
    await hub.focus("ETHUSDT");
    await wait(1_100);
    assert.equal(connects.length, 1);
    assert.deepEqual(hub.streamingSymbols(), ["ETHUSDT", "BTCUSDT"]);
  });

  it("archives only the desk symbol's tape", () => {
    trade("ETHUSDT", "e1");
    trade("BTCUSDT", "b1");
    const rows = database.db.prepare("SELECT symbol FROM trade_tape").all();
    assert.deepEqual(rows, [{ symbol: "ETHUSDT" }]);
  });

  it("coalesces ticks, but checks every tick while a trade is open", async () => {
    const original = internals.recomputeSignal;
    let runs = 0;
    internals.recomputeSignal = () => void (runs += 1);
    try {
      await wait(300); // drain the pass queued by the previous test
      runs = 0;
      for (let i = 0; i < 5; i++) trade("BTCUSDT", `c${i}`);
      await wait(300);
      assert.equal(runs, 1);

      const state = internals.states.get("BTCUSDT")!;
      state.signal = { direction: "LONG", lifecycle: "ACTIVE" };
      for (let i = 0; i < 5; i++) trade("BTCUSDT", `d${i}`);
      assert.equal(runs, 6);
      state.signal = undefined;
    } finally {
      internals.recomputeSignal = original;
    }
  });

  it("keeps tracked state when an untracked symbol joins and leaves the desk", async () => {
    const btc = internals.states.get("BTCUSDT");
    await hub.focus("XAUUSDT");
    await wait(1_100);
    assert.deepEqual(connects.at(-1), ["XAUUSDT", "BTCUSDT", "ETHUSDT"]);
    await hub.focus("BTCUSDT");
    await wait(1_100);
    assert.deepEqual(hub.streamingSymbols(), ["BTCUSDT", "ETHUSDT"]);
    assert.equal(internals.states.get("BTCUSDT"), btc);
  });
});
