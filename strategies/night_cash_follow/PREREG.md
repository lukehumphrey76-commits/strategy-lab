# NCF — NQ Night Cash Follow — prereg v1 — written 2026-12-04 ~10:00 UK, before any return was computed

## The one sentence (method step 1)
"At 22:00 ET, when NQ has moved one way in the first hour of the new overnight cash-stock session, it keeps going that way until the session closes at 03:55 ET."

## Who is forced (method step 2)
From Sunday 2026-12-06 (pending SIP/SEC readiness) Nasdaq runs a 21:00-03:55 ET cash session (Nasdaq 23/5 hub).
Overnight buyers/sellers of QQQ, TQQQ/SQQQ and mega-caps (an SEC memo puts foreign accounts at ~37% of overnight share
volume) are filled by market makers who must hedge that inventory in NQ futures, in the same direction as the customer flow,
while the session is open. Flow that starts one-sided tends to stay one-sided (same customers, same news, same time zone).
Before 2026-12-06 that cash session did not exist at scale, so this forced trader is NEW: the rule should show ~nothing in
2017-23. That is the control, not a failure.

## Rule (method step 3), frozen
- Instrument: NQ / MNQ, 1-minute, Eastern time.
- Nights: Sunday-Thursday evenings (session date = next calendar day). Skip a night if any 21:00-22:00 bar is missing.
- Signal: M = close of the 21:59 bar - open of the 21:00 bar. A = 20-session average of the 09:30-16:00 RTH high-low range.
  If |M| >= 0.10 x A  -> trade in the direction of M.                                    GUESS (0.10)
- Entry: open of the 22:00 bar (market).
- Stop: 0.30 x A from entry.                                                              GUESS (0.30, = OBORB's stop scale)
- Target: none. Exit: close of the 03:54 bar (flat 03:55 ET, when the cash session closes).
- One trade a night. No other filters.

## Test (method step 4), honest
- BEFORE window 2017-06..2023-12 (the desk's working data; 2024+ stays sealed - not read).
- Prediction: per-trade net (MNQ, $2.50 RT) near zero, t < 2. A strong positive here would mean the edge is NOT the new flow
  (then it must face the graveyard: Asia-session tests on file are all dead) - report it, don't celebrate it.
- AFTER window: forward from 2026-12-07 (first session). Claim: net > 0 a trade after costs over the first 60 traded nights,
  and better than the before-window per-trade mean. One read at 60 nights. No tweaks.
- Variants counted: 1 (this cell). Strategy Lab variant count = 1.
