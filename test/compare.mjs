// Validate the JS engine against the Python reference on the same pool.
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const E = require('../src/engine.js');

const ref = JSON.parse(fs.readFileSync(new URL('./reference_out.json', import.meta.url), 'utf8'));
const { sessions, maes, mean_gross } = ref.pool;
const pool = sessions.map((day, i) => day.map((g, k) => ({ g, m: Number.isFinite(maes[i][k]) ? maes[i][k] : null })));

const costMnq = 20.0;
const shift0 = mean_gross - costMnq;

// zeroEdgeShift must reproduce the Python shift to machine precision
const jsShift = E.zeroEdgeShift(pool, costMnq);
console.log('shift check:', Math.abs(jsShift - shift0) < 1e-9 ? 'OK' : `FAIL ${jsShift} vs ${shift0}`);

const N = 20000;
function evalCase(name, opts, refKey) {
  const r = E.simulateEval(pool, Object.assign({ nSims: N, nContracts: 2, costNq: costMnq }, opts));
  const p = ref[refKey];
  const dPass = Math.abs(r.passRate - p.pass_rate);
  const dBr = Math.abs(r.breachRate - p.breach_rate);
  // two independent 20k MC runs: sd of diff ~ sqrt(2*p*(1-p)/N) ~ 0.005 -> 3sd ~ 0.015
  const ok = dPass < 0.015 && dBr < 0.015;
  console.log(`${name}: JS pass ${(r.passRate * 100).toFixed(2)}% / py ${(p.pass_rate * 100).toFixed(2)}%  ` +
    `breach ${(r.breachRate * 100).toFixed(2)}% / ${(p.breach_rate * 100).toFixed(2)}%  ` +
    `medianDays ${r.medianDaysToPass} / ${p.median_days}  -> ${ok ? 'OK' : 'FAIL'}`);
  return ok;
}

let allOk = true;
allOk &= evalCase('eval MAE-off ', { breachMode: 'trade', seed: 11 }, 'eval_maeoff');
allOk &= evalCase('eval MAE-on  ', { breachMode: 'mae', seed: 12 }, 'eval_maeon');
allOk &= evalCase('eval zero-edge', { breachMode: 'trade', shift: shift0, seed: 13 }, 'eval_zeroedge');

const f = E.simulateFunded(pool, { nSims: N, nContracts: 2, costNq: costMnq, breachMode: 'mae', seed: 14 });
const pf = ref.funded;
{
  const ok = Math.abs(f.qualifyRate - pf.qualify_rate) < 0.015 &&
             Math.abs(f.blownRate - pf.blown_rate) < 0.015 &&
             Math.abs(f.avgPayout - pf.avg_payout) < 25;
  console.log(`funded       : JS qual ${(f.qualifyRate * 100).toFixed(2)}% / py ${(pf.qualify_rate * 100).toFixed(2)}%  ` +
    `blown ${(f.blownRate * 100).toFixed(2)}% / ${(pf.blown_rate * 100).toFixed(2)}%  ` +
    `avgPay $${f.avgPayout.toFixed(0)} / $${pf.avg_payout.toFixed(0)}  -> ${ok ? 'OK' : 'FAIL'}`);
  allOk &= ok;
}

// Deterministic edge cases (must match EXACTLY)
function edge(name, pool1, opts, want) {
  const r = E.simulateEval(pool1, Object.assign({ nSims: 100, nContracts: 1, costNq: 20 }, opts));
  const got = { pass: r.passRate, breach: r.breachRate, md: r.medianDaysToPass };
  const ok = got.pass === want.pass && got.breach === want.breach && got.md === want.md;
  console.log(`${name}: pass ${got.pass} breach ${got.breach} medianDays ${got.md}  -> ${ok ? 'OK' : 'FAIL'}`);
  return ok;
}
allOk &= edge('edge pass-day2', [[{ g: 4000, m: null }]], { breachMode: 'trade', seed: 1 }, { pass: 1, breach: 0, md: 2 });
allOk &= edge('edge breach   ', [[{ g: -2500, m: null }]], { breachMode: 'trade', seed: 1 }, { pass: 0, breach: 1, md: null });
allOk &= edge('edge MAE-on   ', [[{ g: 100, m: 2500 }]], { breachMode: 'mae', seed: 1 }, { pass: 0, breach: 1, md: null });
allOk &= edge('edge MAE-off  ', [[{ g: 100, m: 2500 }]], { breachMode: 'trade', seed: 1 }, { pass: 1, breach: 0, md: 38 });

