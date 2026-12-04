# NCF — NQ Night Cash Follow — v1 record — 2026-12-04

**Status: FORWARD TEST ONLY.** The idea needs a forced trader that only exists from 2026-12-06, so a backtest can't
prove it. The 2017-23 "before" run came out flat, as predicted (Strategy Lab E-tier, 3/100: no edge when the
flow didn't exist). The test starts with the first overnight cash session.

## Built with the OFB method (HOW-TO-BUILD-A-STRAT.md)
1. **Moment:** at 22:00 ET, when NQ has moved one way in the first hour of the new overnight cash session, it keeps going until 03:55 ET.
2. **Who is forced:** market makers filling overnight orders in QQQ, TQQQ/SQQQ and mega-caps on Nasdaq's new 21:00-03:55 ET session
   (starts Sun 2026-12-06, pending SIP/SEC readiness) must hedge in NQ, the same way as their customers. An SEC memo puts foreign
   accounts at ~37% of overnight share volume, so one-sided Asian flow should stay one-sided.
3. **Rule (frozen, PREREG.md):** Sun-Thu. M = 21:00→21:59 move. A = 20-day average RTH range. |M| ≥ 0.10·A → go WITH M at the
   22:00 open, stop 0.30·A, flat 03:55 ET. One trade a night. Guesses: 0.10, 0.30 (no tuning done).
4. **Test:** 2017-06..2023 is the control (2024+ stays sealed). Forward read at 60 traded nights, one read, no tweaks.

## Graveyard (TRIAL-LEDGER / DESK-LOG, read before the rule was written)
Every NQ Asia/evening idea on file died before December 2026: ASIAOPEN-ORB, HK-open follow/fade, JPHOL, SETTLE-MAGNET, NIGHTSLOT,
TWSEMI, NKD-NQ, EUROSWEEP. ASIAREV (live forward test FT-021) fades the 16:00→04:00 move from 04:00 to 08:29, which is a different
window, after NCF is already flat. The 23x5 session is flagged as a threat in FT-017 but no rule was ever registered for it.
ES closing auction (the other open row) was tested 2026-11-29 (SWARM2-L5-MOCIMB, 36 cells, 0 pass) — not used.

## Before-window result (control), 1 MNQ, $2.50 RT
| | |
|---|---|
| nights / trades | 1,699 Sun-Thu nights → 429 trades (~66 a year, 1.3/wk) |
| gross / net per trade | +$1.55 / −$0.95 |
| daily t | 0.35 (floor 1.18 at N=1) |
| PF / win | 1.05 / 46% |
| years positive | 3 / 7 |
| exits | 318 time, 111 stop |
| Strategy Lab | E, 3/100, FAIL; best account LucidPro 25K, lifetime −$672 |

This is the expected "no forced trader yet" baseline. A later positive result only counts if it beats this.

## Forward test (proposed entry for FORWARD-TRACK.md — not written into Luke's file)
Claim: NQ_NCF_v1_BACKTEST.txt, frozen, 1 MNQ paper, from the first 23x5 session to 60 traded nights, nets > $0 a trade after
$2.50 RT and beats the before-window mean (−$0.95). P = 0.30 (new flow, real mechanism, but ~66 trades/yr and night noise:
per-trade sd ≈ $92/MNQ in the control, so 60 trades has a standard error ≈ $12). Fewer than 30 trades by 2027-06-30 = void.

## Files
- `PREREG.md` — rule written before any return.
- `ncf_backtest.py` — control run on `C:\OFB\ofb_bars_NQ.csv` (asserts no row ≥ 2024-01-01).
- `NQ_NCF_v1_BACKTEST.txt` — MultiCharts signal (NOT compiled here; no live safety blocks; NIGHT can overlap on the same account).
