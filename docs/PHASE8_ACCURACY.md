# Phase 8 — Prove Accuracy (Measurement First)

## Purpose

Grow a **version-locked** forward paper sample and treat accuracy as **undefined** until sample gates pass.

This phase does **not** change `generateSignal` confirmation gates, indicator math, or signal weights.

## Freeze

| Item | Value |
|------|--------|
| Engine label | `0.17.3-phase8-baseline` (`SIGNAL_ENGINE_VERSION`) |
| Config fingerprint | `DEFAULT_CONFIG_VERSION` (SHA of default signal + lifecycle + costs) |
| Lock | `VALIDATION_LOCK_CONFIG` (defaults **on** when `EXECUTION_MODE=PAPER`) |
| Override API | `POST /api/validation/signal-config` → **403** while locked |

Primary Validation metrics filter to the active fingerprint only. Older rows remain visible under `performanceByConfigVersion`.

**Phase 8 baseline (`0.17.3-phase8-baseline`):** `entryQuality: "standard"` (A+ opt-in via `A_PLUS_SIGNAL_CONFIG`); Profitix WAIT/score mutators and lifecycle `ofInvalidationExitEnabled` default **OFF** so directional paper trades can open and resolve HIT_TP/HIT_SL. Safety floors stay on (`requireDataReady`, swing proximity, min room/R:R). Do **not** lower claim floors. Fingerprint sample restarts when this version ships.

**Gate correctness (`0.15.0-gates`):** readiness (footprint+VP), opposing DOM iceberg veto, A+ OF requires `orderFlowOk` (session CVD no longer sets `deltaOk`), swing-proximity and room-to-run hard WAITs, and price-relative support/resistance. These are safety/correctness gates — not weight retunes.

**UI + structure R:R (`0.16.0-rr-ui`):** model-score labeling (not Strength/win%), commentary cites independent families; protective stops from swing/S/R; TP1/R:R from first opposing structure level; structure targets ignore sub-0.1% near-entry levels.

## Sample gates

| Gate | Floor | Meaning |
|------|-------|---------|
| Overall claimable | **100** resolved HIT_TP+HIT_SL | Publish expectancy / PF claims |
| Regime / setup-class | **30** resolved each | Stratum “claimable” |
| Calibration sufficient | **40** resolved (existing) | Still not confidence → P(win) until bucket gaps reviewed |

Open / INVALIDATED / TIMEOUT / EXPIRED never count as wins or losses.

## Collection

1. `EXECUTION_MODE=PAPER`
2. Leave API streaming — `paper_trades` + `trade_tape` fill automatically
3. `FOCUS_ROTATION_MS` (default `900000` = 15m) rotates OF focus across `DEFAULT_SYMBOLS`
4. Only the **focused** symbol gets live OF / TP–SL updates; others wait until rotated back (orphan paper watcher still resolves OPEN trades off-focus)
5. Avoid long desk-pin on one symbol if you want multi-symbol sample growth
6. UI: Signal Engine → **Phase 8 — Accuracy freeze**, or `GET /api/validation/report`
7. Phase 13: also watch **Axia** strata chips + `axiaVetoReadiness` — WAIT veto stays OFF until claimable review (see [PHASE13_AXIA_QUALITY.md](./PHASE13_AXIA_QUALITY.md))
8. Re-enable A+ / Profitix WAIT flags only after `overallClaimable` (new fingerprint cohort each change)

## Decision rule

- Until `gates.overallClaimable === true`: accuracy = **undefined**; **no** weight edits
- When gates pass: record results below (n, Wilson CI, expectancy net, regime table, calibration note), then proceed to Phase 9 (parity) — still no retune unless a later research phase opens under OOS rules

## Results (fill when claimable)

| Field | Value |
|-------|--------|
| Date | _pending_ |
| Active config | _from report.activeConfigVersion_ |
| Resolved n | _pending_ |
| Win rate + Wilson 95% CI | _pending_ |
| Expectancy (net) | _pending_ |
| Claimable regimes | _pending_ |
| Calibration sufficient | _pending_ |
| Notes | Sample still collecting — do not invent edge |

## Non-goals

- Full-OF historical replay / parity runner (Phase 9)
- Weight or gate optimization
- LIVE size increases from thin samples
- TP2/TP3 scale-out product work

## Related

- [PHASE7_VALIDATION.md](./PHASE7_VALIDATION.md) — measurement plumbing
- `packages/orderflow/src/validation/analytics.ts` — `evaluateAccuracyGates`
- `apps/api/src/validation/report.ts` — report + version split
