"""Drive-Fail Fade (DFF) v1 - prop-rule-friendly opening-drive fade on MNQ 1-min.

Idea: the first 15 minutes of RTH often run hard one way. When that drive
fails (price gives back half of it), fade it back to the 09:30 open.
One trade a day, flat by 11:30 ET, stop beyond the drive extreme.

Everything marked GUESS is an unoptimised first choice, frozen before any
P&L was looked at. Output is a MultiCharts-style trade list (gross P&L,
1 contract) that Strategy Lab re-prices at real friction.

usage: python backtest.py BARS.csv OUT.csv [--start YYYY-MM-DD] [--end YYYY-MM-DD]
bars csv columns: date, et_hhmm, open, high, low, close (1-min, ET, bar-start stamps)
"""
import argparse, csv, statistics
from collections import defaultdict

PT = 2.0            # MNQ $/point
TICK = 0.25

# ---- frozen spec v1 ----
DRIVE_END = 944     # drive = 09:30..09:44 bars                       GUESS
TRIG_FROM = 945     # failure may trigger from 09:45 ...
TRIG_TO = 1059      # ... to the 10:59 bar close                      GUESS
EXIT_BAR = 1129     # time exit at 11:29 bar close (flat by 11:30)    GUESS
RETRACE = 0.5       # failure = close back through 50% of the drive  GUESS
STRENGTH_LOOKBACK = 20   # drive must be >= median |drive| of prior 20 sessions  GUESS
MIN_DRIVE_PTS = 10.0     # and >= 10 NQ points (cost floor)                       GUESS
MAX_STOP_X_DRIVE = 1.0   # skip if entry->stop > 1.0x the drive size: a stop that far
                         # means the drive kept extending, not a clean failure.     GUESS
                         # (v1.0 used a fixed 40-pt cap; dropped from trade COUNTS
                         # only, before any P&L: it skipped 211/940 days because NQ
                         # went 7k->28k. Dollar risk is capped by sizing instead.)
STOP_BUFFER = 2 * TICK   # stop sits 2 ticks beyond drive extreme                 GUESS


def load(path):
    days = defaultdict(list)
    with open(path) as f:
        for r in csv.DictReader(f):
            t = int(r['et_hhmm'])
            if 930 <= t <= 1559:
                days[r['date']].append((t, float(r['open']), float(r['high']),
                                        float(r['low']), float(r['close'])))
    return {d: sorted(v) for d, v in sorted(days.items())}


