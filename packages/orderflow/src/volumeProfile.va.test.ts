import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildVolumeProfile } from "./volumeProfile.js";

describe("volumeProfile valueAreaFraction", () => {
  const trades = Array.from({ length: 20 }, (_, i) => ({
    exchange: "x",
    symbol: "BTC",
    tradeId: String(i),
    price: 100 + (i % 5),
    quantity: 10 + i,
    buyerAggressor: i % 2 === 0,
    aggressorSource: "exchange_flag" as const,
    timestamp: i,
  }));

  it("supports 0.68 and 0.70 without crashing", () => {
    const a = buildVolumeProfile("BTC", trades, 1, undefined, undefined, 0.7);
    const b = buildVolumeProfile("BTC", trades, 1, undefined, undefined, 0.68);
    assert.ok(a && b);
    assert.ok(a.vah >= a.val);
    assert.ok(b.vah >= b.val);
  });
});
