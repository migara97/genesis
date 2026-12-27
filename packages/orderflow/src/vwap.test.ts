import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeVwapFromTrades, computeVwapSnapshot } from "./vwap.js";

describe("vwap", () => {
  it("computes trade VWAP", () => {
    const vwap = computeVwapFromTrades([
      {
        exchange: "x",
        symbol: "BTC",
        tradeId: "1",
        price: 100,
        quantity: 2,
        buyerAggressor: true,
        aggressorSource: "exchange_flag",
        timestamp: 1,
      },
      {
        exchange: "x",
        symbol: "BTC",
        tradeId: "2",
        price: 110,
        quantity: 2,
        buyerAggressor: false,
        aggressorSource: "exchange_flag",
        timestamp: 2,
      },
    ]);
    assert.equal(vwap, 105);
  });

  it("labels premium when price above session VWAP", () => {
    const now = Date.UTC(2026, 0, 2, 12, 0, 0);
    const day = Date.UTC(2026, 0, 2, 1, 0, 0);
    const snap = computeVwapSnapshot({
      lastPrice: 120,
      now,
      sessionTrades: [
        {
          exchange: "x",
          symbol: "BTC",
          tradeId: "1",
          price: 100,
          quantity: 10,
          buyerAggressor: true,
          aggressorSource: "exchange_flag",
          timestamp: day,
        },
      ],
    });
    assert.equal(snap.priceVsSession, "premium");
    assert.equal(snap.mutatesScores, false);
  });

  it("ignores trades from before the UTC day in the session VWAP", () => {
    const trade = (price: number, timestamp: number) => ({
      exchange: "x",
      symbol: "BTC",
      tradeId: String(timestamp),
      price,
      quantity: 1,
      buyerAggressor: true,
      aggressorSource: "exchange_flag" as const,
      timestamp,
    });
    const day = Date.UTC(2026, 0, 2);
    const snap = computeVwapSnapshot({
      lastPrice: 120,
      now: day + 3_600_000,
      sessionTrades: [trade(500, day - 1), trade(100, day), trade(110, day + 1)],
    });
    assert.equal(snap.sessionVwap, 105);
  });
});
