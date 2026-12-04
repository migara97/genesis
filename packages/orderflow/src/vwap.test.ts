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
});
