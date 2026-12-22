# Phase 14 — Profitix Academy P1–P3 integration

Engine version: `0.17.2-profitix-p123`

## Safety defaults

All **score-changing** and **WAIT** playbooks default **OFF**. Features still compute as shadows/tags for paper strata.

| Flag | Default | Effect when ON |
|------|---------|----------------|
| `auctionBalanceVetoEnabled` | **true** (Round 1 ON) | WAIT in BALANCE + trend-continuation |
| `axiaHangVetoEnabled` | **true** (Round 2 ON) | WAIT on hang / low break quality |
| `effortResultGateEnabled` | **true** (Round 3 ON) | WAIT on Trap breaks |
| `cvdFourClassEnabled` | true | Detect/tag 4-class CVD (no score) |
| `cvdFourClassScores` | **true** (Round 11 ON) | Allow 4-class to add delta weight |
| `absorptionConfirmEnabled` | **true** (Round 5 ON) | Absorption at location = OF confirm |
| `pocTp1MeanReversionEnabled` | **true** (Round 6 ON) | POC as TP1 in mean-reversion |
| `vwapConfluenceEnabled` | **true** (Round 7 ON) | VWAP premium/discount soft score |
| `impulseVpPlaybookEnabled` | **true** (Round 8 ON) | Breaking-candle LVN/POC playbook |
| `sessionBiasFilterEnabled` | **true** (Round 9 ON) | Prior Open/POC/Close bias filter |
| `midRangeVetoEnabled` | **true** (Round 4 ON) | WAIT inside VA (unless MR) |
| `refineEntry1mEnabled` | **true** (Round 10 ON) | Require 1m agree before entry |
| lifecycle `ofInvalidationExitEnabled` | **true** (Round 12 ON) | Exit on opposing CVD-4/absorption |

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
