import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Candle } from "@of/shared";
import type { SwingPoint } from "@of/shared";
import {
  PRIMARY_INTERVAL,
  analyzeMarketStructure,
  buildMultiTimeframeContext,
  detectBosChoch,
  higherTimeframesFor,
  midIntervalForPrimary,
  resolvePrimaryInterval,
  softIntervalForPrimary,
} from "./structure.js";

function candle(partial: Partial<Candle> & { openTime: number; high: number; low: number; close: number }): Candle {
  return {
    symbol: "BTCUSDT",
    interval: "5m",
    open: partial.close,
    volume: 1,
    closeTime: partial.openTime + 299_999,
    ...partial,
  };
}

describe("buildMultiTimeframeContext", () => {
  it("defaults primary to 5m desk interval with teacher HTF stack", () => {
    assert.equal(PRIMARY_INTERVAL, "5m");
    assert.equal(resolvePrimaryInterval("bogus"), "5m");
    assert.equal(softIntervalForPrimary("5m"), "1m");
    assert.equal(softIntervalForPrimary("15m"), "5m");
    assert.deepEqual(higherTimeframesFor("5m"), ["15m"]);
    assert.deepEqual(higherTimeframesFor("15m"), ["1h"]);
    assert.equal(midIntervalForPrimary("5m"), undefined);
    assert.equal(midIntervalForPrimary("15m"), undefined);
  });

  it("counts voting HTF (1h) for 15m primary and detects conflict", () => {
    const mtf = buildMultiTimeframeContext(
      [
        { interval: "4h", trend: "bearish" },
        { interval: "1h", trend: "bearish" },
        { interval: "15m", trend: "bullish" },
        { interval: "5m", trend: "bullish" },
        { interval: "1m", trend: "bullish" },
      ],
      "15m",
    );
    assert.equal(mtf.primaryInterval, "15m");
    assert.equal(mtf.higherTfBullish, 0);
    assert.equal(mtf.higherTfBearish, 1);
    assert.equal(mtf.higherTfRange, 0);
    assert.equal(mtf.conflictWithPrimary, true);
    assert.deepEqual(
      mtf.frames.map((f) => f.interval),
      ["4h", "1h", "15m", "5m", "1m"],
    );
  });

  it("uses 15m as voting HTF for 5m primary and ignores 4h/1h for conflict", () => {
    const mtf = buildMultiTimeframeContext(
      [
        { interval: "4h", trend: "bullish" },
        { interval: "1h", trend: "bullish" },
        { interval: "15m", trend: "bearish" },
        { interval: "5m", trend: "bearish" },
        { interval: "1m", trend: "bearish" },
      ],
      "5m",
    );
    assert.equal(mtf.primaryInterval, "5m");
    assert.equal(mtf.higherTfBullish, 0);
    assert.equal(mtf.higherTfBearish, 1);
    assert.equal(mtf.conflictWithPrimary, false);
  });

  it("does not conflict when 15m agrees with 5m primary", () => {
    const mtf = buildMultiTimeframeContext(
      [
        { interval: "4h", trend: "bearish" },
        { interval: "1h", trend: "bearish" },
        { interval: "15m", trend: "bullish" },
        { interval: "5m", trend: "bullish" },
      ],
      "5m",
    );
    assert.equal(mtf.conflictWithPrimary, false);
    assert.equal(mtf.higherTfBullish, 1);
    assert.equal(mtf.higherTfBearish, 0);
    assert.equal(mtf.primaryInterval, "5m");
  });

  it("conflicts when 15m opposes 5m primary", () => {
    const mtf = buildMultiTimeframeContext(
      [
        { interval: "4h", trend: "bullish" },
        { interval: "1h", trend: "bullish" },
        { interval: "15m", trend: "bullish" },
        { interval: "5m", trend: "bearish" },
        { interval: "1m", trend: "bearish" },
      ],
      "5m",
    );
    assert.equal(mtf.higherTfBullish, 1);
    assert.equal(mtf.higherTfBearish, 0);
    assert.equal(mtf.conflictWithPrimary, true);
  });
});

