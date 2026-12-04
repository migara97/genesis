import type {
  AxiaQualityShadowSnapshot,
  Candle,
  CvdFourClass,
  EffortResultSnapshot,
  MarketRegimeTag,
  MarketStructureState,
  PaperSetupClass,
  ProfitixFeatureSnapshot,
} from "@of/shared";
import { axiaQualityRegimeHints } from "../axiaQualityShadow.js";
import { cvdFourClassRegimeTag } from "../cvd.js";
import { effortResultRegimeTag } from "../effortResult.js";
import { detectRegime } from "../altScanner.js";
import { tagMarketRegimes } from "./regime.js";

const AXIA_REGIME_TAGS = new Set<MarketRegimeTag>([
  "break_q_high",
  "break_q_low",
  "delta_eff_high",
  "delta_eff_low",
  "break_hang",
  "hl_exhaustion",
  "hl_absorption",
  "hl_v_reversal",
]);

const PROFITIX_REGIME_TAGS = new Set<MarketRegimeTag>([
  "eff_continuation",
  "eff_pause",
  "eff_trap",
  "eff_hidden_fight",
  "cvd4_absorption_bullish",
  "cvd4_absorption_bearish",
  "cvd4_exhaustion_bullish",
  "cvd4_exhaustion_bearish",
  "vwap_premium",
  "vwap_discount",
  "vwap_near_mid",
  "shape_p",
  "shape_b",
  "shape_d",
  "shape_thin",
  "session_bias_bull",
  "session_bias_bear",
  "session_bias_coil",
  "approach_willing",
  "approach_unwilling",
]);

/** Quote-volume thresholds (USD notional approx) for liquidity strata. */
export const LIQ_HIGH_USD = 50_000_000;
export const LIQ_MID_USD = 5_000_000;

export function deriveSetupClass(confirmations?: string[] | null): PaperSetupClass {
  const ids = confirmations ?? [];
  if (ids.some((c) => c === "break_retest_bullish" || c === "break_retest_bearish")) {
    return "RANGE_BREAK_RETEST";
  }
  return "OTHER";
}

export function tagLiquidityBucket(quoteVolume24h?: number | null): MarketRegimeTag | null {
  if (quoteVolume24h == null || !Number.isFinite(quoteVolume24h) || quoteVolume24h < 0) {
    return null;
  }
  if (quoteVolume24h >= LIQ_HIGH_USD) return "liq_high";
  if (quoteVolume24h >= LIQ_MID_USD) return "liq_mid";
  return "liq_low";
}

export function tagRangeContext(
  candles?: Candle[] | null,
  changePct24h?: number | null,
): MarketRegimeTag | null {
  if (!candles || candles.length < 48) return null;
  const regime = detectRegime(candles, undefined, changePct24h, {
    coilBars: 12,
    impulseBars: 36,
  });
  if (regime === "post_pump_compression") return "post_pump_compression";
  // Clean range: sideways coil without pump/salvage/wedge labels.
  if (regime === "none") {
    const compression = coilTight(candles);
    if (compression > 0.4) return "clean_range";
  }
  return null;
}

/**
 * Full paper-open regime tag set: structure/vol + liquidity + range context
 * + optional Axia-quality observational strata.
 */
export function tagPaperRegimes(args: {
  structure?: Pick<MarketStructureState, "trend"> | null;
  candles?: Candle[];
  quoteVolume24h?: number | null;
  changePct24h?: number | null;
  lookback?: number;
  axiaQuality?: AxiaQualityShadowSnapshot | null;
  profitix?: ProfitixFeatureSnapshot | null;
  effortResult?: EffortResultSnapshot | null;
  cvdFourClass?: CvdFourClass | null;
}): MarketRegimeTag[] {
  const tags = tagMarketRegimes({
    structure: args.structure,
    candles: args.candles,
    lookback: args.lookback,
  });
  const liq = tagLiquidityBucket(args.quoteVolume24h);
  if (liq) tags.push(liq);
  const range = tagRangeContext(args.candles, args.changePct24h);
  if (range) tags.push(range);
  if (args.axiaQuality) {
    for (const hint of axiaQualityRegimeHints(args.axiaQuality)) {
      if (AXIA_REGIME_TAGS.has(hint as MarketRegimeTag)) {
        tags.push(hint as MarketRegimeTag);
      }
    }
  }
  const px = args.profitix;
  const effort = args.effortResult ?? px?.effortResult;
  if (effort) {
    const t = effortResultRegimeTag(effort);
    if (t && PROFITIX_REGIME_TAGS.has(t)) tags.push(t);
  }
  const four = args.cvdFourClass;
  if (four) {
    const t = cvdFourClassRegimeTag(four);
    if (t && PROFITIX_REGIME_TAGS.has(t)) tags.push(t);
  }
  if (px?.vwap?.priceVsSession === "premium") tags.push("vwap_premium");
  if (px?.vwap?.priceVsSession === "discount") tags.push("vwap_discount");
  if (px?.vwap?.priceVsSession === "near_mid") tags.push("vwap_near_mid");
  if (px?.profileShape?.shape === "P") tags.push("shape_p");
  if (px?.profileShape?.shape === "b") tags.push("shape_b");
  if (px?.profileShape?.shape === "D") tags.push("shape_d");
  if (px?.profileShape?.shape === "thin") tags.push("shape_thin");
  if (
    px?.sessionBias?.bias === "bullish_continuation" ||
    px?.sessionBias?.bias === "pullback_buy"
  ) {
    tags.push("session_bias_bull");
  }
  if (
    px?.sessionBias?.bias === "bearish_continuation" ||
    px?.sessionBias?.bias === "rally_sell"
  ) {
    tags.push("session_bias_bear");
  }
  if (px?.sessionBias?.bias === "coil_breakout") tags.push("session_bias_coil");
  if (px?.approach?.quality === "willing") tags.push("approach_willing");
  if (px?.approach?.quality === "unwilling") tags.push("approach_unwilling");
  return [...new Set(tags)].filter((t) => t !== undefined) as MarketRegimeTag[];
}

export function rangeContextFromTags(
  tags: MarketRegimeTag[],
): "post_pump_compression" | "clean_range" | "none" {
  if (tags.includes("post_pump_compression")) return "post_pump_compression";
  if (tags.includes("clean_range")) return "clean_range";
  return "none";
}

function coilTight(candles: Candle[]): number {
  const coilBars = 12;
  const impulseBars = 36;
  const coil = rangeOf(candles.slice(-coilBars));
  const impulseWindow = candles.slice(
    Math.max(0, candles.length - coilBars - impulseBars),
    Math.max(0, candles.length - coilBars),
  );
  const impulse = rangeOf(impulseWindow.length ? impulseWindow : candles.slice(-impulseBars));
  if (!(impulse > 0)) return 0;
  return Math.max(0, Math.min(1, 1 - coil / impulse));
}

function rangeOf(candles: Candle[]): number {
  if (!candles.length) return 0;
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of candles) {
    hi = Math.max(hi, c.high);
    lo = Math.min(lo, c.low);
  }
  return hi - lo;
}
