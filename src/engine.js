/* =========================================================================
 * Lucid 50K Flex — Monte Carlo engine (JavaScript port)
 * Faithful port of the notebook's simulate_lucidflex / simulate_funded,
 * plus an exactly-demeaned zero-edge control.
 *
 * Data model: sessions = array of sessions (in date order, INCLUDING
 * zero-trade weekdays as empty arrays); each session is an array of trades;
 * each trade is {g: grossPnlPerNqEquiv, m: maePerNqEquiv (>=0) or null}.
 * ======================================================================= */
(function (root) {
  'use strict';

  // --- Deterministic PRNG (mulberry32) ---------------------------------
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randInt(rng, n) { return Math.floor(rng() * n); }

  function wilsonCI(successes, n, z) {
    z = z || 1.96;
    if (n === 0) return [NaN, NaN];
    const p = successes / n;
    const denom = 1 + z * z / n;
    const center = (p + z * z / (2 * n)) / denom;
    const margin = (z / denom) * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, center - margin), Math.min(1, center + margin)];
  }

  // Moving-block bootstrap (same semantics as the notebook)
  function sampleBlockIndices(nRows, horizon, rng, blockLength) {
    if (nRows <= 0) throw new Error('The session pool is empty.');
    const block = Math.max(1, Math.min(Math.floor(blockLength), nRows));
    if (block === 1) {
      const out = new Array(horizon);
      for (let i = 0; i < horizon; i++) out[i] = randInt(rng, nRows);
      return out;
    }
    const out = [];
    while (out.length < horizon) {
      const start = randInt(rng, nRows - block + 1);
      for (let j = 0; j < block; j++) out.push(start + j);
    }
    return out.slice(0, horizon);
  }

  // Exact demean shift so that mean net P&L per trade is zero:
  // net = (g - shift - costNq) * n ; shift = mean(g) - costNq  =>  mean(net) = 0
  function zeroEdgeShift(sessions, costNq) {
    let s = 0, n = 0;
    for (const day of sessions) for (const t of day) { s += t.g; n += 1; }
    if (n === 0) return 0;
    return s / n - costNq;
  }

  function percentile(sortedArr, q) {
    if (sortedArr.length === 0) return NaN;
    const idx = q * (sortedArr.length - 1);
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return sortedArr[lo];
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
  }
  function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN; }

  /* --------------------------------------------------------------------
   * Degradation (port of apply_day_degradation): shrink winners only;
   * flip a share of winners into sampled historical losses (g and m both).
   * ------------------------------------------------------------------ */
  function degradePool(pool, wrAdj, pnlShrink, seed) {
    const out = pool.map(day => day.map(t => ({ g: t.g, m: t.m, r: t.r })));
    if (!wrAdj && !pnlShrink) return out;
    const winners = [], losses = [];
    let total = 0;
    for (let r = 0; r < out.length; r++) {
      for (let j = 0; j < out[r].length; j++) {
        total++;
        if (out[r][j].g > 0) winners.push([r, j]);
        else if (out[r][j].g < 0) losses.push([r, j]);
      }
    }
    if (pnlShrink > 0) {
      for (const [r, j] of winners) out[r][j].g *= (1 - pnlShrink);
    }
    if (wrAdj < 0 && winners.length && losses.length) {
      const rng = mulberry32(seed);
      const nFlip = Math.min(Math.round(Math.abs(wrAdj) * total), winners.length);
      // partial Fisher-Yates: choose nFlip winners without replacement
      const idx = winners.map((_, i) => i);
      for (let i = 0; i < nFlip; i++) {
        const swap = i + randInt(rng, idx.length - i);
        const tmp = idx[i]; idx[i] = idx[swap]; idx[swap] = tmp;
        const [dr, dj] = winners[idx[i]];
        const [sr, sj] = losses[randInt(rng, losses.length)];
        out[dr][dj].g = out[sr][sj].g;
        out[dr][dj].m = out[sr][sj].m;
        out[dr][dj].r = out[sr][sj].r;
      }
    }
    return out;
  }

  /* --------------------------------------------------------------------
   * EVALUATION ENGINE  (port of simulate_lucidflex, extended for Apex)
   * opts: { nSims, nContracts, costNq, horizon, blockLength, target, mll,
   *         ddLock, consistencyLimit, minTradeDays, breachMode, shift, seed,
   *         dll, trailMode, deadline }
   * breachMode: 'mae'   — intraday unrealized MAE + closed-trade balance
   *             'trade' — closed-trade balance after every trade (notebook default)
   *             'eod'   — closing balance only, checked once per session
   * trailMode:  'eod'      — the HWM the MLL trails off updates at session close (Lucid, Apex EOD)
   *             'intraday' — the HWM ratchets in REAL TIME on unrealized open-trade highs (Apex
   *                          Intraday Trail), sourced from each trade's run-up (t.r, per mini-equiv;
   *                          falls back to the closed gross when run-up is absent, which understates
   *                          the trail). Within a trade the peak is assumed to come BEFORE the
   *                          trough — the conservative ordering, since a trade list can't say which
   *                          came first. Peaks are gross (no cost deduction: fees hit at close).
   * deadline:   0 = none. >0 = the eval EXPIRES after this many sessions (Apex: 30 calendar days
   *             ≈ 21 trading sessions, no resets) — an expired attempt is a FAILED attempt whose
   *             fee is lost, counted separately (expired/expiredRate) but pushed into the same
   *             days-to-fail array as breaches, because that's what renewal economics needs.
   * ------------------------------------------------------------------ */
  function simulateEval(sessions, opts) {
    const o = Object.assign({
      nSims: 10000, nContracts: 1, costNq: 20, horizon: 60, blockLength: 10,
      target: 3000, mll: 2000, ddLock: 100, consistencyLimit: 0.5,
      minTradeDays: 0, breachMode: 'mae', shift: 0, seed: 42, dll: 0,
      trailMode: 'eod', deadline: 0,
      // dllLiquidate=false (Lucid): DLL assessed on closed P&L; the tripping trade's full loss
      // stands, trading locks for the session. dllLiquidate=true (Apex): DLL monitored in REAL TIME
      // including unrealized losses and positions are auto-liquidated AT the limit — the day's loss
      // is bounded at -DLL, it can trigger on a trade's MAE even if that trade would have recovered,
      // and liquidation can SHIELD the account by halting an excursion before it reaches the
      // trailing threshold (whichever level sits higher is hit first on the way down).
      dllLiquidate: false,
    }, opts);
    const rng = mulberry32(o.seed);
    const n = o.nContracts, cost = o.costNq, shift = o.shift;
    const useMae = o.breachMode === 'mae';
    const perTrade = o.breachMode !== 'eod';
    const intraTrail = o.trailMode === 'intraday';

    let passed = 0, failDd = 0, alive = 0, expired = 0;
    const daysToPass = [], daysToBreach = [], maxDds = [], finalEq = [];

    for (let s = 0; s < o.nSims; s++) {
      let equity = 0, eodHwm = 0, simMaxDd = 0, tradeDays = 0;
      let outcome = null;
      const completedDayPnls = [];
      const sampled = sampleBlockIndices(sessions.length, o.horizon, rng, o.blockLength);

      for (let d = 0; d < sampled.length; d++) {
        const trades = sessions[sampled[d]];
        const sessionStart = equity;
        if (trades.length > 0) tradeDays += 1;

        let floor = eodHwm - o.mll;
        if (floor > o.ddLock) floor = o.ddLock;

        for (let k = 0; k < trades.length; k++) {
          const t = trades[k];

          // Intraday trail: ratchet the HWM on this trade's unrealized peak FIRST (the
          // conservative ordering), then re-derive the floor before any breach test.
          if (intraTrail) {
            const peak = equity + (t.r != null && isFinite(t.r) ? t.r : Math.max(0, t.g - shift)) * n;
            if (peak > eodHwm) eodHwm = peak;
            floor = eodHwm - o.mll;
            if (floor > o.ddLock) floor = o.ddLock;
          }

          // Real-time DLL liquidation level (day-relative -DLL as an account-equity level). On an
          // adverse excursion the HIGHER of (dllTrig, floor) is hit first: if the DLL level sits
          // above the MLL floor, liquidation fires first and shields the account.
          const dllTrig = (o.dll && o.dllLiquidate) ? sessionStart - o.dll : -Infinity;

          // Optional intraday breach on unrealized MAE
          if (useMae && t.m != null && isFinite(t.m)) {
            const worst = equity - (t.m + cost) * n;
            if (dllTrig > floor && worst <= dllTrig) {
              simMaxDd = Math.max(simMaxDd, eodHwm - dllTrig);
              equity = dllTrig;              // auto-liquidated at the limit; day over, account alive
              break;
            }
            if (worst <= floor) {
              simMaxDd = Math.max(simMaxDd, eodHwm - worst);
              equity = floor;
              outcome = 'fail_dd';
              daysToBreach.push(d + 1);
              break;
            }
          }

          const candidate = equity + (t.g - shift - cost) * n;
          if (o.dllLiquidate && o.dll && candidate - sessionStart <= -o.dll && dllTrig > floor) {
            // closed loss beyond the DLL: the position would have been liquidated AT the limit
            simMaxDd = Math.max(simMaxDd, eodHwm - dllTrig);
            equity = dllTrig;
            break;
          }
          if (perTrade && candidate <= floor) {
            simMaxDd = Math.max(simMaxDd, eodHwm - candidate);
            equity = floor;
            outcome = 'fail_dd';
            daysToBreach.push(d + 1);
            break;
          }
          equity = candidate;
          simMaxDd = Math.max(simMaxDd, eodHwm - equity);
          if (intraTrail && equity > eodHwm) {
            eodHwm = equity;
            floor = Math.min(eodHwm - o.mll, o.ddLock);
          }

          // Real-time pass check after each closed trade
          const curDayPnl = equity - sessionStart;
          let highest = curDayPnl > 0 ? curDayPnl : 0;
          for (const p of completedDayPnls) if (p > highest) highest = p;
          const consistency = equity > 0 ? highest / equity : Infinity;
          if (equity >= o.target && tradeDays >= o.minTradeDays &&
              consistency <= o.consistencyLimit) {
            outcome = 'pass';
            daysToPass.push(d + 1);
            break;
          }

          // Daily loss limit: a SOFT breach — Lucid's own docs describe this as EOD-assessed and
          // "restricted from trading until next session," not an account-ending event like the MLL.
          // Modeled by ending today's trade loop early (remaining trades this session never happen);
          // the outer day-loop continues normally into tomorrow. No outcome is set here on purpose.
          if (o.dll && curDayPnl <= -o.dll) break;
        }

        if (outcome === 'fail_dd' || outcome === 'pass') break;
        // EOD-close-only breach: test the closing balance once per session
        if (!perTrade && equity <= floor) {
          simMaxDd = Math.max(simMaxDd, eodHwm - equity);
          equity = floor;
          failDd++;
          maxDds.push(simMaxDd);
          finalEq.push(equity);
          daysToBreach.push(d + 1);
          outcome = 'fail_dd_eod';
          break;
        }
        if (equity > eodHwm) eodHwm = equity;
        completedDayPnls.push(equity - sessionStart);

        // Eval expiry (Apex: one-time 30-day evals, no resets) — a failed attempt, fee lost.
        if (o.deadline && d + 1 >= o.deadline) {
          outcome = 'expired';
          daysToBreach.push(d + 1);
          break;
        }
      }
      if (outcome === 'fail_dd_eod') continue;

      if (outcome === 'pass') passed++;
      else if (outcome === 'fail_dd') failDd++;
      else if (outcome === 'expired') expired++;
      else alive++;
      maxDds.push(simMaxDd);
      finalEq.push(equity);
    }

    daysToPass.sort((a, b) => a - b);
    daysToBreach.sort((a, b) => a - b);
    maxDds.sort((a, b) => a - b);
    return {
      nSims: o.nSims, passed, failDd, alive, expired,
      passRate: passed / o.nSims,
      passCI: wilsonCI(passed, o.nSims),
      breachRate: failDd / o.nSims,
      aliveRate: alive / o.nSims,
      expiredRate: expired / o.nSims,
      medianDaysToPass: daysToPass.length ? percentile(daysToPass, 0.5) : null,
      avgDaysToPass: daysToPass.length ? mean(daysToPass) : null,
      medianDaysToBreach: daysToBreach.length ? percentile(daysToBreach, 0.5) : null,
      avgDaysToBreach: daysToBreach.length ? mean(daysToBreach) : null,
      avgMaxDd: mean(maxDds),
      p95MaxDd: percentile(maxDds, 0.95),
      avgFinalEquity: mean(finalEq),
      costNq: cost, nContracts: n,
    };
  }

  /* --------------------------------------------------------------------
   * FUNDED ENGINE  (port of simulate_funded, incl. scaling tiers; extended
   * for Apex PAs)
   * New opts vs the Lucid original:
   *   trailMode  — 'eod' (default, Lucid & Apex EOD) | 'intraday' (Apex
   *                Intraday Trail; same peak-first run-up mechanic as the
   *                eval engine, ddLock still caps the floor at start+$100).
   *   tierTable  — null (default: linear Lucid tiers) or an array of
   *                {thr, maxMini, dll} rows sorted by thr ascending (Apex
   *                scaling levels). Picked once per session from the prior
   *                close's profit; sets BOTH the contract cap and the DLL
   *                for that session.
   *   safetyNet  — profit floor that must REMAIN in the account after a
   *                payout (Apex: drawdown + $100). Requestable = reqFrac x
   *                equity - safetyNet, capped at maxReq. 0 = none (Lucid).
   * ------------------------------------------------------------------ */
  function simulateFunded(sessions, opts) {
    const o = Object.assign({
      nSims: 10000, nContracts: 1, costNq: 20, horizon: 20, blockLength: 5,
      mll: 2000, ddLock: 100, dayThr: 150, needDays: 5,
      minReq: 500, reqFrac: 0.5, maxReq: 2000, split: 0.9,
      breachMode: 'mae', shift: 0, seed: 42, useTiers: true,
      tierStartMini: 2, tierStepDollars: 1000, tierMaxMini: 4,
      dll: 0, fundedConsistencyLimit: Infinity,
      trailMode: 'eod', tierTable: null, safetyNet: 0,
      dllLiquidate: false,                    // see simulateEval — same semantics, tier-table DLLs included
      // payoutMode 'first' (default): sim ends at the first payout — the original, reference-
      // validated objective. 'life': the account keeps trading through the whole horizon, taking a
      // payout every time it qualifies — equity is DEBITED by the gross request, the qualifying-day
      // count and the consistency window RESET each cycle (Apex: "since your last payout"), the
      // per-request cap comes from payoutCaps[n] when provided (Apex's rising schedule), and after
      // maxPayouts payouts (Apex: 6) the account closes with its winnings banked. Collected payouts
      // are safe forever — blowing up later loses future income, never banked income.
      payoutMode: 'first', payoutCaps: null, maxPayouts: 0,
      // cycleGoals — null (none) or an array of per-cycle net-profit goals indexed by payout number
      // (last entry repeats): a payout is only allowed once profit SINCE THE LAST PAYOUT reaches the
      // goal (LucidPro "minimum profit goal", LucidDirect "payout profit goal", and the Flex/Daily
      // "positive net profit in the cycle" rule as a $1 goal).
      cycleGoals: null,
    }, opts);
    const rng = mulberry32(o.seed);
    const cost = o.costNq, shift = o.shift;
    const useMae = o.breachMode === 'mae';
    const perTrade = o.breachMode !== 'eod';
    const intraTrail = o.trailMode === 'intraday';

    const lifeMode = o.payoutMode === 'life';
    let qualified = 0, blown = 0, notYet = 0, cappedSessions = 0;
    const payouts = [], daysToQualify = [], maxDds = [];
    const lifeTotals = [], lifeCounts = [];

    for (let s = 0; s < o.nSims; s++) {
      let equity = 0, eodHwm = 0, simMaxDd = 0;
      let dayPnls = [];
      let blownFlag = false, qualFlag = false, justPaid = false;
      let totalPaid = 0, nPay = 0, cycleBase = 0;
      const sampled = sampleBlockIndices(sessions.length, o.horizon, rng, o.blockLength);

      for (let d = 0; d < sampled.length; d++) {
        // Scaling tier from prior-EOD profit. Two schemes:
        //  - tierTable (Apex): published per-level contract caps AND per-level daily loss limits,
        //    selected from the prior close's profit (levels update daily on closing balance).
        //  - linear (Lucid): generalized from Lucid's published $50K progression (2 minis -> 3 at
        //    $1,000 -> 4 at $2,000) by scaling the step and start/cap proportionally; documented
        //    extrapolation for non-50K sizes.
        let tierMax = o.tierMaxMini, dayDll = o.dll;
        if (o.tierTable) {
          let row = o.tierTable[0];
          for (const tr of o.tierTable) { if (Math.max(0, equity) >= tr.thr) row = tr; else break; }
          tierMax = row.maxMini; dayDll = row.dll;
        } else if (o.useTiers) {
          tierMax = Math.min(o.tierMaxMini, o.tierStartMini + Math.floor(Math.max(0, equity) / o.tierStepDollars));
        }
        const nToday = Math.min(o.nContracts, tierMax);
        if (nToday < o.nContracts) cappedSessions++;

        const trades = sessions[sampled[d]];
        const sessionStart = equity;
        let floor = Math.min(eodHwm - o.mll, o.ddLock);

        for (let k = 0; k < trades.length; k++) {
          const t = trades[k];

          // Intraday trail: ratchet the HWM on this trade's unrealized peak first (conservative
          // peak-before-trough ordering; peaks are gross — fees hit at close).
          if (intraTrail) {
            const peak = equity + (t.r != null && isFinite(t.r) ? t.r : Math.max(0, t.g - shift)) * nToday;
            if (peak > eodHwm) eodHwm = peak;
            floor = Math.min(eodHwm - o.mll, o.ddLock);
          }

          const dllTrig = (dayDll && o.dllLiquidate) ? sessionStart - dayDll : -Infinity;

          if (useMae && t.m != null && isFinite(t.m)) {
            const worst = equity - (t.m + cost) * nToday;
            if (dllTrig > floor && worst <= dllTrig) {
              simMaxDd = Math.max(simMaxDd, eodHwm - dllTrig);
              equity = dllTrig; break;         // liquidated at the limit; session over, PA alive
            }
            if (worst <= floor) {
              simMaxDd = Math.max(simMaxDd, eodHwm - worst);
              equity = floor; blownFlag = true; break;
            }
          }

          const candidate = equity + (t.g - shift - cost) * nToday;
          if (o.dllLiquidate && dayDll && candidate - sessionStart <= -dayDll && dllTrig > floor) {
            simMaxDd = Math.max(simMaxDd, eodHwm - dllTrig);
            equity = dllTrig; break;
          }
          if (perTrade && candidate <= floor) {
            simMaxDd = Math.max(simMaxDd, eodHwm - candidate);
            equity = floor; blownFlag = true; break;
          }
          equity = candidate;
          simMaxDd = Math.max(simMaxDd, eodHwm - equity);
          if (intraTrail && equity > eodHwm) {
            eodHwm = equity;
            floor = Math.min(eodHwm - o.mll, o.ddLock);
          }

          const curDayPnl = equity - sessionStart;
          let priorQual = 0, highestDay = curDayPnl > 0 ? curDayPnl : 0;
          for (const p of dayPnls) { if (p >= o.dayThr) priorQual++; if (p > highestDay) highestDay = p; }
          const qualNow = priorQual + (curDayPnl >= o.dayThr ? 1 : 0);
          // Requestable amount: reqFrac of profit (Lucid: 50%), minus any safety net that must
          // stay in the account (Apex: drawdown + $100; Lucid: 0), capped at this request's cap.
          const reqCap = (lifeMode && o.payoutCaps) ? o.payoutCaps[Math.min(nPay, o.payoutCaps.length - 1)] : o.maxReq;
          const grossReq = Math.min(reqCap, o.reqFrac * Math.max(equity, 0) - o.safetyNet);
          // Funded-stage consistency (LucidPro/LucidDirect/Apex PAs): largest single day / total
          // profit SINCE THE CYCLE STARTED must clear the bar, gating the payout. cycleBase is 0
          // until the first payout, so first-payout behavior is identical in both modes.
          const cycleProfit = equity - cycleBase;
          const fundedConsistency = cycleProfit > 0 ? highestDay / cycleProfit : Infinity;
          const cycleGoal = o.cycleGoals ? o.cycleGoals[Math.min(nPay, o.cycleGoals.length - 1)] : -Infinity;
          if (qualNow >= o.needDays && equity > 0 && grossReq >= o.minReq && fundedConsistency <= o.fundedConsistencyLimit && cycleProfit >= cycleGoal) {
            if (!lifeMode) {
              qualified++; qualFlag = true;
              payouts.push(grossReq * o.split);
              daysToQualify.push(d + 1);
              break;
            }
            // life mode: bank it, debit the account, reset the cycle, keep trading
            totalPaid += grossReq * o.split;
            if (nPay === 0) { qualified++; daysToQualify.push(d + 1); }
            nPay++;
            equity -= grossReq;
            cycleBase = equity;
            dayPnls = [];
            justPaid = true;
            if (o.maxPayouts && nPay >= o.maxPayouts) { qualFlag = true; break; }   // PA completes its cycle
            break;                                    // done for this session; resume tomorrow
          }

          // Daily loss limit: same soft-breach semantics as the eval engine (see there for the
          // sourcing note) — ends today's trading only, account survives into tomorrow.
          // dayDll comes from the tier table when one is set (Apex: DLL grows with profit level).
          if (dayDll && curDayPnl <= -dayDll) break;
        }

        if (blownFlag || qualFlag) break;
        if (justPaid) { justPaid = false; if (equity > eodHwm) eodHwm = equity; continue; }   // withdrawal day: not a trading P&L day
        if (!perTrade && equity <= floor) {
          simMaxDd = Math.max(simMaxDd, eodHwm - equity);
          equity = floor; blownFlag = true; break;
        }
        dayPnls.push(equity - sessionStart);
        if (equity > eodHwm) eodHwm = equity;
      }

      maxDds.push(simMaxDd);
      if (lifeMode) { lifeTotals.push(totalPaid); lifeCounts.push(nPay); }
      if (blownFlag) { blown++; continue; }
      if (!qualFlag) notYet++;
    }

    payouts.sort((a, b) => a - b);
    const qr = qualified / o.nSims;
    const avgPay = payouts.length ? mean(payouts) : 0;
    const out = {
      nSims: o.nSims, qualified, blown, notYet,
      qualifyRate: qr, qualifyCI: wilsonCI(qualified, o.nSims),
      blownRate: blown / o.nSims, notYetRate: notYet / o.nSims,
      cappedSessions,
      avgPayout: avgPay,
      medianPayout: payouts.length ? percentile(payouts, 0.5) : 0,
      expectedPayout: qr * avgPay,
      avgDaysToQualify: daysToQualify.length ? mean(daysToQualify) : null,
      costNq: cost, nContracts: o.nContracts,
    };
    if (lifeMode) {
      lifeTotals.sort((a, b) => a - b);
      out.expLifetimeIncome = mean(lifeTotals);                       // E[$ banked over the horizon], after split
      out.medianLifetimeIncome = percentile(lifeTotals, 0.5);
      out.avgPayoutsCollected = mean(lifeCounts);
      out.zeroPayoutRate = lifeCounts.filter(c => c === 0).length / o.nSims;
      out.completedRate = o.maxPayouts ? lifeCounts.filter(c => c >= o.maxPayouts).length / o.nSims : 0;
    }
    return out;
  }

  const api = { mulberry32, wilsonCI, sampleBlockIndices, zeroEdgeShift,
                degradePool, simulateEval, simulateFunded };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LucidEngine = api;
})(typeof self !== 'undefined' ? self : this);
