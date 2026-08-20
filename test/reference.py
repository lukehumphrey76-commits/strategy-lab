"""Python reference: the notebook's simulate_lucidflex / simulate_funded logic,
adapted to take plain session lists (no pandas), used to validate the JS port.
Logic is copied from the notebook cells 6 and 12 with degradation off."""
import json
import numpy as np


def sample_block_indices(n_rows, horizon, rng, block_length):
    if n_rows <= 0:
        raise ValueError("empty pool")
    block = max(1, min(int(block_length), n_rows))
    if block == 1:
        return rng.integers(0, n_rows, size=horizon).tolist()
    out = []
    while len(out) < horizon:
        start = int(rng.integers(0, n_rows - block + 1))
        out.extend(range(start, start + block))
    return out[:horizon]


def consistency_at(equity, completed_day_pnls, current_session_pnl):
    highest = max([p for p in completed_day_pnls if p > 0]
                  + ([current_session_pnl] if current_session_pnl > 0 else [0.0]))
    return highest / equity if equity > 0 else float("inf")


def simulate_eval(sessions, maes, n_sims, n_contracts, rng, cost_nq,
                  horizon=60, block_length=10, target=3000.0, mll=2000.0,
                  dd_lock=100.0, consistency_limit=0.5, min_trade_days=0,
                  use_mae=True, shift=0.0):
    passed = fail_dd = alive = 0
    days_to_pass, max_dds = [], []
    for _ in range(n_sims):
        equity = eod_hwm = sim_max_dd = 0.0
        trade_days = 0
        outcome = None
        completed_day_pnls = []
        sampled = sample_block_indices(len(sessions), horizon, rng, block_length)
        for day, idx in enumerate(sampled, start=1):
            trades = sessions[idx]
            day_maes = maes[idx]
            session_start = equity
            if len(trades) > 0:
                trade_days += 1
            floor = eod_hwm - mll
            if floor > dd_lock:
                floor = dd_lock
            for k, g in enumerate(trades):
                if use_mae and k < len(day_maes):
                    m = day_maes[k]
                    if m == m:
                        worst = equity - (float(m) + cost_nq) * n_contracts
                        if worst <= floor:
                            sim_max_dd = max(sim_max_dd, eod_hwm - worst)
                            equity = floor
                            outcome = "fail_dd"
                            break
                candidate = equity + (float(g) - shift - cost_nq) * n_contracts
                if candidate <= floor:
                    sim_max_dd = max(sim_max_dd, eod_hwm - candidate)
                    equity = floor
                    outcome = "fail_dd"
                    break
                equity = candidate
                sim_max_dd = max(sim_max_dd, eod_hwm - equity)
                cur = equity - session_start
                cons = consistency_at(equity, completed_day_pnls, cur)
                if (equity >= target and trade_days >= min_trade_days
                        and cons <= consistency_limit):
                    outcome = "pass"
                    days_to_pass.append(day)
                    break
            if outcome in {"fail_dd", "pass"}:
                break
            if equity > eod_hwm:
                eod_hwm = equity
            completed_day_pnls.append(equity - session_start)
        if outcome == "pass":
            passed += 1
        elif outcome == "fail_dd":
            fail_dd += 1
        else:
            alive += 1
        max_dds.append(sim_max_dd)
    return {
        "pass_rate": passed / n_sims, "breach_rate": fail_dd / n_sims,
        "alive_rate": alive / n_sims,
        "median_days": float(np.median(days_to_pass)) if days_to_pass else None,
        "avg_max_dd": float(np.mean(max_dds)),
    }


def simulate_funded(sessions, maes, n_sims, n_contracts, rng, cost_nq,
                    horizon=20, block_length=5, mll=2000.0, dd_lock=100.0,
                    day_thr=150.0, need_days=5, min_req=500.0, req_frac=0.5,
                    max_req=2000.0, split=0.9, use_mae=True, shift=0.0,
                    use_tiers=True):
    qualified = blown = not_yet = 0
    payouts, days_to_qualify = [], []
    for _ in range(n_sims):
        equity = eod_hwm = sim_max_dd = 0.0
        day_pnls = []
        blown_flag = qual_flag = False
        sampled = sample_block_indices(len(sessions), horizon, rng, block_length)
        for day, idx in enumerate(sampled):
            if use_tiers:
                tier_max = 2.0 if equity < 1000 else (3.0 if equity < 2000 else 4.0)
            else:
                tier_max = float("inf")
            n_today = min(float(n_contracts), tier_max)
            trades = sessions[idx]
            day_maes = maes[idx]
            session_start = equity
            floor = min(eod_hwm - mll, dd_lock)
            for k, g in enumerate(trades):
                if use_mae and k < len(day_maes):
                    m = day_maes[k]
                    if m == m:
                        worst = equity - (float(m) + cost_nq) * n_today
                        if worst <= floor:
                            sim_max_dd = max(sim_max_dd, eod_hwm - worst)
                            equity = floor
                            blown_flag = True
                            break
                candidate = equity + (float(g) - shift - cost_nq) * n_today
                if candidate <= floor:
                    sim_max_dd = max(sim_max_dd, eod_hwm - candidate)
                    equity = floor
                    blown_flag = True
                    break
                equity = candidate
                sim_max_dd = max(sim_max_dd, eod_hwm - equity)
                cur = equity - session_start
                prior_q = sum(1 for p in day_pnls if p >= day_thr)
                q_now = prior_q + int(cur >= day_thr)
                gross_req = min(max_req, req_frac * max(equity, 0.0))
                if q_now >= need_days and equity > 0 and gross_req >= min_req:
                    qualified += 1
                    qual_flag = True
                    payouts.append(gross_req * split)
                    days_to_qualify.append(day + 1)
                    break
            if blown_flag or qual_flag:
                break
            day_pnls.append(equity - session_start)
            if equity > eod_hwm:
                eod_hwm = equity
        if blown_flag:
            blown += 1
            continue
        if not qual_flag:
            not_yet += 1
    qr = qualified / n_sims
    avg_pay = float(np.mean(payouts)) if payouts else 0.0
    return {
        "qualify_rate": qr, "blown_rate": blown / n_sims,
        "not_yet_rate": not_yet / n_sims, "avg_payout": avg_pay,
        "expected_payout": qr * avg_pay,
        "median_days": float(np.median(days_to_qualify)) if days_to_qualify else None,
    }


