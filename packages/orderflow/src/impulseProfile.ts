import type {
  BreakRetestState,
  ImpulseProfileSnapshot,
  TradeTick,
  VolumeProfile,
} from "@of/shared";
import { buildVolumeProfile } from "./volumeProfile.js";

/**
 * Breaking-candle / break-window impulse VP (academy Day 22).
 * Exposes LVN entry hint + POC stop hint — scoring only when flag enabled.
 */
export function computeImpulseProfile(args: {
  symbol: string;
  tickSize: number;
  trades?: TradeTick[] | null;
  breakRetest?: BreakRetestState | null;
  /** Lookback ms around break if brokenAt set; else last N trades window. */
  windowMs?: number;
  valueAreaFraction?: number;
}): ImpulseProfileSnapshot {
  const br = args.breakRetest;
  const trades = args.trades ?? [];
  if (
    !br ||
    (br.phase !== "broken" && br.phase !== "retesting" && br.phase !== "accepted") ||
    trades.length < 5
  ) {
    return {
      ready: false,
      poc: null,
      nearestLvn: null,
      entryHint: null,
      stopHint: null,
      note: "Impulse VP needs break/retest broken|retesting|accepted with trades.",
      mutatesScores: false,
    };
  }

  const windowMs = args.windowMs ?? 180_000;
  const anchor = br.brokenAt ?? br.updatedAt;
  const from = Math.max(0, anchor - windowMs);
  const to = anchor + Math.floor(windowMs / 3);
  const slice = trades.filter((t) => t.timestamp >= from && t.timestamp <= to);
  const profile: VolumeProfile | null = buildVolumeProfile(
    args.symbol,
    slice.length ? slice : trades.slice(-80),
    args.tickSize,
    undefined,
    undefined,
    args.valueAreaFraction ?? 0.7,
  );
  if (!profile) {
    return {
      ready: false,
      poc: null,
      nearestLvn: null,
      entryHint: null,
      stopHint: null,
      note: "Impulse VP build failed.",
      mutatesScores: false,
    };
  }

  const ref = br.breakPrice ?? profile.poc;
  let nearestLvn: number | null = null;
  let best = Infinity;
  for (const lvn of profile.lvn ?? []) {
    const d = Math.abs(lvn - ref);
    if (d < best) {
      best = d;
      nearestLvn = lvn;
    }
  }

  const entryHint = nearestLvn;
  const stopHint = profile.poc;

  return {
    ready: true,
    poc: profile.poc,
    nearestLvn,
    entryHint,
    stopHint,
    note: `Impulse VP ready — LVN entry hint ${entryHint ?? "n/a"}, POC stop hint ${stopHint}.`,
    mutatesScores: false,
  };
}
