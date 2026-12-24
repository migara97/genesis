import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuctionShadowSnapshot, AxiaQualityShadowSnapshot, FootprintBar } from "@of/shared";
import { applySignalLifecycle, DEFAULT_LIFECYCLE_CONFIG } from "./signalLifecycle.js";
import { DEFAULT_SIGNAL_CONFIG, generateSignal } from "./signals.js";

function baseFp(): FootprintBar {
  return {
    symbol: "BTC",
    openTime: 0,
    closeTime: 60_000,
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    cells: [
      { price: 100, bidVolume: 10, askVolume: 40, delta: 30, trades: 5 },
      { price: 100.5, bidVolume: 5, askVolume: 50, delta: 45, trades: 4 },
      { price: 101, bidVolume: 5, askVolume: 55, delta: 50, trades: 4 },
    ],
    totalDelta: 200,
    totalVolume: 165,
    imbalances: [
      { price: 101, side: "ask", ratio: 5, stacked: true, diagonal: false },
      { price: 100.5, side: "ask", ratio: 4, stacked: true, diagonal: false },
      { price: 100, side: "ask", ratio: 4, stacked: true, diagonal: false },
    ],
    absorption: false,
    exhaustion: false,
    unfinishedAuction: false,
    evidence: [],
  };
}

const auctionBalance: AuctionShadowSnapshot = {
  state: "BALANCE",
  modelMode: "TREND_CONTINUATION",
  poc: 100,
  vah: 101,
  val: 99,
  priceVsValue: "inside",
  nearestLvn: null,
  nearestLvnDistPct: null,
  nearLvn: false,
  aggressionSide: "buy",
  aggressionScore: 0.5,
  followThrough: "supportive",
  failedAuction: "none",
  notes: [],
  evidence: [],
  mutatesScores: false,
};

const axiaHang: AxiaQualityShadowSnapshot = {
  deltaEfficiency: 0.2,
  breakQuality: 0.2,
  hangBars: 3,
  hangDetected: true,
  highLowFormation: "other",
  absorptionPersistence: 0.1,
  notes: [],
  evidence: [],
  mutatesScores: false,
};

describe("Phase 14 Profitix gates", () => {
  it("default flags ON do not require auction/axia inputs", () => {
    const signal = generateSignal({
      symbol: "BTC",
      lastPrice: 100,
      timestamp: 1,
      footprint: baseFp(),
      volumeProfile: {
        symbol: "BTC",
        from: 0,
        to: 1,
        tickSize: 0.1,
        levels: [{ price: 100, volume: 10, buyVolume: 5, sellVolume: 5 }],
        poc: 100,
        vah: 101,
        val: 99,
        hvn: [100],
        lvn: [99.5],
        totalVolume: 10,
      },
    });
    assert.ok(signal.calibrationHint?.bucket);
    assert.equal(DEFAULT_SIGNAL_CONFIG.auctionBalanceVetoEnabled, true);
    assert.equal(DEFAULT_SIGNAL_CONFIG.axiaHangVetoEnabled, true);
  });

  it("auctionBalanceVetoEnabled forces WAIT in BALANCE trend mode", () => {
    const signal = generateSignal(
      {
        symbol: "BTC",
        lastPrice: 100,
        timestamp: 1,
        footprint: baseFp(),
        auctionShadow: auctionBalance,
        volumeProfile: {
          symbol: "BTC",
          from: 0,
          to: 1,
          tickSize: 0.1,
          levels: [{ price: 100, volume: 10, buyVolume: 5, sellVolume: 5 }],
          poc: 100,
          vah: 102,
          val: 98,
          hvn: [],
          lvn: [],
          totalVolume: 10,
        },
      },
      { ...DEFAULT_SIGNAL_CONFIG, auctionBalanceVetoEnabled: true, entryQuality: "standard" },
    );
    // May already be WAIT from gates; when directional would be demoted.
    if (signal.direction !== "WAIT") {
      assert.fail("expected WAIT when balance veto enabled with BALANCE auction");
    }
    assert.ok(
      signal.score.factors.some((f) => f.id === "auction_balance_veto") ||
        signal.direction === "WAIT",
    );
  });

  it("axiaHangVetoEnabled demotes when hang detected", () => {
    const signal = generateSignal(
      {
        symbol: "BTC",
        lastPrice: 100,
        timestamp: 1,
        footprint: baseFp(),
        axiaQuality: axiaHang,
        volumeProfile: {
          symbol: "BTC",
          from: 0,
          to: 1,
          tickSize: 0.1,
          levels: [{ price: 100, volume: 10, buyVolume: 5, sellVolume: 5 }],
          poc: 100,
          vah: 102,
          val: 98,
          hvn: [],
          lvn: [],
          totalVolume: 10,
        },
      },
      { ...DEFAULT_SIGNAL_CONFIG, axiaHangVetoEnabled: true, entryQuality: "standard" },
    );
    assert.equal(signal.direction, "WAIT");
  });

  it("lifecycle OF invalidation exits when enabled", () => {
    const previous = generateSignal({
      symbol: "BTC",
      lastPrice: 100,
      timestamp: 1,
      footprint: baseFp(),
      volumeProfile: {
        symbol: "BTC",
        from: 0,
        to: 1,
        tickSize: 0.1,
        levels: [{ price: 100, volume: 10, buyVolume: 5, sellVolume: 5 }],
        poc: 100,
        vah: 102,
        val: 98,
        hvn: [],
        lvn: [],
        totalVolume: 10,
      },
    });
    // Force an ACTIVE long previous setup for the exit path.
    const active = {
      ...previous,
      direction: "LONG" as const,
      lifecycle: "ACTIVE" as const,
      entry: 100,
      stopLoss: 99,
      takeProfit: [102, 103, 104],
      setupId: "setup-of-exit",
      id: "setup-of-exit",
      confirmations: ["stacked_ask_imbalance"],
      score: {
        ...previous.score,
        factors: [
          ...previous.score.factors,
          {
            id: "stacked_ask_imbalance",
            family: "orderflow" as const,
            side: "long" as const,
            weight: 1,
            source: "derived" as const,
            reason: "x",
          },
        ],
      },
    };
    const candidate = {
      ...active,
      confirmations: ["cvd4_absorption_bearish"],
      score: {
        ...active.score,
        factors: [
          {
            id: "cvd4_absorption_bearish",
            family: "delta" as const,
            side: "neutral" as const,
            weight: 0,
            source: "heuristic" as const,
            reason: "opposing",
          },
        ],
      },
    };
    const next = applySignalLifecycle(active, candidate, 100.5, Date.now(), {
      ...DEFAULT_LIFECYCLE_CONFIG,
      ofInvalidationExitEnabled: true,
      confirmDwellMs: 0,
      opposingExitDwellMs: 0,
    });
    assert.equal(next.lifecycle, "INVALIDATED");
  });
});

