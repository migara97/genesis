import type { SignalLifecycle, TradingSignal } from "@of/shared";
import { tagStructureTargetHits } from "./structureTargets.js";

export interface ScaleOutConfig {
  enabled: boolean;
  /** Fractions closed at TP1/TP2/TP3 (should sum ≈ 1). */
  fractions: number[];
  /** When true, ignore fractions and full-close at TP1 (legacy). */
  fullCloseAtTp1?: boolean;
}

export interface LifecycleConfig {
  /** Max age for PENDING_CONFIRM without becoming LONG/SHORT. */
  pendingMaxAgeMs: number;
  /** Max age for CONFIRMED/ACTIVE without TP/SL before TIMEOUT. */
  activeMaxAgeMs: number;
  /** Hold terminal states to suppress duplicate re-alerts. */
  terminalHoldMs: number;
  /**
   * Require directional candidate to remain valid this long before CONFIRMED.
   * Suppresses flicker CONFIRMED→INVALIDATED that pollutes the paper sample.
   * 0 = legacy immediate confirm.
   */
  confirmDwellMs: number;
  /**
   * An open trade exits on opposing evidence only after it persists this long
   * without a break. Entry gates lapsing to WAIT is not an exit.
   */
  opposingExitDwellMs: number;
  /** Phase 12 partial scale-out. */
  scaleOut?: ScaleOutConfig;
  /**
   * Phase 14: count opposing CVD-4 / absorption factors as opposing evidence
   * for ACTIVE/CONFIRMED trades (subject to opposingExitDwellMs).
   */
  ofInvalidationExitEnabled?: boolean;
}

export const DEFAULT_LIFECYCLE_CONFIG: LifecycleConfig = {
  pendingMaxAgeMs: 5 * 60_000,
  activeMaxAgeMs: 30 * 60_000,
  terminalHoldMs: 60_000,
  /** 15s dwell — long enough to filter tick flicker, short enough for OF entries. */
  confirmDwellMs: 15_000,
  opposingExitDwellMs: 30_000,
  scaleOut: {
    enabled: true,
    fractions: [0.5, 0.3, 0.2],
    fullCloseAtTp1: false,
  },
  ofInvalidationExitEnabled: true,
};

const TERMINAL: ReadonlySet<SignalLifecycle> = new Set([
  "HIT_TP",
  "HIT_SL",
  "INVALIDATED",
  "EXPIRED",
  "TIMEOUT",
]);

/**
 * Merge a fresh generateSignal() candidate with the previous published signal.
 * Entry rules only decide whether a trade opens. Once open (CONFIRMED/ACTIVE) its
 * plan is frozen and it ends only on stop, target, sustained opposing evidence, or max age.
 */
export function applySignalLifecycle(
  previous: TradingSignal | null | undefined,
  candidate: TradingSignal,
  price: number,
  now: number = Date.now(),
  config: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG,
): TradingSignal {
  if (previous && TERMINAL.has(previous.lifecycle)) {
    const holding = now - previous.lifecycleUpdatedAt < config.terminalHoldMs;
    if (
      holding &&
      (previous.setupId === candidate.setupId || previous.direction === candidate.direction)
    ) {
      return { ...previous, timestamp: now };
    }
  }

  if (previous && isOpenTrade(previous)) {
    return manageOpenTrade(previous, candidate, price, now, config);
  }
  if (candidate.direction !== "WAIT") {
    return advanceEntry(previous, candidate, now, config);
  }
  return advanceWait(previous, candidate, now, config);
}

function isOpenTrade(signal: TradingSignal): boolean {
  return (
    signal.direction !== "WAIT" &&
    (signal.lifecycle === "CONFIRMED" || signal.lifecycle === "ACTIVE")
  );
}