describe("detectBosChoch sequential", () => {
  function swing(
    kind: "high" | "low",
    price: number,
    type: SwingPoint["type"],
    timestamp: number,
  ): SwingPoint {
    return { kind, price, type, timestamp };
  }

  it("establishes bullish trend on HH + HL without dead CHoCH", () => {
    const swings: SwingPoint[] = [
      swing("low", 90, "HL", 1),
      swing("high", 100, "HH", 2),
      swing("low", 92, "HL", 3),
      swing("high", 110, "HH", 4),
    ];
    const s = detectBosChoch(swings);
    assert.equal(s.trend, "bullish");
    assert.equal(s.lastBos?.direction, "bullish");
    assert.equal(s.lastBos?.price, 110);
    assert.equal(s.lastChoch, undefined);
  });

  it("fires bearish CHoCH after bullish structure when a later LL prints", () => {
    const swings: SwingPoint[] = [
      swing("low", 90, "HL", 1),
      swing("high", 100, "HH", 2),
      swing("low", 92, "HL", 3),
      swing("high", 110, "HH", 4),
      swing("low", 88, "LL", 5), // breaks prior HL → bearish CHoCH
    ];
    const s = detectBosChoch(swings);
    assert.ok(s.lastChoch, "expected CHoCH after LL against bullish trend");
    assert.equal(s.lastChoch?.direction, "bearish");
    assert.equal(s.lastChoch?.price, 88);
    assert.equal(s.trend, "bearish");
  });

  it("fires bullish CHoCH after bearish structure when a later HH prints", () => {
    const swings: SwingPoint[] = [
      swing("high", 110, "HH", 1),
      swing("low", 100, "LL", 2),
      swing("high", 105, "LH", 3),
      swing("low", 90, "LL", 4),
      swing("high", 112, "HH", 5), // breaks prior LH → bullish CHoCH
    ];
    const s = detectBosChoch(swings);
    assert.ok(s.lastChoch, "expected CHoCH after HH against bearish trend");
    assert.equal(s.lastChoch?.direction, "bullish");
    assert.equal(s.lastChoch?.price, 112);
    assert.equal(s.trend, "bullish");
  });
});

describe("analyzeMarketStructure support/resistance", () => {
  it("keeps support below and resistance above last close", () => {
    // Zigzag with lookback=1: swing highs ~110/105/100, lows ~90/85/80; last close 88.
    const candles: Candle[] = [
      candle({ openTime: 0, high: 92, low: 89, close: 91 }),
      candle({ openTime: 1, high: 110, low: 90, close: 100 }), // high pivot
      candle({ openTime: 2, high: 101, low: 90, close: 92 }),
      candle({ openTime: 3, high: 95, low: 80, close: 85 }), // low pivot
      candle({ openTime: 4, high: 96, low: 84, close: 94 }),
      candle({ openTime: 5, high: 105, low: 93, close: 98 }), // high pivot
      candle({ openTime: 6, high: 99, low: 86, close: 88 }),
      candle({ openTime: 7, high: 94, low: 85, close: 87 }), // low pivot
      candle({ openTime: 8, high: 93, low: 86, close: 90 }),
      candle({ openTime: 9, high: 100, low: 89, close: 95 }), // high pivot
      candle({ openTime: 10, high: 96, low: 87, close: 88 }), // ref close 88
    ];
    const structure = analyzeMarketStructure("BTCUSDT", candles, 1);
    assert.ok(structure.support.length > 0, "expected supports below close");
    assert.ok(structure.resistance.length > 0, "expected resistance above close");
    for (const s of structure.support) {
      assert.ok(s < 88, `support ${s} must be < close 88`);
    }
    for (const r of structure.resistance) {
      assert.ok(r > 88, `resistance ${r} must be > close 88`);
    }
    const ssl = structure.liquidityPools.filter((p) => p.side === "SSL" && p.label === "swing low liquidity");
    const bsl = structure.liquidityPools.filter((p) => p.side === "BSL" && p.label === "swing high liquidity");
    for (const p of ssl) assert.ok(p.price < 88);
    for (const p of bsl) assert.ok(p.price > 88);
  });
});