def make_synthetic_pool(seed=7, n_sessions=400):
    """Synthetic ORBAM-like pool: bracket trades per NQ-equiv, ~55% win,
    +$260 avg win / -$255 avg loss gross, MAE on every trade, ~35% empty days."""
    rng = np.random.default_rng(seed)
    sessions, maes = [], []
    for _ in range(n_sessions):
        n_tr = rng.choice([0, 1, 2, 3], p=[0.35, 0.40, 0.20, 0.05])
        g, m = [], []
        for _ in range(n_tr):
            if rng.random() < 0.55:
                gross = float(rng.normal(260, 90))
                mae = abs(float(rng.normal(120, 60)))
            else:
                gross = -abs(float(rng.normal(255, 80)))
                mae = abs(gross) + abs(float(rng.normal(30, 20)))
            g.append(gross)
            m.append(mae)
        sessions.append(g)
        maes.append(m)
    return sessions, maes


if __name__ == "__main__":
    sessions, maes = make_synthetic_pool()
    all_g = [g for day in sessions for g in day]
    cost_mnq = 20.0  # 1 NQ-equiv executed as 10 MNQ
    shift0 = float(np.mean(all_g)) - cost_mnq   # exact zero-edge demean

    rng = np.random.default_rng(123)
    N = 20000
    out = {}
    out["pool"] = {"sessions": sessions, "maes": maes,
                   "mean_gross": float(np.mean(all_g)), "n_trades": len(all_g)}

    out["eval_maeoff"] = simulate_eval(sessions, maes, N, 2.0,
                                       np.random.default_rng(1), cost_mnq,
                                       use_mae=False)
    out["eval_maeon"] = simulate_eval(sessions, maes, N, 2.0,
                                      np.random.default_rng(2), cost_mnq,
                                      use_mae=True)
    out["eval_zeroedge"] = simulate_eval(sessions, maes, N, 2.0,
                                         np.random.default_rng(3), cost_mnq,
                                         use_mae=False, shift=shift0)
    out["funded"] = simulate_funded(sessions, maes, N, 2.0,
                                    np.random.default_rng(4), cost_mnq,
                                    use_mae=True)

    # Deterministic edge cases (single-session pools -> block==1, index always 0)
    # E1: one +4000 gross trade/day, consistency 0.5: day1 ratio 1.0 blocks,
    #     day2 equity ~2x -> ratio ~0.5 -> passes on day 2 (net slightly under
    #     4000 halves exactly, ratio == best/total <= 0.5 boundary check)
    s1, m1 = [[4000.0]], [[float("nan")]]
    out["edge_pass_day2"] = simulate_eval(s1, m1, 100, 1.0,
                                          np.random.default_rng(5), 20.0,
                                          use_mae=False)
    # E2: one -2500 trade -> breach day 1, 100%
    s2, m2 = [[-2500.0]], [[float("nan")]]
    out["edge_breach"] = simulate_eval(s2, m2, 100, 1.0,
                                       np.random.default_rng(6), 20.0,
                                       use_mae=False)
    # E3: +100 gross but MAE 2500 -> breach with MAE on; alive/pass with MAE off
    s3, m3 = [[100.0]], [[2500.0]]
    out["edge_mae_on"] = simulate_eval(s3, m3, 100, 1.0,
                                       np.random.default_rng(7), 20.0,
                                       use_mae=True)
    out["edge_mae_off"] = simulate_eval(s3, m3, 100, 1.0,
                                        np.random.default_rng(8), 20.0,
                                        use_mae=False)
    # E4 funded deterministic: +220 gross/day, 1 contract, cost 20 -> +200 net/day
    #    5 qualifying days but request 0.5*1000=500 >= minReq -> qualify day 5
    s4, m4 = [[220.0]], [[float("nan")]]
    out["edge_funded"] = simulate_funded(s4, m4, 100, 1.0,
                                         np.random.default_rng(9), 20.0,
                                         use_mae=False)

    with open("reference_out.json", "w") as fh:
        json.dump(out, fh)
    for k, v in out.items():
        if k != "pool":
            print(k, {kk: (round(vv, 4) if isinstance(vv, float) else vv)
                      for kk, vv in v.items()})