/** Directional candidate, no open trade: dwell, then confirm on the current plan. */
function advanceEntry(
  previous: TradingSignal | null | undefined,
  candidate: TradingSignal,
  now: number,
  config: LifecycleConfig,
): TradingSignal {
  const pending =
    previous?.lifecycle === "PENDING_CONFIRM" && previous.direction === candidate.direction
      ? previous
      : null;
  const since = pending ? pending.setupOpenedAt : now;
  const left = config.confirmDwellMs - (now - since);
  // Supporting factors flicker during the dwell; keep one id per pending setup.
  const setup = pending
    ? { ...candidate, id: pending.setupId, setupId: pending.setupId }
    : candidate;
  if (left > 0) {
    return withLifecycle(
      setup,
      "PENDING_CONFIRM",
      pending?.lifecycleUpdatedAt ?? now,
      since,
      `Awaiting confirmation dwell (${Math.ceil(left / 1000)}s left).`,
    );
  }
  return withLifecycle(
    setup,
    "CONFIRMED",
    now,
    now,
    pending ? "Confirmation dwell passed." : undefined,
  );
}

/** WAIT candidate, no open trade. A setup lost during its dwell was never a trade. */
function advanceWait(
  previous: TradingSignal | null | undefined,
  candidate: TradingSignal,
  now: number,
  config: LifecycleConfig,
): TradingSignal {
  if (!previous || previous.setupId !== candidate.setupId || previous.direction !== "WAIT") {
    return withLifecycle(candidate, candidate.lifecycle, now, candidate.setupOpenedAt);
  }
  const openedAt = previous.setupOpenedAt || previous.lifecycleUpdatedAt || now;
  if (candidate.lifecycle === "PENDING_CONFIRM" && now - openedAt > config.pendingMaxAgeMs) {
    return withLifecycle(candidate, "TIMEOUT", now, openedAt, "Pending confirmation timed out.");
  }
  return withLifecycle(
    candidate,
    candidate.lifecycle,
    previous.lifecycle === candidate.lifecycle ? previous.lifecycleUpdatedAt : now,
    openedAt,
  );
}

