import type { Candle, TradeTick, VwapSnapshot } from "@of/shared";

export interface VwapConfig {
  /** Band width as fraction of VWAP (default ~1σ proxy). */
  bandPct: number;
  /** Near-mid band as fraction of price. */
  nearMidPct: number;
}

export const DEFAULT_VWAP_CONFIG: VwapConfig = {
  bandPct: 0.005,
  nearMidPct: 0.0015,
};

/** Runs several times a second over the whole session, so it must not copy the trades. */
export function computeVwapFromTrades(trades: TradeTick[], since = -Infinity): number | null {
  let pq = 0;
  let vol = 0;
  for (const t of trades) {
    if (!(t.timestamp >= since)) continue;
    pq += t.price * t.quantity;
    vol += t.quantity;
  }
  if (!(vol > 0)) return null;
  return pq / vol;
}

export function computeVwapFromCandles(candles: Candle[]): number | null {
  let pq = 0;
  let vol = 0;
  for (const c of candles) {
    const typical = (c.high + c.low + c.close) / 3;
    pq += typical * c.volume;
    vol += c.volume;
  }
  if (!(vol > 0)) return null;
  return pq / vol;
}

/** UTC day start ms for a timestamp. */
export function utcDayStart(ts: number): number {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Session VWAP from trades (preferred) + daily VWAP from candles.
 * Observational unless vwapConfluenceEnabled scores.
 */
export function computeVwapSnapshot(args: {
  lastPrice: number;
  sessionTrades?: TradeTick[] | null;
  dailyCandles?: Candle[] | null;
  now?: number;
  config?: VwapConfig;
}): VwapSnapshot {
  const config = args.config ?? DEFAULT_VWAP_CONFIG;
  const now = args.now ?? Date.now();
  const dayStart = utcDayStart(now);

  const sessionVwap = computeVwapFromTrades(args.sessionTrades ?? [], dayStart);

  const dailyCandles = (args.dailyCandles ?? []).filter((c) => c.closeTime >= dayStart || c.openTime >= dayStart);
  const dailyVwap =
    computeVwapFromCandles(dailyCandles.length ? dailyCandles : args.dailyCandles?.slice(-48) ?? []) ??
    sessionVwap;

  const mid = sessionVwap ?? dailyVwap;
  let priceVsSession: VwapSnapshot["priceVsSession"] = "unknown";
  let upperBand: number | null = null;
  let lowerBand: number | null = null;
  let note = "VWAP not ready.";

  if (mid != null && mid > 0 && args.lastPrice > 0) {
    upperBand = mid * (1 + config.bandPct);
    lowerBand = mid * (1 - config.bandPct);
    const dist = (args.lastPrice - mid) / mid;
    if (Math.abs(dist) <= config.nearMidPct) {
      priceVsSession = "near_mid";
      note = "Price near session/daily VWAP (fair-price magnet).";
    } else if (dist > 0) {
      priceVsSession = "premium";
      note = "Price above VWAP (premium vs session fair price).";
    } else {
      priceVsSession = "discount";
      note = "Price below VWAP (discount vs session fair price).";
    }
  }

  return {
    sessionVwap,
    dailyVwap,
    upperBand,
    lowerBand,
    priceVsSession,
    note,
    mutatesScores: false,
  };
}
