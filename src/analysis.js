/* =========================================================================
 * Strategy Lab — instrument library, realistic friction, backtest-cost
 * detection, and the professional assessment computations.
 * Pure functions; no DOM. Ships alongside the validated engine.js.
 *
 * Friction facts (per side, USD), verified Aug 2026:
 *   Exchange + NFA fees — TradeStation published schedule.
 *   Broker commissions  — retail survey (MetroTrade/NinjaTrader tier).
 * Both are editable defaults in the UI; the numbers here are the seed.
 * ======================================================================= */
(function (root) {
  'use strict';

  // family: 'mini' | 'micro' | 'full'; each instrument names its 1/10 sibling.
  // exch = exchange + clearing + NFA per side (hard fact). comm = broker default.
  const INSTRUMENTS = {
    NQ:  { name: 'E-mini Nasdaq-100',   pt: 20,     tick: 0.25,    tickVal: 5.00,  fam: 'mini',  micro: 'MNQ', exch: 1.39, comm: 1.29 },
    MNQ: { name: 'Micro Nasdaq-100',    pt: 2,      tick: 0.25,    tickVal: 0.50,  fam: 'micro', mini: 'NQ',   exch: 0.36, comm: 0.39 },
    ES:  { name: 'E-mini S&P 500',      pt: 50,     tick: 0.25,    tickVal: 12.50, fam: 'mini',  micro: 'MES', exch: 1.39, comm: 1.29 },
    MES: { name: 'Micro S&P 500',       pt: 5,      tick: 0.25,    tickVal: 1.25,  fam: 'micro', mini: 'ES',   exch: 0.36, comm: 0.39 },
    YM:  { name: 'E-mini Dow',          pt: 5,      tick: 1.0,     tickVal: 5.00,  fam: 'mini',  micro: 'MYM', exch: 1.39, comm: 1.29 },
    MYM: { name: 'Micro Dow',           pt: 0.5,    tick: 1.0,     tickVal: 0.50,  fam: 'micro', mini: 'YM',   exch: 0.36, comm: 0.39 },
    RTY: { name: 'E-mini Russell 2000', pt: 50,     tick: 0.10,    tickVal: 5.00,  fam: 'mini',  micro: 'M2K', exch: 1.39, comm: 1.29 },
    M2K: { name: 'Micro Russell 2000',  pt: 5,      tick: 0.10,    tickVal: 0.50,  fam: 'micro', mini: 'RTY',  exch: 0.36, comm: 0.39 },
    GC:  { name: 'Gold',                pt: 100,    tick: 0.10,    tickVal: 10.00, fam: 'full',  micro: 'MGC', exch: 1.66, comm: 1.29 },
    MGC: { name: 'Micro Gold',          pt: 10,     tick: 0.10,    tickVal: 1.00,  fam: 'micro', mini: 'GC',   exch: 1.11, comm: 0.39 },
    CL:  { name: 'Crude Oil',           pt: 1000,   tick: 0.01,    tickVal: 10.00, fam: 'full',  micro: 'MCL', exch: 1.51, comm: 1.29 },
    MCL: { name: 'Micro Crude Oil',     pt: 100,    tick: 0.01,    tickVal: 1.00,  fam: 'micro', mini: 'CL',   exch: 0.51, comm: 0.39 },
    '6E':{ name: 'Euro FX',             pt: 125000, tick: 0.00005, tickVal: 6.25,  fam: 'full',  micro: 'M6E', exch: 1.61, comm: 1.29 },
    M6E: { name: 'Micro Euro FX',       pt: 12500,  tick: 0.0001,  tickVal: 1.25,  fam: 'micro', mini: '6E',   exch: 0.24, comm: 0.39 },
  };

  // Slippage presets (ticks per side). A breakout/stop entry slips more than a
  // limit fill; the tool cannot see order type per trade, so this is the lever.
  const SLIP_PRESETS = {
    optimistic:   { label: 'Optimistic (limit fills)',        ticks: 0.5 },
    realistic:    { label: 'Realistic retail (1 tick/side)',  ticks: 1.0 },
    conservative: { label: 'Conservative (1.5 ticks/side)',   ticks: 1.5 },
  };

  /* -----------------------------------------------------------------------
   * Lucid Trading challenge library — every current account size, across
   * every current challenge family, sourced Aug 2026 from Lucid's own
   * support.lucidtrading.com articles (cited per field below). Fields not
   * published anywhere are extrapolated from the one size Lucid DOES publish
   * a full schedule for ($50K) using the stated rule/scaling, and flagged
   * `sourced:false` so the UI can say so — never presented as confirmed.
   * ------------------------------------------------------------------- */

  // Target/MLL/contract-cap grid: identical across LucidFlex, LucidPro and
  // LucidDaily (confirmed independently on each family's own checkout page).
  // LucidDirect's MLL diverges at 100K/150K — overridden
  // per-family below. maxMini is the contract cap in minis (micros = x10).
  const LUCID_SIZE_GRID = {
    25000:  { target: 1250, mll: 1000, maxMini: 2 },
    50000:  { target: 3000, mll: 2000, maxMini: 4 },
    100000: { target: 6000, mll: 3000, maxMini: 6 },
    150000: { target: 9000, mll: 4500, maxMini: 10 },
  };
  const LUCID_SIZES = Object.keys(LUCID_SIZE_GRID).map(Number).sort((a, b) => a - b);

  // Every family shares the same MLL "lock at start+$100" trailing mechanic
  // (confirmed on Flex/Pro/Daily/Direct's own drawdown articles — worded
  // identically on each), so ddLock is a flat 100 everywhere.
  const LUCID_DD_LOCK = 100;

  // Payout-qualifying mechanics ($ threshold per qualifying day, request cap,
  // request floor) are published in full only for the $50K account; scaled
  // here proportionally to account size for the others (sourced:false).
  // needDays is set per family from each product's own headline claim
  // ("daily payouts" / "3-day payout cycles" / Flex's published 5 days) —
  // the exact number for Direct is not published, so it defaults to Flex's
  // confirmed 5.
  function scaledPayout(size, needDays) {
    const k = size / 50000;
    return { needDays, dayThr: Math.round(150 * k), minReq: Math.round(500 * k), reqFrac: 0.5, maxReq: Math.round(2000 * k) };
  }

  // LucidMaxx does not exist as a current Lucid product — removed after checking against live checkout
  // pages (Aug 2026). The four families below were re-verified the same way: fee defaults are the
  // real one-time-payment checkout price (with Lucid's own standing "VAULT" coupon applied) for each
  // size, confirmed identical whether or not the optional Daily Loss Limit toggle is on — DLL only
  // changes the separate account-reset fee (cheaper with DLL on), which this tool doesn't model, so
  // the toggle has no bearing on the eval-fee number used here.
  const LUCID_CHALLENGES = {
    flex: {
      name: 'LucidFlex', evalRequired: true,
      consistencyStage: 'eval', consistencyPct: 0.50,       // support: lucidflex-evaluation-account; confirmed on checkout card
      dllStage: 'optional', dllBySize: { 25000: null, 50000: null, 100000: null, 150000: null },  // checkout toggle ($600/$1,200/$1,800/$2,700 if enabled), off by default — simulated off here to match
      minTradeDays: 0, needDays: 5,
      split: 0.90,                                           // support: lucidflex-funded-account
      feeDefault: { 25000: 50, 50000: 90, 100000: 171, 150000: 250 },   // checkout price w/ coupon, Aug 2026
      notes: 'Most flexible: no funded consistency. The Daily Loss Limit is an optional checkout add-on ($600/$1,200/$1,800/$2,700 by size), off by default — this run assumes it’s off, same as the checkout default; turning it on lowers the account-reset fee, which isn’t modeled here.',
    },
    pro: {
      name: 'LucidPro', evalRequired: true,
      consistencyStage: 'funded', consistencyPct: 0.40,      // support: lucidpro-consistency-percentage (post Nov-28-2025 rate)
      dllStage: 'optional', dllBySize: { 25000: null, 50000: null, 100000: null, 150000: null },  // checkout toggle ($600/$1,200/$1,800/$2,700 if enabled), off by default — NOT mandatory as earlier assumed
      minTradeDays: 0, needDays: 3, needDaysSourced: false,   // "pass in one day"; payout cadence inferred from "3-day payout cycles" marketing, not an official rules page
      split: 0.90,
      feeDefault: { 25000: 71, 50000: 115, 100000: 180, 150000: 246 },  // checkout price w/ coupon, Aug 2026
      notes: '40% consistency applies at the FUNDED stage, not the eval — opposite of Flex. The Daily Loss Limit is an optional checkout add-on ($600/$1,200/$1,800/$2,700 by size), off by default — not mandatory, despite an earlier support-article read suggesting otherwise; turning it on lowers the account-reset fee, which isn’t modeled here.',
    },
    daily: {
      name: 'LucidDaily', evalRequired: true,
      consistencyStage: 'eval', consistencyPct: 0.50,        // support: luciddaily-evaluation; confirmed on checkout card
      dllStage: 'optional', dllBySize: { 25000: null, 50000: null, 100000: null, 150000: null },  // checkout toggle ($600/$1,200/$1,800/$2,700 if enabled), off by default
      minTradeDays: 0, needDays: 1, needDaysSourced: false,   // payout cadence inferred from the product's own "daily payouts" framing
      split: 0.90,
      feeDefault: { 25000: 68, 50000: 94, 100000: 157, 150000: 222 },   // checkout price w/ coupon, Aug 2026
      notes: 'Eval drawdown (EOD vs intraday) is a checkout choice — modeled here at EOD, the closer match to Flex’s defaults. The Daily Loss Limit is a separate optional checkout add-on ($600/$1,200/$1,800/$2,700 by size), off by default — turning it on lowers the account-reset fee, which isn’t modeled here. Funded accounts always use intraday drawdown regardless of eval choice.',
    },
    direct: {
      name: 'LucidDirect', evalRequired: false,               // support: general-faq ("no evaluation stage")
      mllOverride: { 100000: 3500, 150000: 5000 },             // support: luciddirect-drawdown; confirmed on checkout card
      consistencyStage: 'funded', consistencyPct: 0.20,       // support: general-faq; confirmed on checkout card
      dllStage: 'funded', dllBySize: { 25000: null, 50000: 1200, 100000: 2100, 150000: 3000 },  // "below initial trail" DLL, confirmed on checkout card
      minTradeDays: 0, needDays: 5,
      split: 0.90,
      feeDefault: { 25000: 230, 50000: 361, 100000: 490, 150000: 585 },  // instant-funding fee, checkout price w/ coupon, Aug 2026
      notes: 'No evaluation — pay an instant-funding fee instead of an eval fee, and start on the funded simulation directly. Stricter 20% consistency. The DLL above is the flat "below initial trail" amount only — once the account trails above its initial level Lucid switches to a dynamic 60%-of-peak-EOD-balance limit that this tool doesn’t model, so treat the DLL here as a floor, not the whole rule.',
    },
  };
  const LUCID_CHALLENGE_KEYS = Object.keys(LUCID_CHALLENGES);

  // Merge a Lucid family + size into one flat config the engine calls can consume directly.
  function getChallengeConfig(familyKey, size) {
    const fam = LUCID_CHALLENGES[familyKey]; if (!fam) return null;
    const grid = LUCID_SIZE_GRID[size]; if (!grid) return null;
    const mll = (fam.mllOverride && fam.mllOverride[size] != null) ? fam.mllOverride[size] : grid.mll;
    const dll = fam.dllBySize ? (fam.dllBySize[size] || 0) : 0;
    const payout = scaledPayout(size, fam.needDays);
    const k = size / 50000;
    return {
      firmKey: 'lucid', firmName: 'Lucid Trading',
      familyKey, size, name: fam.name, evalRequired: fam.evalRequired,
      target: grid.target, mll, maxMini: grid.maxMini, fundedMaxMini: grid.maxMini,
      ddLock: LUCID_DD_LOCK, evalDdLock: LUCID_DD_LOCK, paDdLock: LUCID_DD_LOCK,
      trailMode: 'eod', evalDeadline: 0, breachModeOverride: null,
      consistencyStage: fam.consistencyStage, consistencyPct: fam.consistencyPct,
      dllStage: fam.dllStage, dll, evalDll: fam.evalRequired ? dll : 0, dllSourced: fam.dllSourced !== false,
      minTradeDays: fam.minTradeDays,
      needDays: payout.needDays, dayThr: payout.dayThr, minReq: payout.minReq, reqFrac: payout.reqFrac, maxReq: payout.maxReq,
      needDaysSourced: fam.needDaysSourced !== false,
      split: fam.split, safetyNet: 0, tierTable: null, maxPayouts: null, payoutCaps: null,
      // Lucid: max 5 funded accounts per household across ALL programs (support:
      // maximum-number-of-accounts); trade copiers permitted, same-direction only.
      maxAccounts: 5,
      tierStartMini: Math.max(1, Math.round(2 * k)), tierStepDollars: Math.round(1000 * k), tierMaxMini: grid.maxMini,
      fee: (fam.feeDefault && fam.feeDefault[size]) || 150, feeSourced: fam.feeSourced !== false,
      activationFee: 0,
      pricingModel: fam.pricingModel || 'flat',
      notes: fam.notes,
    };
  }

  /* -----------------------------------------------------------------------
   * Apex Trader Funding — full current lineup, transcribed from live checkout
   * cards (user-supplied, Aug 2026) plus Apex's own help-center articles for
   * the mechanics (intraday/EOD trailing definitions, scaling levels with
   * per-level DLLs, payout caps, safety net, 50% consistency).
   * All 4 families share the size grid; they differ in drawdown mechanic
   * (intraday vs EOD trail), eval DLL, fees, and activation fee. The
   * "no-activation" variants have identical RULES to their siblings — only
   * the fee structure moves (dearer eval, free PA activation).
   * Evals: one-time fee, active 30 days (~21 trading sessions), NO resets —
   * expiry is a failed attempt. Min 1 day to pass, no eval consistency rule.
   * PAs: 50% consistency at payout, 100% split, $500 min request, safety net
   * = drawdown+$100 must remain, first-request cap per size, payouts every 5
   * qualifying days, PA closes after 6 payouts (only the FIRST payout is
   * modeled here — same objective as the Lucid module).
   * ------------------------------------------------------------------- */
  const APEX_SIZE_GRID = {
    25000:  { target: 1500, mll: 1000, evalMini: 4,  paMini: 2 },
    50000:  { target: 3000, mll: 2000, evalMini: 6,  paMini: 4 },
    100000: { target: 6000, mll: 3000, evalMini: 8,  paMini: 6 },
    150000: { target: 9000, mll: 4000, evalMini: 12, paMini: 10 },
  };
  // PA scaling levels (help center, "Scaling Levels PA Explained"): profit
  // thresholds -> contract cap AND daily loss limit for the next session.
  const APEX_TIERS = {
    25000:  [{ thr: 0, maxMini: 1, dll: 500 }, { thr: 1000, maxMini: 2, dll: 500 }, { thr: 2000, maxMini: 2, dll: 1250 }],
    50000:  [{ thr: 0, maxMini: 2, dll: 1000 }, { thr: 1500, maxMini: 3, dll: 1000 }, { thr: 3000, maxMini: 4, dll: 2000 }, { thr: 6000, maxMini: 4, dll: 3000 }],
    100000: [{ thr: 0, maxMini: 3, dll: 1750 }, { thr: 2000, maxMini: 4, dll: 1750 }, { thr: 3000, maxMini: 5, dll: 1750 }, { thr: 5000, maxMini: 6, dll: 2500 }, { thr: 10000, maxMini: 6, dll: 3500 }],
    150000: [{ thr: 0, maxMini: 4, dll: 2500 }, { thr: 2000, maxMini: 5, dll: 2500 }, { thr: 3000, maxMini: 7, dll: 2500 }, { thr: 5000, maxMini: 10, dll: 3000 }, { thr: 10000, maxMini: 10, dll: 4000 }],
  };
  // Full payout-cap schedule by request number 1-6, per size (EOD payouts article's table; its
  // 25K/150K entries match the intraday article's examples, so the table is shared across families).
  const APEX_PAYOUT_CAPS = {
    25000:  [1000, 1000, 1000, 1000, 1000, 1000],
    50000:  [1500, 1500, 2000, 2500, 2500, 3000],
    100000: [2000, 2500, 2500, 3000, 4000, 4000],
    150000: [2500, 3000, 3000, 3000, 4000, 5000],
  };
  // Qualifying-day minimum profit, per family per size (the two articles differ).
  const APEX_DAYTHR = {
    intraday: { 25000: 100, 50000: 200, 100000: 250, 150000: 300 },
    eod:      { 25000: 100, 50000: 250, 100000: 300, 150000: 350 },
  };
  const APEX_EVAL_DLL = { 25000: 500, 50000: 1000, 100000: 1500, 150000: 2000 };  // EOD-trail evals only
  // 30 calendar days of eval life ~= 21 trading sessions (documented approximation).
  const APEX_EVAL_DEADLINE = 21;

  // Fees: five-pack per-attempt price where a pack exists (the realistic
  // marginal cost given 30-day expiry + no resets), else the one-pack price.
  // All from live checkout with Apex's standing coupon, Aug 2026.
  const APEX_FAMILIES = {
    intraday: {
      name: 'Apex Intraday Trail', trailMode: 'intraday', evalDllOn: false,
      fee: { 25000: 14.99, 50000: 19, 100000: 35, 150000: 49 },
      activation: { 25000: 59, 50000: 59, 100000: 59, 150000: 59 },
      notes: 'Cheapest evals in the lineup, but the drawdown threshold ratchets in REAL TIME on unrealized open-trade highs — strategies with deep intra-trade excursions breach it far more often than an EOD trail. $59 PA activation.',
    },
    eod: {
      name: 'Apex EOD Trail', trailMode: 'eod', evalDllOn: true,
      fee: { 25000: 39, 50000: 49, 100000: 89, 150000: 179 },
      activation: { 25000: 119, 50000: 139, 100000: 149, 150000: 159 },
      notes: 'Drawdown threshold moves only on closing balances (same mechanic as Lucid), gentler on volatile intraday strategies — priced accordingly. Eval stage carries a hard daily loss limit. Higher activation fee.',
    },
    intradayNoAct: {
      name: 'Apex Intraday Trail (no-activation)', trailMode: 'intraday', evalDllOn: false,
      fee: { 25000: 59, 50000: 49, 100000: 59, 150000: 159 },
      activation: { 25000: 0, 50000: 0, 100000: 0, 150000: 0 },
      notes: 'Identical rules to Apex Intraday Trail — dearer eval, free PA activation. Wins when you expect to pass in few attempts; the standard variant wins when you expect to burn several evals first.',
    },
    eodNoAct: {
      name: 'Apex EOD Trail (no-activation)', trailMode: 'eod', evalDllOn: true,
      fee: { 25000: 89, 50000: 109, 100000: 159, 150000: 249 },
      activation: { 25000: 0, 50000: 0, 100000: 0, 150000: 0 },
      notes: 'Identical rules to Apex EOD Trail — dearer eval, free PA activation. Same few-attempts-vs-many-attempts trade as the intraday no-activation variant.',
    },
  };
  const APEX_FAMILY_KEYS = Object.keys(APEX_FAMILIES);

  function getApexConfig(familyKey, size) {
    const fam = APEX_FAMILIES[familyKey]; if (!fam) return null;
    const grid = APEX_SIZE_GRID[size]; if (!grid) return null;
    const dayThr = APEX_DAYTHR[fam.trailMode][size];
    return {
      firmKey: 'apex', firmName: 'Apex Trader Funding',
      familyKey, size, name: fam.name, evalRequired: true,
      target: grid.target, mll: grid.mll, maxMini: grid.evalMini, fundedMaxMini: grid.paMini,
      // Apex evals trail with NO +$100 lock (they lock only at the target level, which a passing
      // account never trades past); PAs lock at start+$100, same as Lucid.
      ddLock: 100, evalDdLock: 1e15, paDdLock: 100,
      trailMode: fam.trailMode, evalDeadline: APEX_EVAL_DEADLINE,
      // Apex enforces the threshold in real time on unrealized equity — no breach-basis ambiguity.
      breachModeOverride: 'mae',
      // Apex DLLs are monitored in real time (incl. unrealized) and auto-liquidate AT the limit —
      // confirmed in the daily-loss-limit help article; Lucid's are EOD-assessed locks instead.
      dllLiquidate: true,
      consistencyStage: 'funded', consistencyPct: 0.50,
      dllStage: fam.evalDllOn ? 'eval+funded' : 'funded',
      dll: 0, evalDll: fam.evalDllOn ? APEX_EVAL_DLL[size] : 0, dllSourced: true,
      minTradeDays: 1,
      needDays: 5, dayThr, minReq: 500, reqFrac: 1.0, maxReq: APEX_PAYOUT_CAPS[size][0], payoutCaps: APEX_PAYOUT_CAPS[size],
      needDaysSourced: true,
      split: 1.0, safetyNet: grid.mll + 100, tierTable: APEX_TIERS[size], maxPayouts: 6,
      // Apex: up to 20 active PAs per household, copy trading across your own PAs explicitly
      // allowed (help center: how-many-paid-funded-accounts), same-direction only, unlimited evals.
      maxAccounts: 20,
      tierStartMini: grid.paMini, tierStepDollars: 0, tierMaxMini: grid.paMini,   // unused when tierTable set
      fee: fam.fee[size], feeSourced: true,
      activationFee: fam.activation[size],
      pricingModel: 'flat',
      notes: fam.notes,
    };
  }

  /* ---- unified firm registry ---- */
  const FIRMS = {
    lucid: { name: 'Lucid Trading', familyKeys: LUCID_CHALLENGE_KEYS, families: LUCID_CHALLENGES, sizes: LUCID_SIZES, getConfig: getChallengeConfig },
    apex:  { name: 'Apex Trader Funding', familyKeys: APEX_FAMILY_KEYS, families: APEX_FAMILIES, sizes: LUCID_SIZES, getConfig: getApexConfig },
  };
  const FIRM_KEYS = Object.keys(FIRMS);
  function getAccountConfig(firmKey, familyKey, size) {
    const f = FIRMS[firmKey]; if (!f) return null;
    return f.getConfig(familyKey, size);
  }

  function detectInstrument(symbolName, pointValue) {
    const s = String(symbolName || '').toUpperCase().replace(/[@\s]/g, '');
    // longest-key-first so MNQ matches before NQ, M2K before none, etc.
    const keys = Object.keys(INSTRUMENTS).sort((a, b) => b.length - a.length);
    for (const k of keys) if (s.includes(k)) return k;
    // fall back to point value (ambiguous: 50→ES, 5→YM, etc. — best guess)
    const pv = Number(pointValue);
    const byPv = { 20: 'NQ', 2: 'MNQ', 50: 'ES', 5: 'YM', 100: 'GC', 1000: 'CL', 125000: '6E', 10: 'MGC' };
    if (byPv[pv]) return byPv[pv];
    return null;
  }

  // Round-turn cost for ONE mini-equivalent, executed as mini or micro.
  // 10 micros = 1 mini exposure; micro tickVal = mini/10 so slippage matches,
  // but micros pay 10× the commission+exchange (rule 17: only commission fails
  // to scale — here comm+exch per contract is the fixed part).
  function rtCostPerMiniEquiv(inst, execAs, slipTicks) {
    const I = INSTRUMENTS[inst];
    if (!I) return NaN;
    const miniKey = I.fam === 'micro' ? I.mini : inst;
    const microKey = I.fam === 'micro' ? inst : I.micro;
    if (execAs === 'micro' && microKey && INSTRUMENTS[microKey]) {
      const M = INSTRUMENTS[microKey];
      return 10 * 2 * (M.comm + M.exch) + 10 * 2 * slipTicks * M.tickVal;
    }
    const B = INSTRUMENTS[miniKey] || I;   // the mini/full base
    return 2 * (B.comm + B.exch) + 2 * slipTicks * B.tickVal;
  }

  // What the BACKTEST already charged, per mini-equivalent round turn.
  // Prefer the realized totals (Slippage Paid + Commission Paid ÷ trades);
  // fall back to the Settings config strings.
  function backtestChargedRT(settings, saTotals, nTrades, srcInst) {
    const I = INSTRUMENTS[srcInst];
    const perContractToMiniEquiv = (I && I.fam === 'micro') ? 10 : 1;   // micro trade list → ×10 for mini-equiv
    let slip = NaN, comm = NaN, source = 'none';
    if (saTotals && nTrades > 0 && isFinite(saTotals.slippagePaid) && isFinite(saTotals.commissionPaid)) {
      // totals are in source-contract dollars over all trades (1 contract each here)
      slip = saTotals.slippagePaid / nTrades;
      comm = saTotals.commissionPaid / nTrades;
      source = 'realized totals';
    } else if (settings) {
      const parseMoney = v => { const m = String(v || '').match(/([\d.]+)\s*\$|\$\s*([\d.]+)|([\d.]+)/); return m ? Number(m[1] || m[2] || m[3]) : NaN; };
      const cRaw = parseMoney(settings['Commission']);
      const sRaw = parseMoney(settings['Slippage']);
      // config strings are per side per contract
      comm = isFinite(cRaw) ? cRaw * 2 : NaN;
      slip = isFinite(sRaw) ? sRaw * 2 : NaN;
      source = 'settings config';
    }
    const perContractRT = (isFinite(slip) ? slip : 0) + (isFinite(comm) ? comm : 0);
    return { rtPerSourceContract: perContractRT, rtPerMiniEquiv: perContractRT * perContractToMiniEquiv, source, slip, comm, hadData: isFinite(slip) || isFinite(comm) };
  }

  /* ---------------- statistics ---------------- */
  const sum = a => a.reduce((x, y) => x + y, 0);
  const mean = a => a.length ? sum(a) / a.length : NaN;
  function std(a) { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(sum(a.map(x => (x - m) ** 2)) / (a.length - 1)); }
  function tStat(a) { const s = std(a); return s > 0 ? mean(a) / (s / Math.sqrt(a.length)) : NaN; }
  function mode(vals, tol) {   // densest cluster center for near-bracket values
    if (!vals.length) return NaN;
    const s = [...vals].sort((x, y) => x - y);
    let best = s[0], bestN = 0;
    for (let i = 0; i < s.length; i++) {
      let j = i, c = 0;
      while (j < s.length && s[j] - s[i] <= tol) { c++; j++; }
      if (c > bestN) { bestN = c; best = mean(s.slice(i, j)); }
    }
    return best;
  }
  // Normal CDF for two-sided p from z
  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
  function erf(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function bootstrapMeanCI(x, sims, seed) {
    const rng = mulberry32(seed || 42);
    const n = x.length, out = new Array(sims);
    for (let s = 0; s < sims; s++) { let acc = 0; for (let i = 0; i < n; i++) acc += x[(rng() * n) | 0]; out[s] = acc / n; }
    out.sort((a, b) => a - b);
    return [out[Math.floor(0.025 * sims)], out[Math.floor(0.975 * sims)]];
  }
  const noiseFloor = N => Math.sqrt(2 * Math.log(Math.max(2, N)));

  /* ---------------- the assessment ---------------- */
  // trades: [{min, profit(net-of-backtest, source $), mae, dir, exitSig}]
  // srcInst, execInst friction already resolved; grossAdd = backtest-charged RT
  // per source contract (added back to recover gross for the geometry null).
  function assess(trades, opts) {
    const o = Object.assign({ variantCount: 1, realizedRT: 0, backtestRT: 0, tpDollars: null, slDollars: null }, opts);
    const p = trades.map(t => t.profit);
    const dt = trades.map(t => t.min);
    const n = p.length;
    const netMean = mean(p), sd = std(p);
    const wins = p.filter(x => x > 0), losses = p.filter(x => x < 0);
    const winRate = wins.length / n;
    const pf = losses.length ? sum(wins) / Math.abs(sum(losses)) : Infinity;
    const perTradeT = tStat(p);

    // daily
    const byDay = new Map();
    trades.forEach(t => { const d = Math.floor(t.min / 1440); byDay.set(d, (byDay.get(d) || 0) + t.profit); });
    const daily = [...byDay.values()];
    const dailyT = tStat(daily);
    const dailySharpe = std(daily) > 0 ? mean(daily) / std(daily) : NaN;
    const floor = noiseFloor(o.variantCount);

    // yearly
    const byYear = new Map();
    trades.forEach(t => { const y = new Date(t.min * 60000).getUTCFullYear(); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(t.profit); });
    const years = [...byYear.keys()].sort();
    const yearly = years.map(y => { const a = byYear.get(y); return { year: y, net: sum(a), n: a.length, avg: mean(a), t: tStat(a) }; });
    const yearsPositive = yearly.filter(y => y.net > 0).length;

    // halves (chronological)
    const idx = trades.map((t, i) => i).sort((a, b) => dt[a] - dt[b]);
    const half = Math.floor(n / 2);
    const h1 = idx.slice(0, half).map(i => p[i]), h2 = idx.slice(half).map(i => p[i]);
    const halves = { h1: { n: h1.length, avg: mean(h1), t: tStat(h1) }, h2: { n: h2.length, avg: mean(h2), t: tStat(h2) } };

    // win-rate geometry (rule 3): infer target/stop, test bracket-resolved subset
    let geometry = null;
    const T = o.tpDollars || mode(wins, Math.max(20, mean(wins) * 0.05));
    const S = o.slDollars || Math.abs(mode(losses, Math.max(20, Math.abs(mean(losses)) * 0.05)));
    if (isFinite(T) && isFinite(S) && T > 0 && S > 0) {
      const nullRate = S / (T + S);
      // bracket-resolved = trades landing near +T or -S
      const tolT = Math.max(30, T * 0.08), tolS = Math.max(30, S * 0.08);
      const resolvedIdx = [];
      p.forEach((x, i) => { if (Math.abs(x - T) <= tolT || Math.abs(x + S) <= tolS) resolvedIdx.push(i); });
      const resolved = resolvedIdx.map(i => p[i]);
      const rWins = resolved.filter(x => x > 0).length, rN = resolved.length;
      const c = o.realizedRT;                     // cost the win must clear
      const nullC = (S + c) / (T + S);            // cost-adjusted null
      const pHat = rN ? rWins / rN : NaN;
      const se = rN ? Math.sqrt(nullC * (1 - nullC) / rN) : NaN;
      const z = rN ? (pHat - nullC) / se : NaN;
      geometry = { T, S, nullRate, nullC, resolvedN: rN, resolvedShare: rN / n, resolvedWin: pHat, z, headlineMatchesNull: Math.abs(winRate - nullRate) < 0.01, resolvedIdx, tolT, tolS };
    }

    // exit-mix economics
    let exitMix = null;
    if (trades.some(t => t.exitSig)) {
      const m = new Map();
      trades.forEach(t => { const k = t.exitSig || 'unknown'; if (!m.has(k)) m.set(k, []); m.get(k).push(t.profit); });
      exitMix = [...m.entries()].map(([k, a]) => ({ sig: k, n: a.length, avg: mean(a), net: sum(a), win: a.filter(x => x > 0).length / a.length }))
        .sort((x, y) => y.n - x.n);
    }

    // direction / drift flag
    const longN = trades.filter(t => t.dir === 'LONG').length, shortN = trades.filter(t => t.dir === 'SHORT').length;
    const oneSided = longN === 0 || shortN === 0;

    // MAE stats (for prop sizing)
    const maes = trades.map(t => t.mae).filter(x => x != null && isFinite(x));
    const maeStat = maes.length ? { coverage: maes.length / n, mean: mean(maes), p90: quantile(maes, 0.9), max: Math.max(...maes) } : null;

    // max closed-trade drawdown (chronological)
    let eq = 0, peak = 0, maxDD = 0;
    idx.forEach(i => { eq += p[i]; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, peak - eq); });

    // gross/cost screen (rule 17)
    const grossPerTrade = netMean + o.backtestRT;          // add back what backtest charged
    const grossCost = o.realizedRT > 0 ? grossPerTrade / o.realizedRT : Infinity;
    const netReal = grossPerTrade - o.realizedRT;           // expectancy restated to real-market friction

    // expectancy CI (bootstrap)
    const ci = bootstrapMeanCI(p, 4000, 7);

    return {
      n, netMean, netReal, sd, winRate, pf, perTradeT, dailyT, dailySharpe, floor, variantCount: o.variantCount,
      tradingDays: byDay.size, yearly, yearsPositive, yearsTotal: years.length, halves,
      geometry, exitMix, longN, shortN, oneSided, maeStat, maxDD, grossPerTrade, grossCost, expectancyCI: ci,
      dateMin: Math.min(...dt), dateMax: Math.max(...dt),
    };
  }
  function quantile(arr, q) { const s = [...arr].sort((a, b) => a - b); const i = q * (s.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo); }

  /* ---------------- geometry placebo panel ----------------
   * Seeded coin-flip placebo, same session/day structure, same bracket
   * (target/stop) and same real-market costs as the live strategy.
   * Bracket-resolved trades are replayed as a fair coin at the cost-adjusted
   * null rate; non-bracket exits (time/VWAP/etc.) are held at their REAL
   * observed value, restated to real friction — there is no price series to
   * say what a random entry would have produced there, so this placebo is
   * conservative: it hands the placebo trader any genuine edge in those exits.
   * Rule 4 (program memory): a control must be able to fail. This one can —
   * a strategy whose edge really is bracket geometry will not beat it.
   * ------------------------------------------------------------------- */
  function dayStats(vals, mins) {
    const m = mean(vals);
    const byDay = new Map();
    for (let i = 0; i < vals.length; i++) { const d = Math.floor(mins[i] / 1440); byDay.set(d, (byDay.get(d) || 0) + vals[i]); }
    return { mean: m, dailyT: tStat([...byDay.values()]) };
  }
  function runGeometryPlacebo(trades, geometry, opts) {
    const o = Object.assign({ seeds: 50, seed: 777, realizedRT: 0, backtestRT: 0 }, opts);
    if (!geometry || geometry.resolvedN < 30) return null;
    const { T, S, nullC, resolvedIdx } = geometry;
    const resolvedSet = new Set(resolvedIdx);
    const mins = trades.map(t => t.min);
    const realVals = trades.map(t => t.profit + o.backtestRT - o.realizedRT);   // restated to real friction
    const realStat = dayStats(realVals, mins);

    const seedMeans = [], seedDailyT = [];
    for (let sIdx = 0; sIdx < o.seeds; sIdx++) {
      const rng = mulberry32((o.seed + sIdx * 104729) >>> 0);
      const synth = new Array(trades.length);
      for (let i = 0; i < trades.length; i++) {
        if (resolvedSet.has(i)) {
          const win = rng() < nullC;
          synth[i] = win ? (T - o.realizedRT) : -(S + o.realizedRT);
        } else {
          synth[i] = realVals[i];
        }
      }
      const st = dayStats(synth, mins);
      seedMeans.push(st.mean); seedDailyT.push(st.dailyT);
    }
    const beatMean = seedMeans.filter(m => m >= realStat.mean).length;
    const beatT = seedDailyT.filter(t => t >= realStat.dailyT).length;
    const pValueMean = (beatMean + 1) / (o.seeds + 1);      // add-one smoothing, standard permutation convention
    const pValueT = (beatT + 1) / (o.seeds + 1);
    const avgSeedMean = mean(seedMeans), sdSeedMean = std(seedMeans);
    return {
      seeds: o.seeds, resolvedShare: geometry.resolvedShare,
      realMean: realStat.mean, realDailyT: realStat.dailyT,
      placeboMean: avgSeedMean, placeboMeanSd: sdSeedMean,
      placeboMeanRange: [Math.min(...seedMeans), Math.max(...seedMeans)],
      pValueMean, pValueT, beatMean, beatT,
      z: sdSeedMean > 0 ? (realStat.mean - avgSeedMean) / sdSeedMean : NaN,
      passes: pValueT < 0.05,
    };
  }

  /* ---------------- S-E tier score ----------------
   * A single letter grade for "easy to read at a glance", backed by a
   * transparent 0-100 point breakdown across the same criteria the
   * strategy-verdict deploy bar uses, so the grade and the detailed
   * checklist never disagree. Hard gates (trade count, negative real-friction
   * expectancy) cap the tier regardless of how the rest scores — a good
   * t-stat cannot buy back a strategy that loses money after real costs.
   * ------------------------------------------------------------------- */
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const TIER_CUTS = [['S', 85], ['A', 70], ['B', 55], ['C', 40], ['D', 20], ['E', -Infinity]];
  function tierScore(a, placebo) {
    const pfPts = clamp01((a.pf - 1.00) / 0.30) * 20;
    const floorMargin = a.floor > 0 ? (a.dailyT - a.floor) / a.floor : (a.dailyT > 0 ? 1 : 0);
    const tPts = clamp01(floorMargin) * 30;
    const yrFrac = a.yearsTotal ? a.yearsPositive / a.yearsTotal : 0;
    const yrPts = clamp01((yrFrac - 0.5) / 0.5) * 15;
    const gcPts = clamp01((a.grossCost - 1) / (5 - 1)) * 15;
    const pbPts = placebo ? clamp01((0.05 - placebo.pValueT) / 0.05) * 20 : 10;   // neutral half-credit, no bracket to test

    let score = pfPts + tPts + yrPts + gcPts + pbPts;
    const notes = [];
    if (a.oneSided) { score *= 0.95; notes.push('one-sided (directional) haircut applied — some of the score may be market drift'); }

    let tier;
    if (a.n < 100) { tier = 'D'; notes.unshift(`capped: only ${a.n} trades — statistics are noise below ~100`); }
    else if (!isFinite(a.netReal) || a.netReal <= 0) { tier = 'E'; notes.unshift('negative expectancy at real-market friction'); }
    else { tier = TIER_CUTS.find(([, cut]) => score >= cut)[0]; }

    return {
      tier, score: Math.round(Math.max(0, score)),
      subScores: { pf: pfPts, dailyT: tPts, years: yrPts, grossCost: gcPts, placebo: pbPts },
      max: { pf: 20, dailyT: 30, years: 15, grossCost: 15, placebo: 20 },
      notes,
    };
  }

  const api = { INSTRUMENTS, SLIP_PRESETS, detectInstrument, rtCostPerMiniEquiv, backtestChargedRT, assess, noiseFloor, tStat, mean, std, normCdf, runGeometryPlacebo, tierScore,
                LUCID_CHALLENGES, LUCID_CHALLENGE_KEYS, LUCID_SIZE_GRID, LUCID_SIZES, getChallengeConfig,
                APEX_FAMILIES, APEX_FAMILY_KEYS, APEX_SIZE_GRID, getApexConfig,
                FIRMS, FIRM_KEYS, getAccountConfig };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StrategyLab = api;
})(typeof self !== 'undefined' ? self : this);
