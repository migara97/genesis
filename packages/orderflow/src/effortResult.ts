import type { Candle, EffortResultClass, EffortResultSnapshot, FootprintBar } from "@of/shared";

export interface EffortResultConfig {
  /** Relative volume above this counts as "high". */
  highRelVol: number;
  /** Relative volume below this counts as "low". */
  lowRelVol: number;
  /** Range/ATR proxy: body+wicks / recent avg range above → "big candle". */
  bigRangeRatio: number;
  /** Below → "small candle". */
  smallRangeRatio: number;
}

export const DEFAULT_EFFORT_RESULT_CONFIG: EffortResultConfig = {
  highRelVol: 1.4,
  lowRelVol: 0.7,
  bigRangeRatio: 1.25,
  smallRangeRatio: 0.65,
};

/**
 * Academy Day 11 effort×result matrix.
 * Always observational unless generateSignal gate flag is enabled.
 */
export function computeEffortResult(args: {
  footprint?: FootprintBar | null;
  recentFootprints?: FootprintBar[] | null;
  candles?: Candle[] | null;
  config?: EffortResultConfig;
}): EffortResultSnapshot {
  const config = args.config ?? DEFAULT_EFFORT_RESULT_CONFIG;
  const fp = args.footprint;
  if (!fp || !(fp.totalVolume > 0)) {
    return {
      class: "unknown",
      relativeVolume: 0,
      rangePct: 0,
      note: "No closed footprint for effort×result.",
      mutatesScores: false,
    };
  }

  const hist = (args.recentFootprints ?? []).filter((b) => b.totalVolume > 0).slice(-12);
  const baselineVol =
    hist.length > 0
      ? hist.reduce((s, b) => s + b.totalVolume, 0) / hist.length
      : fp.totalVolume;
  const relativeVolume = baselineVol > 0 ? fp.totalVolume / baselineVol : 1;

  const range = Math.max(0, fp.high - fp.low);
  const mid = (fp.high + fp.low) / 2 || fp.close || 1;
  const rangePct = range / mid;

  const candles = args.candles ?? [];
  const recentRanges = candles.slice(-20).map((c) => Math.max(0, c.high - c.low));
  const avgRange =
    recentRanges.length > 0
      ? recentRanges.reduce((s, r) => s + r, 0) / recentRanges.length
      : range;
  const rangeRatio = avgRange > 0 ? range / avgRange : 1;

  const highVol = relativeVolume >= config.highRelVol;
  const lowVol = relativeVolume <= config.lowRelVol;
  const bigCandle = rangeRatio >= config.bigRangeRatio;
  const smallCandle = rangeRatio <= config.smallRangeRatio;

  let cls: EffortResultClass = "unknown";
  let note = "Effort×result unclassified.";
  if (bigCandle && highVol) {
    cls = "continuation";
    note = "Big candle + high relative volume — trend validation / continuation.";
  } else if (smallCandle && lowVol) {
    cls = "pause";
    note = "Small candle + low relative volume — normal pause.";
  } else if (bigCandle && lowVol) {
    cls = "trap";
    note = "Big candle + low relative volume — Trap/Drift (fragile move).";
  } else if (smallCandle && highVol) {
    cls = "hidden_fight";
    note = "Small candle + high relative volume — Hidden Fight (absorption risk).";
  } else {
    cls = "unknown";
    note = `Mixed effort×result (relVol=${relativeVolume.toFixed(2)}, rangeRatio=${rangeRatio.toFixed(2)}).`;
  }

  return {
    class: cls,
    relativeVolume,
    rangePct,
    note,
    mutatesScores: false,
  };
}

export function effortResultRegimeTag(
  snap: EffortResultSnapshot,
):
  | "eff_continuation"
  | "eff_pause"
  | "eff_trap"
  | "eff_hidden_fight"
  | null {
  switch (snap.class) {
    case "continuation":
      return "eff_continuation";
    case "pause":
      return "eff_pause";
    case "trap":
      return "eff_trap";
    case "hidden_fight":
      return "eff_hidden_fight";
    default:
      return null;
  }
}
