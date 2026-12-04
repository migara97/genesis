import type { ProfileShapeKind, ProfileShapeSnapshot, VolumeProfile } from "@of/shared";

/**
 * Classify session VP as P / b / D / thin (academy Day 13/19).
 * Heuristic from volume mass in upper vs lower thirds of the profile range.
 */
export function computeProfileShape(vp?: VolumeProfile | null): ProfileShapeSnapshot {
  if (!vp || !vp.levels.length || !(vp.totalVolume > 0) || !(vp.vah > 0) || !(vp.val > 0)) {
    return {
      shape: "unknown",
      note: "Volume profile not ready for shape classification.",
      mutatesScores: false,
    };
  }

  const lo = Math.min(...vp.levels.map((l) => l.price));
  const hi = Math.max(...vp.levels.map((l) => l.price));
  const span = hi - lo;
  if (!(span > 0)) {
    return { shape: "unknown", note: "Zero profile span.", mutatesScores: false };
  }

  const third = span / 3;
  let lower = 0;
  let mid = 0;
  let upper = 0;
  for (const l of vp.levels) {
    const rel = l.price - lo;
    if (rel < third) lower += l.volume;
    else if (rel < 2 * third) mid += l.volume;
    else upper += l.volume;
  }
  const tot = lower + mid + upper;
  const lu = upper / tot;
  const ll = lower / tot;
  const lm = mid / tot;
  const vaWidth = (vp.vah - vp.val) / span;

  let shape: ProfileShapeKind = "unknown";
  let note = "";
  if (vaWidth >= 0.75 && Math.max(lu, ll, lm) < 0.45) {
    shape = "thin";
    note = "Thin/trending profile — wide value, scattered nodes; trade with trend.";
  } else if (lu >= 0.45 && ll <= 0.28) {
    shape = "P";
    note = "P-shape — volume accepted at highs (bullish consolidator bias).";
  } else if (ll >= 0.45 && lu <= 0.28) {
    shape = "b";
    note = "b-shape — volume accepted at lows (bearish consolidator bias).";
  } else if (lm >= 0.4 && Math.abs(lu - ll) < 0.15) {
    shape = "D";
    note = "D-shape — balanced mid value; wait for edge break.";
  } else {
    shape = "D";
    note = "Near-balanced profile (defaulted to D).";
  }

  return { shape, note, mutatesScores: false };
}
