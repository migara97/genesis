import type { CvdFourClass, CvdPoint, CvdState, TradeTick } from "@of/shared";

export function createCvdState(symbol: string, sessionStart: number): CvdState {
  return {
    symbol,
    sessionStart,
    cvd: 0,
    points: [],
    divergence: "none",
    fourClass: "none",
    exhaustion: false,
    evidence: [
      {
        kind: "exchange_reported",
        note: "Delta uses exchange aggressor flags when available; otherwise tick-rule inference is labeled.",
      },
    ],
  };
}

export function applyTradeToCvd(state: CvdState, trade: TradeTick, maxPoints = 2000): CvdState {
  const delta = trade.buyerAggressor ? trade.quantity : -trade.quantity;
  const cvd = state.cvd + delta;
  const point: CvdPoint = {
    timestamp: trade.timestamp,
    price: trade.price,
    delta,
    cvd,
  };
  const points = [...state.points, point];
  if (points.length > maxPoints) points.splice(0, points.length - maxPoints);
  const divergence = detectDivergence(points);
  const exhaustion = detectDeltaExhaustion(points);
  const fourClass = detectCvdFourClass(points);
  return { ...state, cvd, points, divergence, fourClass, exhaustion };
}

function detectDivergence(points: CvdPoint[]): "bullish" | "bearish" | "none" {
  if (points.length < 40) return "none";
  const window = points.slice(-40);
  const first = window[0]!;
  const last = window[window.length - 1]!;
  const priceUp = last.price > first.price * 1.0005;
  const priceDown = last.price < first.price * 0.9995;
  const cvdUp = last.cvd > first.cvd;
  const cvdDown = last.cvd < first.cvd;
  if (priceUp && cvdDown) return "bearish";
  if (priceDown && cvdUp) return "bullish";
  return "none";
}

function detectDeltaExhaustion(points: CvdPoint[]): boolean {
  if (points.length < 20) return false;
  const recent = points.slice(-20);
  const early = recent.slice(0, 10).reduce((s, p) => s + Math.abs(p.delta), 0);
  const late = recent.slice(10).reduce((s, p) => s + Math.abs(p.delta), 0);
  const net = recent.reduce((s, p) => s + p.delta, 0);
  return early > 0 && late / early < 0.45 && Math.abs(net) / Math.max(early + late, 1e-12) < 0.1;
}

/**
 * Profitix Day 20 swing matrix:
 * absorption: price holds while CVD makes extreme
 * exhaustion: price makes extreme while CVD does not confirm
 */
export function detectCvdFourClass(points: CvdPoint[]): CvdFourClass {
  if (points.length < 60) return "none";
  const window = points.slice(-80);
  const swings = findSwingIndices(window, 5);
  if (swings.highs.length < 2 && swings.lows.length < 2) {
    // Fall back to flat-price vs CVD slope heuristics
    const first = window[0]!;
    const last = window[window.length - 1]!;
    const priceFlat = Math.abs(last.price - first.price) / Math.max(first.price, 1e-12) < 0.0008;
    const cvdUp = last.cvd > first.cvd;
    const cvdDown = last.cvd < first.cvd;
    const priceUp = last.price > first.price * 1.0005;
    const priceDown = last.price < first.price * 0.9995;
    if (priceFlat && cvdDown) return "absorption_bullish";
    if (priceFlat && cvdUp) return "absorption_bearish";
    if (priceDown && !cvdDown) return "exhaustion_bullish";
    if (priceUp && !cvdUp) return "exhaustion_bearish";
    return "none";
  }

  if (swings.lows.length >= 2) {
    const a = swings.lows[swings.lows.length - 2]!;
    const b = swings.lows[swings.lows.length - 1]!;
    const priceLower = window[b]!.price < window[a]!.price * 0.9997;
    const priceHigherOrEqual = window[b]!.price >= window[a]!.price * 0.9997;
    const cvdLower = window[b]!.cvd < window[a]!.cvd;
    const cvdHigher = window[b]!.cvd > window[a]!.cvd;
    if (priceHigherOrEqual && cvdLower) return "absorption_bullish";
    if (priceLower && cvdHigher) return "exhaustion_bullish";
  }

  if (swings.highs.length >= 2) {
    const a = swings.highs[swings.highs.length - 2]!;
    const b = swings.highs[swings.highs.length - 1]!;
    const priceHigher = window[b]!.price > window[a]!.price * 1.0003;
    const priceLowerOrEqual = window[b]!.price <= window[a]!.price * 1.0003;
    const cvdHigher = window[b]!.cvd > window[a]!.cvd;
    const cvdLower = window[b]!.cvd < window[a]!.cvd;
    if (priceLowerOrEqual && cvdHigher) return "absorption_bearish";
    if (priceHigher && cvdLower) return "exhaustion_bearish";
  }

  return "none";
}

function findSwingIndices(
  points: CvdPoint[],
  pivot: number,
): { highs: number[]; lows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = pivot; i < points.length - pivot; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= pivot; j++) {
      if (points[i]!.price < points[i - j]!.price || points[i]!.price < points[i + j]!.price) {
        isHigh = false;
      }
      if (points[i]!.price > points[i - j]!.price || points[i]!.price > points[i + j]!.price) {
        isLow = false;
      }
    }
    if (isHigh) highs.push(i);
    if (isLow) lows.push(i);
  }
  return { highs, lows };
}

export function sessionCvdTrend(state: CvdState): "up" | "down" | "flat" {
  if (state.points.length < 2) return "flat";
  const first = state.points[0]!.cvd;
  const last = state.points[state.points.length - 1]!.cvd;
  const diff = last - first;
  const scale = Math.max(Math.abs(first), Math.abs(last), 1);
  if (diff / scale > 0.02) return "up";
  if (diff / scale < -0.02) return "down";
  return "flat";
}

export function cvdFourClassRegimeTag(
  cls: CvdFourClass,
):
  | "cvd4_absorption_bullish"
  | "cvd4_absorption_bearish"
  | "cvd4_exhaustion_bullish"
  | "cvd4_exhaustion_bearish"
  | null {
  if (cls === "none") return null;
  return `cvd4_${cls}` as
    | "cvd4_absorption_bullish"
    | "cvd4_absorption_bearish"
    | "cvd4_exhaustion_bullish"
    | "cvd4_exhaustion_bearish";
}
