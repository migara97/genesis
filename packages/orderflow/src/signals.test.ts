import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  A_PLUS_SIGNAL_CONFIG,
  DEFAULT_SIGNAL_CONFIG,
  STANDARD_SIGNAL_CONFIG,
  generateSignal,
} from "./signals.js";
import type { SignalInput } from "./signals.js";

const std = STANDARD_SIGNAL_CONFIG;
const aPlus = A_PLUS_SIGNAL_CONFIG;

function baseLongInput(): SignalInput {
  return {
    symbol: "BTCUSDT",
    lastPrice: 95,
    timestamp: Date.now(),
    structure: {
      symbol: "BTCUSDT",
      trend: "bullish",
      swings: [],
      support: [90],
      resistance: [110],
      liquidityPools: [],
      evidence: [],
    },
    cvd: {
      symbol: "BTCUSDT",
      sessionStart: Date.now(),
      cvd: 500,
      points: [],
      divergence: "bullish",
      exhaustion: false,
      evidence: [],
    },
    footprint: {
      symbol: "BTCUSDT",
      openTime: 0,
      closeTime: 1,
      open: 94,
      high: 96,
      low: 93,
      close: 95,
      cells: [],
      totalDelta: 200,
      totalVolume: 400,
      imbalances: [
        { price: 94, side: "ask", ratio: 4, stacked: true, diagonal: false },
        { price: 94.5, side: "ask", ratio: 4, stacked: true, diagonal: false },
        { price: 95, side: "ask", ratio: 4, stacked: true, diagonal: false },
      ],
      absorption: false,
      exhaustion: false,
      unfinishedAuction: false,
      evidence: [],
    },
    volumeProfile: {
      symbol: "BTCUSDT",
      from: 0,
      to: 1,
      tickSize: 0.1,
      levels: [],
      poc: 100,
      vah: 105,
      val: 96,
      hvn: [],
      lvn: [],
      totalVolume: 1,
    },
  };
}

