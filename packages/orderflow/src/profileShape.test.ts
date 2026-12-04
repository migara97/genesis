import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { VolumeProfile } from "@of/shared";
import { computeProfileShape } from "./profileShape.js";

function vp(levels: { price: number; volume: number }[]): VolumeProfile {
  const totalVolume = levels.reduce((s, l) => s + l.volume, 0);
  const prices = levels.map((l) => l.price);
  return {
    symbol: "T",
    from: 0,
    to: 1,
    tickSize: 1,
    levels: levels.map((l) => ({ ...l, buyVolume: l.volume / 2, sellVolume: l.volume / 2 })),
    poc: levels.reduce((b, l) => (l.volume > b.volume ? l : b)).price,
    vah: Math.max(...prices),
    val: Math.min(...prices),
    hvn: [],
    lvn: [],
    totalVolume,
  };
}

describe("profileShape", () => {
  it("detects P-shape when volume piles at highs", () => {
    const snap = computeProfileShape(
      vp([
        { price: 100, volume: 10 },
        { price: 101, volume: 10 },
        { price: 102, volume: 20 },
        { price: 103, volume: 80 },
        { price: 104, volume: 90 },
      ]),
    );
    assert.equal(snap.shape, "P");
  });

  it("detects b-shape when volume piles at lows", () => {
    const snap = computeProfileShape(
      vp([
        { price: 100, volume: 90 },
        { price: 101, volume: 80 },
        { price: 102, volume: 20 },
        { price: 103, volume: 10 },
        { price: 104, volume: 10 },
      ]),
    );
    assert.equal(snap.shape, "b");
  });
});
