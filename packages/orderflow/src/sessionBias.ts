import type { SessionBiasKind, SessionBiasSnapshot, VolumeProfile } from "@of/shared";
import { utcDayStart } from "./vwap.js";

export type Tercile = "high" | "mid" | "low" | "unknown";

export function tercileInRange(value: number, low: number, high: number): Tercile {
  if (!(high > low) || !Number.isFinite(value)) return "unknown";
  const t = (value - low) / (high - low);
  if (t >= 2 / 3) return "high";
  if (t <= 1 / 3) return "low";
  return "mid";
}

/**
 * Prior-session Open / POC / Close → next-session bias (TPO playbook matrix).
 * Session cut: UTC 00:00.
 */
export function computeSessionBias(args: {
  priorOpen: number | null | undefined;
  priorHigh: number | null | undefined;
  priorLow: number | null | undefined;
  priorClose: number | null | undefined;
  priorPoc: number | null | undefined;
  /** Optional prior-day VP if OHLC POC unavailable. */
  priorProfile?: VolumeProfile | null;
}): SessionBiasSnapshot {
  const open = args.priorOpen;
  const high = args.priorHigh;
  const low = args.priorLow;
  const close = args.priorClose;
  const poc = args.priorPoc ?? args.priorProfile?.poc ?? null;

  if (
    open == null ||
    high == null ||
    low == null ||
    close == null ||
    poc == null ||
    !(high > low)
  ) {
    return {
      bias: "none",
      openTercile: "unknown",
      pocTercile: "unknown",
      closeTercile: "unknown",
      note: "Prior session OHLC/POC incomplete for bias matrix.",
      mutatesScores: false,
    };
  }

  const openTercile = tercileInRange(open, low, high);
  const pocTercile = tercileInRange(poc, low, high);
  const closeTercile = tercileInRange(close, low, high);

  let bias: SessionBiasKind = "none";
  let note = "No matching Open/POC/Close matrix cell.";

  if (closeTercile === "high" && pocTercile === "high") {
    bias = "bullish_continuation";
    note = "Close high + POC high — bullish continuation bias for next session.";
  } else if (closeTercile === "low" && pocTercile === "low") {
    bias = "bearish_continuation";
    note = "Close low + POC low — bearish continuation bias for next session.";
  } else if (closeTercile === "high" && pocTercile === "low") {
    bias = "pullback_buy";
    note = "Close high + POC low — disconnected value; pullback & buy bias.";
  } else if (closeTercile === "low" && pocTercile === "high") {
    bias = "rally_sell";
    note = "Close low + POC high — rally to POC then sell bias.";
  } else if (closeTercile === "mid" && pocTercile === "mid") {
    bias = "coil_breakout";
    note = "Close mid + POC mid — coil & breakout; trade the range break.";
  }

  void openTercile;
  return {
    bias,
    openTercile,
    pocTercile,
    closeTercile,
    note,
    mutatesScores: false,
  };
}

/** Build prior UTC day OHLC from 1m/5m candles. */
export function priorUtcSessionOhlc(
  candles: { openTime: number; open: number; high: number; low: number; close: number; closeTime: number }[],
  now = Date.now(),
): {
  open: number;
  high: number;
  low: number;
  close: number;
  from: number;
  to: number;
} | null {
  const today = utcDayStart(now);
  const priorStart = today - 86_400_000;
  const priorEnd = today - 1;
  const dayBars = candles.filter((c) => c.openTime >= priorStart && c.openTime <= priorEnd);
  if (!dayBars.length) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const c of dayBars) {
    high = Math.max(high, c.high);
    low = Math.min(low, c.low);
  }
  return {
    open: dayBars[0]!.open,
    high,
    low,
    close: dayBars[dayBars.length - 1]!.close,
    from: priorStart,
    to: priorEnd,
  };
}
