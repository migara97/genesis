import type { IcebergTouchPhase, IcebergTouchSnapshot } from "@of/shared";

export interface IcebergTouchConfig {
  /** Max relative distance to count a touch. */
  touchProximityPct: number;
  /** Touches needed to enter validated. */
  validateTouches: number;
  /** Rejection size ratio vs prior touch (wick proxy via |close-level|). */
  dryRatio: number;
}

export const DEFAULT_ICEBERG_TOUCH_CONFIG: IcebergTouchConfig = {
  touchProximityPct: 0.0004,
  validateTouches: 2,
  dryRatio: 0.55,
};

export interface IcebergTouchState {
  phase: IcebergTouchPhase;
  side: "bid" | "ask" | "none";
  level: number | null;
  touchCount: number;
  lastRejectionSize: number;
  lastTouchAt: number;
}

export function createIcebergTouchState(): IcebergTouchState {
  return {
    phase: "idle",
    side: "none",
    level: null,
    touchCount: 0,
    lastRejectionSize: 0,
    lastTouchAt: 0,
  };
}

/**
 * Multi-touch passive wall state machine (academy Day 22).
 * Uses swing/DOM large levels as candidate walls + candle rejection sizes.
 */
export function advanceIcebergTouch(args: {
  state: IcebergTouchState;
  lastPrice: number;
  candleHigh: number;
  candleLow: number;
  candleClose: number;
  bidWall?: number | null;
  askWall?: number | null;
  now?: number;
  config?: IcebergTouchConfig;
}): { state: IcebergTouchState; snapshot: IcebergTouchSnapshot } {
  const config = args.config ?? DEFAULT_ICEBERG_TOUCH_CONFIG;
  const now = args.now ?? Date.now();
  let { state } = args;
  const price = args.lastPrice;

  const near = (level: number) =>
    price > 0 && Math.abs(price - level) / price <= config.touchProximityPct;

  // Seed watching from walls.
  if (state.phase === "idle" || state.level == null) {
    if (args.bidWall != null && near(args.bidWall)) {
      state = {
        phase: "watching",
        side: "bid",
        level: args.bidWall,
        touchCount: 1,
        lastRejectionSize: Math.abs(args.candleClose - args.bidWall),
        lastTouchAt: now,
      };
    } else if (args.askWall != null && near(args.askWall)) {
      state = {
        phase: "watching",
        side: "ask",
        level: args.askWall,
        touchCount: 1,
        lastRejectionSize: Math.abs(args.candleClose - args.askWall),
        lastTouchAt: now,
      };
    }
  } else if (state.level != null && near(state.level)) {
    const rejection = Math.abs(args.candleClose - state.level);
    const drying =
      state.lastRejectionSize > 0 && rejection / state.lastRejectionSize <= config.dryRatio;
    const touchCount = state.touchCount + 1;
    let phase: IcebergTouchPhase = state.phase;
    if (touchCount >= config.validateTouches) phase = "validated";
    if (phase === "validated" && drying) {
      // Still holding but rejection shrinking — stay validated until break.
      phase = "validated";
    }
    // Break when price closes through wall.
    if (state.side === "bid" && args.candleClose < state.level * (1 - config.touchProximityPct)) {
      phase = "breaking";
    } else if (
      state.side === "ask" &&
      args.candleClose > state.level * (1 + config.touchProximityPct)
    ) {
      phase = "breaking";
    }
    if (state.phase === "breaking" && near(state.level)) {
      phase = "retesting";
    }
    state = {
      ...state,
      phase,
      touchCount,
      lastRejectionSize: rejection,
      lastTouchAt: now,
    };
  } else if (state.phase === "breaking" && state.level != null && near(state.level)) {
    state = { ...state, phase: "retesting", lastTouchAt: now };
  }

  const snapshot: IcebergTouchSnapshot = {
    phase: state.phase,
    side: state.side,
    level: state.level,
    touchCount: state.touchCount,
    note:
      state.phase === "idle"
        ? "No iceberg wall touch tracked."
        : `Iceberg touch ${state.phase} @ ${state.level} (${state.touchCount} touches, ${state.side}).`,
    mutatesScores: false,
  };

  void args.candleHigh;
  void args.candleLow;
  return { state, snapshot };
}
