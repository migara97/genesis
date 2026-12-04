import type {
  ApproachQuality,
  ApproachQualitySnapshot,
  Candle,
  VolumeProfile,
  VwapSnapshot,
} from "@of/shared";

export interface ApproachQualityConfig {
  /** Body/range below this with upper/lower wick share → unwilling. */
  smallBodyRatio: number;
  /** Avg body growth vs prior → willing. */
  willingBodyGrowth: number;
  proximityPct: number;
}

export const DEFAULT_APPROACH_QUALITY_CONFIG: ApproachQualityConfig = {
  smallBodyRatio: 0.45,
  willingBodyGrowth: 1.15,
  proximityPct: 0.002,
};

/**
 * Willing (strong momentum into level) vs unwilling (exhaustion approach).
 */
export function computeApproachQuality(args: {
  lastPrice: number;
  candles?: Candle[] | null;
  volumeProfile?: VolumeProfile | null;
  vwap?: VwapSnapshot | null;
  config?: ApproachQualityConfig;
}): ApproachQualitySnapshot {
  const config = args.config ?? DEFAULT_APPROACH_QUALITY_CONFIG;
  const candles = args.candles ?? [];
  if (candles.length < 4 || !(args.lastPrice > 0)) {
    return {
      quality: "unknown",
      target: "none",
      note: "Not enough candles for approach quality.",
      mutatesScores: false,
    };
  }

  const vp = args.volumeProfile;
  const vwap = args.vwap;
  type Target = ApproachQualitySnapshot["target"];
  const candidates: { target: Target; level: number }[] = [];
  if (vp?.vah) candidates.push({ target: "vah", level: vp.vah });
  if (vp?.val) candidates.push({ target: "val", level: vp.val });
  if (vwap?.upperBand) candidates.push({ target: "vwap_upper", level: vwap.upperBand });
  if (vwap?.lowerBand) candidates.push({ target: "vwap_lower", level: vwap.lowerBand });

  let best: { target: Target; level: number; dist: number } | null = null;
  for (const c of candidates) {
    const dist = Math.abs(args.lastPrice - c.level) / args.lastPrice;
    if (dist <= config.proximityPct && (!best || dist < best.dist)) {
      best = { ...c, dist };
    }
  }
  if (!best) {
    return {
      quality: "neutral",
      target: "none",
      note: "Price not near VAH/VAL/VWAP band.",
      mutatesScores: false,
    };
  }

  const recent = candles.slice(-5);
  const bodies = recent.map((c) => Math.abs(c.close - c.open));
  const ranges = recent.map((c) => Math.max(1e-12, c.high - c.low));
  const last = recent[recent.length - 1]!;
  const lastBody = Math.abs(last.close - last.open);
  const lastRange = Math.max(1e-12, last.high - last.low);
  const bodyRatio = lastBody / lastRange;
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const wickShare = (upperWick + lowerWick) / lastRange;
  const avgPriorBody =
    bodies.slice(0, -1).reduce((s, b) => s + b, 0) / Math.max(1, bodies.length - 1);
  const growing = avgPriorBody > 0 && lastBody / avgPriorBody >= config.willingBodyGrowth;
  const shrinking =
    avgPriorBody > 0 && lastBody / avgPriorBody <= 1 / config.willingBodyGrowth;

  let quality: ApproachQuality = "neutral";
  let note = "Approach quality mixed.";
  if (growing && bodyRatio >= 0.55) {
    quality = "willing";
    note = `Willing approach into ${best.target} — large bodies / momentum (breakout risk if fading).`;
  } else if (
    (shrinking || bodyRatio <= config.smallBodyRatio) &&
    wickShare >= 0.35
  ) {
    quality = "unwilling";
    note = `Unwilling/exhausted approach into ${best.target} — small body + wicks (reversal risk).`;
  } else {
    quality = "neutral";
    note = `Neutral approach into ${best.target}.`;
  }

  void ranges;
  return {
    quality,
    target: best.target,
    note,
    mutatesScores: false,
  };
}