def run(days, start=None, end=None):
    trades, hist = [], []
    stats = defaultdict(int)
    for d, bars in days.items():
        if not bars or bars[0][0] != 930:
            stats['skip_no_0930'] += 1
            continue
        o = bars[0][1]
        drive = [b for b in bars if b[0] <= DRIVE_END]
        if len(drive) < 13:
            stats['skip_thin_drive'] += 1
            continue
        c_end = drive[-1][4]
        side = 1 if c_end > o else -1   # +1 = up drive (we will short)
        ext = max(b[2] for b in drive) if side == 1 else min(b[3] for b in drive)
        dsize = abs(ext - o)
        ref = statistics.median(hist[-STRENGTH_LOOKBACK:]) if len(hist) >= STRENGTH_LOOKBACK else None
        hist.append(dsize)
        if (start and d < start) or (end and d > end):
            continue
        stats['days'] += 1
        if ref is None or dsize < ref or dsize < MIN_DRIVE_PTS:
            stats['skip_weak_drive'] += 1
            continue
        # look for failure; the extreme keeps extending until it fails
        entry = None
        rest = [b for b in bars if b[0] > DRIVE_END]
        for i, (t, op, hi, lo, cl) in enumerate(rest):
            if t > TRIG_TO:
                break
            ext = max(ext, hi) if side == 1 else min(ext, lo)
            lvl = o + RETRACE * (ext - o)
            if (side == 1 and cl <= lvl) or (side == -1 and cl >= lvl):
                if i + 1 < len(rest):
                    entry = (i + 1, ext)
                break
        if entry is None:
            stats['skip_no_failure'] += 1
            continue
        k, ext = entry
        t_in, px_in = rest[k][0], rest[k][1]
        stop = ext + STOP_BUFFER if side == 1 else ext - STOP_BUFFER
        tgt = o
        risk = abs(stop - px_in)
        if (side == 1 and px_in <= tgt) or (side == -1 and px_in >= tgt):
            stats['skip_gapped_through_target'] += 1
            continue
        if risk > MAX_STOP_X_DRIVE * abs(ext - o):
            stats['skip_stop_too_wide'] += 1
            continue
        d_short = side == 1   # short when drive was up
        mfe = mae = 0.0
        exit_px = exit_t = why = None
        for t, op, hi, lo, cl in rest[k:]:
            fav = (px_in - lo) if d_short else (hi - px_in)
            adv = (hi - px_in) if d_short else (px_in - lo)
            hit_stop = (hi >= stop) if d_short else (lo <= stop)
            # limit target needs a 1-tick trade-through
            hit_tgt = (lo <= tgt - TICK) if d_short else (hi >= tgt + TICK)
            if hit_stop:   # conservative: stop first when both in one bar
                mae = max(mae, abs(stop - px_in)); mfe = max(mfe, min(fav, abs(px_in - tgt)))
                exit_px, exit_t, why = (max(stop, op) if d_short else min(stop, op)), t, 'Stop'
                break
            mfe, mae = max(mfe, fav), max(mae, adv)
            if hit_tgt:
                exit_px, exit_t, why = tgt, t, 'Target'
                break
            if t >= EXIT_BAR:
                exit_px, exit_t, why = cl, t, 'Time'
                break
        if exit_px is None:
            exit_px, exit_t, why = rest[-1][4], rest[-1][0], 'Time'
        pts = (px_in - exit_px) if d_short else (exit_px - px_in)
        stats['trades'] += 1
        trades.append(dict(date=d, side='Short' if d_short else 'Long', t_in=t_in, px_in=px_in,
                           t_out=exit_t, px_out=exit_px, why=why, pnl=pts * PT,
                           runup=mfe * PT, dd=-mae * PT, risk=risk, drive=dsize))
    return trades, stats


def hhmm(t, closing=False):
    # entries fill at bar open (bar-start stamp); exits at the bar's close -> stamp +1 min
    h, m = divmod(t, 100)
    if closing:
        m += 1
        if m == 60:
            h, m = h + 1, 0
    ap = 'AM' if h < 12 else 'PM'
    h12 = h if 1 <= h <= 12 else (h - 12 if h > 12 else 12)
    return f'{h12}:{m:02d}:00 {ap}'


def write_mc(trades, path):
    with open(path, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['Trade #', 'Order #', 'Type', 'Signal', 'Date', 'Time', 'Price', 'Contracts',
                    'Profit ($)', 'Run-up ($)', 'Drawdown ($)'])
        for n, tr in enumerate(trades, 1):
            y, mo, dd = tr['date'].split('-')
            ds = f'{mo}/{dd}/{y}'
            money = lambda v: f'${v:.2f}' if v >= 0 else f'(${-v:.2f})'
            w.writerow([n, 2 * n - 1, 'Entry' + tr['side'], 'DFF_' + tr['side'][0], ds, hhmm(tr['t_in']),
                        f"{tr['px_in']:.2f}", 1, money(tr['pnl']), money(tr['runup']), money(tr['dd'])])
            w.writerow([n, 2 * n, 'Exit' + tr['side'], tr['why'], ds, hhmm(tr['t_out'], True),
                        f"{tr['px_out']:.2f}", 1, '', '', ''])


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('bars'); ap.add_argument('out')
    ap.add_argument('--start'); ap.add_argument('--end')
    a = ap.parse_args()
    trades, stats = run(load(a.bars), a.start, a.end)
    write_mc(trades, a.out)
    print(dict(stats))