function manageOpenTrade(
  previous: TradingSignal,
  candidate: TradingSignal,
  price: number,
  now: number,
  config: LifecycleConfig,
): TradingSignal {
  const side = previous.direction as "LONG" | "SHORT";
  const openedAt = previous.setupOpenedAt || previous.lifecycleUpdatedAt || now;
  const { targets, newlyHit } = tagStructureTargetHits(
    previous.structureTargets,
    side,
    price,
    now,
  );
  const opposing = opposingEvidence(side, candidate, config);
  const opposingSince = opposing ? previous.opposingSince ?? now : undefined;
  const trade: TradingSignal = {
    // Live read of the market…
    ...candidate,
    // …which must not advertise an entry the current candidate no longer supports…
    entryGrade: candidate.direction === side ? candidate.entryGrade : "WAIT",
    // …on top of the frozen trade plan.
    id: previous.setupId,
    setupId: previous.setupId,
    direction: side,
    entry: previous.entry,
    stopLoss: previous.stopLoss,
    takeProfit: previous.takeProfit,
    riskReward: previous.riskReward,
    invalidation: previous.invalidation,
    structureTargets: targets ?? previous.structureTargets,
    tpHits: previous.tpHits,
    scaleRemainingFrac: previous.scaleRemainingFrac,
    opposingSince,
  };
  const exit = (lifecycle: SignalLifecycle, note: string) =>
    withLifecycle(trade, lifecycle, now, openedAt, note);

  const stop = previous.stopLoss;
  if (stop != null && (side === "LONG" ? price <= stop : price >= stop)) {
    return exit("HIT_SL", `Price ${price} hit stop ${stop}.`);
  }

  const tps = previous.takeProfit ?? [];
  const tpHits = previous.tpHits ?? 0;
  const nextTp = tps[tpHits];
  if (nextTp != null && (side === "LONG" ? price >= nextTp : price <= nextTp)) {
    const scale = config.scaleOut;
    const scaleEnabled = Boolean(scale?.enabled) && !scale?.fullCloseAtTp1;
    const fractions = scale?.fractions?.length ? scale.fractions : [0.5, 0.3, 0.2];
    const remaining =
      previous.scaleRemainingFrac ??
      (fractions.slice(tpHits).reduce((a, b) => a + b, 0) || 1);
    const frac = fractions[tpHits] ?? remaining;
    const nextHits = tpHits + 1;
    const nextRemaining = Math.max(0, remaining - frac);
    const lastTp =
      nextHits >= tps.length || nextHits >= fractions.length || nextRemaining <= 1e-9;
    if (!scaleEnabled || lastTp) {
      return {
        ...exit(
          "HIT_TP",
          scaleEnabled
            ? `Price ${price} reached TP${nextHits} ${nextTp}; scale-out complete.`
            : `Price ${price} reached TP1 ${nextTp}.`,
        ),
        tpHits: nextHits,
        scaleRemainingFrac: 0,
      };
    }
    return {
      ...withLifecycle(
        trade,
        "ACTIVE",
        now,
        openedAt,
        `SCALE_TP${nextHits}:${frac}|Price ${price} filled TP${nextHits} ${nextTp}; remaining ${(nextRemaining * 100).toFixed(0)}%.`,
      ),
      tpHits: nextHits,
      scaleRemainingFrac: nextRemaining,
    };
  }

  if (opposing && opposingSince != null && now - opposingSince >= config.opposingExitDwellMs) {
    return exit("INVALIDATED", `${opposing} for ${Math.round((now - opposingSince) / 1000)}s.`);
  }

  if (now - openedAt > config.activeMaxAgeMs) {
    return exit("TIMEOUT", "Active setup exceeded max age without TP/SL.");
  }

  const note =
    newlyHit.length > 0
      ? newlyHit.map((t) => `Structure ${shortKind(t.kind)} touched @ ${t.price}`).join("; ")
      : opposing
        ? `${opposing} — exits if it persists.`
        : "Trade open; monitoring TP/SL.";
  return withLifecycle(
    trade,
    "ACTIVE",
    previous.lifecycle === "ACTIVE" ? previous.lifecycleUpdatedAt : now,
    openedAt,
    note,
  );
}

function shortKind(kind: string): string {
  switch (kind) {
    case "measured_move":
      return "MM";
    case "prior_swing":
      return "swing";
    case "session_extreme":
      return "session";
    case "vp_node":
      return "VP";
    default:
      return kind;
  }
}

/** Evidence against an open trade. WAIT alone is absence of support, not opposition. */
function opposingEvidence(
  side: "LONG" | "SHORT",
  candidate: TradingSignal,
  config: LifecycleConfig,
): string | null {
  const against = side === "LONG" ? "bearish" : "bullish";
  if (candidate.direction !== "WAIT" && candidate.direction !== side) {
    return `Opposite ${candidate.direction} setup`;
  }
  const factors = candidate.score?.factors ?? [];
  if (
    factors.some(
      (f) =>
        f.id === `structure_choch_${against}` ||
        (f.id === "structure_choch_warning" && f.reason.includes(`(${against})`)),
    )
  ) {
    return `Opposing ${against} CHoCH`;
  }
  if (config.ofInvalidationExitEnabled) {
    const ids = new Set([...candidate.confirmations, ...factors.map((f) => f.id)]);
    if (
      ids.has(`cvd4_absorption_${against}`) ||
      ids.has(`cvd4_exhaustion_${against}`) ||
      ids.has(side === "LONG" ? "absorption_confirm_short" : "absorption_confirm_long")
    ) {
      return `Opposing order flow (${against} CVD-4/absorption)`;
    }
  }
  return null;
}

function withLifecycle(
  signal: TradingSignal,
  lifecycle: SignalLifecycle,
  at: number,
  openedAt: number,
  note?: string,
): TradingSignal {
  return {
    ...signal,
    lifecycle,
    lifecycleUpdatedAt: at,
    setupOpenedAt: openedAt,
    lifecycleNote: note,
  };
}
