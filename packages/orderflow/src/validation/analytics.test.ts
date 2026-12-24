import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeCalibration,
  computePerformance,
  evaluateAccuracyGates,
  evaluateAxiaVetoReadiness,
  groupByAxiaQuality,
  groupByKey,
  isStaleHold,
  wilsonInterval,
} from "./analytics.js";
import { computeCostedPnl } from "./costModel.js";
import { resolvePathExit } from "./pathExit.js";
import { PHASE8_GATES } from "./versions.js";
import type { ClosedTradeSample } from "./analytics.js";

function sample(partial: Partial<ClosedTradeSample> & { setupId: string }): ClosedTradeSample {
  return {
    symbol: "BTCUSDT",
    side: "LONG",
    outcome: "HIT_TP",
    isResolvedWinLoss: true,
    won: true,
    netPnl: 1,
    grossPnl: 1.1,
    fees: 0.1,
    funding: 0,
    rMultiple: 1,
    confidence: 0.6,
    holdMs: 1000,
    mfe: 1,
    mae: -0.2,
    regimeTags: [],
    setupClass: "OTHER",
    primaryTimeframe: "5m",
    ...partial,
  };
}

describe("validation analytics", () => {
  it("wilson interval is undefined for n=0 and narrows with n", () => {
    assert.equal(wilsonInterval(0, 0), null);
    const small = wilsonInterval(1, 1)!;
    const large = wilsonInterval(50, 100)!;
    assert.ok(small.high - small.low > large.high - large.low);
  });

  it("does not treat unresolved as wins or losses", () => {
    const samples: ClosedTradeSample[] = [
      {
        setupId: "a",
        symbol: "BTCUSDT",
        side: "LONG",
        outcome: "HIT_TP",
        isResolvedWinLoss: true,
        won: true,
        netPnl: 1,
        grossPnl: 1.1,
        fees: 0.1,
        funding: 0,
        rMultiple: 1.5,
        confidence: 0.6,
        holdMs: 1000,
        mfe: 1.2,
        mae: -0.2,
        regimeTags: ["bullish_trend"],
      },
      {
        setupId: "b",
        symbol: "BTCUSDT",
        side: "LONG",
        outcome: "TIMEOUT",
        isResolvedWinLoss: false,
        won: null,
        netPnl: -0.5,
        grossPnl: -0.4,
        fees: 0.1,
        funding: 0,
        rMultiple: -0.5,
        confidence: 0.55,
        holdMs: 2000,
        mfe: 0.1,
        mae: -0.6,
        regimeTags: ["sideways"],
      },
    ];
    const report = computePerformance(samples, 3);
    assert.equal(report.closedTrades, 1);
    assert.equal(report.winningTrades, 1);
    assert.equal(report.winRate, 1);
    assert.equal(report.openOrUnresolved, 3);
    assert.ok(report.sampleNote.includes("resolved TP/SL"));
  });

  it("allOutcomes includes invalidated and timed-out trades without changing win rate", () => {
    const report = computePerformance([
      sample({ setupId: "tp", rMultiple: 2, netPnl: 2 }),
      sample({ setupId: "inv", outcome: "INVALIDATED", isResolvedWinLoss: false, won: null, rMultiple: -1, netPnl: -1 }),
      sample({ setupId: "to", outcome: "TIMEOUT", isResolvedWinLoss: false, won: null, rMultiple: -4, netPnl: -4 }),
    ]);
    assert.equal(report.closedTrades, 1);
    assert.equal(report.winRate, 1);
    assert.deepEqual(report.allOutcomes, { count: 3, netWinners: 1, averageR: -1 });
    assert.equal(computePerformance([]).allOutcomes.averageR, null);
  });

  it("isStaleHold flags only holds past twice the max age", () => {
    const max = 30 * 60_000;
    assert.equal(isStaleHold(null), false);
    assert.equal(isStaleHold(max * 2), false);
    assert.equal(isStaleHold(max * 2 + 1), true);
  });

  it("calibration refuses sufficiency on tiny samples", () => {
    const cal = computeCalibration([]);
    assert.equal(cal.sufficient, false);
    assert.ok(/Insufficient/i.test(cal.sampleNote));
  });

  it("Phase 8 gates stay closed below overall and stratum floors", () => {
    const thin = Array.from({ length: 10 }, (_, i) =>
      sample({
        setupId: `t${i}`,
        regimeTags: ["bullish_trend"],
        setupClass: "OTHER",
        won: i % 2 === 0,
        outcome: i % 2 === 0 ? "HIT_TP" : "HIT_SL",
      }),
    );
    const performance = computePerformance(thin, 0);
    const calibration = computeCalibration(thin);
    const byRegime = groupByKey(thin, (s) => s.regimeTags);
    const bySetupClass = groupByKey(thin, (s) => s.setupClass);
    const gates = evaluateAccuracyGates({
      performance,
      calibration,
      byRegime,
      bySetupClass,
      activeConfigVersion: "abc",
      locked: true,
    });
    assert.equal(gates.overallClaimable, false);
    assert.equal(gates.calibrationSufficient, false);
    assert.equal(gates.byRegimeClaimable.bullish_trend, false);
    assert.equal(gates.resolvedCount, 10);
    assert.equal(gates.overallMinResolved, PHASE8_GATES.overallMinResolved);
    assert.ok(gates.notes.some((n) => /undefined/i.test(n)));
  });

  it("Phase 8 overall gate opens at floor without inventing calibration", () => {
    const fat = Array.from({ length: PHASE8_GATES.overallMinResolved }, (_, i) =>
      sample({
        setupId: `f${i}`,
        regimeTags: ["sideways"],
        setupClass: "RANGE_BREAK_RETEST",
        confidence: 0.55,
        won: true,
        outcome: "HIT_TP",
      }),
    );
    const performance = computePerformance(fat, 0);
    const calibration = computeCalibration(fat);
    const gates = evaluateAccuracyGates({
      performance,
      calibration,
      byRegime: groupByKey(fat, (s) => s.regimeTags),
      bySetupClass: groupByKey(fat, (s) => s.setupClass),
      activeConfigVersion: "abc",
      locked: true,
    });
    assert.equal(gates.overallClaimable, true);
    assert.equal(gates.byRegimeClaimable.sideways, true);
    assert.equal(gates.bySetupClassClaimable.RANGE_BREAK_RETEST, true);
    assert.equal(gates.calibrationSufficient, calibration.sufficient);
  });

  it("groupByKey stratifies break/retest and TF", () => {
    const samples = [
      sample({
        setupId: "br",
        setupClass: "RANGE_BREAK_RETEST",
        primaryTimeframe: "5m",
        netPnl: 2,
        fees: 0.2,
      }),
      sample({
        setupId: "ot",
        setupClass: "OTHER",
        primaryTimeframe: "15m",
        netPnl: -1,
        won: false,
        outcome: "HIT_SL",
      }),
    ];
    const byClass = groupByKey(samples, (s) => s.setupClass);
    assert.equal(byClass.RANGE_BREAK_RETEST?.closedTrades, 1);
    assert.equal(byClass.RANGE_BREAK_RETEST?.expectancy, 2);
    assert.equal(byClass.OTHER?.closedTrades, 1);
    const byTf = groupByKey(samples, (s) => s.primaryTimeframe);
    assert.equal(byTf["5m"]?.closedTrades, 1);
    assert.equal(byTf["15m"]?.closedTrades, 1);
  });

  it("groupByAxiaQuality + evaluateAxiaVetoReadiness stay measure-first (veto OFF)", () => {
    const samples = [
      sample({
        setupId: "hang1",
        regimeTags: ["break_hang", "break_q_low"],
        netPnl: -2,
        won: false,
        outcome: "HIT_SL",
      }),
      sample({
        setupId: "high1",
        regimeTags: ["break_q_high"],
        netPnl: 3,
        won: true,
        outcome: "HIT_TP",
      }),
    ];
    const byAxia = groupByAxiaQuality(samples);
    assert.equal(byAxia.break_hang?.closedTrades, 1);
    assert.equal(byAxia.break_q_low?.closedTrades, 1);
    assert.equal(byAxia.break_q_high?.closedTrades, 1);

    const overall = computePerformance(samples, 0);
    const early = evaluateAxiaVetoReadiness({
      overall,
      byAxiaQuality: byAxia,
      overallClaimable: false,
    });
    assert.equal(early.vetoEnabledInEngine, false);
    assert.equal(early.status, "deferred_measure_first");

    const fat = Array.from({ length: PHASE8_GATES.stratumMinResolved }, (_, i) =>
      sample({
        setupId: `w${i}`,
        regimeTags: ["break_q_low", "break_hang"],
        netPnl: -1,
        won: false,
        outcome: "HIT_SL",
      }),
    );
    const fatOverall = Array.from({ length: PHASE8_GATES.overallMinResolved }, (_, i) =>
      sample({
        setupId: `o${i}`,
        regimeTags: i < 30 ? ["break_q_low"] : ["break_q_high"],
        netPnl: i < 30 ? -1 : 2,
        won: i >= 30,
        outcome: i < 30 ? "HIT_SL" : "HIT_TP",
      }),
    );
    const byFat = groupByAxiaQuality(fatOverall);
    const ready = evaluateAxiaVetoReadiness({
      overall: computePerformance(fatOverall, 0),
      byAxiaQuality: byFat,
      overallClaimable: true,
    });
    assert.equal(ready.vetoEnabledInEngine, false);
    assert.ok(
      ready.status === "candidate_for_review" || ready.status === "not_enough_data",
    );
    assert.ok(ready.notes.some((n) => /veto remains OFF|observational/i.test(n)));
    assert.equal(fat.length, PHASE8_GATES.stratumMinResolved);
  });
});

describe("cost + path exit", () => {
  it("applies fees and adverse slippage", () => {
    const c = computeCostedPnl({
      side: "LONG",
      entry: 100,
      exit: 101,
      stopLoss: 99,
      openedAt: 0,
      closedAt: 3_600_000,
      config: { feeBps: 10, slippageBps: 10, fundingRatePer8h: 0 },
    });
    assert.ok(c.entryFill > 100);
    assert.ok(c.exitFill < 101);
    assert.ok(c.feesPerUnit > 0);
    assert.ok(c.netPnlPerUnit < c.grossPnlPerUnit);
  });

  it("uses sl_first on same-bar ambiguity", () => {
    const r = resolvePathExit({
      side: "LONG",
      entry: 100,
      stopLoss: 99,
      takeProfit1: 101,
      bar: { open: 100, high: 102, low: 98, close: 100.5, openTime: 1, closeTime: 2 },
      policy: "sl_first",
    });
    assert.equal(r.hit, "HIT_SL");
    assert.equal(r.ambiguousSameBar, true);
  });
});
