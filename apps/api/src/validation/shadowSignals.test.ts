import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { generateSignal } from "@of/orderflow";
import { resolveShadowOutcome, summarizeShadow } from "./shadowReport.js";

// db.ts opens ./data/orderflow.db at import time: use a temp dir, never the real ledger.
const originalCwd = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-shadow-"));
type Input = Parameters<typeof generateSignal>[0];

/** Passes every A+ gate; `resistance` alone decides whether the target rule blocks it. */
function longInput(resistance: number): Input {
  const base = { symbol: "BTCUSDT", evidence: [] };
  return {
    symbol: "BTCUSDT",
    lastPrice: 95,
    timestamp: 1,
    structure: {
      ...base, trend: "bullish", swings: [], support: [90], resistance: [resistance], liquidityPools: [],
    },
    mtf: {
      primaryInterval: "5m", frames: [{ interval: "15m", trend: "bullish" }],
      higherTfBullish: 1, higherTfBearish: 0, higherTfRange: 0, conflictWithPrimary: false, updatedAt: 1,
    },
    cvd: { ...base, sessionStart: 1, cvd: 500, points: [], divergence: "bullish", exhaustion: false },
    footprint: {
      ...base, openTime: 0, closeTime: 1, open: 94, high: 96, low: 93, close: 95, cells: [],
      totalDelta: 200, totalVolume: 400, absorption: false, exhaustion: false, unfinishedAuction: false,
      imbalances: [94, 94.5, 95].map((price) => ({ price, side: "ask", ratio: 4, stacked: true, diagonal: false })),
    },
    volumeProfile: {
      ...base, from: 0, to: 1, tickSize: 0.1, levels: [], poc: 94, vah: 105, val: 95, hvn: [], lvn: [], totalVolume: 50,
    },
  } as unknown as Input;
}

describe("shadow signals", () => {
  let mod: typeof import("./shadowSignals.js");
  let database: typeof import("../db.js");
  const count = () =>
    (database.db.prepare("SELECT COUNT(*) AS n FROM shadow_signals").get() as { n: number }).n;

  before(async () => {
    process.chdir(tmp);
    database = await import("../db.js");
    assert.equal(path.dirname(path.dirname(database.db.name)), process.cwd());
    mod = await import("./shadowSignals.js");
  });
  after(() => {
    database.db.close();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("finds entries blocked only by the target rule and leaves the live signal at WAIT", () => {
    const near = longInput(96);
    const live = generateSignal(near);
    assert.equal(live.direction, "WAIT");
    assert.equal(mod.shadowCandidate(live, near)?.direction, "LONG", live.reasonsAgainst.join(" | "));

    const conflicted = longInput(96);
    conflicted.mtf!.conflictWithPrimary = true;
    assert.equal(mod.shadowCandidate(generateSignal(conflicted), conflicted), null);
  });

  it("keeps a signal the engine already allows", () => {
    const far = longInput(110);
    const live = generateSignal(far);
    assert.equal(live.direction, "LONG", live.reasonsAgainst.join(" | "));
    assert.equal(mod.shadowCandidate(live, far), live);
  });

  it("records after the dwell, once per cooldown, and restarts after a gap", () => {
    const near = longInput(96);
    const shadow = mod.shadowCandidate(generateSignal(near), near);
    const track = (now: number, s = shadow) =>
      mod.trackShadowSignal(s, { symbol: "BTCUSDT", exchange: "binance", targetBlocked: true, now });
    const t = 1_000_000_000;
    assert.equal(track(t), false);
    assert.equal(track(t + 8_000), false);
    assert.equal(track(t + 9_000, null), false); // lost: dwell restarts
    assert.equal(track(t + 10_000), false);
    assert.equal(track(t + 18_000), false);
    assert.equal(track(t + 25_000), true);
    assert.equal(track(t + 26_000), false); // cooldown
    const later = t + 25_000 + mod.SHADOW_COOLDOWN_MS;
    assert.equal(track(later), false); // silent gap (sleep): dwell restarts
    assert.equal(track(later + 8_000), false);
    assert.equal(track(later + 16_000), true);
    assert.equal(count(), 2);
  });
});

describe("shadow report", () => {
  const long = { side: "LONG" as const, entry: 100, stopLoss: 99, openedAt: 30_000 };
  const bars = (over: Record<number, { high?: number; low?: number; close?: number }> = {}) =>
    Array.from({ length: 31 }, (_, i) => ({ openTime: i * 60_000, high: 100.5, low: 99.5, close: 100, ...over[i] }));
  const r = (over = {}, signal = long) => resolveShadowOutcome(signal as typeof long, bars(over), 30)!;

  it("resolves target, stop, tie, and time exits net of costs", () => {
    assert.ok(Math.abs(r({ 5: { high: 102 } }) - 1.9) < 0.01);
    assert.ok(Math.abs(r({ 5: { low: 99 } }) + 1.1) < 0.01);
    assert.ok(r({ 5: { high: 102, low: 99 } }) < -1);
    assert.ok(Math.abs(r() + 0.1) < 0.01);
    assert.ok(Math.abs(r({ 5: { low: 98 } }, { ...long, side: "SHORT", stopLoss: 101 } as never) - 1.9) < 0.01);
  });

  it("ignores the entry minute and waits for the full holding period", () => {
    assert.ok(Math.abs(r({ 0: { low: 90 } }) + 0.1) < 0.01);
    assert.equal(resolveShadowOutcome(long, bars().slice(0, 30), 30), null);
  });

  it("gives no interval from a single day", () => {
    assert.equal(summarizeShadow([{ openedAt: 1, r: 1 }, { openedAt: 2, r: -1 }]).low, null);
    const two = summarizeShadow([{ openedAt: 1, r: 1 }, { openedAt: 86_400_001, r: -1 }]);
    assert.ok(two.low! < 0 && two.high! > 0);
  });
});
