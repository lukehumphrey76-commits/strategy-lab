# Drive-Fail Fade (DFF) v1 — record — 2026-12-04

**Verdict: FAIL at exploration grade (Strategy Lab E-tier, 8/100).**
No edge after friction. Holdout (2023-01 → 2026-08) left unread — a failed dev
spec doesn't get to spend it.

## Idea
A prop-rule-friendly fade of the RTH opening drive, built for frequent small
wins and a bounded worst day:
- Drive = 09:30–09:44 ET move from the 09:30 open to the drive extreme.
- Only trade above-typical drives (≥ median of prior 20 sessions, ≥ 10 pts).
- Failure = a 1-min close back through 50% of the drive, 09:45–10:59.
- Fade it next bar: target = 09:30 open, stop = drive extreme + 2 ticks,
  time exit 11:29 bar close.

### Why it fits prop rules (by construction)
| rule | how DFF handles it |
|---|---|
| Daily loss limit | max 1 trade/day ⇒ worst day = one stop, known at entry |
| Trailing drawdown | stop ≤ 1× drive size; size so one stop ≤ ~20% of the trail |
| Consistency | one small target/day caps the best day; no outsized winners |
| Flat-by rules / news | flat by 11:30 ET, never holds into the afternoon |

## Distinctness vs your ledger
Not VWAPSTRETCH (no VWAP, structure-conditioned event), not MEANREV
(no z-score filter), not RANGEREV S2 (morning-internal, not afternoon-vs-morning).
**Possible overlap with `BOOK_FILES_2026-11-29_FAILDRIVE`** — not checked
(folder access wasn't granted). If that is the same idea, count this as a
second cell of that family.

## Guesses (all unoptimised, frozen before P&L)
15-min drive window · 50% retrace trigger · trigger window to 10:59 · 11:30
time exit · 20-session median strength filter · 10-pt drive floor · 2-tick stop
buffer · stop ≤ 1.0× drive.

Deviation (logged before any P&L): v1.0 used a fixed 40-pt max stop. Trade
counts showed it skipped 211/940 days because NQ went 7k → 28k; replaced by the
1.0× drive ratio. Variant count entered in Strategy Lab: **2**.

## Data
`C:\OFB\research_sessionfade\mnq_intraday_dxfeed.csv` (MNQ 1-min, ET),
dev window 2019-05-06 → 2022-12-31. 940 days → 356 trades (0.38/day).

## Results (dev, 1 MNQ, Strategy Lab v3.6, real friction $2.50/RT)
| metric | value |
|---|---|
| trades | 356 (191 target / 124 stop / 41 time) |
| gross / trade | $3.39 |
| **net / trade** | **$0.89** |
| win rate | 59% (bracket geometry, not edge: placebo p = 1.00, 0/50 seeds) |
| daily t | 0.76 vs floor 1.18 (N=2) |
| gross/cost | 1.35 (needs ≥ 3) |
| years positive | 2 / 4 |
| longs / shorts | +$5.84 / −$5.85 per trade gross-ish — the split is just NQ's up-drift |
| best account | LucidDaily $150K, lifetime advantage −$263 |

## Reading
Same texture your earlier records found: on NQ, failed dislocations don't
revert enough to pay costs. The 59% win rate is manufactured by a target
that sits closer than the stop. Do not tune this spec — any rescue would be
a new family under a fresh declaration.

## Reproduce
```
python backtest.py mnq_intraday_dxfeed.csv dff_dev.csv --end 2022-12-31
```
then load `dff_dev.csv` in Strategy Lab, set Instrument = MNQ, execute as micro,
variants = 2.