const ef = E.simulateFunded([[{ g: 220, m: null }]], { nSims: 100, nContracts: 1, costNq: 20, breachMode: 'trade', seed: 1 });
{
  const ok = ef.qualifyRate === 1 && ef.avgPayout === 450 && ef.avgDaysToQualify === 5;
  console.log(`edge funded   : qual ${ef.qualifyRate} avgPay ${ef.avgPayout} days ${ef.avgDaysToQualify}  -> ${ok ? 'OK' : 'FAIL'}`);
  allOk &= ok;
}

// Optional-stopping sanity: zero-edge pass rate must be volatility-invariant-ish
// downward as trades shrink toward the e^(-T/a) = 22.3% continuum floor.
const tiny = [];
for (const day of pool) tiny.push(day.map(t => ({ g: (t.g - mean_gross) * 0.1 + 20, m: null })));
const rTiny = E.simulateEval(tiny, { nSims: 2000, nContracts: 2, costNq: 20, breachMode: 'trade', horizon: 3000, blockLength: 1, seed: 15 });
console.log(`zero-edge small-trade limit: pass ${(rTiny.passRate * 100).toFixed(1)}% (floor e^-T/a = 22.3%, must sit just above)`);
allOk &= rTiny.passRate > 0.20 && rTiny.passRate < 0.30;


// --- New-mode unit tests -------------------------------------------------
// EOD mode: a day of [-2100, +2200] dips below the floor intraday on the
// closed balance but ends positive -> survives under 'eod', breaches under 'trade'.
const dipPool = [[{ g: -2100, m: null }, { g: 2200, m: null }]];
const rEodDip = E.simulateEval(dipPool, { nSims: 50, nContracts: 1, costNq: 0, breachMode: 'eod', consistencyLimit: 1.0, seed: 1 });
const rTrdDip = E.simulateEval(dipPool, { nSims: 50, nContracts: 1, costNq: 0, breachMode: 'trade', consistencyLimit: 1.0, seed: 1 });
{
  const ok = rEodDip.breachRate === 0 && rEodDip.passRate === 1 && rTrdDip.breachRate === 1;
  console.log(`edge EOD-vs-trade: eod breach ${rEodDip.breachRate} pass ${rEodDip.passRate} | trade breach ${rTrdDip.breachRate}  -> ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) process.exit(1);
}
// EOD mode: a day ending at -2100 must still breach.
const rEodLoss = E.simulateEval([[{ g: -2100, m: null }]], { nSims: 50, nContracts: 1, costNq: 0, breachMode: 'eod', seed: 1 });
console.log(`edge EOD breach  : breach ${rEodLoss.breachRate}  -> ${rEodLoss.breachRate === 1 ? 'OK' : 'FAIL'}`);
if (rEodLoss.breachRate !== 1) process.exit(1);

// Degradation: shrink=0.1 multiplies every winner by exactly 0.9; losses untouched.
const dp = [[{ g: 100, m: 10 }, { g: -50, m: 60 }], [{ g: 200, m: 5 }]];
const dg = E.degradePool(dp, 0, 0.10, 99);
{
  const ok = dg[0][0].g === 90 && dg[0][1].g === -50 && dg[1][0].g === 180;
  console.log(`degrade shrink   : ${JSON.stringify(dg.flat().map(t => t.g))}  -> ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) process.exit(1);
}
// Degradation: wrAdj=-1 replaces ALL winners with sampled losses (win rate -> 0).
const dg2 = E.degradePool(dp, -1.0, 0, 99);
{
  const ok = dg2.flat().every(t => t.g <= 0);
  console.log(`degrade flip-all : ${JSON.stringify(dg2.flat().map(t => t.g))}  -> ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) process.exit(1);
}
console.log('NEW-MODE TESTS PASSED');

console.log(allOk ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED');
process.exit(allOk ? 0 : 1);