describe("generateSignal", () => {
  it("returns WAIT without multi-confirmations", () => {
    const signal = generateSignal({
      symbol: "BTCUSDT",
      lastPrice: 100,
      timestamp: Date.now(),
    }, std);
    assert.equal(signal.direction, "WAIT");
    assert.equal(signal.entryGrade, "WAIT");
    assert.ok(signal.score.longScore === 0);
    assert.ok(signal.setupId.length === 16);
    assert.equal(signal.id, signal.setupId);
  });

  it("can produce LONG with structure + CVD + footprint confirmations", () => {
    const signal = generateSignal(baseLongInput(), std);
    assert.equal(signal.direction, "LONG");
    assert.equal(signal.entryGrade, "STANDARD");
    assert.ok(signal.confirmations.length >= 2);
    assert.ok(signal.score.longScore >= signal.score.shortScore + 1);
    assert.ok(signal.score.independentFamilies.includes("structure"));
    assert.ok(signal.score.factors.some((f) => f.id === "structure_bullish"));
    assert.ok(signal.score.modelNote.includes("not a calibrated win probability"));
  });

  it("can produce SHORT with mirrored bearish inputs", () => {
    const input = baseLongInput();
    input.lastPrice = 110;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    input.footprint = {
      ...input.footprint!,
      totalDelta: -200,
      imbalances: [
        { price: 109, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 109.5, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 110, side: "bid", ratio: 4, stacked: true, diagonal: false },
      ],
    };
    input.volumeProfile = {
      ...input.volumeProfile!,
      val: 90,
      vah: 108,
      poc: 100,
    };
    const signal = generateSignal(input, std);
    assert.equal(signal.direction, "SHORT");
    assert.ok(signal.score.shortScore >= signal.score.longScore + 1);
  });

  it("keeps setupId stable for identical decision inputs", () => {
    const a = generateSignal({ ...baseLongInput(), timestamp: 1 }, std);
    const b = generateSignal({ ...baseLongInput(), timestamp: 2 }, std);
    assert.equal(a.setupId, b.setupId);
    assert.equal(a.direction, b.direction);
  });

  it("does not promote DOM-only pressure to LONG/SHORT", () => {
    const signal = generateSignal({
      symbol: "BTCUSDT",
      lastPrice: 100,
      timestamp: Date.now(),
      dom: {
        symbol: "BTCUSDT",
        timestamp: Date.now(),
        bestBid: 99.9,
        bestAsk: 100.1,
        mid: 100,
        spread: 0.2,
        imbalance: 0.5,
        bidLiquidity: 10,
        askLiquidity: 1,
        largeBidLevels: [],
        largeAskLevels: [],
        pullStackHint: "none",
        spoofingRisk: "low",
        evidence: [],
      },
    }, std);
    assert.equal(signal.direction, "WAIT");
    // Phase 3: DOM without trade delta does not confirm order flow.
    assert.equal(signal.orderFlowOk, false);
    assert.ok(signal.score.factors.some((f) => f.id === "dom_bid_unconfirmed"));
    assert.ok(signal.score.independentFamilies.length < DEFAULT_SIGNAL_CONFIG.minIndependent);
  });

  it("counts DOM only when trade delta supports the same side", () => {
    const signal = generateSignal({
      symbol: "BTCUSDT",
      lastPrice: 95,
      timestamp: Date.now(),
      structure: {
        symbol: "BTCUSDT",
        trend: "bullish",
        swings: [],
        support: [],
        resistance: [],
        liquidityPools: [],
        evidence: [],
      },
      footprint: {
        symbol: "BTCUSDT",
        openTime: 0,
        closeTime: 1,
        open: 94,
        high: 96,
        low: 93,
        close: 95,
        cells: [],
        totalDelta: 50,
        totalVolume: 100,
        imbalances: [],
        absorption: false,
        exhaustion: false,
        unfinishedAuction: false,
        evidence: [],
      },
      dom: {
        symbol: "BTCUSDT",
        timestamp: Date.now(),
        bestBid: 94.9,
        bestAsk: 95.1,
        mid: 95,
        spread: 0.2,
        imbalance: 0.4,
        bidLiquidity: 20,
        askLiquidity: 5,
        largeBidLevels: [],
        largeAskLevels: [],
        pullStackHint: "none",
        spoofingRisk: "low",
        evidence: [],
      },
    }, std);
    assert.ok(signal.score.factors.some((f) => f.id === "dom_bid_pressure"));
    assert.equal(signal.orderFlowOk, true);
  });

  it("scores aligned BOS and warns on conflicting CHoCH", () => {
    const aligned = generateSignal(
      {
        ...baseLongInput(),
        structure: {
          ...baseLongInput().structure!,
          lastBos: { direction: "bullish", price: 94, timestamp: 1 },
        },
      },
      std,
    );
    assert.ok(aligned.score.factors.some((f) => f.id === "structure_bos_bullish"));

    const conflict = generateSignal(
      {
        ...baseLongInput(),
        structure: {
          ...baseLongInput().structure!,
          lastChoch: { direction: "bearish", price: 96, timestamp: 2 },
        },
      },
      std,
    );
    assert.ok(conflict.score.factors.some((f) => f.id === "structure_choch_warning"));
  });

  it("adds LVN continuation when structure agrees", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 100,
        volumeProfile: {
          ...baseLongInput().volumeProfile!,
          poc: 99,
          vah: 110,
          val: 90,
          hvn: [99],
          lvn: [100],
        },
      },
      std,
    );
    assert.ok(signal.score.factors.some((f) => f.id === "lvn_bullish_continuation"));
    assert.equal(signal.volumeOk, true);
  });

  it("exposes evidence tags distinguishing heuristic vs derived inputs", () => {
    const signal = generateSignal(baseLongInput(), std);
    assert.ok(signal.evidence.length > 0);
    assert.ok(signal.evidence.some((e) => e.kind === "inferred" || e.kind === "heuristic"));
    assert.ok(signal.score.factors.every((f) => f.source && f.family && f.reason));
  });

  it("still WAITs when scores exist but independent families are insufficient", () => {
    const signal = generateSignal({
      symbol: "BTCUSDT",
      lastPrice: 100,
      timestamp: Date.now(),
      structure: {
        symbol: "BTCUSDT",
        trend: "bullish",
        swings: [],
        support: [],
        resistance: [],
        liquidityPools: [],
        evidence: [],
      },
    }, std);
    assert.equal(signal.direction, "WAIT");
    assert.equal(signal.structureOk, true);
    assert.ok(signal.confidence <= DEFAULT_SIGNAL_CONFIG.waitConfidenceCap + 1e-9);
  });

  it("scores higher-TF bullish alignment and 5m soft confirm", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        mtf: {
          primaryInterval: "15m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "bullish" },
            { interval: "5m", trend: "bullish" },
          ],
          higherTfBullish: 1,
          higherTfBearish: 0,
          higherTfRange: 0,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
      },
      std,
    );
    assert.ok(signal.score.factors.some((f) => f.id === "mtf_htf_bullish"));
    assert.ok(signal.score.factors.some((f) => f.id === "mtf_ltf_bullish"));
    assert.equal(signal.structureOk, true);
  });

  it("flags MTF conflict when higher TFs oppose primary", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        mtf: {
          primaryInterval: "15m",
          frames: [
            { interval: "4h", trend: "bearish" },
            { interval: "1h", trend: "bearish" },
            { interval: "15m", trend: "bullish" },
            { interval: "5m", trend: "range" },
          ],
          higherTfBullish: 0,
          higherTfBearish: 1,
          higherTfRange: 0,
          conflictWithPrimary: true,
          updatedAt: 1,
        },
      },
      std,
    );
    assert.ok(signal.score.factors.some((f) => f.id === "mtf_htf_conflict"));
    assert.ok(signal.score.factors.some((f) => f.id === "mtf_htf_bearish"));
    assert.ok(signal.reasonsAgainst.some((r) => /conflict/i.test(r)));
  });

  it("scores price inside bullish OB/FVG and recent SSL sweep", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 100,
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 99,
              high: 101,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB test rule",
            },
          ],
          fairValueGaps: [
            {
              id: "fvg1",
              direction: "bullish",
              low: 99.5,
              high: 100.5,
              createdAt: 1,
              mitigated: false,
              definition: "Bullish FVG test rule",
            },
          ],
          recentSweeps: [
            {
              id: "sw1",
              side: "SSL",
              level: 98,
              sweepPrice: 97.5,
              closePrice: 99,
              timestamp: Date.now(),
              bias: "bullish",
              definition: "SSL sweep test rule",
            },
          ],
          evidence: [],
          updatedAt: Date.now(),
        },
      },
      std,
    );
    assert.ok(signal.score.factors.some((f) => f.id === "ob_bullish_zone" && f.source === "heuristic"));
    assert.ok(signal.score.factors.some((f) => f.id === "fvg_bullish_zone" && f.source === "heuristic"));
    assert.ok(signal.score.factors.some((f) => f.id === "sweep_ssl_reclaim" && f.source === "heuristic"));
  });

  it("Phase 8 baseline default is standard entry (A+ opt-in)", () => {
    assert.equal(DEFAULT_SIGNAL_CONFIG.entryQuality, "standard");
    assert.equal(aPlus.entryQuality, "a_plus");
  });

  it("A+ demotes standard LONG without HTF/location to WAIT", () => {
    const signal = generateSignal(baseLongInput(), aPlus);
    assert.equal(signal.direction, "WAIT");
    assert.equal(signal.entryGrade, "WAIT");
    assert.ok(signal.score.factors.some((f) => f.id === "a_plus_gate_failed"));
    assert.ok((signal.entryQualityNotes ?? []).some((n) => /MTF|Location|HTF/i.test(n)));
  });

  it("A+ confirms LONG when HTF + OF + location align", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 95.2,
        mtf: {
          primaryInterval: "15m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "bullish" },
            { interval: "5m", trend: "bullish" },
          ],
          higherTfBullish: 1,
          higherTfBearish: 0,
          higherTfRange: 0,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(signal.direction, "LONG");
    assert.equal(signal.entryGrade, "A+");
    assert.ok((signal.entryQualityNotes ?? []).some((n) => /HTF permission OK/i.test(n)));
    assert.ok((signal.entryQualityNotes ?? []).some((n) => /Location OK/i.test(n)));
  });

  it("A+ blocks LONG when the footprint trigger is stacked bid sell aggression", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 95.2,
        cvd: {
          ...baseLongInput().cvd!,
          divergence: "none",
        },
        footprint: {
          ...baseLongInput().footprint!,
          totalDelta: 200,
          imbalances: [
            { price: 94, side: "bid", ratio: 4, stacked: true, diagonal: false },
            { price: 94.5, side: "bid", ratio: 4, stacked: true, diagonal: false },
            { price: 95, side: "bid", ratio: 4, stacked: true, diagonal: false },
          ],
        },
        mtf: {
          primaryInterval: "5m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "bullish" },
            { interval: "5m", trend: "bullish" },
            { interval: "1m", trend: "bullish" },
          ],
          higherTfBullish: 1,
          higherTfBearish: 0,
          higherTfRange: 0,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(signal.direction, "WAIT");
    assert.equal(signal.entryGrade, "WAIT");
    assert.ok(
      (signal.entryQualityNotes ?? []).some((n) => /sell aggression \(stacked bid\)/i.test(n)),
    );
  });

  it("A+ permits LONG when voting HTF (15m) is bullish (mtfMinHigherAgree=1)", () => {
    assert.equal(DEFAULT_SIGNAL_CONFIG.mtfMinHigherAgree, 1);
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 95.2,
        mtf: {
          primaryInterval: "5m",
          frames: [
            { interval: "4h", trend: "range" },
            { interval: "1h", trend: "range" },
            { interval: "15m", trend: "bullish" },
            { interval: "5m", trend: "bullish" },
          ],
          higherTfBullish: 1,
          higherTfBearish: 0,
          higherTfRange: 0,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(signal.direction, "LONG");
    assert.equal(signal.entryGrade, "A+");
  });

  it("A+ still blocks when HTF majority conflicts with primary", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 95.2,
        mtf: {
          primaryInterval: "5m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "bearish" },
            { interval: "5m", trend: "bullish" },
          ],
          higherTfBullish: 0,
          higherTfBearish: 1,
          higherTfRange: 0,
          conflictWithPrimary: true,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(signal.direction, "WAIT");
    const conflictNote = (signal.entryQualityNotes ?? []).find((n) =>
      /HTF conflicts with primary/i.test(n),
    );
    assert.ok(conflictNote);
    assert.match(conflictNote!, /15m=bearish/);
    assert.match(conflictNote!, /bull0\/bear1/);
    assert.match(conflictNote!, /no A\+ LONG/);
  });

  it("A+ HTF majority notes name side, need, and voting counts", () => {
    const signal = generateSignal(
      {
        ...baseLongInput(),
        lastPrice: 95.2,
        mtf: {
          primaryInterval: "5m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "range" },
            { interval: "5m", trend: "bullish" },
          ],
          higherTfBullish: 0,
          higherTfBearish: 0,
          higherTfRange: 1,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(signal.direction, "WAIT");
    const majorityNote = (signal.entryQualityNotes ?? []).find((n) =>
      /HTF majority does not permit/i.test(n),
    );
    assert.ok(majorityNote);
    assert.match(majorityNote!, /does not permit LONG/);
    assert.match(majorityNote!, /bull0\/bear0\/range1/);
    assert.match(majorityNote!, /15m=range/);
  });

  it("readiness gate WAITs without footprint/VP even with strong SHORT scores", () => {
    const input = baseLongInput();
    input.lastPrice = 68888.05;
    input.footprint = null;
    input.volumeProfile = null;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
      support: [68000],
      resistance: [70000],
      swings: [],
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    const signal = generateSignal(input, std);
    assert.equal(signal.direction, "WAIT");
    assert.ok(signal.score.factors.some((f) => f.id === "data_not_ready"));
  });

  it("optionally vetoes SHORT when bid iceberg/refill is near entry", () => {
    const input = baseLongInput();
    input.lastPrice = 110;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
      support: [90],
      resistance: [120],
      swings: [],
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    input.footprint = {
      ...input.footprint!,
      totalDelta: -200,
      imbalances: [
        { price: 109, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 109.5, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 110, side: "bid", ratio: 4, stacked: true, diagonal: false },
      ],
    };
    input.volumeProfile = {
      ...input.volumeProfile!,
      val: 90,
      vah: 108,
      poc: 100,
    };
    input.dom = {
      symbol: "BTCUSDT",
      timestamp: Date.now(),
      bestBid: 109.9,
      bestAsk: 110.1,
      mid: 110,
      spread: 0.2,
      imbalance: 0,
      bidLiquidity: 10,
      askLiquidity: 10,
      largeBidLevels: [],
      largeAskLevels: [],
      pullStackHint: "none",
      spoofingRisk: "low",
      iceberg: {
        side: "bid",
        price: 110,
        refillCount: 26,
        confidence: 1,
        note: "Heuristic bid refill ×26 near 110",
      },
      evidence: [],
    };
    const warned = generateSignal(input, std);
    assert.equal(warned.direction, "SHORT");
    assert.ok(warned.score.factors.some((f) => f.id === "dom_iceberg_refill"));
    assert.ok(!warned.score.factors.some((f) => f.id === "dom_iceberg_opposing_veto"));

    const vetoed = generateSignal(input, { ...std, icebergVetoEnabled: true });
    assert.equal(vetoed.direction, "WAIT");
    assert.ok(vetoed.score.factors.some((f) => f.id === "dom_iceberg_opposing_veto"));
  });

  it("session CVD alignment does not set deltaOk; A+ needs orderFlowOk", () => {
    const alignedOnly = generateSignal(
      {
        ...baseLongInput(),
        footprint: undefined,
        volumeProfile: {
          ...baseLongInput().volumeProfile!,
          totalVolume: 10,
        },
        structure: {
          ...baseLongInput().structure!,
          trend: "bearish",
          support: [80],
          resistance: [120],
        },
        cvd: {
          ...baseLongInput().cvd!,
          cvd: -900,
          divergence: "none",
        },
      },
      { ...std, requireDataReady: false },
    );
    assert.equal(alignedOnly.deltaOk, false);
    assert.ok(alignedOnly.score.factors.some((f) => f.id === "cvd_negative"));

    const aPlusNoOf = generateSignal(
      {
        ...baseLongInput(),
        footprint: {
          ...baseLongInput().footprint!,
          totalDelta: 0,
          imbalances: [],
        },
        cvd: {
          ...baseLongInput().cvd!,
          cvd: 500,
          divergence: "bullish",
        },
        mtf: {
          primaryInterval: "15m",
          frames: [
            { interval: "4h", trend: "bullish" },
            { interval: "1h", trend: "bullish" },
            { interval: "15m", trend: "bullish" },
          ],
          higherTfBullish: 1,
          higherTfBearish: 0,
          higherTfRange: 0,
          conflictWithPrimary: false,
          updatedAt: 1,
        },
        zones: {
          symbol: "BTCUSDT",
          orderBlocks: [
            {
              id: "ob1",
              direction: "bullish",
              low: 94.5,
              high: 95.5,
              createdAt: 1,
              invalidated: false,
              definition: "Bullish OB",
            },
          ],
          fairValueGaps: [],
          recentSweeps: [],
          evidence: [],
          updatedAt: 1,
        },
      },
      aPlus,
    );
    assert.equal(aPlusNoOf.orderFlowOk, false);
    assert.equal(aPlusNoOf.direction, "WAIT");
    assert.ok(
      (aPlusNoOf.entryQualityNotes ?? []).some((n) => /order-flow trigger|session CVD/i.test(n)),
    );
  });

  it("ignores stale swing highs beyond swingProximityRecentCount for LONG", () => {
    const aPlusReady = {
      ...baseLongInput(),
      lastPrice: 95.2,
      mtf: {
        primaryInterval: "5m",
        frames: [
          { interval: "4h", trend: "bullish" },
          { interval: "1h", trend: "bullish" },
          { interval: "15m", trend: "bullish" },
          { interval: "5m", trend: "bullish" },
        ],
        higherTfBullish: 1,
        higherTfBearish: 0,
        higherTfRange: 0,
        conflictWithPrimary: false,
        updatedAt: 1,
      },
      zones: {
        symbol: "BTCUSDT",
        orderBlocks: [
          {
            id: "ob1",
            direction: "bullish" as const,
            low: 94.5,
            high: 95.5,
            createdAt: 1,
            invalidated: false,
            definition: "Bullish OB",
          },
        ],
        fairValueGaps: [],
        recentSweeps: [],
        evidence: [],
        updatedAt: 1,
      },
      structure: {
        ...baseLongInput().structure!,
        swings: [
          { price: 95.2, timestamp: 1, kind: "high" as const, type: "HH" as const }, // stale — outside recent N
          { price: 80, timestamp: 2, kind: "low" as const, type: "HL" as const },
          { price: 88, timestamp: 3, kind: "high" as const, type: "LH" as const },
          { price: 81, timestamp: 4, kind: "low" as const, type: "HL" as const },
          { price: 86, timestamp: 5, kind: "high" as const, type: "LH" as const },
          { price: 82, timestamp: 6, kind: "low" as const, type: "HL" as const },
          { price: 90, timestamp: 7, kind: "high" as const, type: "HH" as const }, // recent, far from entry
        ],
      },
    };
    const signal = generateSignal(aPlusReady, aPlus);
    assert.equal(signal.direction, "LONG");
    assert.equal(signal.entryGrade, "A+");
    assert.equal(
      signal.score.factors.some((f) => f.id === "entry_at_swing_high"),
      false,
    );
  });

  it("WAITs SHORT when entry sits on a recent swing low", () => {
    const input = baseLongInput();
    input.lastPrice = 68888.05;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
      support: [67000],
      resistance: [71000],
      swings: [
        {
          price: 68888,
          timestamp: 1,
          kind: "low",
          type: "LL",
        },
      ],
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    input.footprint = {
      ...input.footprint!,
      totalDelta: -200,
      imbalances: [
        { price: 68880, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 68885, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 68888, side: "bid", ratio: 4, stacked: true, diagonal: false },
      ],
    };
    input.volumeProfile = {
      ...input.volumeProfile!,
      val: 67000,
      vah: 69000,
      poc: 68000,
      totalVolume: 100,
    };
    const signal = generateSignal(input, std);
    assert.equal(signal.direction, "WAIT");
    assert.ok(signal.score.factors.some((f) => f.id === "entry_at_swing_low"));
  });

  it("uses structure stop and R:R from opposing support for SHORT", () => {
    const input = baseLongInput();
    input.lastPrice = 100;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
      support: [94],
      resistance: [101],
      swings: [{ price: 101, timestamp: 1, kind: "high", type: "LH" }],
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    input.footprint = {
      ...input.footprint!,
      totalDelta: -200,
      imbalances: [
        { price: 99, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 99.5, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 100, side: "bid", ratio: 4, stacked: true, diagonal: false },
      ],
    };
    input.volumeProfile = {
      ...input.volumeProfile!,
      val: 90,
      vah: 99,
      poc: 95,
      totalVolume: 50,
    };
    const signal = generateSignal(input, std);
    assert.equal(signal.direction, "SHORT");
    // Stop beyond resistance 101 * 1.001
    assert.ok(signal.stopLoss != null && signal.stopLoss > 101);
    assert.ok(signal.takeProfit?.[0] === 94);
    assert.ok(signal.riskReward != null && signal.riskReward !== 2);
    const risk = signal.stopLoss! - 100;
    const reward = 100 - 94;
    assert.ok(Math.abs(signal.riskReward! - reward / risk) < 0.02);
  });

  it("WAITs SHORT when room to next support is under minRoomToRunR", () => {
    const input = baseLongInput();
    input.lastPrice = 100;
    input.structure = {
      ...input.structure!,
      trend: "bearish",
      // Stop via resistance 105*1.001 → risk ~5.1; support 0.1 away → R:R << 1.5.
      support: [99.9],
      resistance: [105],
      swings: [],
    };
    input.cvd = {
      ...input.cvd!,
      cvd: -500,
      divergence: "bearish",
    };
    input.footprint = {
      ...input.footprint!,
      totalDelta: -200,
      imbalances: [
        { price: 99, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 99.5, side: "bid", ratio: 4, stacked: true, diagonal: false },
        { price: 100, side: "bid", ratio: 4, stacked: true, diagonal: false },
      ],
    };
    input.volumeProfile = {
      ...input.volumeProfile!,
      val: 90,
      vah: 99,
      poc: 95,
      totalVolume: 50,
    };
    const signal = generateSignal(input, std);
    assert.equal(signal.direction, "WAIT");
    assert.ok(signal.score.factors.some((f) => f.id === "insufficient_room_to_run"));
  });

  it("R4: default config keeps plugins off so auction shadow cannot alter gates", () => {
    assert.equal(DEFAULT_SIGNAL_CONFIG.enableStrategyPlugins, false);
    const signal = generateSignal(baseLongInput());
    assert.equal(
      signal.score.factors.some((f) => f.id.includes("auction_shadow")),
      false,
    );
  });
});
