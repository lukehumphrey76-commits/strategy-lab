// Independent math audit — fresh checks NOT used during development.
// Every test either (a) compares the engine to an exact hand-derived answer, or
// (b) is a negative control designed to FAIL if a specific defect exists.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const E = require('../src/engine.js');
const L = require('../src/analysis.js');

let fails = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`);
  if (!ok) fails++;
};
const approx = (a, b, tol) => Math.abs(a - b) <= tol;

/* ---------------------------------------------------------------- *
 * A. Deterministic identities on simulateEval — exact answers.
 * Identical sessions => bootstrap sampling is irrelevant; arithmetic is exact.
 * ---------------------------------------------------------------- */
{
  // +500 net/session -> equity hits the $3,000 target exactly on day 6.
  const pool = Array.from({ length: 40 }, () => [{ g: 530, m: 0 }]);
  const r = E.simulateEval(pool, { nSims: 200, nContracts: 1, costNq: 30, seed: 1 });
  check('A1 exact pass day (3000/500 = day 6)', r.passRate === 1 && r.medianDaysToPass === 6 && r.avgDaysToPass === 6,
    `pass ${r.passRate}, day ${r.medianDaysToPass}`);
}
{
  // -500 net/session vs $2,000 MLL -> breach exactly on day 4 (equity -2000 <= floor -2000).
  const pool = Array.from({ length: 40 }, () => [{ g: -470, m: 0 }]);
  const r = E.simulateEval(pool, { nSims: 200, nContracts: 1, costNq: 30, seed: 2 });
  check('A2 exact breach day (-2000/-500 = day 4)', r.breachRate === 1 && r.medianDaysToBreach === 4 && r.avgDaysToBreach === 4,
    `breach ${r.breachRate}, day ${r.medianDaysToBreach}`);
}
{
  // A3: the +$100 trailing LOCK, discriminating pair. Sequence +1100, +1100, -2000.
  // eodHwm after day 2 = 2200 -> uncapped floor = +200, capped floor = +100.
  // Day-3 candidate equity = +200: breaches WITHOUT the cap (200<=200), survives WITH it (200>100).
  // blockLength == pool length => the block bootstrap replays the pool in order, deterministically.
  const pool = [[{ g: 1130, m: 0 }], [{ g: 1130, m: 0 }], [{ g: -1970, m: 0 }]];
  const withLock = E.simulateEval(pool, { nSims: 50, nContracts: 1, costNq: 30, horizon: 3, blockLength: 3, ddLock: 100, seed: 3 });
  const noLock = E.simulateEval(pool, { nSims: 50, nContracts: 1, costNq: 30, horizon: 3, blockLength: 3, ddLock: 1e9, seed: 3 });
  check('A3 MLL lock at start+$100 (survive with cap, breach without)',
    withLock.breachRate === 0 && withLock.aliveRate === 1 && noLock.breachRate === 1,
    `capped breach ${withLock.breachRate}, uncapped breach ${noLock.breachRate}`);
}

/* ---------------------------------------------------------------- *
 * B. Renewal economics formula vs an INDEPENDENT sequential simulation.
 * Formula: E[attempts]=1/p; E[cost]=fee/p; E[sessions]=(1/p-1)*E[t_breach]+E[t_pass].
 * The chain sim below shares no code with the app-layer formula.
 * ---------------------------------------------------------------- */
{
  const p = 0.3, fee = 100, rng = E.mulberry32(7);
  const N = 300000;
  let costSum = 0, sessSum = 0;
  for (let i = 0; i < N; i++) {
    let cost = 0, sess = 0;
    for (;;) {
      cost += fee;
      if (rng() < p) { sess += 5 + Math.floor(rng() * 11); break; }   // pass: 5..15, mean 10
      sess += 2 + Math.floor(rng() * 7);                               // breach: 2..8, mean 5
    }
    costSum += cost; sessSum += sess;
  }
  const expCost = fee / p;                          // 333.33
  const expSess = (1 / p - 1) * 5 + 10;             // 21.667
  const simCost = costSum / N, simSess = sessSum / N;
  check('B1 renewal $-to-pass formula vs chain sim', approx(simCost, expCost, expCost * 0.005), `${simCost.toFixed(2)} vs ${expCost.toFixed(2)}`);
  check('B2 renewal sessions-to-pass formula vs chain sim', approx(simSess, expSess, expSess * 0.005), `${simSess.toFixed(3)} vs ${expSess.toFixed(3)}`);
}

/* ---------------------------------------------------------------- *
 * C. Cost-adjusted bracket null is exactly break-even (the placebo's foundation).
 * p* = (S+c)/(T+S) must satisfy p*(T-c) - (1-p*)(S+c) = 0 identically.
 * ---------------------------------------------------------------- */
{
  let worst = 0;
  for (const [T, S, c] of [[300, 150, 15.36], [200, 200, 8.4], [1000, 250, 22.3], [175, 525, 31.07]]) {
    const p = (S + c) / (T + S);
    worst = Math.max(worst, Math.abs(p * (T - c) - (1 - p) * (S + c)));
  }
  check('C1 cost-adjusted null zero-EV identity', worst < 1e-10, `max residual ${worst.toExponential(2)}`);
}

/* ---------------------------------------------------------------- *
 * D. Statistical primitives vs published/textbook values.
 * ---------------------------------------------------------------- */
{
  const [lo, hi] = E.wilsonCI(8, 10);
  check('D1 Wilson CI 8/10 vs literature (0.4902, 0.9433)', approx(lo, 0.4902, 0.002) && approx(hi, 0.9433, 0.002),
    `(${lo.toFixed(4)}, ${hi.toFixed(4)})`);
  check('D2 noise floor sqrt(2 ln N)', approx(L.noiseFloor(50), 2.7971, 1e-3) && approx(L.noiseFloor(500), 3.5255, 1e-3));
  // A&S 7.1.26 erf approximation: guaranteed |error| <= 1.5e-7, NOT exact at 0 — test the guarantee.
  check('D3 normCdf vs true values within the A&S 1.5e-7 guarantee',
    approx(L.normCdf(1.96), 0.97500210, 1.5e-7) && approx(L.normCdf(0), 0.5, 1.5e-7) &&
    approx(L.normCdf(-1), 0.15865525, 1.5e-7) && approx(L.normCdf(2.5), 0.99379033, 1.5e-7));
  const x = [2, 4, 4, 4, 5, 5, 7, 9];                                  // textbook set: mean 5, sample sd 2.138
  check('D4 tStat = mean/(sd/sqrt(n)) on textbook set', approx(L.tStat(x), 5 / (2.13809 / Math.sqrt(8)), 1e-3),
    L.tStat(x).toFixed(4));
}

/* ---------------------------------------------------------------- *
 * E. Funded engine: scaling tiers + payout arithmetic + consistency gate, all exact.
 * Net +250/contract/session. Tiers 2->3(@$1k)->4(@$2k) give daily P&L 500,500,750,750,1000...
 * ---------------------------------------------------------------- */
{
  const pool = Array.from({ length: 20 }, () => [{ g: 280, m: null }]);
  const base = { nSims: 100, nContracts: 4, costNq: 30, breachMode: 'trade', seed: 5 };
  const r = E.simulateFunded(pool, base);
  // Day 5: equity 3500, qual days 5, request min(2000, 0.5*3500)=1750, x0.9 = 1575.
  check('E1 tier ramp + payout exact (day 5, $1,575)',
    r.qualifyRate === 1 && r.avgPayout === 1575 && r.avgDaysToQualify === 5,
    `qual ${r.qualifyRate}, pay ${r.avgPayout}, day ${r.avgDaysToQualify}`);
  // With a 25% funded consistency cap: day 5 blocked (1000/3500=0.286>0.25),
  // day 6 allowed (1000/4500=0.222), request now capped at 2000 -> $1,800.
  const rc = E.simulateFunded(pool, { ...base, fundedConsistencyLimit: 0.25 });
  check('E2 funded consistency gate delays payout exactly one day ($1,800 on day 6)',
    rc.qualifyRate === 1 && rc.avgPayout === 1800 && rc.avgDaysToQualify === 6,
    `pay ${rc.avgPayout}, day ${rc.avgDaysToQualify}`);
}

/* ---------------------------------------------------------------- *
 * F. DLL soft breach: locks the session, never kills the account.
 * Trade 1 nets -160 (tripping a $150 DLL); trade 2 would net +940.
 * DLL on: only -160/day accrues, account survives all 10 days (alive, equity -1600).
 * DLL off: +780/day -> passes the eval on day 4. Sharp, fully deterministic contrast.
 * ---------------------------------------------------------------- */
{
  const pool = [[{ g: -130, m: null }, { g: 970, m: null }]];
  const base = { nSims: 100, nContracts: 1, costNq: 30, horizon: 10, blockLength: 1, breachMode: 'trade', seed: 6 };
  const on = E.simulateEval(pool, { ...base, dll: 150 });
  const off = E.simulateEval(pool, { ...base, dll: 0 });
  check('F1 DLL on: session locked, account alive at -$1,600',
    on.passRate === 0 && on.breachRate === 0 && on.aliveRate === 1 && on.avgFinalEquity === -1600,
    `alive ${on.aliveRate}, eq ${on.avgFinalEquity}`);
  check('F2 DLL off: same pool passes day 4', off.passRate === 1 && off.medianDaysToPass === 4,
    `pass ${off.passRate}, day ${off.medianDaysToPass}`);
  // Negative control (rule 4): dll:0 must be a byte-identical no-op vs omitting the option entirely.
  const omitted = E.simulateEval(pool, { nSims: 100, nContracts: 1, costNq: 30, horizon: 10, blockLength: 1, breachMode: 'trade', seed: 6 });
  check('F3 negative control: dll:0 === option omitted (exact)', JSON.stringify(off) === JSON.stringify(omitted));
}

/* ---------------------------------------------------------------- *
 * G. 50K-Flex invariance: the tier table must reproduce the published
 * 2/3/4-by-$1,000 rule exactly, and new engine options
 * at their defaults must not change the reference-validated behavior.
 * ---------------------------------------------------------------- */
{
  const cfg = L.getChallengeConfig('flex', 50000);
  // Dec 2026: Lucid's published Flex 50K scaling plan is still the original 2/3/4-by-$1,000 rule
  // (now carried as a tierTable); the DLL is modeled ON ($1,200, checkout default).
  check('G1 flex 50K config == published constants',
    JSON.stringify(cfg.tierTable.map(t => [t.thr, t.maxMini])) === '[[0,2],[1000,3],[2000,4]]' && cfg.tierTable.every(t => t.dll === 1200) &&
    cfg.target === 3000 && cfg.mll === 2000 && cfg.ddLock === 100 && cfg.dll === 1200 && cfg.evalDll === 1200 &&
    cfg.dayThr === 150 && cfg.needDays === 5 && cfg.minReq === 500 && cfg.maxReq === 2000 && cfg.split === 0.9 &&
    cfg.consistencyPct === 0.4 && cfg.maxPayouts === 5);
  // Direct's published MLL/DLL divergence at 100K/150K
  const d100 = L.getChallengeConfig('direct', 100000), d150 = L.getChallengeConfig('direct', 150000);
  check('G2 Direct MLL/DLL overrides (3500/2100, 5000/3000)',
    d100.mll === 3500 && d100.dll === 2100 && d150.mll === 5000 && d150.dll === 3000);
}

/* ---------------------------------------------------------------- *
 * H. Sampler sanity: right length, in-range, and blocks are contiguous runs.
 * ---------------------------------------------------------------- */
{
  const rng = E.mulberry32(99);
  const idx = E.sampleBlockIndices(200, 60, rng, 10);
  let contiguous = true;
  for (let i = 0; i < idx.length; i++) if (i % 10 !== 0 && idx[i] !== idx[i - 1] + 1) contiguous = false;
  check('H1 block sampler: length, range, contiguity',
    idx.length === 60 && idx.every(v => v >= 0 && v < 200) && contiguous);
}

/* ---------------------------------------------------------------- *
 * J. Apex mechanics — all exact, all discriminating.
 * ---------------------------------------------------------------- */
{
  // J1: intraday vs EOD trail, discriminating pair. Day 1: a scratch trade (net $0) whose
  // UNREALIZED run-up hit +$1,500. Day 2: a trade with $600 MAE.
  // Intraday trail: HWM ratcheted to 1500 on day 1 -> floor -500 -> day-2 worst -630 BREACHES.
  // EOD trail: HWM is the day-1 CLOSE (0) -> floor -2000 -> day 2 survives. Exact opposite outcomes.
  const pool = [[{ g: 30, m: 0, r: 1500 }], [{ g: -570, m: 600, r: 0 }]];
  const base = { nSims: 50, nContracts: 1, costNq: 30, horizon: 2, blockLength: 2, breachMode: 'mae', mll: 2000, ddLock: 1e15, target: 3000, seed: 8 };
  const intra = E.simulateEval(pool, { ...base, trailMode: 'intraday' });
  const eod = E.simulateEval(pool, { ...base, trailMode: 'eod' });
  check('J1 intraday trail ratchets on unrealized run-up (breach) vs EOD trail (survive)',
    intra.breachRate === 1 && intra.medianDaysToBreach === 2 && eod.breachRate === 0 && eod.aliveRate === 1,
    `intra breach ${intra.breachRate}@d${intra.medianDaysToBreach}, eod breach ${eod.breachRate}`);
}
{
  // J2: 30-day expiry. +$50/session can't reach $3,000 in 21 sessions -> every path expires
  // exactly at the deadline, fee lost, and its duration feeds the days-to-fail average.
  const pool = Array.from({ length: 30 }, () => [{ g: 80, m: 0, r: 0 }]);
  const r = E.simulateEval(pool, { nSims: 100, nContracts: 1, costNq: 30, deadline: 21, seed: 9 });
  check('J2 eval expiry: 100% expired exactly at session 21', r.expiredRate === 1 && r.passRate === 0 && r.breachRate === 0 && r.avgDaysToBreach === 21,
    `expired ${r.expiredRate}, daysToFail ${r.avgDaysToBreach}`);
}
{
  // J3: renewal economics with a MIXED failure mode (breach t=5 w.p. .35, expiry t=21 w.p. .25,
  // pass t=10 w.p. .4) + one-time activation on the pass — independent chain sim vs the formula
  // the app uses: cost = fee/p + act; sessions = (1/p - 1)*E[t|fail] + E[t|pass].
  const rng = E.mulberry32(11); const N = 300000, fee = 20, act = 59, p = 0.4;
  let costSum = 0, sessSum = 0;
  for (let i = 0; i < N; i++) {
    let cost = 0, sess = 0;
    for (;;) {
      cost += fee;
      const u = rng();
      if (u < p) { sess += 10; cost += act; break; }
      sess += (u < p + 0.35) ? 5 : 21;
    }
    costSum += cost; sessSum += sess;
  }
  const eFail = (0.35 * 5 + 0.25 * 21) / 0.6;                       // 11.667
  const expCost = fee / p + act;                                     // 109
  const expSess = (1 / p - 1) * eFail + 10;                          // 27.5
  check('J3 mixed breach/expiry renewal + activation vs chain sim',
    approx(costSum / N, expCost, expCost * 0.005) && approx(sessSum / N, expSess, expSess * 0.005),
    `cost ${(costSum / N).toFixed(2)} vs ${expCost}, sess ${(sessSum / N).toFixed(2)} vs ${expSess}`);
}
{
  // J4: Apex 50K PA end-to-end, fully deterministic: published tier table (2->3@$1.5k->4@$3k),
  // safety net $2,100, first-payout cap $1,500, 100% split. Net +$250/contract/session gives
  // daily P&L 500,500,500,750,750 -> equity 3,000 on day 5; requestable = min(1500, 3000-2100) = $900.
  const cfg = L.getAccountConfig('apex', 'intraday', 50000);
  const pool = Array.from({ length: 20 }, () => [{ g: 280, m: null, r: 0 }]);
  const r = E.simulateFunded(pool, {
    nSims: 100, nContracts: 4, costNq: 30, breachMode: 'mae', trailMode: 'intraday', seed: 12,
    mll: cfg.mll, ddLock: cfg.paDdLock, tierTable: cfg.tierTable, safetyNet: cfg.safetyNet,
    needDays: cfg.needDays, dayThr: cfg.dayThr, minReq: cfg.minReq, reqFrac: cfg.reqFrac,
    maxReq: cfg.maxReq, split: cfg.split,
  });
  check('J4 Apex PA: tier ramp + safety-net payout exact ($900 on day 5)',
    r.qualifyRate === 1 && r.avgPayout === 900 && r.avgDaysToQualify === 5,
    `qual ${r.qualifyRate}, pay ${r.avgPayout}, day ${r.avgDaysToQualify}`);
}
{
  // J5: per-tier DLL binds. 25K level-1 DLL is $500: trade 1 nets -$510 -> locked for the session,
  // trade 2 (+$940) never happens, no payout. Same pool with a $5,000 DLL: trade 2 executes,
  // day nets +$430 and qualifies immediately (needDays 1, thr $300). Discriminating and exact.
  const mk = dll => E.simulateFunded([[{ g: -480, m: null, r: 0 }, { g: 970, m: null, r: 0 }]], {
    nSims: 50, nContracts: 1, costNq: 30, breachMode: 'trade', horizon: 1, blockLength: 1, seed: 13,
    mll: 1000, ddLock: 100, tierTable: [{ thr: 0, maxMini: 1, dll }], safetyNet: 0,
    needDays: 1, dayThr: 300, minReq: 1, reqFrac: 1, maxReq: 1e9, split: 1,
  });
  const locked = mk(500), free = mk(5000);
  check('J5 tier-table DLL locks the session (no payout) vs high DLL (qualifies, $430)',
    locked.qualifyRate === 0 && locked.blownRate === 0 && free.qualifyRate === 1 && free.avgPayout === 430,
    `locked qual ${locked.qualifyRate}, free pay ${free.avgPayout}`);
}
{
  // J6: negative controls — every new engine option at its default must be a byte-identical no-op
  // (protects the reference-validated Lucid behavior).
  const pool = Array.from({ length: 15 }, (_, i) => [{ g: 100 + 40 * Math.sin(i), m: 60, r: 90 }]);
  const a = E.simulateEval(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 14 });
  const b = E.simulateEval(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 14, trailMode: 'eod', deadline: 0 });
  const fa = E.simulateFunded(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 15 });
  const fb = E.simulateFunded(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 15, trailMode: 'eod', tierTable: null, safetyNet: 0, cycleGoals: null });
  check('J6 negative control: new options at defaults are exact no-ops',
    JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(fa) === JSON.stringify(fb));
}

/* ---------------------------------------------------------------- *
 * K. Apex DLL liquidation semantics (real-time, incl. unrealized, at the limit).
 * ---------------------------------------------------------------- */
{
  const base = { nSims: 50, nContracts: 1, costNq: 30, horizon: 1, blockLength: 1, breachMode: 'mae', mll: 2000, ddLock: 1e15, seed: 21 };
  // K1: a trade with $730 unrealized MAE that would CLOSE at only -$160. Real-time DLL ($500)
  // liquidates at -$500 mid-excursion; the lock-mode DLL never fires (closed loss -160 < 500).
  const pool1 = [[{ g: -130, m: 700, r: 0 }]];
  const liq = E.simulateEval(pool1, { ...base, dll: 500, dllLiquidate: true });
  const lock = E.simulateEval(pool1, { ...base, dll: 500, dllLiquidate: false });
  check('K1 unrealized-MAE DLL trigger: liquidated at -$500 vs lock-mode day of -$160',
    liq.avgFinalEquity === -500 && liq.breachRate === 0 && lock.avgFinalEquity === -160,
    `liq ${liq.avgFinalEquity}, lock ${lock.avgFinalEquity}`);
  // K2: DLL shields the MLL. Floor -$600, DLL level -$500 sits ABOVE it: a $1,000 excursion is
  // cut at -$500 (alive) under liquidation, but breaches the account without it.
  const pool2 = [[{ g: -270, m: 970, r: 0 }]];
  const shield = E.simulateEval(pool2, { ...base, mll: 600, dll: 500, dllLiquidate: true });
  const noShield = E.simulateEval(pool2, { ...base, mll: 600, dll: 500, dllLiquidate: false });
  check('K2 DLL liquidation halts the excursion before the MLL (alive vs breached)',
    shield.breachRate === 0 && shield.avgFinalEquity === -500 && noShield.breachRate === 1,
    `shielded breach ${shield.breachRate}, unshielded ${noShield.breachRate}`);
  // K3: closed loss beyond the limit is clamped AT the limit (no MAE data at all).
  const pool3 = [[{ g: -770, m: null, r: 0 }]];
  const clamp = E.simulateEval(pool3, { ...base, dll: 500, dllLiquidate: true });
  const noClamp = E.simulateEval(pool3, { ...base, dll: 500, dllLiquidate: false });
  check('K3 closed-loss clamp at -$500 vs full -$800 in lock mode',
    clamp.avgFinalEquity === -500 && noClamp.avgFinalEquity === -800,
    `clamp ${clamp.avgFinalEquity}, lock ${noClamp.avgFinalEquity}`);
  // K4: negative control — dllLiquidate:false must be byte-identical to omitting the option.
  const a = E.simulateEval(pool1, { ...base, dll: 500 });
  check('K4 negative control: dllLiquidate default is an exact no-op', JSON.stringify(a) === JSON.stringify(lock));
}

/* ---------------------------------------------------------------- *
 * L. Lifetime payout model — fully deterministic, hand-derived sequences.
 * ---------------------------------------------------------------- */
{
  // L1: Apex 50K, +$250/contract/session (tiers 2->3@$1.5k->4@$3k => daily P&L 500,500,500,750,750,
  // then 750,750,1000,1000,1000 per cycle...). Hand-derived full 6-payout sequence with the real
  // EOD-line caps [1500,1500,2000,2500,2500,3000] (asserted in L2c), $2,100 safety net, 100% split, consistency 50% per cycle:
  //   d5:  equity 3000, avail 900   -> pay  $900   d10: equity 6600-cycle, cap 1500 -> $1,500
  //   d15: cap 2000 -> $2,000       d20: cap 2500 -> $2,500
  //   d25: cap 2500 -> $2,500       d30: cap 3000 -> $3,000, PA completes (6 payouts)
  //   TOTAL = $12,400, exactly 6 payouts, first on day 5.
  const cfg = L.getAccountConfig('apex', 'intraday', 50000);
  const pool = Array.from({ length: 20 }, () => [{ g: 280, m: null, r: 0 }]);
  const r = E.simulateFunded(pool, {
    nSims: 60, nContracts: 4, costNq: 30, breachMode: 'mae', trailMode: 'intraday', seed: 31,
    horizon: 60, payoutMode: 'life', payoutCaps: [1500, 1500, 2000, 2500, 2500, 3000], maxPayouts: 6,
    mll: cfg.mll, ddLock: cfg.paDdLock, tierTable: cfg.tierTable, safetyNet: cfg.safetyNet,
    needDays: cfg.needDays, dayThr: cfg.dayThr, minReq: cfg.minReq, reqFrac: cfg.reqFrac,
    split: cfg.split, fundedConsistencyLimit: 0.5, dllLiquidate: true,
  });
  check('L1 Apex 50K full 6-payout life exact ($12,400, 6 payouts, closes)',
    r.expLifetimeIncome === 12400 && r.avgPayoutsCollected === 6 && r.completedRate === 1 && r.avgDaysToQualify === 5,
    `total ${r.expLifetimeIncome}, n ${r.avgPayoutsCollected}, done ${r.completedRate}`);
}
{
  // L2: Lucid Flex 50K (Dec 2026 rules), same +$250/contract feed asking for 4 contracts. Published
  // scaling plan 2 -> 3 @$1k -> 4 @$2k by prior-EOD profit, 5 days >= $150, request 50% <= $2,000,
  // 90% split, no buffer, positive cycle profit, account moves live after 5 payouts.
  //   d1-5: 500,500,750,750,1000 -> equity 3500, request min(2000, 1750) = 1750 -> $1,575, eq 1750
  //   d6-10: tier 3 then 4 -> 750,1000x4 -> eq 6500, request 2000 -> $1,800, eq 4500
  //   d15/20/25: 4 contracts, request 2000 each -> $1,800 x 3; 5th payout on d25 closes it.
  //   TOTAL = $8,775, exactly 5 payouts, completed.
  const cfg = L.getAccountConfig('lucid', 'flex', 50000);
  const pool = Array.from({ length: 20 }, () => [{ g: 280, m: null, r: 0 }]);
  const r = E.simulateFunded(pool, {
    nSims: 60, nContracts: 4, costNq: 30, breachMode: 'trade', seed: 32,
    horizon: 40, payoutMode: 'life', payoutCaps: cfg.payoutCaps, maxPayouts: cfg.maxPayouts,
    mll: cfg.mll, ddLock: cfg.paDdLock, tierTable: cfg.tierTable, dll: cfg.dll, cycleGoals: cfg.cycleGoals,
    needDays: cfg.needDays, dayThr: cfg.dayThr, minReq: cfg.minReq,
    reqFrac: cfg.reqFrac, maxReq: cfg.maxReq, split: cfg.split, safetyNet: cfg.safetyNet,
  });
  check('L2 Lucid Flex 50K life exact ($8,775, 5 payouts, moves live)',
    r.expLifetimeIncome === 8775 && r.avgPayoutsCollected === 5 && r.completedRate === 1 && r.avgDaysToQualify === 5,
    `total ${r.expLifetimeIncome}, n ${r.avgPayoutsCollected}, done ${r.completedRate}`);
}
{
  // L2b: LucidPro 50K — per-cycle profit goal gate + MLL+$100 buffer + 40% funded consistency.
  // 2 contracts at +$250 = +$500/day, full size (no scaling). Buffer $2,100, caps 2,000 then 2,500.
  //   d1-2 fail consistency (100%, 50%); d3 passes it but 1500 - 2100 < $500 min; d6 eq 3000 ->
  //   request 900 -> $810, eq 2100. Each later cycle: 3 days to clear 40% -> eq 3600, request 1500
  //   -> $1,350. Over 12 sessions: d6, d9, d12 -> $3,510, 3 payouts.
  // Discriminating twin: a $2,000 cycle goal delays cycle 2 to d10 (request 2000 -> $1,800):
  //   $810 + $1,800 = $2,610, 2 payouts. Exact.
  const cfg = L.getAccountConfig('lucid', 'pro', 50000);
  const pool = Array.from({ length: 20 }, () => [{ g: 280, m: null, r: 0 }]);
  const run = goals => E.simulateFunded(pool, {
    nSims: 60, nContracts: 2, costNq: 30, breachMode: 'trade', seed: 34,
    horizon: 12, payoutMode: 'life', payoutCaps: cfg.payoutCaps, maxPayouts: cfg.maxPayouts || 0,
    mll: cfg.mll, ddLock: cfg.paDdLock, tierTable: cfg.tierTable, dll: cfg.dll, cycleGoals: goals,
    needDays: cfg.needDays, dayThr: cfg.dayThr, minReq: cfg.minReq, reqFrac: cfg.reqFrac,
    maxReq: cfg.maxReq, split: cfg.split, safetyNet: cfg.safetyNet, fundedConsistencyLimit: cfg.consistencyPct,
  });
  const a = run(cfg.cycleGoals), b = run([2000]);
  check('L2b LucidPro 50K goal gate + buffer exact ($3,510 x3 vs $2,610 x2 with a $2k goal)',
    cfg.safetyNet === 2100 && cfg.cycleGoals[0] === 500 &&
    a.expLifetimeIncome === 3510 && a.avgPayoutsCollected === 3 && b.expLifetimeIncome === 2610 && b.avgPayoutsCollected === 2,
    `goal500 ${a.expLifetimeIncome}/${a.avgPayoutsCollected}, goal2000 ${b.expLifetimeIncome}/${b.avgPayoutsCollected}`);
}
{
  // L2c: Apex cap ladders are per family (Dec 2026): EOD keeps the L1 ladder, intraday differs.
  const eod = L.getAccountConfig('apex', 'eod', 50000).payoutCaps;
  const intra = L.getAccountConfig('apex', 'intraday', 50000).payoutCaps;
  check('L2c Apex 50K payout caps per family',
    JSON.stringify(eod) === '[1500,1500,2000,2500,2500,3000]' && JSON.stringify(intra) === '[1500,2000,2500,2500,3000,3000]');
}
{
  // L3: negative control — payoutMode:'first' must be byte-identical to omitting the new options.
  const pool = Array.from({ length: 15 }, (_, i) => [{ g: 100 + 40 * Math.sin(i), m: 60, r: 90 }]);
  const a = E.simulateFunded(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 33 });
  const b = E.simulateFunded(pool, { nSims: 300, nContracts: 2, costNq: 20, seed: 33, payoutMode: 'first', payoutCaps: null, maxPayouts: 0 });
  check('L3 negative control: life-mode options at defaults are exact no-ops', JSON.stringify(a) === JSON.stringify(b));
}

console.log(fails === 0 ? '\nAUDIT CLEAN — all independent checks passed' : `\nAUDIT FAILED — ${fails} check(s) failed`);
process.exit(fails ? 1 : 0);
