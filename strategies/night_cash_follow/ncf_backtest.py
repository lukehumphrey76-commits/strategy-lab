"""NCF v1 backtest - rule frozen in PREREG.md. Bars: ofb_bars_NQ.csv (ET, close-stamped: stamp 21:01 = the 21:00 bar).
Writes a MultiCharts-style trade list (gross, 1 MNQ) for Strategy Lab. Rows after END are dropped at load (2024+ sealed)."""
import sys, csv
import pandas as pd, numpy as np

K_MOVE, K_STOP, ATR_N = 0.10, 0.30, 20     # GUESSES, frozen
PT = 2.0                                     # MNQ $/pt
END = pd.Timestamp('2024-01-01')

def main(src, out, start='2017-06-01'):
    d = pd.read_csv(src)
    ts = pd.to_datetime(d.Date + ' ' + d.Time, format='%m/%d/%Y %H:%M')
    keep = ((ts >= pd.Timestamp(start) - pd.Timedelta(days=40)) & (ts < END)).values
    d = d[keep]; d.index = ts[keep].values
    assert d.index.max() < END
    print('rows', len(d), d.index.min(), d.index.max())
    # RTH range per date (stamps 09:31..16:00)
    t = d.index.strftime('%H:%M')
    rth = d[(t >= '09:31') & (t <= '16:00')]
    rng = (rth.High.groupby(rth.index.date).max() - rth.Low.groupby(rth.index.date).min())
    rng = rng[rth.groupby(rth.index.date).size() > 300]
    atr = rng.rolling(ATR_N).mean().shift(0)   # includes that day's RTH (fully known by 16:00, before 21:00)
    trades = []
    stats = dict(nights=0, skip_missing=0, small=0, trades=0)
    by_day = {k: g for k, g in d.groupby(d.index.date)}
    days = sorted(by_day)
    for i, day in enumerate(days):
        if pd.Timestamp(day).weekday() not in (6, 0, 1, 2, 3):   # Sun-Thu evenings
            continue
        if pd.Timestamp(day) < pd.Timestamp(start):
            continue
        ev = by_day[day]
        a_dates = [x for x in atr.index if x <= day]
        if not a_dates or np.isnan(atr[a_dates[-1]]):
            continue
        A = atr[a_dates[-1]]
        stats['nights'] += 1
        sig = ev.between_time('21:01', '22:00')
        if len(sig) < 60:
            stats['skip_missing'] += 1; continue
        M = sig.Close.iloc[-1] - sig.Open.iloc[0]
        if abs(M) < K_MOVE * A:
            stats['small'] += 1; continue
        side = 1 if M > 0 else -1
        nxt = days[i + 1] if i + 1 < len(days) else None
        hold = pd.concat([ev.between_time('22:01', '23:59'),
                          by_day[nxt].between_time('00:00', '03:55') if nxt else ev.iloc[:0]])
        hold = hold[hold.index <= pd.Timestamp(day) + pd.Timedelta(hours=27, minutes=55)]
        if len(hold) < 200:
            stats['skip_missing'] += 1; continue
        entry = hold.Open.iloc[0]; stop = entry - side * K_STOP * A
        mfe = mae = 0.0; exit_px = None; why = 'Time'; t_out = hold.index[-1]
        for ts_, r in hold.iterrows():
            if (side == 1 and r.Low <= stop) or (side == -1 and r.High >= stop):
                fill = min(stop, r.Open) if side == 1 else max(stop, r.Open)
                mae = max(mae, abs(entry - fill)); exit_px, why, t_out = fill, 'Stop', ts_; break
            mfe = max(mfe, (r.High - entry) if side == 1 else (entry - r.Low))
            mae = max(mae, (entry - r.Low) if side == 1 else (r.High - entry))
        if exit_px is None:
            exit_px = hold.Close.iloc[-1]
        pnl = side * (exit_px - entry) * PT
        stats['trades'] += 1
        trades.append(dict(t_in=hold.index[0] - pd.Timedelta(minutes=1), t_out=t_out, side=side, px_in=entry,
                           px_out=exit_px, why=why, pnl=pnl, ru=mfe * PT, dd=-mae * PT))
    print(stats)
    money = lambda v: f'${v:.2f}' if v >= 0 else f'(${-v:.2f})'
    with open(out, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['Trade #','Order #','Type','Signal','Date','Time','Price','Contracts','Profit ($)','Run-up ($)','Drawdown ($)'])
        for n, tr in enumerate(trades, 1):
            s = 'Long' if tr['side'] == 1 else 'Short'
            w.writerow([n, 2*n-1, 'Entry'+s, 'NCF_'+s[0], tr['t_in'].strftime('%m/%d/%Y'), tr['t_in'].strftime('%I:%M:%S %p').lstrip('0'),
                        f"{tr['px_in']:.2f}", 1, money(tr['pnl']), money(tr['ru']), money(tr['dd'])])
            w.writerow([n, 2*n, 'Exit'+s, tr['why'], tr['t_out'].strftime('%m/%d/%Y'), tr['t_out'].strftime('%I:%M:%S %p').lstrip('0'),
                        f"{tr['px_out']:.2f}", 1, '', '', ''])

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
