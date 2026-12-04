# Strategy Lab

**Free, browser-only futures backtest assessment + prop-firm account finder.**
Drop a MultiCharts performance report (.xlsx) or trade-list CSV. One click gives
you an honest statistical verdict on whether your edge is real, then screens all
32 current Lucid Trading and Apex Trader Funding account configurations to find
the best one for *your* strategy — by full lifetime economics, single account
and stacked.

Everything runs locally in your browser. Your trade data never leaves your
computer — the page makes zero network requests after it loads. No account, no
payment, no tracking.

**Try it:** open `index.html` (or the hosted GitHub Pages URL of this repo).
No file handy? The built-in demo mode loads a synthetic 3-year trade history so
you can explore every feature first.

---

## What it actually does

**1. Assesses the backtest honestly.** Re-prices every trade at real-market
friction (commission + exchange/NFA fees + slippage, editable), then runs the
checks that separate edge from artifact: win-rate-vs-bracket-geometry (a
target/stop bracket manufactures win rates with zero edge), daily t-statistic
against a multiplicity-aware noise floor (√(2 ln N) for N variants tried — the
one input the tool asks you for), year-by-year sign stability, an auto-run
50-seed bracket-geometry placebo panel with an empirical p-value, exit-mix
economics, a gross-vs-cost screen, and a bootstrap expectancy CI. Output is a
transparent 0–100 tier score and a plain-English verdict.

**2. Simulates the prop-firm evaluations.** Monte Carlo (block bootstrap over
your own sessions) of each firm's actual rules: trailing max-loss thresholds
(EOD and Apex's real-time intraday variant, which ratchets on unrealized
open-trade highs read from your file's Run-up column), daily loss limits with
each firm's real semantics (Apex: real-time auto-liquidation at the limit;
Lucid: EOD-assessed lockout), consistency rules at the correct stage, Apex's
30-day eval expiry priced as a failed attempt, and a zero-edge control run on
your own demeaned trade distribution so you can see how much of any pass rate
is variance rather than edge.

**3. Prices the whole journey, not the doorway.** Eval sizing is solved as a
renewal problem — cheapest and fastest $-and-sessions-to-eventually-pass,
including re-arms, expiries, and activation fees. The funded stage is simulated
over a full trading year of account life: every payout cycle at each firm's
real per-request caps, qualifying-day and consistency resets after each payout,
equity debited on withdrawal, Apex PAs closing after their 6th payout,
LucidFlex/LucidDirect moving live after their 5th, LucidPro/LucidDaily running
on, Lucid's per-cycle profit goals and payout buffers, and banked payouts
surviving a later blow-up. The ranking
metric is **lifetime advantage** = E[first-year funded income] − E[cost to get
funded], per account and multiplied by each firm's concurrent-account ceiling
(Apex 20 copy-traded PAs vs Lucid 5 — both firms allow same-direction copiers
across your own accounts).

**4. Guards against its own statistics.** Picking the best of 32 noisy
estimates makes the winner's numbers optimistic by construction (winner's
curse). So after selection, the winner is re-simulated with independent seeds
and *those* numbers are what you see, with the selection-optimism gap reported
and a statistical-tie warning when it matters. The funded size inside each
config is likewise chosen on the lifetime objective, not first-payout EV.

## What it deliberately does NOT do

It will not tune parameters for you, cherry-pick timeframes, or hide
multiplicity — it is built to *catch* overfitting, not commit it. Sizes where
too few simulated paths resolved are excluded from suggestions and flagged.
Every rule that could not be confirmed in writing is labeled as an assumption
on the page itself.

## Verification — don't trust, check

The math is tested three ways, and you can run all of it yourself with Node:

```
node test/compare.mjs      # JS engine vs an independent Python-reference implementation
node test/audit_math.mjs   # 30+ independent checks with exact hand-derived answers
```

- **`test/compare.mjs`** validates the Monte Carlo engine against
  `test/reference.py` (an independent Python implementation) on a synthetic
  seeded pool (`test/reference_out.json` — no real trade data anywhere in this
  repo): pass/breach/qualify rates within Monte Carlo error at 20k sims,
  deterministic edge cases exact, and the zero-edge control converging to the
  analytic e^(−T/a) floor.
- **`test/audit_math.mjs`** is the adversarial audit: deterministic identities
  (exact pass/breach days, the +$100 trailing lock tested with a discriminating
  pair that survives only if the lock is implemented), the renewal-economics
  formulas checked against independently-written chain simulations to 0.01%
  (including mixed breach/expiry failure and activation fees), the
  cost-adjusted bracket null verified as an algebraic identity, Wilson/t/erf
  primitives against textbook values, Apex's tier table + safety-net payout
  arithmetic to the dollar, the DLL liquidation semantics (including the case
  where liquidation *shields* the account from the trailing threshold), both
  firms' full multi-payout lifetime sequences against hand-computed schedules
  ($12,400 over exactly 6 Apex payouts; $8,775 over 5 LucidFlex payouts; the
  LucidPro profit-goal gate and buffer at $3,510 vs $2,610), and
  negative controls proving every new engine option is a byte-identical no-op
  at its defaults.
- **`src/build.sh`** reproduces `index.html` byte-for-byte from the readable
  sources in `src/`, so you can diff what you read against what you run.

## Data provenance

Prop-firm rules and prices were transcribed from Lucid Trading's and Apex
Trader Funding's live checkout pages and official help-center articles on
**2026-08-19** and re-verified on **2026-12-04**. Lucid is modeled at its
checkout default (Daily Loss Limit ON, standard consistency), which is also its
cheapest configuration. Firms change terms without notice — every figure is
editable in the UI, and the page tells you to re-verify before buying. Fields
that are estimates (not published anywhere) are flagged as such in the tool. Exchange
and NFA fees are from the published CME schedule; default commissions are a
retail-broker survey (all editable).

## Known limitations (the honest edges)

- Block-bootstrap resampling assumes your historical sessions remain
  representative — regime change breaks any backtest-based simulation.
- Trades are dated at entry; overnight exposure is invisible. Intraday
  strategies only.
- The intraday-trail model assumes each trade's peak precedes its trough (the
  conservative reading — a trade list cannot say which came first).
- Behavioral rules a trade list can't see are documented, not simulated: flat
  by 4:59 PM ET at Apex, no news straddling (a hard breach in funded
  LucidDaily), same-direction across stacked accounts, Apex's hedging and PA
  inactivity rules, Lucid's On Demand intraday payouts, Lucid's 60%-of-peak
  scaling DLL, and LucidDaily's max-daily-profit move to live.
- A LucidPro or LucidDaily account still open at the one-year mark retains value the lifetime
  metric doesn't count.
- Validated in Chromium; other browsers should work but are less tested.

## Repo layout

```
index.html          the whole tool, single file (open it / host it)
src/                readable sources + build.sh (rebuilds index.html exactly)
test/               Python reference, cross-validation, and the math audit
```

## Contributing

Corrections to firm rules (with a link or screenshot of the official source),
new firms, bug reports with a CSV that reproduces the issue, and additional
audit checks are all welcome. The bar for merging anything that touches the
engine: an exact hand-derived test in `test/audit_math.mjs` that fails without
the change and passes with it.

## Disclaimer

Not affiliated with Lucid Trading or Apex Trader Funding. Educational use only
— not financial advice. A Monte Carlo of a backtest describes the backtest,
not the future. Trading futures involves substantial risk of loss. MIT
licensed; bundled SheetJS (Apache-2.0) and html2canvas (MIT) — see LICENSE.
