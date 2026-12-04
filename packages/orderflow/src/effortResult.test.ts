import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FootprintBar } from "@of/shared";
import { computeEffortResult } from "./effortResult.js";

function fp(partial: Partial<FootprintBar> & { totalVolume: number; high: number; low: number }): FootprintBar {
  return {
    symbol: "TEST",
    openTime: 0,
    closeTime: 60_000,
    open: partial.low,
    close: partial.high,
    high: partial.high,
    low: partial.low,
    cells: [],
    totalDelta: 0,
    imbalances: [],
    absorption: false,
    exhaustion: false,
    unfinishedAuction: false,
    evidence: [],
    ...partial,
  };
}

describe("computeEffortResult", () => {
  it("labels trap for big candle + low relative volume", () => {
    const baseline = fp({ totalVolume: 1000, high: 101, low: 100 });
    const bigThin = fp({ totalVolume: 400, high: 104, low: 100 });
    const snap = computeEffortResult({
      footprint: bigThin,
      recentFootprints: [baseline, baseline, baseline],
      candles: [
        { symbol: "TEST", interval: "1m", openTime: 0, open: 100, high: 100.5, low: 99.5, close: 100, volume: 1, closeTime: 1 },
        { symbol: "TEST", interval: "1m", openTime: 1, open: 100, high: 100.4, low: 99.6, close: 100, volume: 1, closeTime: 2 },
      ],
    });
    assert.equal(snap.class, "trap");
    assert.equal(snap.mutatesScores, false);
  });

  it("labels hidden_fight for small candle + high relative volume", () => {
    const baseline = fp({ totalVolume: 200, high: 101, low: 100 });
    const smallHeavy = fp({ totalVolume: 800, high: 100.2, low: 100 });
    const snap = computeEffortResult({
      footprint: smallHeavy,
      recentFootprints: [baseline, baseline, baseline],
      candles: [
        { symbol: "TEST", interval: "1m", openTime: 0, open: 100, high: 101.5, low: 99, close: 100.5, volume: 1, closeTime: 1 },
        { symbol: "TEST", interval: "1m", openTime: 1, open: 100, high: 101.2, low: 99.2, close: 100.4, volume: 1, closeTime: 2 },
      ],
    });
    assert.equal(snap.class, "hidden_fight");
  });
});