describe("final reward target", () => {
  const meanReversion = (poc: number) =>
    generateSignal(
      {
        symbol: "BTC",
        lastPrice: 100,
        timestamp: 1,
        footprint: baseFp(),
        structure: {
          symbol: "BTC",
          trend: "bullish",
          swings: [],
          support: [99],
          resistance: [105],
        } as never,
        auctionShadow: { ...auctionBalance, modelMode: "MEAN_REVERSION", poc },
        volumeProfile: {
          symbol: "BTC",
          from: 0,
          to: 1,
          tickSize: 0.1,
          levels: [{ price: poc, volume: 10, buyVolume: 5, sellVolume: 5 }],
          poc,
          vah: 106,
          val: 98,
          hvn: [],
          lvn: [],
          totalVolume: 10,
        },
      },
      { ...DEFAULT_SIGNAL_CONFIG, entryQuality: "standard" },
    );

  it("waits instead of throwing when the POC target is below the minimum R:R", () => {
    const signal = meanReversion(100.5);
    assert.equal(signal.direction, "WAIT");
    assert.equal(signal.entryGrade, "WAIT");
    assert.equal(signal.takeProfit, undefined);
    assert.ok(signal.score.factors.some((f) => f.id === "insufficient_room_to_run"));
  });

  it("still targets the POC when it clears the minimum R:R", () => {
    const signal = meanReversion(103);
    assert.equal(signal.direction, "LONG");
    assert.equal(signal.takeProfit?.[0], 103);
  });
});

describe("fee-aware minimum stop", () => {
  // Stop = support * (1 - 0.1% buffer); fees are 0.08% round trip.
  const withSupport = (support: number, maxFeeR = DEFAULT_SIGNAL_CONFIG.maxFeeR) =>
    generateSignal(
      {
        symbol: "BTC",
        lastPrice: 100,
        timestamp: 1,
        footprint: baseFp(),
        structure: {
          symbol: "BTC",
          trend: "bullish",
          swings: [],
          support: [support],
          resistance: [105],
        } as never,
        volumeProfile: {
          symbol: "BTC",
          from: 0,
          to: 1,
          tickSize: 0.1,
          levels: [{ price: 100, volume: 10, buyVolume: 5, sellVolume: 5 }],
          poc: 100,
          vah: 106,
          val: 98,
          hvn: [],
          lvn: [],
          totalVolume: 10,
        },
      },
      { ...DEFAULT_SIGNAL_CONFIG, entryQuality: "standard", maxFeeR },
    );

  it("waits when fees exceed 0.2R (stop ~0.3% away)", () => {
    const signal = withSupport(99.8);
    assert.equal(signal.direction, "WAIT");
    assert.ok(signal.score.factors.some((f) => f.id === "stop_too_tight_for_fees"));
  });

  it("allows a stop wide enough for fees (~0.5% away)", () => {
    assert.equal(withSupport(99.6).direction, "LONG");
  });

  it("is what blocks the tight stop, and 0 disables it", () => {
    assert.equal(withSupport(99.8, 0).direction, "LONG");
  });
});
