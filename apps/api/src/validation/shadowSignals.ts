import {
  DEFAULT_CONFIG_VERSION,
  DEFAULT_LIFECYCLE_CONFIG,
  DEFAULT_SIGNAL_CONFIG,
  generateSignal,
} from "@of/orderflow";
import type { TradingSignal } from "@of/shared";
import { db } from "../db.js";

/** Every entry rule stays on except the minimum distance to the nearest opposing swing. */
const NO_TARGET_RULE = { ...DEFAULT_SIGNAL_CONFIG, minRoomToRunR: 0, minStructuralRR: 0 };
/** One sample per symbol per primary holding period, so samples do not overlap. */
export const SHADOW_COOLDOWN_MS = 30 * 60_000;
/** A longer silence (sleep, disconnect) restarts the confirmation dwell. */
const MAX_EVAL_GAP_MS = 10_000;

const pending = new Map<string, { side: string; since: number; seen: number }>();

/** The entry the engine would allow without the target-distance rule, or null. */
export function shadowCandidate(
  candidate: TradingSignal,
  input: Parameters<typeof generateSignal>[0],
): TradingSignal | null {
  if (candidate.direction !== "WAIT") return candidate;
  if (!candidate.score.factors.some((f) => f.id === "insufficient_room_to_run")) return null;
  const relaxed = generateSignal(input, NO_TARGET_RULE);
  return relaxed.direction === "WAIT" ? null : relaxed;
}

/**
 * Records a would-be entry once it survives the same dwell a paper trade needs.
 * Measurement only: never touches the published signal, paper ledger, or orders.
 */
export function trackShadowSignal(
  shadow: TradingSignal | null,
  meta: { symbol: string; exchange: string; targetBlocked: boolean; now: number },
): boolean {
  const { symbol, now } = meta;
  if (!shadow || shadow.entry == null || shadow.stopLoss == null) {
    pending.delete(symbol);
    return false;
  }
  const prior = pending.get(symbol);
  const current =
    prior && prior.side === shadow.direction && now - prior.seen <= MAX_EVAL_GAP_MS
      ? prior
      : { side: shadow.direction, since: now, seen: now };
  current.seen = now;
  pending.set(symbol, current);
  if (now - current.since < DEFAULT_LIFECYCLE_CONFIG.confirmDwellMs) return false;

  const result = db
    .prepare(
      `INSERT INTO shadow_signals (
         symbol, exchange, side, opened_at, entry, stop_loss, target_blocked,
         config_version, long_score, short_score, confirmations
       ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM shadow_signals WHERE symbol = ? AND opened_at > ?)`,
    )
    .run(
      symbol,
      meta.exchange,
      shadow.direction,
      now,
      shadow.entry,
      shadow.stopLoss,
      meta.targetBlocked ? 1 : 0,
      DEFAULT_CONFIG_VERSION,
      shadow.score.longScore,
      shadow.score.shortScore,
      JSON.stringify(shadow.confirmations),
      symbol,
      now - SHADOW_COOLDOWN_MS,
    );
  return result.changes > 0;
}
