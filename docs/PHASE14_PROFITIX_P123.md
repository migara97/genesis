# Phase 14 — Profitix Academy P1–P3 integration

Engine version: `0.17.3-phase8-baseline`

## Safety defaults

All **score-changing** and **WAIT** playbooks default **OFF** for Phase 8 baseline sample growth. Features still compute as shadows/tags for paper strata. Enable one flag at a time **after** `gates.overallClaimable`.

| Flag | Default | Effect when ON |
|------|---------|----------------|
| `auctionBalanceVetoEnabled` | **false** (Round 1) | WAIT in BALANCE + trend-continuation |
| `axiaHangVetoEnabled` | **false** (Round 2) | WAIT on hang / low break quality |
| `effortResultGateEnabled` | **false** (Round 3) | WAIT on Trap breaks |
| `cvdFourClassEnabled` | true | Detect/tag 4-class CVD (no score) |
| `cvdFourClassScores` | **false** (Round 11) | Allow 4-class to add delta weight |
| `absorptionConfirmEnabled` | **false** (Round 5) | Absorption at location = OF confirm |
| `pocTp1MeanReversionEnabled` | **false** (Round 6) | POC as TP1 in mean-reversion |
| `vwapConfluenceEnabled` | **false** (Round 7) | VWAP premium/discount soft score |
| `impulseVpPlaybookEnabled` | **false** (Round 8) | Breaking-candle LVN/POC playbook |
| `sessionBiasFilterEnabled` | **false** (Round 9) | Prior Open/POC/Close bias filter |
| `midRangeVetoEnabled` | **false** (Round 4) | WAIT inside VA (unless MR) |
| `refineEntry1mEnabled` | **false** (Round 10) | Require 1m agree before entry |
| lifecycle `ofInvalidationExitEnabled` | **false** (Round 12) | Exit on opposing CVD-4/absorption |

## New modules

- `effortResult.ts`, `vwap.ts`, `approachQuality.ts`, `profileShape.ts`
- `sessionBias.ts`, `impulseProfile.ts`, `icebergTouch.ts`
- CVD `fourClass`, footprint `minDelta`/`maxDelta`
- VP `valueAreaFraction` (env `VALUE_AREA_FRACTION`, default 0.70)
- DOM archive (`DOM_ARCHIVE=1` → `dom_tape` table)

## Enable order (after Phase 8 sample)

1. Measure strata tags (`eff_*`, `cvd4_*`, `vwap_*`, `shape_*`, …)
2. Enable one WAIT flag at a time → new fingerprint cohort
3. Compare expectancy vs baseline before stacking flags

## Non-goals

- No A+ weight retune
- No LIVE size-up
- No “90% TPO” UI claims
