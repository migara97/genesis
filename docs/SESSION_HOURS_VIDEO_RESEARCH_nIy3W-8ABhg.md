# US 23-Hour Trading Research — Video Knowledge Report

**Video:** [Everything You NEED to Know About 23hr Trading (Coming in December)](https://www.youtube.com/watch?v=nIy3W-8ABhg)  
**Channel / instructor:** Ross Cameron — Warrior Trading  
**Length:** ~20m 41s  
**Instrument focus in video:** US equities (NASDAQ / NYSE ecosystem), day-trading context  
**Date captured into Genesis:** 2026-12-07  

**Primary sources used for this report:**
1. **Video-derived (V):** Full YouTube caption / transcript text for `nIy3W-8ABhg`.
2. **External / official (E):** Nasdaq Global Trading Hours FAQ / articles, SEC / Federal Register LULD Overnight Protections materials (cross-check only).
3. **Genesis engineering judgment (R):** Mapped only where it touches session risk, liquidity, order types, and signal caution — labeled separately.
4. **Genesis codebase:** `docs/MARKETS.md`, `packages/orderflow` session/CVD/risk session window (`allowedSessionsUtc`), crypto 24/7 adapters.

**Access note:** Captions unavailable in the browser UI at capture time; analysis uses the **complete transcript returned by fetch**. No fabricated chart claims.

**Critical honesty:** This is an educational market-structure explainer, not a proven edge. Volume guesses (e.g. overnight “1–4 out of 10”) are instructor opinion. **No Signal Engine code was modified.**

**Asset-class note:** Genesis today streams **crypto perps** (OKX / Binance / Bybit). Most US equity halt / ATS / options rules do **not** port 1:1. Still useful: thin-session risk, limit-only psychology, volume concentration, and “same strategy needs volume.”

---

## 1. Complete Video Knowledge Report

### 1.1 What the video actually is

A Warrior Trading deep-dive on US stock markets adding an exchange-level **overnight / night session**, framed as a **23-hour trading day** (with a 1-hour closed window). Structure:

| Segment | Content |
|--------|---------|
| Hook | “Biggest change in decades”; caffeine joke for night day-traders |
| Old schedule | Pre-market / RTH / after-hours recap |
| New schedule | Closed 8–9 pm ET; new overnight 9 pm–4 am ET |
| Why exchanges care | Broker overnight flow currently goes to ATS venues; exchanges want that order flow + better NBBO overnight |
| Halts / bands | RTH circuit breakers vs overnight 20% bands; ATS peg vs claimed NASDAQ full halt |
| Low-price band math | ≥$15: 20% fine; $3 minimum band width → weird % for cheap stocks |
| Volume forecast | RTH highest; pre-market strong; AH medium; overnight light |
| Order / product limits | No market/stop; no options overnight (same as AH/pre for options) |
| Manipulation vignette | Why options overnight is dangerous (cheap options + thin stock push) |
| Who will trade nights | Uncertain; hobby flow possible; pro “night shift” unlikely |
| Advice | Beginners focus on liquid hours; overnight already existed with low uptake |
| Risk disclaimer | Simulator first; results not typical |

### 1.2 Core thesis (video-derived)

1. US equities are getting an **exchange-backed overnight window** (9 pm–4 am ET), not just broker ATS overnight.
2. A **1-hour maintenance / buying-power reset** window stays closed (8–9 pm ET).
3. Overnight will still have **restrictions**: limit-only, no options, protective price bands.
4. **Liquidity will likely stay thin** overnight → wider spreads, easier mistakes.
5. Strategies are time-agnostic **only if volume exists**; without volume, patterns fail.
6. Prefer trading when most participants are active (same idea as FX/futures session overlap).

### 1.3 Session map (video-derived, Eastern Time)

```
04:00 ──────────────── 09:30 ──── 16:00 ──── 20:00 ║ 21:00 ──────────── 04:00
  PRE-MARKET              RTH       AFTER HOURS ║  OVERNIGHT (NEW)
  no market/stop          full      no mkt/stop ║  no mkt/stop
  no options              options   no options  ║  no options
  no RTH-style halts*     LULD      (existing)  ║  ~20% overnight bands
                                              20:00–21:00 CLOSED (reset)
```

\*Video: pre-market has **no** circuit-breaker-style pauses like RTH; that is why he prefers 4–9:30 am for momentum.

---

## 2. Timestamp-Based Concept Breakdown

Timestamps are approximate from transcript flow (±30–60s). Concepts are **V** unless marked **E**.

| Timestamp | Concept | What was said |
|-----------|---------|----------------|
| 00:00–01:30 | Launch framing | Exchange-level 23-hour day in “December”; +7 hours overnight |
| 01:30–02:40 | Current day map | Pre 4:00–9:30; RTH 9:30–4:00; AH 4:00–8:00 |
| 02:40–03:30 | New closed + overnight | Closed 8–9 pm (broker BP / settle); overnight 9 pm–4 am |
| 03:30–05:30 | ATS status quo | Brokers (e.g. Robinhood) route night orders to ATS, not closed NASDAQ; venue profits on flow; inventory risk vs 4 am open |
| 05:30–06:40 | Exchange motive | NASDAQ/NYSE reclaim overnight flow; better NBBO → ATS prices closer to “real” |
| 06:40–08:20 | Why nights stayed quiet | Halts / protection; RTH ~10% / 5-min style pauses slow squeezes; he trades pre-market because **no those halts** |
| 08:20–10:30 | Overnight bands | Claimed: exchanges adopt ~20% overnight bands; if hit, **pause until 4 am** (stuck) |
| 10:30–12:00 | ATS vs exchange band mechanics | ATS today: often **peg** — can’t place beyond ±20% of prior ref, but trading continues; video claims NASDAQ **full halt** instead |
| 12:00–15:00 | Band math change | ≥$15: 20% OK; keep **$3 minimum width** even down to ~$2 stocks → e.g. $2 ref can imply ~$5 up / ~$1 down — asymmetric / confusing |
| 15:00–16:40 | Realistic upside cap | Even weird low-price math ≠ 500–1000% runners; overnight still capped vs hot RTH/pre movers |
| 16:40–18:30 | Volume score (opinion) | RTH ~10/10; pre ~6–8; AH ~4–6; overnight ~1–4; thin = big spreads = easy loss |
| 18:30–19:30 | Interim rules | Expect band rules to change after exchange sees live data |
| 19:30–21:00 | Order types by session | Market + stop: RTH yes; pre/AH/overnight **no** — **limit only** |
| 21:00–23:30 | Options | Options: RTH yes; not pre/AH/overnight; talk of expanding ~7:30–4:15 on big names later |
| 23:30–25:30 | Options abuse vignette | Buy cheap OTM options → jam thin overnight stock → dump options; why options stay off overnight |
| 25:30–27:00 | Stop / news risk | Overnight bad news; no market/stop exit; stuck until session / halt rules allow |
| 27:00–30:00 | Prefer ATS-style % bands | Shows “logical” ±20% examples for $0.50 / $2 / $5 / $10; argues $3 min width is harsher on downs for cheap names |
| 30:00–32:00 | Flash crash concern | Markets tolerate upside more than −75% / flash crash integrity hits |
| 32:00–35:00 | Who trades 9 pm–4 am? | Unknown; late hobby flow possible; dedicated pro night shift doubtful |
| 35:00–37:30 | Volume windows analogy | Like FX/futures/crypto 24h: strategies work only in **participant-dense** windows (e.g. US–EU overlap) |
| 37:30–39:30 | Beginner advice | Trade busy hours; overnight already existed with low uptake — don’t expect sudden overnight boom |
| End | Disclaimer | Risky; practice in simulator |

---

## 3. Concept Encyclopedia

### Legend
- **V** = video-derived  
- **E** = external / official cross-check (not claimed as video content)  
- **R** = Genesis recommendation / engineering judgment  

### 3.1 Video-derived concepts (V)

#### 23-hour / Global Trading Hours (V)
- **Meaning:** Day session ~4 am–8 pm ET + night session 9 pm–4 am ET; 8–9 pm closed.
- **Why it matters:** More clock hours ≠ more quality volume.

#### ATS overnight routing (V)
- **Meaning:** Today many overnight stock fills go through Alternative Trading Systems, not the primary exchange when the exchange is closed.
- **Why:** Explains thin, venue-centered overnight liquidity and exchange incentive to open nights.

#### Overnight price bands / “halts” (V — partially contested by E)
- **Video claim:** ~20% bands; NASDAQ approach = **full pause until 4 am** if band hit; ATS peg allows continued trade inside band.
- **Why caution:** Stuck inventory risk overnight if halted.

#### Minimum band width ($3) (V)
- **Meaning:** For lower-priced stocks, absolute $3 top-to-bottom width can dominate % math → large % upside / odd downside.
- **Mistake:** Treating “20%” as always 20% for sub-$15 names.

#### Session liquidity hierarchy (V — opinion scores)
- RTH > pre-market > after-hours > overnight.
- Thin sessions → wider spreads → higher mistake rate.

#### Order-type session gating (V)
- Market + stop allowed in RTH only (in his table).
- Pre / AH / overnight: **limit orders only**.
- Options: RTH only (with possible future limited extension on large names).

#### Volume-gated strategy portability (V)
- Same candle patterns / indicators can be used any hour **if volume is present**.
- Without volume, “moves won’t really work.”

#### Prefer dense participant windows (V)
- Analogous to FX London–NY overlap: trade when more humans/algos are active.

### 3.2 External cross-check (E) — important corrections

| Topic | Video (V) | Official / reporting (E) |
|-------|-----------|---------------------------|
| Launch timing | “December” (year framed as imminent) | Nasdaq public materials (late 2025): **early Q3 2026**, subject to SEC / SIP / DTCC readiness. Related media also discussed Dec 2025–2026 timelines — **treat launch date as evolving**. |
| Night hours | 9 pm–4 am ET + 8–9 pm closed | Matches Nasdaq Global Trading Hours framing (Day 4 am–8 pm; Maintenance 8–9 pm; Night 9 pm–4 am). |
| Hitting the band | Full trading halt until 4 am | LULD Overnight Phase 1 materials: bands ±20% vs dual refs (official close + ~7:30 pm consolidated last); **orders outside bands rejected**; **no automatic Trading Pause** on band touch; listing exchange **may** declare a regulatory halt. Min absolute offsets appear for low-priced names (e.g. $3 / $1 style floors in rule text). |
| Week start | Implied weekday overnight | Night week starts **Sunday 9 pm ET**; weekend otherwise closed. |

**Honesty rule for Genesis:** Prefer **E** for product/risk facts about US equities. Keep **V** as trader mental model + education.

### 3.3 Genesis-relevant recommendations (R)

| Idea | Action for Genesis |
|------|--------------------|
| Thin-session risk | Treat “low participation windows” as **higher false-signal / slippage risk**, even on 24/7 crypto. |
| Limit-only psychology | Paper/LIVE already should assume adverse selection when book is thin; do not invent equity halt logic for crypto. |
| Volume gates | Prefer existing volume / participation filters over clock-only filters for crypto; optional `allowedSessionsUtc` remains for human preference, not equity halt mimicry. |
| Session labeling | If UI ever shows “session,” label crypto as **UTC volume regimes**, not US RTH/AH copy-paste. |
| No code change from this video alone | Knowledge capture only unless you approve a feature. |

---

## 4. Instructor Methodology Reconstruction (video-derived)

This video is **not** a footprint / AMT entry model. It is a **market calendar + risk constraints** lesson.

1. **When to trade:** Prefer high-participation windows (RTH / busy pre-market for his style).
2. **When to be careful:** Overnight / thin venues — wide spreads, halt/band risk, no market/stop, no options hedge.
3. **What breaks overnight:** Momentum that needs free-running price discovery; stop-based risk plans; options games.
4. **What still works:** Standard TA **if** volume appears; otherwise stand down.
5. **Who it’s for:** Informed day traders preparing for schedule change — not a new overnight edge claim.

---

## 5. Mapping to Genesis Signal Engine

### Already covered / analogous in Genesis
- Continuous crypto tape (no US equity closed window).
- Session CVD reset via `sessionStart` in market hub.
- Soft/hard session preference via `allowedSessionsUtc` in risk config.
- Volume / OF quality gates (thin tape → weaker confirmations) via existing Phase 8–14 accuracy work.
- Honesty labels: exchange-reported vs heuristic.

### Does **not** belong in Genesis as equity copy-paste
- ATS vs NASDAQ overnight routing.
- LULD / overnight price bands / regulatory halt until 4 am.
- Equity options overnight ban narrative.
- $3 minimum band width math for sub-$15 stocks.
- Broker buying-power reset hour.

### Optional future features (R only — **not approved / not built**)
1. **Participation regime tag:** e.g. rolling trade-count / notional vs 24h median → `DENSE | NORMAL | THIN` for paper strata.
2. **Thin-tape WAIT shadow flag:** weight-0 reasonAgainst when participation < τ (Phase 11/13 pattern).
3. **Docs-only session glossary** for mixed equity/crypto education (this file).
4. If ever adding US equity MD: explicit session state machine (PRE / RTH / AH / CLOSED / NIGHT) + order-type allowlist — far outside current OKX/Binance scope.

---

## 6. Quantitative Validation Plan (only if a feature is approved)

Align with Phase 8 philosophy: **no accuracy claims without gates**.

1. Define `participationScore` on archived tape (deterministic).
2. Shadow tag every paper signal with DENSE/NORMAL/THIN.
3. Compare HIT_TP / HIT_SL / expectancy by stratum — claim only when sample ≥30 per stratum and overall claimable.
4. Optional WAIT veto only after underperformance of THIN stratum is claimable vs baseline fingerprint.

**Explicit non-goals:** changing A+ weights, inventing equity halt simulators for crypto, LIVE promotion from this video.

---

## 7. Final Recommendations

1. **Store this as market-structure knowledge**, not as a new crypto strategy.
2. **Useful transferable lesson:** edge needs **participants**; longer hours ≠ better trading.
3. **Do not hard-code Ross’s overnight volume scores** into the engine.
4. **If you want code next:** approve a **shadow participation regime** feature (R), not equity halt logic.
5. For US equity facts, prefer Nasdaq / SEC overnight protection text over any single YouTube explanation (band-hit ≠ automatic pause in Phase 1 materials).

---

## 8. Deliverables Checklist

| # | Deliverable | Location |
|---|-------------|----------|
| 1 | Complete video knowledge report | §1 |
| 2 | Timestamp concept breakdown | §2 |
| 3 | Concept encyclopedia V/E/R | §3 |
| 4 | Methodology reconstruction | §4 |
| 5 | Genesis mapping + non-goals | §5 |
| 6 | Validation plan if feature later | §6 |
| 7 | Recommendations | §7 |

---

## Implementation status

- **Knowledge ingested:** this document only.
- **Code / Signal Engine:** unchanged.
- **Follow-up needs your approval:** shadow `participationRegime` vs docs-only stop.

*End of research document.*
