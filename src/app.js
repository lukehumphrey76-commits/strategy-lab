/* =========================================================================
 * Strategy Lab v2 — app layer
 * ======================================================================= */
'use strict';
const $ = id => document.getElementById(id);
const E = window.LucidEngine, L = window.StrategyLab;

const fmtPct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const fmtUsd = x => (x < 0 ? '−$' : '$') + Math.abs(Math.round(x)).toLocaleString('en-US');
const fmtUsd2 = x => (x < 0 ? '−$' : '$') + Math.abs(x).toFixed(2);
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

/* ---- theme ---- */
$('themeBtn').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  if (STATE.results) renderAll(STATE.results);
});

/* ---- populate instrument + slippage dropdowns ---- */
(function initDropdowns() {
  const sel = $('instrument');
  for (const k of Object.keys(L.INSTRUMENTS)) {
    const o = document.createElement('option'); o.value = k; o.textContent = `${k} — ${L.INSTRUMENTS[k].name}`; sel.appendChild(o);
  }
  const sp = $('slipPreset');
  for (const [k, v] of Object.entries(L.SLIP_PRESETS)) {
    const o = document.createElement('option'); o.value = k; o.textContent = v.label; sp.appendChild(o);
  }
  sp.value = 'realistic';
})();
function applyInstrumentDefaults() {
  const I = L.INSTRUMENTS[$('instrument').value];
  if (!I) return;
  $('commSide').value = I.comm;
  $('exchSide').value = I.exch;
  // set exec options: mini/full vs micro
  const et = $('execType');
  et.options[0].textContent = I.fam === 'micro' ? 'Mini (10×)' : 'Mini / full';
  et.value = I.fam === 'micro' ? 'mini' : 'mini';
  echoFriction();
}
$('instrument').addEventListener('change', applyInstrumentDefaults);
$('slipPreset').addEventListener('change', () => { $('slipTicks').value = L.SLIP_PRESETS[$('slipPreset').value].ticks; echoFriction(); });
for (const id of ['slipTicks', 'commSide', 'exchSide', 'execType', 'netOfCosts']) $(id).addEventListener('input', echoFriction);

/* ---- number/date parsing (shared with v1) ---- */
function toNum(v) {
  if (v == null) return NaN; if (typeof v === 'number') return v;
  let s = String(v).trim(); if (!s) return NaN;
  const neg = /^\(.*\)$/.test(s); s = s.replace(/[()]/g, '').replace(/[^0-9.,\-]/g, '');
  if (s === '' || s === '-' || s === ',' || s === '.') return NaN;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > ld) s = s.replace(/\./g, '').replace(/,/g, '.'); else s = s.replace(/,/g, '');
  let x = parseFloat(s); if (neg && x > 0) x = -x; return x;
}
const excelSerialToMin = n => Math.round((n - 25569) * 1440);
const partsToMin = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h || 0, mi || 0) / 60000;
function detectDayFirst(strs) {
  let iso = false;
  for (const s of strs) { const m = String(s).trim().match(/^(\d{1,4})\D+(\d{1,2})/); if (!m) continue; const a = +m[1], b = +m[2]; if (a > 31) { iso = true; continue; } if (a > 12) return true; if (b > 12) return false; }
  if (iso) return false; return strs.some(s => /\d\.\d/.test(String(s)));
}
function parseDateStr(s, dayFirst) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return partsToMin(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0));
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?)?/);
  if (!m) return NaN;
  let d1 = +m[1], d2 = +m[2], y = +m[3]; if (y < 100) y += y < 70 ? 2000 : 1900;
  let day = dayFirst ? d1 : d2, mon = dayFirst ? d2 : d1; if (mon > 12 && day <= 12) { const t = mon; mon = day; day = t; }
  let h = +(m[4] || 0); const ap = (m[7] || '').toLowerCase(); if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0;
  return partsToMin(y, mon, day, h, +(m[5] || 0));
}
function parseTimeVal(v) {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') { if (v >= 0 && v < 1) return Math.round(v * 1440); if (v > 25569) return excelSerialToMin(v) % 1440; return NaN; }
  const m = String(v).trim().match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?/); if (!m) return NaN;
  let h = +m[1]; const ap = (m[4] || '').toLowerCase(); if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0;
  return h * 60 + (+m[2]);
}
function parseCsvText(text) {
  text = text.replace(/^﻿/, ''); const lines = text.split(/\r\n|\n|\r/);
  let hi = lines.findIndex(l => /trade ?#|trade_id|trade no/i.test(l)); if (hi < 0) hi = lines.findIndex(l => l.trim());
  if (hi < 0) throw new Error('The file looks empty.');
  let body = lines.slice(hi).filter(l => l.trim() !== '');
  const h0 = body[0].trim();
  if (h0.startsWith('"') && h0.endsWith('"') && h0.split('"').length === 3) body = body.map(r => { const s = r.trim(); return s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s; });
  const delim = [';', ',', '\t', '|'].reduce((a, b) => body[0].split(a).length >= body[0].split(b).length ? a : b);
  const rows = [];
  for (const line of body) {
    const out = []; let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) { const c = line[i]; if (inQ) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c; } else if (c === '"') inQ = true; else if (c === delim) { out.push(cur); cur = ''; } else cur += c; }
    out.push(cur); rows.push(out);
  }
  return rows;
}
function loadSheetJS() { return window.XLSX ? Promise.resolve() : Promise.reject(new Error('Excel parser missing.')); }
function excelToRows(buf) {
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const lot = wb.SheetNames.find(s => s.trim().toLowerCase() === 'list of trades') || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[lot], { header: 1, raw: true, defval: '' });
  let settings = {}, sa = {};
  const setName = wb.SheetNames.find(s => s.trim().toLowerCase() === 'settings');
  if (setName) for (const r of XLSX.utils.sheet_to_json(wb.Sheets[setName], { header: 1, raw: false, defval: '' })) { const k = String(r[0] || '').trim(); if (k) settings[k] = String(r[1] || '').trim(); }
  const saName = wb.SheetNames.find(s => s.trim().toLowerCase() === 'strategy analysis');
  if (saName) for (const r of XLSX.utils.sheet_to_json(wb.Sheets[saName], { header: 1, raw: true, defval: '' })) { const k = String(r[0] || '').trim().toLowerCase(); if (k && r[1] !== '') sa[k] = r[1]; }
  return { rows, settings, sa };
}

const ALIASES = {
  id: ['trade #', 'trade#', 'trade no', 'trade number', 'trade_id'],
  type: ['type'], signal: ['signal'],
  date: ['date/time', 'datetime', 'date', 'entry date', 'excel_date'],
  time: ['time', 'entry time', 'excel_time'],
  contracts: ['contracts', 'qty', 'quantity', 'size', 'shares', 'lots', 'position size'],
  profit: ['profit ($)', 'profit($)', 'profit (usd)', 'profit usd', 'profit', 'p/l', 'pnl', 'p&l', 'net profit', 'profit_usd'],
  mae: ['drawdown ($)', 'trade drawdown ($)', 'trade drawdown', 'drawdown_usd', 'mae ($)', 'mae', 'mae_usd', 'maximum adverse excursion'],
  mfe: ['run-up ($)', 'runup ($)', 'run-up', 'runup', 'run up ($)', 'trade run-up ($)', 'mfe ($)', 'mfe', 'mfe_usd', 'maximum favorable excursion'],
};
function buildTrades(rows) {
  let hi = -1, headers = null; const wanted = new Set(ALIASES.id);
  for (let i = 0; i < Math.min(rows.length, 30); i++) { const cells = rows[i].map(v => String(v).trim().toLowerCase()); if (cells.some(c => wanted.has(c))) { hi = i; headers = cells; break; } }
  if (hi < 0) throw new Error('Could not find the trade-list header row (looked for a “Trade #” column).');
  const col = {};
  for (const [tgt, list] of Object.entries(ALIASES)) for (const a of list) { const j = headers.indexOf(a); if (j >= 0) { col[tgt] = j; break; } }
  for (const req of ['contracts', 'profit', 'date']) if (col[req] == null) throw new Error(`Missing a required column: ${req} (have: ${headers.filter(h => h).join(', ')})`);
  const data = rows.slice(hi + 1);
  const dayFirst = detectDayFirst(data.map(r => r[col.date]).filter(v => typeof v === 'string' && v.trim()));
  const trades = []; let exitRows = 0, badRows = 0; let lastEntry = null;
  for (const r of data) {
    const profit = toNum(r[col.profit]);
    const ty = col.type != null ? String(r[col.type]).trim().toLowerCase() : '';
    const sig = col.signal != null ? String(r[col.signal]).trim() : '';
    if (!isFinite(profit)) {
      if (ty.startsWith('exit')) { exitRows++; if (lastEntry && !lastEntry.exitSig) lastEntry.exitSig = sig || 'exit'; }
      else if (r.some(v => String(v).trim() !== '')) badRows++;
      continue;
    }
    const contracts = toNum(r[col.contracts]); if (!isFinite(contracts) || contracts <= 0) { badRows++; continue; }
    let dv = r[col.date], min = NaN;
    if (typeof dv === 'number' && dv > 20000 && dv < 80000) min = excelSerialToMin(dv);
    else min = parseDateStr(dv, dayFirst);
    if (!isFinite(min)) { badRows++; continue; }
    if (min % 1440 === 0 && col.time != null) { const tm = parseTimeVal(r[col.time]); if (isFinite(tm)) min += tm % 1440; }
    let mae = null; if (col.mae != null) { const m = toNum(r[col.mae]); if (isFinite(m)) mae = Math.abs(m); }
    let mfe = null; if (col.mfe != null) { const m = toNum(r[col.mfe]); if (isFinite(m)) mfe = Math.abs(m); }
    const dir = /short/i.test(ty) ? 'SHORT' : (/long/i.test(ty) ? 'LONG' : 'LONG');
    lastEntry = { min, contracts, profit, mae, mfe, dir, exitSig: '' };
    trades.push(lastEntry);
  }
  if (!trades.length) throw new Error('No trade rows with a numeric Profit were found.');
  const yNow = new Date().getFullYear() + 1;
  const good = trades.filter(t => { const y = new Date(t.min * 60000).getUTCFullYear(); return y >= 2000 && y <= yNow; });
  const dropped = trades.length - good.length;
  if (good.length < 10 || good.length < dropped) throw new Error('Date parsing looks unreliable — too many rows fall outside 2000–' + yNow + '.');
  good.sort((a, b) => a.min - b.min);
  return { trades: good, exitRows, badRows, droppedDates: dropped };
}

function buildPool(trades, srcInst, rollHour) {
  const I = L.INSTRUMENTS[srcInst]; const div = (I && I.fam === 'micro') ? 10 : 1;
  const shift = (24 - rollHour) * 60; const map = new Map();
  for (const t of trades) {
    const day = Math.floor((t.min + shift) / 1440); const eq = t.contracts / div;
    if (!map.has(day)) map.set(day, []);
    map.get(day).push({ g: t.profit / eq, m: t.mae != null ? t.mae / eq : null, r: t.mfe != null ? t.mfe / eq : null, min: t.min });
  }
  const keys = [...map.keys()].sort((a, b) => a - b); const sessions = [];
  for (let d = keys[0]; d <= keys[keys.length - 1]; d++) {
    const wd = new Date(d * 86400000).getUTCDay();
    if (!map.has(d)) { if (wd !== 0 && wd !== 6) sessions.push([]); continue; }
    sessions.push(map.get(d).sort((a, b) => a.min - b.min).map(t => ({ g: t.g, m: t.m, r: t.r })));
  }
  const active = sessions.filter(s => s.length).length;
  let withRunup = 0, total = 0;
  for (const s of sessions) for (const t of s) { total++; if (t.r != null) withRunup++; }
  return { sessions, activeDays: active, runupCoverage: total ? withRunup / total : 0 };
}
function rtCostSource(inst, slipTicks) { const I = L.INSTRUMENTS[inst]; return I ? 2 * (I.comm + I.exch) + 2 * slipTicks * I.tickVal : NaN; }

/* ---- file intake ---- */
const STATE = { raw: null, results: null };
const drop = $('drop');
drop.addEventListener('click', () => $('fileInput').click());
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('hover'); });
drop.addEventListener('dragleave', () => drop.classList.remove('hover'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('hover'); if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]); });
$('fileInput').addEventListener('change', e => { if (e.target.files.length) handleFile(e.target.files[0]); });

async function handleFile(file) {
  $('loadInfo').textContent = 'Reading ' + file.name + ' …'; $('loadWarn').classList.add('hidden'); $('results').classList.add('hidden'); STATE.results = null;
  try {
    let rows, settings = {}, sa = {};
    if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) { await loadSheetJS(); ({ rows, settings, sa } = excelToRows(await file.arrayBuffer())); }
    else rows = parseCsvText(await file.text());
    const built = buildTrades(rows);
    const warns = [];
    if (built.exitRows) warns.push(`Dropped ${built.exitRows} MultiCharts exit rows — each trade counted once at its ENTRY time; exit signals captured for the exit-mix analysis.`);
    if (built.badRows) warns.push(`Skipped ${built.badRows} rows with non-numeric profit/contracts/date.`);
    if (built.droppedDates) warns.push(`Dropped ${built.droppedDates} rows with implausible dates.`);

    // instrument detection
    const inst = L.detectInstrument(settings['Symbol Name'], toNum(settings['Point Value'])) || 'NQ';
    $('instrument').value = inst; applyInstrumentDefaults();
    const I = L.INSTRUMENTS[inst];
    warns.push(`Instrument: <b>${inst} — ${I.name}</b>` + (settings['Symbol Name'] ? ` (from “${settings['Symbol Name']}”${settings['Point Value'] ? ', point value ' + settings['Point Value'] : ''})` : ' (default — set it in Settings if wrong)') + '.');

    // backtest-charged cost
    const nT = built.trades.length;
    const saTotals = { slippagePaid: toNum(sa['slippage paid']), commissionPaid: toNum(sa['commission paid']) };
    const bc = L.backtestChargedRT(settings, saTotals, nT, inst);
    STATE.backtestCharged = bc;
    if (bc.hadData) {
      $('netOfCosts').checked = true;
      warns.push(`Backtest already charged <b>${fmtUsd2(bc.rtPerSourceContract || bc.rtPerMiniEquiv)}/round-turn</b> per ${inst} (${bc.source}: commission ${fmtUsd2(bc.comm || 0)} + slippage ${fmtUsd2(bc.slip || 0)}). Ticked “P&L already net of costs” — the sim charges only the difference up to real-market friction.`);
    } else {
      $('netOfCosts').checked = false;
      warns.push('No cost info found in the report — treating the P&L as gross and charging full real-market friction. Tick “P&L already net of costs” if it was actually net.');
    }
    // target/stop from settings
    const tp = toNum(settings['TakeProfitDollars']), sl = toNum(settings['StopLossDollars']);
    if (isFinite(tp)) $('tpDollars').value = tp; if (isFinite(sl)) $('slDollars').value = sl;

    STATE.raw = { built, settings, sa, fileName: file.name, inst };
    const t = built.trades; const d0 = new Date(t[0].min * 60000), d1 = new Date(t[t.length - 1].min * 60000);
    const wr = t.filter(x => x.profit > 0).length / t.length, avg = t.reduce((s, x) => s + x.profit, 0) / t.length;
    $('loadInfo').innerHTML = `✓ <b>${t.length.toLocaleString()}</b> trades · ${d0.toISOString().slice(0, 10)} → ${d1.toISOString().slice(0, 10)} · win ${fmtPct(wr)} · avg ${fmtUsd2(avg)}/trade (as backtested)`;
    if (warns.length) { $('loadWarn').innerHTML = warns.map(w => '<div>' + w + '</div>').join(''); $('loadWarn').classList.remove('hidden'); }
    $('settingsCard').classList.remove('hidden'); echoFriction();
    $('settingsCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) { $('loadInfo').innerHTML = '<span style="color:var(--crit)">✗ ' + err.message + '</span>'; }
}

/* ---- synthetic demo data ----
 * Seeded (deterministic) random trades with a small PLANTED edge, so every feature of the tool has
 * something honest to show: ~62% of trades resolve on a $200/$200 bracket at a 57.5% win rate
 * (null = 50%, so the geometry z and placebo panel have a real, modest signal to find), the rest
 * exit on time with slight positive drift. Both directions traded (no one-sided flag). This is NOT
 * market data — it exists so new users can explore before trusting the tool with their own file. */
function loadDemoData() {
  const rng = E.mulberry32(20260819);
  const trades = [];
  const T = 200, S = 200;
  const startMin = Date.UTC(2023, 0, 2) / 60000;
  for (let d = 0; d < 1150; d++) {
    const dayMin = startMin + d * 1440;
    const wd = new Date(dayMin * 60000).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (rng() < 0.28) continue;                                  // no-trade days
    const nT = 1 + (rng() < 0.3 ? 1 : 0);
    for (let k = 0; k < nT; k++) {
      const min = dayMin + 14 * 60 + Math.floor(rng() * 300) + k * 45;
      const dir = rng() < 0.55 ? 'LONG' : 'SHORT';
      let profit, exitSig, mae, mfe;
      if (rng() < 0.62) {
        const win = rng() < 0.575;                               // vs a 50% bracket null
        profit = win ? T - 5 + rng() * 10 : -(S - 5 + rng() * 10);
        exitSig = win ? 'Target' : 'Stop';
        mae = win ? rng() * 130 : S - 10 + rng() * 20;
        mfe = win ? T - 5 + rng() * 15 : rng() * 110;            // winners run to target; losers peek up first
      } else {
        profit = (rng() + rng() + rng() - 1.5) * 85 + 15;        // time exit, slight drift
        exitSig = 'TimeExit';
        mae = rng() * 160;
        mfe = Math.max(0, profit) + rng() * 90;
      }
      trades.push({ min, contracts: 1, profit: Math.round(profit * 100) / 100, mae: Math.round(mae * 100) / 100, mfe: Math.round(mfe * 100) / 100, dir, exitSig });
    }
  }
  trades.sort((a, b) => a.min - b.min);
  STATE.raw = { built: { trades, exitRows: 0, badRows: 0, droppedDates: 0 }, settings: {}, sa: {}, fileName: 'demo-data (synthetic)', inst: 'NQ' };
  STATE.backtestCharged = { hadData: false };
  STATE.results = null; $('results').classList.add('hidden'); $('autoDetectCard').classList.add('hidden'); $('runError').classList.add('hidden');
  $('instrument').value = 'NQ'; applyInstrumentDefaults();
  $('netOfCosts').checked = false;
  $('tpDollars').value = T; $('slDollars').value = S;
  const t = trades, d0 = new Date(t[0].min * 60000), d1 = new Date(t[t.length - 1].min * 60000);
  const wr = t.filter(x => x.profit > 0).length / t.length, avg = t.reduce((s, x) => s + x.profit, 0) / t.length;
  $('loadInfo').innerHTML = `✓ <b>${t.length.toLocaleString()}</b> synthetic demo trades · ${d0.toISOString().slice(0, 10)} → ${d1.toISOString().slice(0, 10)} · win ${fmtPct(wr)} · avg ${fmtUsd2(avg)}/trade`;
  $('loadWarn').innerHTML = '<div><b>Synthetic demo data</b> — seeded random trades with a small planted edge ($200/$200 bracket, 57.5% resolved win rate vs a 50% null, plus drifting time exits). Every number downstream is illustrative only. Load your own backtest file to analyze a real strategy.</div>';
  $('loadWarn').classList.remove('hidden');
  $('settingsCard').classList.remove('hidden'); echoFriction();
  $('settingsCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('demoBtn').addEventListener('click', loadDemoData);

/* ---- settings read + friction echo ---- */
function getSettings() {
  const firm = $('firm').value, challenge = $('challenge').value, accountSize = +$('accountSize').value;
  const cfg = L.getAccountConfig(firm, challenge, accountSize);
  return {
    inst: $('instrument').value, execType: $('execType').value,
    slipTicks: Math.max(0, +$('slipTicks').value), comm: +$('commSide').value, exch: +$('exchSide').value,
    netOfCosts: $('netOfCosts').checked, variantCount: Math.max(1, +$('variantCount').value | 0),
    tpDollars: $('tpDollars').value ? +$('tpDollars').value : null, slDollars: $('slDollars').value ? +$('slDollars').value : null,
    rollHour: +$('rollHour').value,
    firm, challenge, accountSize, cfg,
    evalSize: Math.min(cfg.maxMini, Math.max(0.1, +$('evalSize').value)),
    evalFee: Math.max(0, +$('evalFee').value || 0),
    breachMode: $('breachMode').value, consOn: $('consOn').checked,
    blownCost: +$('blownCost').value, nSims: Math.max(1000, +$('nSims').value), horizon: Math.max(20, +$('horizon').value),
    blockLen: Math.max(1, +$('blockLen').value), seed: (+$('seed').value | 0) || 42,
  };
}
// firm/challenge/size pickers: refresh challenge options, the eval-fee default, the eval-size cap,
// and the prop-firm title preview immediately on change — the panel never shows stale numbers.
function repopulateChallenges() {
  const firm = L.FIRMS[$('firm').value]; if (!firm) return;
  const sel = $('challenge'); const prev = sel.value; sel.innerHTML = '';
  for (const k of firm.familyKeys) {
    const o = document.createElement('option'); o.value = k;
    const fam = firm.families[k];
    o.textContent = (fam.name || k) + (fam.evalRequired === false ? ' (no eval)' : '');
    sel.appendChild(o);
  }
  if (firm.familyKeys.includes(prev)) sel.value = prev;
}
function onChallengeOrSizeChange() {
  const firm = $('firm').value, challenge = $('challenge').value, accountSize = +$('accountSize').value;
  const cfg = L.getAccountConfig(firm, challenge, accountSize);
  if (!cfg) return;
  $('evalFee').value = cfg.fee;
  $('evalFeeLabel').textContent = `Eval fee ($/attempt)${cfg.feeSourced ? '' : ' — est.'}${cfg.firmKey === 'apex' ? ' — 5-pack rate' : ''}`;
  $('evalSize').max = cfg.maxMini;
  if (+$('evalSize').value > cfg.maxMini) $('evalSize').value = cfg.maxMini;
  $('consOnLabel').textContent = cfg.consistencyStage === 'none' ? 'Apply consistency rule (n/a for this challenge)' : `Apply consistency rule (${Math.round(cfg.consistencyPct * 100)}%, ${cfg.consistencyStage})`;
  updatePropTitle(cfg);
}
function updatePropTitle(cfg) {
  const el = $('propTitle'); if (!el) return;
  const trailTxt = cfg.trailMode === 'intraday' ? 'INTRADAY-trailing (ratchets on open-trade highs)' : 'EOD-trailing';
  const lockTxt = cfg.evalRequired
    ? (cfg.evalDdLock <= 1000 ? ', locks +$' + cfg.evalDdLock : '')
    : (cfg.paDdLock <= 1000 ? ', locks +$' + cfg.paDdLock : '');
  const deadlineTxt = cfg.evalDeadline ? ` · expires ~${cfg.evalDeadline} sessions (30 days), no resets` : ' · no deadline';
  const evalTxt = cfg.evalRequired
    ? `target ${fmtUsd(cfg.target)} · MLL ${fmtUsd(cfg.mll)} ${trailTxt}${lockTxt}${cfg.evalDll ? ` · DLL ${fmtUsd(cfg.evalDll)}` : ''}${deadlineTxt}`
    : `no evaluation · instant-funded for ${fmtUsd(cfg.fee)} · no deadline`;
  el.innerHTML = `Prop firm — ${cfg.name} $${(cfg.size / 1000)}K ${cfg.evalRequired ? 'evaluation' : ''} <span class="tag">${evalTxt}</span>`;
}
$('firm').addEventListener('change', () => { repopulateChallenges(); onChallengeOrSizeChange(); });
$('challenge').addEventListener('change', onChallengeOrSizeChange);
$('accountSize').addEventListener('change', onChallengeOrSizeChange);
repopulateChallenges();
// friction per mini-equiv for the chosen instrument/exec, using edited comm/exch
function frictionMiniEquiv(s) {
  const I = L.INSTRUMENTS[s.inst]; if (!I) return NaN;
  const miniKey = I.fam === 'micro' ? I.mini : s.inst;
  const microKey = I.fam === 'micro' ? s.inst : I.micro;
  if (s.execType === 'micro' && microKey && L.INSTRUMENTS[microKey]) {
    const M = L.INSTRUMENTS[microKey];
    // user-edited comm/exch apply to the SOURCE instrument's tier; for the sibling use library
    return 10 * 2 * (M.comm + M.exch) + 10 * 2 * s.slipTicks * M.tickVal;
  }
  const B = L.INSTRUMENTS[miniKey] || I;
  // if source IS the mini/full, honor edited comm/exch
  const comm = (s.inst === miniKey) ? s.comm : B.comm, exch = (s.inst === miniKey) ? s.exch : B.exch;
  return 2 * (comm + exch) + 2 * s.slipTicks * B.tickVal;
}
function sourceRT(s) {
  const I = L.INSTRUMENTS[s.inst];
  return 2 * (s.comm + s.exch) + 2 * s.slipTicks * I.tickVal;
}
function echoFriction() {
  if (!$('instrument').value) return;
  const s = getSettings(); const real = frictionMiniEquiv(s);
  const bc = STATE.backtestCharged;
  const btMini = (s.netOfCosts && bc && bc.hadData) ? bc.rtPerMiniEquiv : 0;
  const add = real - btMini;
  $('frictionEcho').innerHTML = `Real-market friction: <b>${fmtUsd2(real)}/RT</b> per mini-equivalent as ${s.execType}` +
    (btMini ? ` · backtest charged ${fmtUsd2(btMini)} · <b>${add >= 0 ? '+' : ''}${fmtUsd2(add)}</b> applied in the sim` : ' · charged in full (backtest was gross)') +
    ` · edge must clear ${fmtUsd2(sourceRT(s))}/RT per ${s.inst}`;
}

/* ---- run ---- */
// Sweep points as FRACTIONS of the account's contract cap (maxMini), not fixed mini-equiv counts —
// Lucid's caps range 2-10 minis across the 4 sizes now in play. These fractions reproduce the
// original, already-validated [0.3 ... 4.0] sweep exactly at maxMini=4 (the 50K case).
const SWEEP_FRACTIONS = [0.075, 0.125, 0.175, 0.25, 0.325, 0.375, 0.425, 0.5, 0.625, 0.75, 0.875, 1.0];
const FUNDED_FRACTIONS = [0.05, 0.075, 0.1, 0.125, 0.15, 0.175, 0.2, 0.225, 0.25, 0.275, 0.3, 0.325, 0.35, 0.375, 0.425, 0.5, 0.625, 0.75, 0.875, 1.0];
const QUICK_SWEEP_FRACTIONS = [0.25, 0.5, 0.75, 1.0];
const QUICK_FUNDED_FRACTIONS = [0.2, 0.4, 0.6, 0.8, 1.0];
const sizesFor = (fractions, maxMini) => fractions.map(f => +(f * maxMini).toFixed(2));
const DEG = [['Baseline (as backtested)', 0, 0], ['WR −3pp, winners −10%', -0.03, 0.10], ['WR −5pp, winners −15%', -0.05, 0.15], ['WR −5pp, winners −25% (stress)', -0.05, 0.25], ['WR −8pp, winners −30% (worst)', -0.08, 0.30]];
const tick = () => new Promise(r => setTimeout(r, 0));
// Eval-attempt renewal economics, shared by the sweep loop and the "your size" tiles: expected
// attempts to eventually pass (geometric renewal on the conditional-on-resolving pass share), and
// what that costs in $ (flat fee/attempt, plus any one-time activation fee paid on the pass) and
// sessions (failed attempts' avg time-to-fail plus the final attempt's avg time-to-pass).
// "Failed" = breached OR expired: Lucid evals have no deadline (a still-running path isn't a
// failure), while Apex evals expire after ~21 sessions with no resets — the engine reports expiry
// separately and folds its duration into the same days-to-fail average this formula consumes.
function evalEconomics(r, evalFee, activationFee) {
  const failRate = r.breachRate + (r.expiredRate || 0);
  const resolved = r.passRate + failRate;
  const expAttempts = r.passRate > 0 ? resolved / r.passRate : Infinity;
  const costPerPass = evalFee * expAttempts + (isFinite(expAttempts) ? (activationFee || 0) : 0);
  const expSessions = (r.avgDaysToPass != null && isFinite(expAttempts))
    ? (expAttempts - 1) * (r.avgDaysToBreach != null ? r.avgDaysToBreach : 0) + r.avgDaysToPass
    : Infinity;
  return { resolved, expAttempts, costPerPass, expSessions };
}

// Runs the full eval+funded simulation for ONE (challenge, size) config. Pulled out of run() so
// autoDetectBestAccount() can call it repeatedly — once "quick" (coarse screen) per config in the
// full 5x4 matrix, then "full" (today's exact resolution) on the shortlisted finalists only.
// LucidDirect has no eval stage at all: it skips straight to the funded sweep and the "cost to get
// funded" is just its flat instant-funding fee, not a simulated renewal.
async function simulateAccount(pool, shift0, costNq, s, cfg, opts) {
  opts = opts || {};
  const quick = !!opts.quick;
  const onStep = opts.onStep || (r => r);
  const nSimsHeadline = quick ? 1500 : s.nSims;
  const sweepSims = quick ? 1200 : Math.min(s.nSims, 8000);
  const sweepFr = quick ? QUICK_SWEEP_FRACTIONS : SWEEP_FRACTIONS;
  const fundedFr = quick ? QUICK_FUNDED_FRACTIONS : FUNDED_FRACTIONS;

  const evalConsistencyLimit = (cfg.consistencyStage === 'eval' && s.consOn) ? cfg.consistencyPct : Infinity;
  const fundedConsistencyLimit = (cfg.consistencyStage === 'funded' && s.consOn) ? cfg.consistencyPct : Infinity;
  // Apex enforces its threshold in real time on unrealized equity — the breach basis is fixed
  // ('mae'), not a user-selectable ambiguity like Lucid's. trailMode / deadline / tierTable /
  // safetyNet are engine no-ops at their Lucid defaults, so Lucid behavior is untouched.
  const breachMode = cfg.breachModeOverride || s.breachMode;
  const evalBase = { costNq, horizon: s.horizon, blockLength: s.blockLen, consistencyLimit: evalConsistencyLimit, breachMode, target: cfg.target, mll: cfg.mll, ddLock: cfg.evalDdLock, minTradeDays: cfg.minTradeDays, dll: cfg.evalDll, dllLiquidate: !!cfg.dllLiquidate, trailMode: cfg.trailMode, deadline: cfg.evalDeadline };
  const fundedBase = { costNq, blockLength: 5, breachMode, mll: cfg.mll, ddLock: cfg.paDdLock, dll: cfg.dll, dllLiquidate: !!cfg.dllLiquidate, tierStartMini: cfg.tierStartMini, tierStepDollars: cfg.tierStepDollars, tierMaxMini: cfg.tierMaxMini, tierTable: cfg.tierTable, trailMode: cfg.fundedTrailMode || cfg.trailMode, safetyNet: cfg.safetyNet, cycleGoals: cfg.cycleGoals || null, needDays: cfg.needDays, dayThr: cfg.dayThr, minReq: cfg.minReq, reqFrac: cfg.reqFrac, maxReq: cfg.maxReq, split: cfg.split, fundedConsistencyLimit };

  let headline = null, control = null, modes = null, deg = null, sweep = null, bestEval = null, bestSpeed = null;

  if (cfg.evalRequired) {
    headline = await onStep(E.simulateEval(pool.sessions, { ...evalBase, nSims: nSimsHeadline, nContracts: s.evalSize, seed: s.seed }));
    control = await onStep(E.simulateEval(pool.sessions, { ...evalBase, nSims: nSimsHeadline, nContracts: s.evalSize, seed: s.seed + 1, shift: shift0 }));
    if (!quick) {
      if (!cfg.breachModeOverride) {
        modes = {};
        for (const m of ['eod', 'trade', 'mae']) modes[m] = await onStep(E.simulateEval(pool.sessions, { ...evalBase, breachMode: m, nSims: sweepSims, nContracts: s.evalSize, seed: s.seed + 2 }));
      }
      deg = [];
      for (const [label, wr, shrink] of DEG) { const dp = E.degradePool(pool.sessions, wr, shrink, 20240101); deg.push([label, await onStep(E.simulateEval(dp, { ...evalBase, nSims: sweepSims, nContracts: s.evalSize, seed: s.seed + 3 }))]); }
    }
    sweep = [];
    for (const nc of sizesFor(sweepFr, cfg.maxMini)) {
      const r = await onStep(E.simulateEval(pool.sessions, { ...evalBase, nSims: sweepSims, nContracts: nc, seed: s.seed + 4 }));
      const c = await onStep(E.simulateEval(pool.sessions, { ...evalBase, nSims: sweepSims, nContracts: nc, seed: s.seed + 5, shift: shift0 }));
      sweep.push({ nc, mnq: Math.round(nc * 10), r, c, ...evalEconomics(r, s.evalFee, cfg.activationFee) });
    }
    // Two suggested sizes, NOT one — an eval account is a cheap, re-armable option, so "maximize raw
    // pass probability" is the wrong objective either way (program-memory rule: eval and funded sizing
    // are different objectives, and cost and speed can point at different sizes from each other too).
    const evalCand = sweep.filter(d => d.resolved >= 0.5);
    const evalPickFrom = evalCand.length ? evalCand : sweep;
    bestEval = evalPickFrom.reduce((a, b) => b.costPerPass < a.costPerPass ? b : a);
    bestSpeed = evalPickFrom.reduce((a, b) => b.expSessions < a.expSessions ? b : a);
  }

  const funded = [];
  for (const nc of sizesFor(fundedFr, cfg.fundedMaxMini)) {
    const r = await onStep(E.simulateFunded(pool.sessions, { ...fundedBase, nSims: sweepSims, nContracts: nc, seed: s.seed + 6 }));
    r.netEV = r.expectedPayout - r.blownRate * s.blownCost; r.mnq = Math.round(nc * 10); funded.push(r);
  }
  // Funded-size selection is a two-stage decision made ON THE LIFETIME OBJECTIVE, not first-payout
  // EV: the first-payout sweep nominates the top few candidate sizes (cheap), then each candidate
  // gets a full-year life simulation and the size with the best net lifetime income wins. A smaller
  // contract that survives the year and keeps collecting payouts regularly beats the size that
  // merely maximizes the first payout.
  const LIFE_HORIZON = 250;
  const lifeFor = (nc, nSims, seed) => E.simulateFunded(pool.sessions, {
    ...fundedBase, payoutMode: 'life', horizon: LIFE_HORIZON, blockLength: s.blockLen,
    payoutCaps: cfg.payoutCaps, maxPayouts: cfg.maxPayouts || 0,
    nSims, nContracts: nc, seed,
  });
  const cand = funded.filter(f => f.blownRate <= 0.5); const pickFrom = cand.length ? cand : funded;
  const lifeCands = [...pickFrom].sort((a, b) => b.netEV - a.netEV).slice(0, 3);
  let bestLifeCand = null, bestLifeNet = -Infinity;
  for (const c of lifeCands) {
    const lr = await onStep(lifeFor(c.nContracts, quick ? 800 : sweepSims, s.seed + 8));
    const net = lr.expLifetimeIncome - lr.blownRate * s.blownCost;
    if (net > bestLifeNet) { bestLifeNet = net; bestLifeCand = c; }
  }
  const best = bestLifeCand || pickFrom.reduce((a, b) => b.netEV > a.netEV ? b : a);
  let detail;
  if (quick) {
    detail = best; // approximate in quick mode: reuse the sweep-resolution winner, no extra full-nSims run
  } else {
    detail = await onStep(E.simulateFunded(pool.sessions, { ...fundedBase, nSims: s.nSims, nContracts: best.nContracts, seed: s.seed + 7 }));
    detail.netEV = detail.expectedPayout - detail.blownRate * s.blownCost; detail.mnq = best.mnq;
  }

  // Full account-LIFE simulation at the lifetime-chosen size, at full precision: one trading year
  // (250 sessions) of repeated payout cycles — per-request caps, consistency + qualifying-day
  // resets each cycle, equity debited on withdrawal, Apex PAs closing after their 6th payout,
  // LucidFlex/Direct moving live after their 5th, LucidPro/Daily running on. Banked payouts survive a later blow-up.
  const life = await onStep(lifeFor(best.nContracts, quick ? 1200 : Math.min(s.nSims, 10000), s.seed + 9));
  life.netLifetime = life.expLifetimeIncome - life.blownRate * s.blownCost;

  // Unified $-and-time-to-reach-funded, defined for every config including no-eval LucidDirect (a
  // flat, certain fee and zero sessions). The RANKING metric is now lifetime: expected first-year
  // funded income (net of blown-account cost) minus the expected $ cost of getting funded.
  const evalCostToPass = cfg.evalRequired ? bestEval.costPerPass : cfg.fee;
  const evalSessionsToPass = cfg.evalRequired ? bestSpeed.expSessions : 0;
  const firstPayoutScore = isFinite(evalCostToPass) ? detail.netEV - evalCostToPass : -Infinity;
  const overallScore = isFinite(evalCostToPass) ? life.netLifetime - evalCostToPass : -Infinity;
  // Stacked advantage: with a trade copier (both firms allow copying your OWN accounts, same
  // direction only), one strategy's signals can run on up to maxAccounts funded accounts at once —
  // Apex 20 vs Lucid 5. Costs and income both scale ~linearly (copied accounts are ~perfectly
  // correlated: they pass together, pay together, and blow together), so stacked EV = N x per-account.
  const stackedScore = isFinite(overallScore) ? overallScore * cfg.maxAccounts : -Infinity;

  return { cfg, headline, control, modes, deg, sweep, bestEval, bestSpeed, funded, best, detail, life, sweepSims,
           evalCostToPass, evalSessionsToPass, firstPayoutScore, overallScore, stackedScore };
}

function showRunError(context, err) {
  console.error(err);
  $('runError').innerHTML = `<b>${context} failed:</b> ${String(err && err.message || err)} — if this looks like a bug rather than a data problem, try a different browser or re-download the latest version.`;
  $('runError').classList.remove('hidden');
}
// Primary action: "Run assessment" auto-detects the best account across BOTH firms (assessment +
// 32-config screen + top-4 confirmation). The ghost button analyzes only the account picked in the
// dropdowns — for comparing a specific config on equal footing, or re-running with edited fees.
$('runBtn').addEventListener('click', autoDetectBestAccount);
$('autoDetectBtn').addEventListener('click', run);
async function run() {
  if (!STATE.raw) return; const s = getSettings(); $('runBtn').disabled = true; $('autoDetectBtn').disabled = true;
  $('autoDetectCard').classList.add('hidden'); $('runError').classList.add('hidden');
  const prog = $('progress'); prog.style.display = 'block';
  try {
    const trades = STATE.raw.built.trades;
    const bc = STATE.backtestCharged;
    const realMini = frictionMiniEquiv(s);
    const btMini = (s.netOfCosts && bc && bc.hadData) ? bc.rtPerMiniEquiv : 0;
    const costNq = realMini - btMini;                              // additional cost, per mini-equiv
    const realSrc = sourceRT(s);
    const btSrc = (s.netOfCosts && bc && bc.hadData) ? bc.rtPerSourceContract : 0;

    // assessment (in source-contract $)
    const assessment = L.assess(trades, { variantCount: s.variantCount, realizedRT: realSrc, backtestRT: btSrc, tpDollars: s.tpDollars, slDollars: s.slDollars });
    // auto-run geometry placebo (needs ≥30 bracket-resolved trades) + the S–E tier score
    const placebo = assessment.geometry ? L.runGeometryPlacebo(trades, assessment.geometry, { seeds: 50, realizedRT: realSrc, backtestRT: btSrc, seed: s.seed + 500 }) : null;
    const tier = L.tierScore(assessment, placebo);

    const pool = buildPool(trades, s.inst, s.rollHour);
    const shift0 = E.zeroEdgeShift(pool.sessions, costNq);
    const cfg = s.cfg;
    const steps = (cfg.evalRequired ? (2 + (cfg.breachModeOverride ? 0 : 3) + DEG.length + SWEEP_FRACTIONS.length * 2) : 0) + FUNDED_FRACTIONS.length + 5;
    let done = 0;
    const onStep = async r => { prog.querySelector('.bar').style.width = (100 * ++done / steps).toFixed(1) + '%'; await tick(); return r; };

    const acct = await simulateAccount(pool, shift0, costNq, s, cfg, { quick: false, onStep });

    STATE.results = { s, pool, costNq, realMini, btMini, realSrc, btSrc, assessment, placebo, tier, runAt: new Date().toISOString(), ...acct };
    renderAll(STATE.results); $('results').classList.remove('hidden'); $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) { showRunError('Assessment run', err); }
  finally { $('runBtn').disabled = false; $('autoDetectBtn').disabled = false; prog.style.display = 'none'; }
}

/* ---- auto-detect: screen every (challenge, size) Lucid currently offers, coarse-then-fine ---- */
// Per-candidate settings: same instrument/friction/simulation prefs as the user's own settings, but
// evalSize clamped to what THIS account allows and evalFee reset to THIS account's own default fee —
// never a different account's manually-edited fee. Every candidate must be ranked on its own terms.
const sFor = (s, cfg) => Object.assign({}, s, { evalSize: Math.min(cfg.maxMini, Math.max(0.1, s.evalSize)), evalFee: cfg.fee });

async function autoDetectBestAccount() {
  if (!STATE.raw) return;
  const s = getSettings(); $('runBtn').disabled = true; $('autoDetectBtn').disabled = true;
  $('runError').classList.add('hidden');
  const prog = $('autoDetectProgress'); prog.classList.remove('hidden'); prog.textContent = 'Screening the full Lucid + Apex lineup…'; await tick();
  try {
    const trades = STATE.raw.built.trades;
    const bc = STATE.backtestCharged;
    const realMini = frictionMiniEquiv(s);
    const btMini = (s.netOfCosts && bc && bc.hadData) ? bc.rtPerMiniEquiv : 0;
    const costNq = realMini - btMini;
    const realSrc = sourceRT(s);
    const btSrc = (s.netOfCosts && bc && bc.hadData) ? bc.rtPerSourceContract : 0;

    // Assessment/placebo/tier describe the trade list, not the account — compute once, reused
    // regardless of which config wins.
    const assessment = L.assess(trades, { variantCount: s.variantCount, realizedRT: realSrc, backtestRT: btSrc, tpDollars: s.tpDollars, slDollars: s.slDollars });
    const placebo = assessment.geometry ? L.runGeometryPlacebo(trades, assessment.geometry, { seeds: 50, realizedRT: realSrc, backtestRT: btSrc, seed: s.seed + 500 }) : null;
    const tier = L.tierScore(assessment, placebo);

    const pool = buildPool(trades, s.inst, s.rollHour);
    const shift0 = E.zeroEdgeShift(pool.sessions, costNq);

    // Stage 1 — coarse screen every (firm, family, size) config across ALL supported firms.
    const configs = [];
    for (const fk of L.FIRM_KEYS) {
      const F = L.FIRMS[fk];
      for (const fam of F.familyKeys) for (const size of F.sizes) configs.push(L.getAccountConfig(fk, fam, size));
    }
    const screened = [];
    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      prog.textContent = `Screening ${cfg.name} $${cfg.size / 1000}K… (${i + 1}/${configs.length})`;
      await tick();
      screened.push(await simulateAccount(pool, shift0, costNq, sFor(s, cfg), cfg, { quick: true }));
    }
    screened.sort((a, b) => b.overallScore - a.overallScore);
    const finalists = screened.slice(0, 4);
    // Stacking reorders across firms (Apex allows 20 concurrent copy-traded PAs vs Lucid's 5), so
    // the best STACKED candidates must reach full-precision confirmation too — an account ranked
    // 5th per-account can be 1st when multiplied by its stack ceiling.
    const byStack = [...screened].sort((a, b) => b.stackedScore - a.stackedScore);
    for (const c of byStack.slice(0, 2)) if (!finalists.includes(c)) finalists.push(c);

    // Stage 2 — full-precision confirmation, finalists only (today's exact resolution).
    const confirmed = [];
    for (let i = 0; i < finalists.length; i++) {
      const cfg = finalists[i].cfg;
      const steps = (cfg.evalRequired ? (2 + (cfg.breachModeOverride ? 0 : 3) + DEG.length + SWEEP_FRACTIONS.length * 2) : 0) + FUNDED_FRACTIONS.length + 5;
      let done = 0;
      const onStep = async r => { done++; prog.textContent = `Confirming ${cfg.name} $${cfg.size / 1000}K in detail… (${i + 1}/${finalists.length}, ${Math.round(100 * done / steps)}%)`; await tick(); return r; };
      confirmed.push(await simulateAccount(pool, shift0, costNq, sFor(s, cfg), cfg, { quick: false, onStep }));
    }
    confirmed.sort((a, b) => b.overallScore - a.overallScore);
    const winner = confirmed[0];
    if (!isFinite(winner.overallScore)) throw new Error('No viable account found in the lineup — every config failed to resolve at a usable size for this strategy.');

    // Winner's-curse guard (selection/estimation split): the winner was chosen as the maximum of 32
    // noisy estimates, so its own selection-run numbers are optimistic by construction. Re-simulate
    // ONLY the winner with an independent seed and report THOSE numbers everywhere — the selection
    // run decides who wins, the fresh run decides what to believe about it.
    {
      const cfg = winner.cfg;
      const steps = (cfg.evalRequired ? (2 + (cfg.breachModeOverride ? 0 : 3) + DEG.length + SWEEP_FRACTIONS.length * 2) : 0) + FUNDED_FRACTIONS.length + 5;
      let done = 0;
      const onStep = async r => { done++; prog.textContent = `Winner's-curse check: re-simulating ${cfg.name} $${cfg.size / 1000}K with fresh seeds… (${Math.round(100 * done / steps)}%)`; await tick(); return r; };
      const sIndep = Object.assign({}, sFor(s, cfg), { seed: s.seed + 7919 });
      var indep = await simulateAccount(pool, shift0, costNq, sIndep, cfg, { quick: false, onStep });
      indep.selectionScore = winner.overallScore;
    }

    $('firm').value = winner.cfg.firmKey; repopulateChallenges();
    $('challenge').value = winner.cfg.familyKey; $('accountSize').value = winner.cfg.size;
    onChallengeOrSizeChange();
    const s2 = getSettings();

    STATE.results = { s: s2, pool, costNq, realMini, btMini, realSrc, btSrc, assessment, placebo, tier, runAt: new Date().toISOString(), ...indep };
    renderAll(STATE.results);
    renderAutoDetectCard(confirmed, screened, indep);
    $('autoDetectCard').classList.remove('hidden');
    $('results').classList.remove('hidden');
    $('autoDetectCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) { showRunError('Auto-detect', err); }
  finally { $('runBtn').disabled = false; $('autoDetectBtn').disabled = false; prog.classList.add('hidden'); }
}

/* ================= RENDER ================= */
function tile(lbl, val, sub, opts = {}) {
  return `<div class="tile ${opts.hero ? 'hero' : ''}"><div class="lbl">${lbl}</div><div class="val" ${opts.color ? `style="color:${opts.color}"` : ''}>${val}</div>${sub ? `<div class="sub2">${sub}</div>` : ''}</div>`;
}
function renderAll(R) { renderTier(R); renderAssessment(R); renderRecommendations(R); renderEval(R); renderBreach(R); renderDeg(R); renderFunded(R); renderMethod(R); renderReport(R); }

/* ---- verdict logic ---- */
function computeVerdict(R) {
  const a = R.assessment, pb = R.placebo;
  const clears = { pf: a.pf >= 1.10, years: a.yearsPositive / a.yearsTotal >= 0.65, floor: a.dailyT >= a.floor, trades: a.n >= 100, grosscost: a.grossCost >= 3, placebo: pb ? pb.passes : null };
  const nClear = Object.values(clears).filter(Boolean).length;
  const total = pb ? 6 : 5;                          // untestable placebo doesn't count against the denominator
  const coreOk = clears.pf && clears.years && clears.floor && clears.grosscost;
  let v, cls, reason;
  if (!clears.trades) { v = 'INSUFFICIENT'; cls = 'vb-iterate'; reason = `only ${a.n} trades — statistics are noise below ~100.`; }
  else if (!isFinite(a.netReal) || a.netReal <= 0) { v = 'FAIL'; cls = 'vb-fail'; reason = 'negative expectancy after real-market friction — no edge to deploy.'; }
  else if (coreOk && clears.placebo === false) { v = 'ITERATE'; cls = 'vb-iterate'; reason = `clears PF, year-structure, the noise floor (N=${a.variantCount}) and gross/cost — but the ${pb.seeds}-seed geometry placebo panel wasn’t beaten (p=${pb.pValueT.toFixed(3)}), so the edge isn’t yet distinguishable from bracket-resolution chance.`; }
  else if (coreOk) { v = 'TRACK'; cls = 'vb-track'; reason = `clears PF, year-structure, the noise floor (N=${a.variantCount}) and gross/cost` + (clears.placebo ? `, and beats the ${pb.seeds}-seed geometry placebo panel (p=${pb.pValueT.toFixed(3)})` : '') + ` — but the tape is spent, so a forward track, not a deploy, is the honest next step.`; }
  else if (clears.pf && clears.years && clears.grosscost && !clears.floor) { v = 'ITERATE'; cls = 'vb-iterate'; reason = `edge present but daily t ${a.dailyT.toFixed(2)} is under the noise floor √(2 ln ${a.variantCount}) = ${a.floor.toFixed(2)} — needs a lower variant count or a stronger cell.`; }
  else if (nClear >= 3) { v = 'ITERATE'; cls = 'vb-iterate'; reason = `${nClear}/${total} deploy criteria clear — characterise the effect before risking money.`; }
  else { v = 'FAIL'; cls = 'vb-fail'; reason = `${nClear}/${total} deploy criteria clear — not a deployable edge as it stands.`; }
  return { v, cls, reason, clears };
}

/* ---- tier badge ---- */
const TIER_INFO = {
  S: { label: 'Exceptional', desc: 'Clears every criterion with room to spare. Still needs a forward track before real money — nothing here replaces live confirmation.' },
  A: { label: 'Strong', desc: 'Clears the deploy bar. Track it forward; this is about as good as a backtest alone can look.' },
  B: { label: 'Promising', desc: 'Real signal, but at least one criterion is thin. Worth another round of investigation before sizing up.' },
  C: { label: 'Mixed signal', desc: 'Some criteria clear, others don’t. Treat this as a lead to investigate, not an edge to trade.' },
  D: { label: 'Weak', desc: 'Either the sample is too small to trust or several criteria fail. Not enough here to act on yet.' },
  E: { label: 'Not viable', desc: 'Loses money after real-market friction, or fails badly enough that sizing can’t fix it.' },
};
function renderTier(R) {
  const t = R.tier, info = TIER_INFO[t.tier] || { label: '', desc: '' };
  const sub = t.subScores, mx = t.max;
  const names = { pf: 'PF', dailyT: 'Daily t', years: 'Years', grossCost: 'Gross/cost', placebo: 'Placebo' };
  const breakHtml = ['pf', 'dailyT', 'years', 'grossCost', 'placebo'].map(k => `<span><b>${Math.round(sub[k])}</b>/${mx[k]} ${names[k]}</span>`).join('');
  $('tierRow').innerHTML = `<div class="tierBadge tier-${t.tier}">${t.tier}</div>` +
    `<div class="tierMeta">` +
      `<div class="tierLabel">${info.label} <span class="tierScoreNum">${t.score}/100</span></div>` +
      `<div class="tierDesc">${info.desc}</div>` +
      `<div class="tierBreak">${breakHtml}</div>` +
      t.notes.map(n => `<div class="tierNote">⚠ ${n}</div>`).join('') +
    `</div>`;
}

function renderAssessment(R) {
  const a = R.assessment, s = R.s; const vd = computeVerdict(R);
  const good = cssVar('--good-text'), crit = cssVar('--crit'), pos = cssVar('--pos'), neg = cssVar('--neg');
  const netReal = a.netReal;   // expectancy at real friction (source $) — single source of truth, from analysis.js
  $('assessSubtitle').textContent = `${s.inst} · ${a.n.toLocaleString()} trades · ${new Date(a.dateMin * 60000).toISOString().slice(0, 10)} → ${new Date(a.dateMax * 60000).toISOString().slice(0, 10)} · real friction ${fmtUsd2(R.realSrc)}/RT`;
  $('verdictBanner').className = 'verdict-banner ' + vd.cls;
  $('verdictBanner').innerHTML = `<span class="big">${vd.v}</span><span>${vd.reason}</span>`;

  const floorTxt = a.dailyT >= a.floor ? good : crit;
  $('assessTiles').innerHTML =
    tile('Expectancy / trade', fmtUsd2(netReal), `at real friction · was ${fmtUsd2(a.netMean)} backtested`, { hero: true, color: netReal > 0 ? good : crit }) +
    tile('95% CI', `${fmtUsd2(a.expectancyCI[0])} … ${fmtUsd2(a.expectancyCI[1])}`, 'bootstrap, per-trade') +
    tile('Profit factor', a.pf.toFixed(3), vd.clears.pf ? '≥ 1.10 ✓' : '< 1.10') +
    tile('Daily t', a.dailyT.toFixed(2), `vs noise floor ${a.floor.toFixed(2)} (N=${a.variantCount})`, { color: floorTxt }) +
    tile('Years positive', `${a.yearsPositive}/${a.yearsTotal}`, vd.clears.years ? '≥ 65% ✓' : '< 65%') +
    tile('Gross / cost', a.grossCost.toFixed(2), vd.clears.grosscost ? '≥ 3 ✓' : '< 3 (friction-heavy)');

  // callouts
  const co = [];
  if (a.geometry && a.geometry.headlineMatchesNull) {
    const z = a.geometry.z;
    co.push({ cls: z >= 2 ? '' : 'warn', t: 'The win rate is geometry, not edge',
      h: `Your ${fmtPct(a.winRate)} win rate equals the bracket null S/(T+S) = ${fmtPct(a.geometry.nullRate)} (target ${fmtUsd(a.geometry.T)} vs stop ${fmtUsd(a.geometry.S)}) almost exactly — a coin-flip strategy with this bracket wins at the same rate. The real test is on the ${a.geometry.resolvedN.toLocaleString()} bracket-resolved trades: they win <b>${fmtPct(a.geometry.resolvedWin)}</b> against a cost-adjusted null of ${fmtPct(a.geometry.nullC)}, <b>z = ${z.toFixed(2)}</b>${z >= 2 ? ' — real edge in where the brackets resolve.' : ' — not distinguishable from the bracket geometry.'}` });
  }
  if (a.geometry) {
    const pb = R.placebo;
    if (pb) {
      co.push({ cls: pb.passes ? '' : 'warn', t: pb.passes ? 'Beats the geometry placebo panel' : 'Doesn’t clearly beat the geometry placebo panel',
        h: `${pb.seeds} seeded coin-flip trials replayed the ${fmtPct(pb.resolvedShare)} of trades that resolve on the bracket at the cost-adjusted null rate, holding every other exit at its real observed value. Real daily mean <b>${fmtUsd2(pb.realMean)}</b> vs placebo ${fmtUsd2(pb.placeboMean)} (range ${fmtUsd2(pb.placeboMeanRange[0])} … ${fmtUsd2(pb.placeboMeanRange[1])}) — beat <b>${pb.seeds - pb.beatT}/${pb.seeds}</b> seeds on daily t, <b>p = ${pb.pValueT.toFixed(3)}</b>${pb.passes ? ' — clears the p&lt;0.05 placebo criterion.' : ' — doesn’t clear p&lt;0.05; not yet distinguishable from bracket-resolution chance.'}` });
    } else if (a.geometry.resolvedN < 30) {
      co.push({ cls: 'warn', t: 'Placebo panel not run', h: `Only ${a.geometry.resolvedN} trades resolve on the bracket — too few for a seeded placebo panel (needs ≥30 resolved trades).` });
    }
  }
  if (a.oneSided) {
    const dir = a.longN ? 'long' : 'short';
    co.push({ cls: 'warn', t: `One-sided (${dir}-only) — some of this is drift`,
      h: `Every trade is ${dir}. Over a trending market, an information-free ${dir} entry collects part of this expectancy for free. Until a random-entry ${dir} placebo against real price data runs, treat some share of the ${fmtUsd2(netReal)}/trade as beta, not alpha.` });
  }
  const gap = R.realSrc - R.btSrc;
  if (R.s.netOfCosts && gap > 0.5) co.push({ cls: '', t: 'Friction gap closed', h: `Your backtest charged ${fmtUsd2(R.btSrc)}/RT; real-market friction for ${s.inst} is <b>${fmtUsd2(R.realSrc)}/RT</b> (+${fmtUsd2(gap)}). Every number on this page already reflects the higher cost.` });
  if (s.variantCount <= 1) co.push({ cls: 'warn', t: 'Set your variant count', h: `The noise floor assumes <b>1</b> variant tried. If you tested N parameter sets, the daily t must clear √(2 ln N) — e.g. N=50 → 2.80, N=500 → 3.53. Enter your real count in Settings; it can flip the verdict.` });
  $('assessCallouts').innerHTML = co.map(c => `<div class="callout ${c.cls}"><div class="ct">${c.t}</div>${c.h}</div>`).join('');

  renderYearChart(R);
  if (a.exitMix) $('exitTable').innerHTML = '<table><tr><th>Exit reason</th><th>Trades</th><th>Avg $/trade</th><th>Net $</th><th>Win%</th></tr>' +
    a.exitMix.map(x => `<tr><td>${x.sig}</td><td>${x.n.toLocaleString()}</td><td class="${x.avg >= 0 ? 'pos' : 'neg'}">${fmtUsd2(x.avg)}</td><td>${fmtUsd(x.net)}</td><td>${fmtPct(x.win)}</td></tr>`).join('') + '</table>';
  else $('exitTable').innerHTML = '<div class="note">No exit-signal column in this file.</div>';
}

function buildRecommendations(R) {
  const a = R.assessment, s = R.s, pb = R.placebo; const recs = [];
  // 1. variant count if unset
  if (s.variantCount <= 1) recs.push({ p: '!', b: `<b>Enter how many variants you tried.</b> The noise-floor test is only honest with the true count. If it was more than ~${Math.ceil(Math.exp(a.dailyT * a.dailyT / 2))} the daily t (${a.dailyT.toFixed(2)}) no longer clears the floor.`, c: 'Free — changes the verdict, not the data.' });
  // 2. spent tape / forward track
  recs.push({ p: (a.yearsPositive / a.yearsTotal >= 0.65 && a.pf >= 1.1) ? '1' : '2', b: `<b>Start a paper forward track now.</b> This backtest is in-sample on a spent tape — there is no clean out-of-sample left to confirm it. A live paper record is the only untainted evidence, and the clock is the scarce resource.`, c: 'Zero cost, starts the OOS clock today.' });
  // 2b. geometry placebo not beaten
  if (pb && !pb.passes) recs.push({ p: '2', b: `<b>The bracket-geometry placebo panel wasn’t beaten</b> (p=${pb.pValueT.toFixed(3)} on ${pb.seeds} seeds). At this sample, the ${fmtPct(pb.resolvedShare)} of trades that resolve on the bracket aren’t clearly better than a coin flip at the cost-adjusted rate. Weight the win-rate-vs-geometry z-score above over the headline expectancy until this clears.`, c: 'Directly answers the deploy-bar placebo criterion.', cls: 'warn' });
  // 3. losing exit
  if (a.exitMix) { const worst = a.exitMix.filter(x => x.avg < 0 && x.n >= 20).sort((x, y) => x.avg - y.avg)[0]; if (worst && worst.sig.toLowerCase().indexOf('stop') < 0) recs.push({ p: '3', b: `<b>Test removing the “${worst.sig}” exit.</b> It loses ${fmtUsd2(worst.avg)}/trade over ${worst.n} trades. Removing it might help — but it is one more variant, so re-check the noise floor after (this is exactly how overfitting creeps in).`, c: 'Variant +1 — count it.', cls: 'warn' }); }
  // 4. one-sided placebo (directional/drift — needs real price data; distinct from the auto-run bracket-geometry placebo above)
  if (a.oneSided) recs.push({ p: '3', b: `<b>Run a random-entry ${a.longN ? 'long' : 'short'} placebo against real price data.</b> This is different from the bracket-geometry panel above, which only tests whether ${a.longN ? 'long' : 'short'} entries resolve against the target/stop better than chance — it can’t see market drift. A true directional placebo needs OHLC price data this tool doesn’t have; it would measure how much of the ${fmtUsd2(a.netReal)}/trade an information-free ${a.longN ? 'long' : 'short'} in this window would have collected for free.`, c: 'Settles the alpha-vs-beta question — needs raw price data.' });
  // 5. stop vs breach room
  if (a.maeStat && s.slDollars) { if (a.maeStat.p90 >= s.slDollars * 0.95) recs.push({ p: '!', b: `<b>Your stop can’t fire before the account breaches at size.</b> MAE p90 is ${fmtUsd(a.maeStat.p90)} against a ${fmtUsd(s.slDollars)} stop. On a fresh 50K under the intraday-breach reading, 2 minis leaves ${fmtUsd(1000)}/contract of room — less than your stop. Keep the eval at 1 mini, or move the stop inside the breach distance.`, c: 'Structural — sizing can’t fix a stop wider than the room.', cls: 'crit' }); }
  // 6. friction
  if (R.realSrc - R.btSrc > 3) recs.push({ p: '3', b: `<b>Re-run your backtest with realistic slippage.</b> It charged ${fmtUsd2(R.btSrc)}/RT; real ${s.inst} friction is ${fmtUsd2(R.realSrc)}/RT. This page already applies the gap, but your MultiCharts equity curve doesn’t — set slippage to ~${(( (R.realSrc - 2*s.comm)/(2*L.INSTRUMENTS[s.inst].tickVal) )).toFixed(1)} ticks/side to match.`, c: 'Aligns your platform with reality.' });
  // 7. correlation
  recs.push({ p: '3', b: `<b>Measure daily-P&L correlation to your other strategies before giving this a book slot.</b> A second rule on the same instrument competes for the slot rather than adding breadth — decorrelation has to come from a different instrument, session, or event type.`, c: 'Decides whether it diversifies or duplicates.' });

  const order = { '!': 0, '1': 1, '2': 2, '3': 3 };
  recs.sort((x, y) => order[x.p] - order[y.p]);
  return recs;
}
function renderRecommendations(R) {
  const recs = buildRecommendations(R);
  $('recList').innerHTML = recs.map(r => `<li><span class="pri ${r.cls || ''}">${r.p}</span><div class="body">${r.b}<div class="cost">${r.c}</div></div></li>`).join('');
}

function renderYearChart(R) {
  const yrs = R.assessment.yearly; const W = 960, H = 240, Lm = 52, Rm = 12, T = 12, B = 30;
  const box = $('yearChart'); box.innerHTML = '';
  $('yearSub').textContent = `${yrs.length} calendar years · ${R.assessment.yearsPositive} positive`;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Net profit by year' }, box);
  const nets = yrs.map(y => y.net); const lo = Math.min(0, ...nets), hi = Math.max(0, ...nets);
  const Y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  const step = niceStep(hi - lo);
  for (let g = Math.ceil(lo / step) * step; g <= hi + 1e-9; g += step) { sv('line', { x1: Lm, x2: W - Rm, y1: Y(g), y2: Y(g), stroke: Math.abs(g) < 1e-9 ? cssVar('--baseline') : cssVar('--grid'), 'stroke-width': 1 }, svg); sv('text', { x: Lm - 6, y: Y(g) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: cssVar('--muted') }, svg).textContent = (g < 0 ? '−$' : '$') + Math.abs(Math.round(g / 1000)) + 'k'; }
  const slot = (W - Lm - Rm) / yrs.length, bw = Math.min(46, slot - 8);
  yrs.forEach((y, i) => {
    const x = Lm + slot * i + (slot - bw) / 2; const y0 = Y(0), y1 = Y(y.net); const top = Math.min(y0, y1), h = Math.max(1, Math.abs(y0 - y1)); const rr = Math.min(4, h);
    const up = y.net >= 0;
    const d = up ? `M${x},${top + h} L${x},${top + rr} Q${x},${top} ${x + rr},${top} L${x + bw - rr},${top} Q${x + bw},${top} ${x + bw},${top + rr} L${x + bw},${top + h} Z`
                 : `M${x},${top} L${x + bw},${top} L${x + bw},${top + h - rr} Q${x + bw},${top + h} ${x + bw - rr},${top + h} L${x + rr},${top + h} Q${x},${top + h} ${x},${top + h - rr} Z`;
    sv('path', { d, fill: up ? cssVar('--pos') : cssVar('--neg') }, svg);
    sv('text', { x: x + bw / 2, y: H - B + 16, 'text-anchor': 'middle', 'font-size': 10.5, fill: cssVar('--muted') }, svg).textContent = y.year;
    const hit = sv('rect', { x: Lm + slot * i, y: T, width: slot, height: H - T - B, fill: 'transparent' }, svg);
    hit.addEventListener('mousemove', ev => showTip(`<div class="t">${y.year}</div><div class="r">Net<b>${fmtUsd(y.net)}</b></div><div class="r">Trades<b>${y.n}</b></div><div class="r">Avg<b>${fmtUsd2(y.avg)}</b></div><div class="r">t<b>${y.t.toFixed(2)}</b></div>`, ev.clientX, ev.clientY));
    hit.addEventListener('mouseleave', hideTip);
  });
}

/* ---- eval / breach / deg / funded (adapted from v1) ---- */
const fmtSess = v => isFinite(v) ? Math.round(v).toLocaleString() : '—';
function renderEval(R) {
  const { s, cfg, pool } = R;
  updatePropTitle(cfg);
  if (!cfg.evalRequired) {
    $('evalTiles').innerHTML = tile('No evaluation', cfg.name, `pay ${fmtUsd(cfg.fee)} and you're funded immediately — no pass/breach simulation applies`, { hero: true }) +
      tile('Instant-funding fee', fmtUsd(cfg.fee), 'one-time, certain — vs. the other challenges’ probabilistic eval cost') +
      tile('Funded consistency', cfg.consistencyStage === 'funded' ? `${Math.round(cfg.consistencyPct * 100)}%` : 'none', 'largest day / total profit, gates payouts') +
      tile('Daily loss limit', cfg.dll ? fmtUsd(cfg.dll) : 'none', 'soft breach — locks trading, doesn’t blow the account');
    $('evalNote').textContent = `${cfg.name} $${(cfg.size / 1000)}K skips the eval stage entirely — see the Funded section below for what happens on the live account.`;
    $('evalCallouts').innerHTML = '';
    $('sweepChart').innerHTML = ''; $('sweepTable').innerHTML = ''; $('sweepLegend').innerHTML = ''; $('sweepSub').textContent = '';
    return;
  }
  const { headline: h, control: c, bestEval, bestSpeed } = R; const edge = h.passRate - c.passRate;
  const good = cssVar('--good-text'), crit = cssVar('--crit');
  const chosenMnq = Math.round(s.evalSize * 10);
  const your = evalEconomics(h, s.evalFee);
  $('evalTiles').innerHTML =
    tile('Cheapest eval size', `${bestEval.mnq} micro`, `${isFinite(bestEval.costPerPass) ? fmtUsd(bestEval.costPerPass) : '—'} · ~${fmtSess(bestEval.expSessions)} sessions to pass`, { hero: true }) +
    tile('Fastest eval size', `${bestSpeed.mnq} micro`, `~${fmtSess(bestSpeed.expSessions)} sessions · ${isFinite(bestSpeed.costPerPass) ? fmtUsd(bestSpeed.costPerPass) : '—'} to pass`, { hero: true }) +
    tile('Your size', `${chosenMnq} micro`, `${isFinite(your.costPerPass) ? fmtUsd(your.costPerPass) : '—'} · ~${fmtSess(your.expSessions)} sessions to pass`, { color: (chosenMnq === bestEval.mnq || chosenMnq === bestSpeed.mnq) ? undefined : (your.costPerPass > bestEval.costPerPass * 1.5 && your.expSessions > bestSpeed.expSessions * 1.5 ? crit : undefined) }) +
    tile('Pass probability', fmtPct(h.passRate), `CI ${fmtPct(h.passCI[0])}–${fmtPct(h.passCI[1])} · ${h.nSims.toLocaleString()} sims`) +
    tile('Zero-edge control', fmtPct(c.passRate), 'same trades, edge removed') +
    tile('Edge worth', (edge >= 0 ? '+' : '−') + Math.abs(edge * 100).toFixed(1) + ' pp', 'pass − control', { color: edge > 0.03 ? good : crit }) +
    tile('Breach probability', fmtPct(h.breachRate), 'account blown, fee lost') +
    (cfg.evalDeadline
      ? tile('Expired (30-day limit)', fmtPct(h.expiredRate || 0), `neither passed nor breached within ~${cfg.evalDeadline} sessions — fee lost, no resets`)
      : tile('Still alive', fmtPct(h.aliveRate), `${s.horizon} sessions — not a failure, no deadline`)) +
    tile('Median sessions (if it passes)', h.medianDaysToPass != null ? h.medianDaysToPass : '—', h.avgDaysToPass != null ? `avg ${h.avgDaysToPass.toFixed(1)} · conditional on passing, unlike the ~sessions-to-pass figures above` : '');
  const basisTxt = cfg.breachModeOverride ? 'real-time unrealized (fixed — Apex enforces intraday)' : { mae: 'intraday unrealized (MAE)', trade: 'closed balance/trade', eod: 'closing balance only' }[s.breachMode];
  $('evalNote').textContent = `${s.evalSize} mini-equiv executed as ${s.execType} · eval fee ${fmtUsd(s.evalFee)}/attempt${cfg.activationFee ? ` + ${fmtUsd(cfg.activationFee)} activation on pass` : ''} · additional friction ${fmtUsd2(R.costNq)}/RT vs backtest · breach basis ${basisTxt} · consistency ${s.consOn ? 'ON' : 'OFF'} · pool ${pool.sessions.length} sessions (${pool.activeDays} active)`;
  const co = [];
  if (cfg.trailMode === 'intraday' && pool.runupCoverage < 0.9) {
    co.push({ cls: 'crit', t: 'Run-up data missing — intraday trail is understated', h: `This account's drawdown ratchets on unrealized open-trade highs, which the simulation reads from your file's <b>Run-up</b> column — but only ${fmtPct(pool.runupCoverage)} of trades have one. Where it's missing, the trail only ratchets on closed balances, which UNDERSTATES breach risk. Re-export from MultiCharts with the Run-up column included before trusting these numbers.` });
  }
  if (edge < 0.05) co.push({ cls: 'crit', t: 'Pass rate ≈ luck', h: `The pass rate is within ${Math.abs(edge * 100).toFixed(1)} pp of the zero-edge control — at this size the container mostly measures variance, not your edge.` });
  if (bestEval.mnq !== bestSpeed.mnq) {
    co.push({ cls: '', t: 'Cheapest and fastest are different sizes here', h: `<b>${bestEval.mnq} micro</b> minimizes expected $ spent (${fmtPct(bestEval.r.passRate)} pass, ${fmtPct(bestEval.r.breachRate)} breach) by staying small enough that breaches are rare, even though each attempt runs long. <b>${bestSpeed.mnq} micro</b> minimizes expected sessions (${fmtPct(bestSpeed.r.passRate)} pass, ${fmtPct(bestSpeed.r.breachRate)} breach) by resolving each attempt fast, even though more attempts end in a breach and a re-arm. Bigger isn't simply faster overall: more breaches means more restarts, so the fastest size is usually well short of the largest one swept. Pick based on which is scarcer for you right now, time or eval fees.` });
  } else if (bestEval.mnq !== chosenMnq) {
    co.push({ cls: '', t: 'Eval sizing and funded sizing are different objectives', h: `Your eval account is a cheap, re-armable option — the size that minimizes both expected $ and expected sessions to get funded is <b>${bestEval.mnq} micro</b> (${fmtPct(bestEval.r.passRate)} pass, ${fmtPct(bestEval.r.breachRate)} breach), not the size that maximizes raw pass probability or matches the funded-stage suggestion below.` });
  }
  if (bestEval.resolved < 0.5 || bestSpeed.resolved < 0.5) co.push({ cls: 'warn', t: 'Horizon may be too short to size this confidently', h: `Only ${fmtPct(Math.min(bestEval.resolved, bestSpeed.resolved))} of simulated paths at the thinner of the two suggested sizes resolved (passed or breached) within ${s.horizon} sessions — the rest were still running when the sim stopped. Both estimates are thin at this size; raising the analysis horizon in Settings would sharpen them.` });
  $('evalCallouts').innerHTML = co.map(x => `<div class="callout ${x.cls}"><div class="ct">${x.t}</div>${x.h}</div>`).join('');
  renderSweep(R);
}
function renderBreach(R) {
  if (R.cfg.breachModeOverride) { $('breachTable').innerHTML = `<div class="note">${R.cfg.firmName} enforces its drawdown threshold in real time on unrealized equity (confirmed in its own documentation) — there is no ambiguity to compare, so the breach basis is fixed to intraday-unrealized for this account.</div>`; return; }
  if (!R.cfg.evalRequired || !R.modes) { $('breachTable').innerHTML = '<div class="note">No evaluation stage on this challenge — nothing to compare breach bases on.</div>'; return; }
  const rows = [['eod', 'Closing balance only — the panel’s literal reading (most lenient)'], ['trade', 'Closed-trade balance, after every trade'], ['mae', 'Intraday unrealized via MAE — what Lucid support described']];
  $('breachTable').innerHTML = '<table><tr><th>Breach basis</th><th>Pass</th><th>Breach</th><th>Median sessions</th></tr>' +
    rows.map(([m, lbl]) => { const r = R.modes[m]; const cur = m === R.s.breachMode; return `<tr${cur ? ' style="font-weight:650"' : ''}><td>${lbl}${cur ? ' ◀ selected' : ''}</td><td>${fmtPct(r.passRate)}</td><td>${fmtPct(r.breachRate)}</td><td>${r.medianDaysToPass ?? '—'}</td></tr>`; }).join('') + '</table>';
}
function renderDeg(R) {
  if (!R.cfg.evalRequired || !R.deg) { $('degTable').innerHTML = '<div class="note">No evaluation stage on this challenge — degradation stress applies to the funded account, not modeled here.</div>'; return; }
  $('degTable').innerHTML = '<table><tr><th>Scenario</th><th>Pass</th><th>95% CI</th><th>Breach</th></tr>' +
    R.deg.map(([label, r]) => `<tr><td>${label}</td><td>${fmtPct(r.passRate)}</td><td>${fmtPct(r.passCI[0])} – ${fmtPct(r.passCI[1])}</td><td>${fmtPct(r.breachRate)}</td></tr>`).join('') + '</table>';
}

const NS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
const tipEl = $('tip');
function showTip(html, x, y) { tipEl.innerHTML = html; tipEl.style.display = 'block'; const r = tipEl.getBoundingClientRect(); tipEl.style.left = Math.min(x + 14, innerWidth - r.width - 8) + 'px'; tipEl.style.top = Math.max(6, y - r.height - 12) + 'px'; }
const hideTip = () => { tipEl.style.display = 'none'; };
function niceStep(range) { const raw = range / 4 || 1; const mag = Math.pow(10, Math.floor(Math.log10(raw))); const n = raw / mag; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag; }

function renderSweep(R) {
  const W = 960, H = 300, Lm = 46, Rm = 16, T = 12, B = 34; const xs = R.sweep.map(d => d.mnq);
  const defs = [{ name: 'Pass', color: cssVar('--series-1'), vals: R.sweep.map(d => d.r.passRate) }, { name: 'Breach', color: cssVar('--series-2'), vals: R.sweep.map(d => d.r.breachRate) }, { name: 'Zero-edge null (pass)', color: cssVar('--ref'), vals: R.sweep.map(d => d.c.passRate) }];
  $('sweepLegend').innerHTML = defs.map(sd => `<span class="k"><span class="sw" style="background:${sd.color}"></span>${sd.name}</span>`).join('');
  $('sweepSub').textContent = `Size in micro-equivalents (10 = 1 mini) · ${R.sweepSims.toLocaleString()} sims/point · your size = ${Math.round(R.s.evalSize * 10)}`;
  const box = $('sweepChart'); box.innerHTML = '';
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Pass, breach and zero-edge probability by size' }, box);
  const X = i => Lm + (W - Lm - Rm) * (i / (xs.length - 1)), Y = v => T + (H - T - B) * (1 - v);
  for (const g of [0, .25, .5, .75, 1]) { sv('line', { x1: Lm, x2: W - Rm, y1: Y(g), y2: Y(g), stroke: g === 0 ? cssVar('--baseline') : cssVar('--grid'), 'stroke-width': 1 }, svg); sv('text', { x: Lm - 8, y: Y(g) + 4, 'text-anchor': 'end', 'font-size': 11, fill: cssVar('--muted') }, svg).textContent = (g * 100) + '%'; }
  xs.forEach((x, i) => sv('text', { x: X(i), y: H - B + 18, 'text-anchor': 'middle', 'font-size': 11, fill: cssVar('--muted') }, svg).textContent = x);
  const chosen = Math.round(R.s.evalSize * 10), ci = xs.indexOf(chosen);
  if (ci >= 0) sv('line', { x1: X(ci), x2: X(ci), y1: T, y2: H - B, stroke: cssVar('--baseline'), 'stroke-width': 1 }, svg);
  for (const sd of defs) { sv('polyline', { points: sd.vals.map((v, i) => `${X(i)},${Y(v)}`).join(' '), fill: 'none', stroke: sd.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg); sd.vals.forEach((v, i) => sv('circle', { cx: X(i), cy: Y(v), r: 4.5, fill: sd.color, stroke: cssVar('--surface-1'), 'stroke-width': 2 }, svg)); }
  const ov = sv('rect', { x: Lm, y: T, width: W - Lm - Rm, height: H - T - B, fill: 'transparent' }, svg);
  ov.addEventListener('mousemove', ev => { const r = svg.getBoundingClientRect(); const px = (ev.clientX - r.left) * (W / r.width); const i = Math.max(0, Math.min(xs.length - 1, Math.round((px - Lm) / ((W - Lm - Rm) / (xs.length - 1))))); const d = R.sweep[i]; showTip(`<div class="t">${d.mnq} micro (${d.nc} mini)</div>` + defs.map(sd => `<div class="r"><span style="width:8px;height:8px;border-radius:50%;background:${sd.color};display:inline-block"></span>${sd.name}<b>${fmtPct(sd.vals[i])}</b></div>`).join('') + `<div class="r">Edge worth<b>${((d.r.passRate - d.c.passRate) * 100).toFixed(1)} pp</b></div>`, ev.clientX, ev.clientY); });
  ov.addEventListener('mouseleave', hideTip);
  const suggMnq = R.bestEval.mnq, speedMnq = R.bestSpeed.mnq;
  $('sweepTable').innerHTML = '<table><tr><th>Micro</th><th>Pass</th><th>95% CI</th><th>Zero-edge</th><th>Edge pp</th><th>Breach</th><th>Median (if pass)</th><th>$/pass</th><th>Sessions/pass</th></tr>' +
    R.sweep.map(d => `<tr${(d.mnq === suggMnq || d.mnq === speedMnq) ? ' class="best"' : ''}><td>${d.mnq}×${d.mnq === chosen ? ' ◀ yours' : ''}${d.mnq === suggMnq ? ' ★ cheapest' : ''}${d.mnq === speedMnq ? ' ⚡ fastest' : ''}</td><td>${fmtPct(d.r.passRate)}</td><td>${fmtPct(d.r.passCI[0])}–${fmtPct(d.r.passCI[1])}</td><td>${fmtPct(d.c.passRate)}</td><td>${((d.r.passRate - d.c.passRate) * 100).toFixed(1)}</td><td>${fmtPct(d.r.breachRate)}</td><td>${d.r.medianDaysToPass ?? '—'}</td><td>${isFinite(d.costPerPass) ? fmtUsd(d.costPerPass) : '—'}</td><td>${fmtSess(d.expSessions)}</td></tr>`).join('') + '</table>';
}

// Shared payout-rule wording: qualifying days and/or per-cycle profit goal, and the request cap.
const capTxt = cfg => isFinite(cfg.maxReq)
  ? `≤ ${cfg.payoutCaps && cfg.payoutCaps.some(c => c !== cfg.maxReq) ? cfg.payoutCaps.map(fmtUsd).join('/') + ' by payout #' : fmtUsd(cfg.maxReq)}`
  : '(no cap)';
function payoutGateTxt(cfg) {
  const parts = [];
  if (cfg.needDays) parts.push(`${cfg.needDays} day${cfg.needDays === 1 ? '' : 's'} ≥${fmtUsd(cfg.dayThr)}`);
  const g = cfg.cycleGoals;
  if (g && g.some(x => x > 1)) parts.push(`cycle profit goal ${g.map(fmtUsd).join(' then ')}`);
  else if (g) parts.push('positive profit since last payout');
  return parts.length ? parts.join(' + ') : 'no qualifying days';
}
function scalingTxt(cfg) {
  if (cfg.firmKey === 'apex') return `scaling levels ${cfg.tierTable[0].maxMini}→${cfg.fundedMaxMini} minis by profit (DLL rises with level)`;
  const t = cfg.tierTable;
  return t.length > 1 ? `scaling plan ${t.map(r => `${r.maxMini}@${fmtUsd(r.thr)}`).join(' → ')} minis by EOD profit` : `full ${t[0].maxMini}-mini size from day one (no scaling plan)`;
}
function renderFunded(R) {
  const { funded, best, detail, s, cfg } = R; const good = cssVar('--good-text'), crit = cssVar('--crit');
  const tierTxt = scalingTxt(cfg);
  const reqTxt = cfg.safetyNet
    ? `request profit above the ${fmtUsd(cfg.safetyNet)} safety net ${capTxt(cfg)}`
    : `request ${Math.round(cfg.reqFrac * 100)}% ${capTxt(cfg)}`;
  const splitTxt = cfg.split >= 1 ? '100% yours' : `${Math.round(cfg.split * 100)}/${Math.round((1 - cfg.split) * 100)} split`;
  const payoutTxt = `payout: ${payoutGateTxt(cfg)} · ${reqTxt} · ${splitTxt}${cfg.maxPayouts ? ` · account ${cfg.firmKey === 'apex' ? 'closes' : 'moves live'} after ${cfg.maxPayouts} payouts` : ''}`;
  $('fundedTag').textContent = `${tierTxt} · ${payoutTxt}`;
  const life = R.life;
  $('fundTiles').innerHTML =
    tile('E[income, first year]', life ? fmtUsd(life.expLifetimeIncome) : '—', life ? `~${life.avgPayoutsCollected.toFixed(1)} payouts collected over 250 sessions${cfg.maxPayouts ? ` · ${fmtPct(life.completedRate)} complete all ${cfg.maxPayouts} and close` : ''}` : '', { hero: true, color: life && life.expLifetimeIncome > 0 ? good : undefined }) +
    tile('Suggested size', `${best.mnq} micro`, `${best.nContracts} mini-equiv · net-EV optimum, blown ≤ 50%`, { hero: true }) +
    tile('Qualify for payout', fmtPct(detail.qualifyRate), `CI ${fmtPct(detail.qualifyCI[0])}–${fmtPct(detail.qualifyCI[1])}`) +
    tile('Blown within the year', life ? fmtPct(life.blownRate) : fmtPct(detail.blownRate), 'banked payouts survive a blow-up', { color: (life ? life.blownRate : detail.blownRate) > 0.5 ? crit : undefined }) +
    tile('E[first payout], net', fmtUsd(detail.netEV), `after ${fmtUsd(s.blownCost)} blown cost`, { color: detail.netEV > 0 ? good : crit }) +
    tile('Median payout', fmtUsd(detail.medianPayout), cfg.split >= 1 ? '100% yours — no split' : `${Math.round(cfg.split * 100)}% split applied`) +
    tile('Median sessions', detail.avgDaysToQualify ? Math.round(detail.avgDaysToQualify) : '—', 'to first payout');
  let v, cls;
  if (detail.blownRate >= 0.5) { v = '🔴 RISKY'; cls = 'vb-fail'; }
  else if (detail.qualifyRate >= 0.6 && detail.blownRate <= 0.2) { v = '🟢 STRONG'; cls = 'vb-track'; }
  else if (detail.qualifyRate >= 0.4 && detail.blownRate <= 0.35) { v = '🟡 SOLID'; cls = 'vb-track'; }
  else if (detail.qualifyRate >= 0.25) { v = '🟠 MODERATE'; cls = 'vb-iterate'; }
  else { v = '🔴 RISKY'; cls = 'vb-fail'; }
  $('fundVerdict').className = 'verdict-banner ' + cls;
  $('fundVerdict').innerHTML = `<span class="big">${v}</span><span>at ${best.mnq} micro: qualify ${fmtPct(detail.qualifyRate)}, blow-up ${fmtPct(detail.blownRate)}. The size that maximizes the first payout is not the size that maximizes income — pass fast, then fund small enough to survive.</span>`;
  $('fundEvSub').textContent = `E[payout] − blown% × ${fmtUsd(s.blownCost)} · ${R.sweepSims.toLocaleString()} sims/size`;

  const W = 470, H = 260, Lm = 52, Rm = 8, T = 12, B = 34;
  const evBox = $('fundEvChart'); evBox.innerHTML = '';
  const svg1 = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Net expected payout by size' }, evBox);
  const evs = funded.map(f => f.netEV), lo = Math.min(0, ...evs), hi = Math.max(0, ...evs);
  const Y1 = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)); const slot = (W - Lm - Rm) / funded.length, bw = Math.min(24, slot - 2);
  const stepc = niceStep(hi - lo);
  for (let g = Math.ceil(lo / stepc) * stepc; g <= hi + 1e-9; g += stepc) { sv('line', { x1: Lm, x2: W - Rm, y1: Y1(g), y2: Y1(g), stroke: Math.abs(g) < 1e-9 ? cssVar('--baseline') : cssVar('--grid'), 'stroke-width': 1 }, svg1); sv('text', { x: Lm - 6, y: Y1(g) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: cssVar('--muted') }, svg1).textContent = '$' + Math.round(g); }
  funded.forEach((f, i) => {
    const x = Lm + slot * i + (slot - bw) / 2; const y0 = Y1(0), y1 = Y1(f.netEV), top = Math.min(y0, y1), h = Math.max(1, Math.abs(y0 - y1)), rr = Math.min(4, h); const isBest = f.mnq === best.mnq;
    const d = f.netEV >= 0 ? `M${x},${top + h} L${x},${top + rr} Q${x},${top} ${x + rr},${top} L${x + bw - rr},${top} Q${x + bw},${top} ${x + bw},${top + rr} L${x + bw},${top + h} Z` : `M${x},${top} L${x + bw},${top} L${x + bw},${top + h - rr} Q${x + bw},${top + h} ${x + bw - rr},${top + h} L${x + rr},${top + h} Q${x},${top + h} ${x},${top + h - rr} Z`;
    sv('path', { d, fill: cssVar('--series-1'), opacity: isBest ? 1 : .55 }, svg1);
    if (i % 2 === 0 || funded.length <= 12) sv('text', { x: x + bw / 2, y: H - B + 16, 'text-anchor': 'middle', 'font-size': 10, fill: cssVar('--muted') }, svg1).textContent = f.mnq;
    if (isBest) sv('text', { x: x + bw / 2, y: (f.netEV >= 0 ? top - 5 : top + h + 13), 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 650, fill: cssVar('--text-1') }, svg1).textContent = fmtUsd(f.netEV);
    const hit = sv('rect', { x: Lm + slot * i, y: T, width: slot, height: H - T - B, fill: 'transparent' }, svg1);
    hit.addEventListener('mousemove', ev => showTip(`<div class="t">${f.mnq} micro</div><div class="r">E[net]<b>${fmtUsd(f.netEV)}</b></div><div class="r">E[payout]<b>${fmtUsd(f.expectedPayout)}</b></div><div class="r">Qualify<b>${fmtPct(f.qualifyRate)}</b></div><div class="r">Blown<b>${fmtPct(f.blownRate)}</b></div>`, ev.clientX, ev.clientY));
    hit.addEventListener('mouseleave', hideTip);
  });
  const blBox = $('fundBlownChart'); blBox.innerHTML = '';
  const svg2 = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Blow-up probability by size' }, blBox);
  const Y2 = v => T + (H - T - B) * (1 - v), X2 = i => Lm + (W - Lm - Rm) * (i / (funded.length - 1));
  for (const g of [0, .25, .5, .75, 1]) { sv('line', { x1: Lm, x2: W - Rm, y1: Y2(g), y2: Y2(g), stroke: g === 0 ? cssVar('--baseline') : cssVar('--grid'), 'stroke-width': 1 }, svg2); sv('text', { x: Lm - 6, y: Y2(g) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: cssVar('--muted') }, svg2).textContent = (g * 100) + '%'; }
  funded.forEach((f, i) => { if (i % 2 === 0) sv('text', { x: X2(i), y: H - B + 16, 'text-anchor': 'middle', 'font-size': 10, fill: cssVar('--muted') }, svg2).textContent = f.mnq; });
  sv('polyline', { points: funded.map((f, i) => `${X2(i)},${Y2(f.blownRate)}`).join(' '), fill: 'none', stroke: cssVar('--series-2'), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg2);
  funded.forEach((f, i) => sv('circle', { cx: X2(i), cy: Y2(f.blownRate), r: 4, fill: cssVar('--series-2'), stroke: cssVar('--surface-1'), 'stroke-width': 2 }, svg2));
  const ov2 = sv('rect', { x: Lm, y: T, width: W - Lm - Rm, height: H - T - B, fill: 'transparent' }, svg2);
  ov2.addEventListener('mousemove', ev => { const r = svg2.getBoundingClientRect(); const px = (ev.clientX - r.left) * (W / r.width); const i = Math.max(0, Math.min(funded.length - 1, Math.round((px - Lm) / ((W - Lm - Rm) / (funded.length - 1))))); const f = funded[i]; showTip(`<div class="t">${f.mnq} micro</div><div class="r">Blown<b>${fmtPct(f.blownRate)}</b></div><div class="r">Qualify<b>${fmtPct(f.qualifyRate)}</b></div>`, ev.clientX, ev.clientY); });
  ov2.addEventListener('mouseleave', hideTip);
  $('fundTable').innerHTML = '<table><tr><th>Micro</th><th>Qualify</th><th>Blown</th><th>Not yet</th><th>Avg payout</th><th>E[payout]</th><th>E[net]</th></tr>' +
    funded.map(f => `<tr class="${f.mnq === best.mnq ? 'best' : (f.blownRate > 0.5 ? 'excl' : '')}"><td>${f.mnq}×${f.blownRate > 0.5 ? ' ✗' : ''}</td><td>${fmtPct(f.qualifyRate)}</td><td>${fmtPct(f.blownRate)}</td><td>${fmtPct(f.notYetRate)}</td><td>${fmtUsd(f.avgPayout)}</td><td>${fmtUsd(f.expectedPayout)}</td><td>${fmtUsd(f.netEV)}</td></tr>`).join('') + '</table>';
}

function renderAutoDetectCard(confirmed, screened, indep) {
  const winner = confirmed[0];
  const W = indep || winner;                       // independent re-estimate drives the headline numbers
  const fmtScore = v => isFinite(v) ? fmtUsd(v) : '—';
  $('autoDetectSummary').innerHTML = `<div class="note">Screened all <b>${screened.length}</b> account configurations across <b>Lucid Trading and Apex Trader Funding</b> at coarse precision, then confirmed the top <b>${confirmed.length}</b> at your full simulation settings (${STATE.results.s.nSims.toLocaleString()} sims/point). Ranked by <b>lifetime advantage</b>: expected first-year funded income — a full 250-session simulation of repeated payout cycles with each firm's real caps, resets and account closures, net of blown-account cost — minus the expected $ cost of getting funded (eval fees × expected attempts, plus any activation fee).</div>`;
  const stackedBest = confirmed.reduce((a, b) => b.stackedScore > a.stackedScore ? b : a);
  $('autoDetectTiles').innerHTML =
    tile('Best account', `${W.cfg.name} $${W.cfg.size / 1000}K`, W.cfg.evalRequired ? `${isFinite(W.evalCostToPass) ? fmtUsd(W.evalCostToPass) : '—'} · ~${fmtSess(W.evalSessionsToPass)} sessions to get funded` : `instant-funded for ${fmtUsd(W.cfg.fee)}`, { hero: true }) +
    tile('Lifetime advantage', fmtScore(W.overallScore), indep ? 'independently re-simulated with fresh seeds — the honest estimate' : 'E[first-year funded income] − E[$ cost to get funded], per account') +
    tile('E[income, first year]', fmtUsd(W.life.expLifetimeIncome), `~${W.life.avgPayoutsCollected.toFixed(1)} payouts collected · ${fmtPct(W.life.blownRate)} blown within the year`) +
    tile('Best if you stack', `${stackedBest.cfg.name} $${stackedBest.cfg.size / 1000}K`, `${fmtScore(stackedBest.stackedScore)} across ${stackedBest.cfg.maxAccounts} copy-traded accounts (the max ${stackedBest.cfg.firmName.split(' ')[0]} allows)`, { hero: stackedBest !== winner });
  const rows = confirmed.map(r => `<tr${r === winner ? ' class="best"' : ''}><td>${r.cfg.name} $${r.cfg.size / 1000}K${r === winner ? ' ★' : ''}${r === stackedBest && stackedBest !== winner ? ' ⧉ stack pick' : ''}</td><td>${r.cfg.evalRequired ? 'Yes' : 'No'}</td><td>${isFinite(r.evalCostToPass) ? fmtUsd(r.evalCostToPass) : '—'}</td><td>${r.cfg.evalRequired ? fmtSess(r.evalSessionsToPass) : '—'}</td><td>${fmtUsd(r.life.expLifetimeIncome)} <span style="color:var(--muted)">(${r.life.avgPayoutsCollected.toFixed(1)} po)</span></td><td>${fmtScore(r.overallScore)}</td><td>${fmtScore(r.stackedScore)} <span style="color:var(--muted)">(×${r.cfg.maxAccounts})</span></td></tr>`).join('');
  $('autoDetectTable').innerHTML = `<tr><th>Account</th><th>Eval?</th><th>$ to get funded</th><th>Sessions to get funded</th><th>E[income, first year]</th><th>Lifetime advantage</th><th>Stacked (× max accounts)</th></tr>${rows}`;
  const co = [];
  if (indep) {
    const gap = indep.selectionScore - indep.overallScore;
    const nearRunnerUp = confirmed[1] && isFinite(confirmed[1].overallScore) && indep.overallScore < confirmed[1].overallScore;
    co.push({ cls: Math.abs(gap) > Math.abs(indep.overallScore) * 0.25 || nearRunnerUp ? 'warn' : '', t: 'Winner’s-curse check — the headline numbers use fresh seeds', h: `Picking the best of ${screened.length} noisy estimates makes the winner's own selection-run numbers optimistic by construction. So the winner was re-simulated once more with independent seeds, and <b>every number shown for it here and below comes from that fresh run</b>: lifetime advantage ${fmtScore(indep.overallScore)} vs ${fmtScore(indep.selectionScore)} at selection (${gap >= 0 ? '−' : '+'}${fmtUsd(Math.abs(gap))} selection optimism).${nearRunnerUp ? ` The fresh estimate lands below the runner-up's selection score — treat the top picks as statistically tied and choose on your own priorities.` : ''}` });
  }
  co.push({ cls: stackedBest !== winner ? '' : '', t: 'Account stacking — where Apex and Lucid really differ', h: `Both firms let you run a trade copier across your OWN accounts (same direction only): <b>Apex allows up to 20 concurrent funded accounts</b> per household, <b>Lucid allows 5</b>. One strategy's signals on N accounts multiplies costs and income by ~N, so the “Stacked” column is net advantage × the firm's ceiling.${stackedBest !== winner ? ` That flips the ranking here: <b>${stackedBest.cfg.name} $${stackedBest.cfg.size / 1000}K</b> is the better pick if you plan to stack, even though ${winner.cfg.name} $${winner.cfg.size / 1000}K wins per-account.` : ` The per-account winner also wins stacked in this run.`} One honest warning: copied accounts are near-perfectly correlated — they pass together, pay together, and <b>blow up together</b>. Stacking multiplies the expected value AND the worst case; it is not diversification.` });
  if (confirmed.some(r => !isFinite(r.overallScore))) co.push({ cls: 'warn', t: 'Some finalists never priced out', h: `At least one of the top 4 didn't resolve enough simulated paths to price a cost-to-pass at any swept size — its net advantage shows as “—” and it should not be trusted over the others shown.` });
  if (confirmed.length > 1 && isFinite(winner.overallScore) && isFinite(confirmed[1].overallScore)) {
    const gap = winner.overallScore - confirmed[1].overallScore;
    if (Math.abs(winner.overallScore) > 0 && gap < Math.abs(winner.overallScore) * 0.1) co.push({ cls: '', t: 'Close call', h: `${winner.cfg.name} $${winner.cfg.size / 1000}K only edges out ${confirmed[1].cfg.name} $${confirmed[1].cfg.size / 1000}K by ${fmtUsd(gap)} net advantage — within simulation noise at these sample sizes. Either is a defensible pick; weigh both against your own priorities (survive vs. get funded fast vs. cheap to attempt).` });
  }
  if (!winner.cfg.feeSourced || (winner.cfg.dll && !winner.cfg.dllSourced) || (winner.cfg.evalRequired && !winner.cfg.needDaysSourced)) co.push({ cls: 'warn', t: 'Winner relies on an estimated figure', h: `${winner.cfg.name} $${winner.cfg.size / 1000}K's ranking uses at least one unconfirmed default — see Method &amp; unverified rules below for exactly which, and edit Settings if you have your real Lucid terms, then re-run.` });
  co.push({ cls: '', t: 'What this did not do', h: `Stage 1's coarse screen (~1,200–1,500 sims/point) is noisier than the full run behind these numbers — a config that looked weak there was not re-checked at full precision, so a close-but-not-top-4 account could in principle be undersold. If you expected a specific account to win, select it directly and click Run assessment to compare it on equal footing.` });
  $('autoDetectCallouts').innerHTML = co.map(x => `<div class="callout ${x.cls}"><div class="ct">${x.t}</div>${x.h}</div>`).join('');
}

function renderMethod(R) {
  const s = R.s, I = L.INSTRUMENTS[s.inst], cfg = R.cfg;
  const isApex = cfg.firmKey === 'apex';
  const trailTxt = (cfg.trailMode === 'intraday' ? 'INTRADAY-trailing (ratchets in real time on unrealized open-trade highs)' : 'EOD-trailing')
    + (cfg.fundedTrailMode && cfg.fundedTrailMode !== cfg.trailMode ? ` in the eval, ${cfg.fundedTrailMode === 'intraday' ? 'INTRADAY' : 'EOD'}-trailing once funded` : '');
  const tierTxt = isApex
    ? `funded scaling levels ${cfg.tierTable.map(t => `${t.maxMini}@${fmtUsd(t.thr)}`).join(' → ')} minis, per-level DLL ${cfg.tierTable.map(t => fmtUsd(t.dll)).join('/')}`
    : `funded ${scalingTxt(cfg)}`;
  const consTxt = cfg.consistencyPct ? `${Math.round(cfg.consistencyPct * 100)}% consistency at the ${cfg.consistencyStage} stage` : 'no consistency rule';
  const dllTxt = isApex ? 'DLL per scaling level (see above)' : (cfg.evalRequired && cfg.evalDll ? `${fmtUsd(cfg.evalDll)} eval DLL — soft breach, locks trading not the account` : (cfg.dll ? `${fmtUsd(cfg.dll)} DLL — soft breach, locks trading not the account${cfg.dllSourced ? '' : ' (amount estimated)'}` : 'no DLL'));
  const reqTxt = cfg.safetyNet ? `request profit above the ${fmtUsd(cfg.safetyNet)} safety net (drawdown+$100 stays in the account) ${capTxt(cfg)}` : `request ${Math.round(cfg.reqFrac * 100)}% ${capTxt(cfg)}`;
  const splitTxt = cfg.split >= 1 ? '100% payout (no split)' : `${Math.round(cfg.split * 100)}/${Math.round((1 - cfg.split) * 100)} split`;
  const deadlineTxt = cfg.evalDeadline ? ` · eval expires after 30 days (~${cfg.evalDeadline} sessions), no resets — expiry modeled as a failed attempt` : '';
  const propRulesTxt = cfg.evalRequired
    ? `<b>Prop rules coded (${cfg.name} $${cfg.size / 1000}K evaluation):</b> target ${fmtUsd(cfg.target)} · MLL ${fmtUsd(cfg.mll)} ${trailTxt}${cfg.evalDdLock <= 1000 ? `, locks at start+${fmtUsd(cfg.evalDdLock)}` : ` (PA locks at start+${fmtUsd(cfg.paDdLock)}; the eval trail has no early lock)`} · ${dllTxt} · ${consTxt} · ${cfg.maxMini}-mini eval cap${cfg.fundedMaxMini !== cfg.maxMini ? ` (funded cap ${cfg.fundedMaxMini})` : ''}${cfg.minTradeDays ? ` · ${cfg.minTradeDays}-day minimum` : ''}${deadlineTxt} · ${tierTxt} · payout gate: ${payoutGateTxt(cfg)}${cfg.needDaysSourced ? '' : ' (cadence estimated)'} · ${reqTxt}, ${splitTxt}${cfg.maxPayouts ? `, account ${isApex ? 'closes' : 'moves live'} after ${cfg.maxPayouts} payouts` : ''} · eval fee ${fmtUsd(cfg.fee)}${isApex ? ' (5-pack rate)' : ''}${cfg.activationFee ? ` + ${fmtUsd(cfg.activationFee)} one-time activation` : ''}${cfg.feeSourced ? '' : ' (estimated)'}${cfg.pricingModel === 'dynamic' ? ', dynamic per-trader — edit to match your quote' : ''}.`
    : `<b>Prop rules coded (${cfg.name} $${cfg.size / 1000}K, no evaluation):</b> instant-funded for ${fmtUsd(cfg.fee)}${cfg.feeSourced ? '' : ' (estimated)'} · funded MLL ${fmtUsd(cfg.mll)} ${trailTxt}, locks at start+${fmtUsd(cfg.paDdLock)} · ${dllTxt} · ${consTxt} · ${cfg.fundedMaxMini}-mini cap · ${tierTxt} · payout gate: ${payoutGateTxt(cfg)}${cfg.needDaysSourced ? '' : ' (cadence estimated)'} · ${reqTxt}, ${splitTxt}${cfg.maxPayouts ? `, moves live after ${cfg.maxPayouts} payouts` : ''}.`;
  const estFlags = [];
  if (!cfg.feeSourced) estFlags.push(cfg.evalRequired ? 'the eval fee' : 'the instant-funding fee');
  if (cfg.dll && !cfg.dllSourced) estFlags.push('the DLL amount');
  if (cfg.evalRequired && !cfg.needDaysSourced) estFlags.push('the payout cadence (days)');
  const unconfirmedTxt = isApex
    ? `<b>Apex modeling notes (read before trusting):</b> the intraday trail's within-trade ordering is unknowable from a trade list, so the sim assumes each trade's PEAK comes before its trough — the conservative reading (slightly overstates breach risk). Run-up peaks are taken gross (fees hit at close). The 30-day eval life is approximated as ${L.getAccountConfig('apex', 'intraday', 50000).evalDeadline} trading sessions. DLLs are modeled per Apex's own article: monitored in real time INCLUDING unrealized losses, auto-liquidated at the limit (a deep-MAE trade trips it even if it would have recovered; the day's loss is bounded at −DLL; liquidation can even shield the account by halting an excursion before the trailing threshold) — never account-ending. Consistency (largest day &lt; 50% of profit since last payout) is checked at payout eligibility only and is non-fatal, exactly as simulated. The full PA life is simulated — all 6 payouts at Apex's real rising per-request caps, consistency and qualifying days resetting each cycle, the PA closing after the 6th; the EOD and intraday product lines each use their own published payout-cap ladder. Degradation stress shrinks winners' closed P&L but not their run-up peaks — conservative for intraday-trail accounts. NOT simulated (behavioral rules a trade list can't see): all positions flat by 4:59 PM ET — this tool is intraday-only anyway, but confirm your strategy never holds through the close; no news straddling (orders on both sides into a release); all stacked accounts same-direction; no hedging across correlated instruments; PAs close if they don't record two $50 profit days within 30 calendar days. ${cfg.notes} Rules and prices transcribed from Apex's live checkout and help-center articles, re-verified Dec 2026.`
    : `<b>Unconfirmed with Lucid (verify in writing):</b> whether the MLL breaches on unrealized intraday equity (the breach-basis table shows all three readings) · funded trailing carry-over · consistency denominator · whether the 60%-of-peak scaling DLL replaces the fixed DLL early enough to matter (the fixed DLL is modeled) · On Demand intraday payouts (not modeled).${estFlags.length ? ` For ${cfg.name} $${cfg.size / 1000}K specifically, ${estFlags.join(', ')} ${estFlags.length > 1 ? 'are' : 'is'} an editable estimate, not a published figure — edit the Settings fields if you have your real terms.` : ''} ${cfg.notes} Rules and prices coded to Lucid’s published terms and checkout as of Dec 2026, at the checkout default (Daily Loss Limit ON).`;
  $('methodList').innerHTML = [
    `<b>Friction model:</b> ${s.inst} priced at ${fmtUsd2(s.comm)}/side commission + ${fmtUsd2(s.exch)}/side exchange&NFA + ${s.slipTicks} tick/side slippage (${fmtUsd2(I.tickVal)}/tick) = <b>${fmtUsd2(R.realSrc)}/RT</b>. Exchange/NFA fees from the CME schedule; commissions a retail-broker default (Aug 2026). All editable in Settings. Micros pay the same slippage per unit exposure but 10× the commission+exchange.`,
    `<b>Cost back-out:</b> ${R.btSrc > 0 ? `your backtest charged ${fmtUsd2(R.btSrc)}/RT, so the sim applies only the ${fmtUsd2(R.realSrc - R.btSrc)}/RT gap to reach real-market friction` : 'no backtest cost detected — full real-market friction is charged as if the P&L were gross'}.`,
    `<b>Assessment:</b> the win-rate-vs-geometry check, daily t against √(2 ln N) with N = your variant count, year and half stability, exit-mix economics, one-sided drift flag, gross/cost screen and bootstrap expectancy CI are all computed from your trade list — they describe the backtest, not whether the edge survives live.`,
    `<b>Geometry placebo (auto-run):</b> 50 seeded coin-flip trials replay only the bracket-resolved trades at the cost-adjusted null rate — same session structure, same real-market costs — holding every other exit at its real observed value. The p-value is the add-one-smoothed share of seeds whose daily t beats the real strategy's. It tests bracket-resolution fairness only, not directional drift — see the recommendations panel for that separate, harder test.`,
    `<b>Tier score:</b> a transparent 0–100 weighted score — profit factor (20 pts), daily-t margin over the noise floor (30), year structure (15), gross/cost (15), placebo p-value (20, or 10 if untestable) — with hard caps (under 100 trades caps at D; break-even-or-worse at real friction forces E) and a ×0.95 haircut for one-sided strategies. Cuts: S ≥85 · A ≥70 · B ≥55 · C ≥40 · D ≥20 · else E. The tier is derived from the same numbers as the checklist above — they cannot disagree.`,
    propRulesTxt,
    unconfirmedTxt,
    `<b>Cheapest / fastest eval size:</b> two different objectives, not raw pass probability — an eval account is a cheap, re-armable option, so both can point at a different size than the funded-sizing optimum below (which optimizes a separate, blown-account-cost objective, deliberately — none of the three are the same problem). Both share one renewal argument: each attempt runs until it either passes or breaches; a breach forces a re-arm (pay the eval fee again, try again); a pass ends it. Conditional on an attempt resolving, eventual-pass share pHat = passRate / (passRate + breachRate), so expected attempts including the one that passes = 1/pHat. <b>Cheapest</b> minimizes eval fee × expected attempts. <b>Fastest</b> minimizes expected sessions = (expected attempts − 1) × avg sessions-to-breach + avg sessions-to-pass — the engine now tracks avg/median sessions-to-breach alongside the existing sessions-to-pass, from the same simulation, no extra runs. Both assume a flat fee per attempt and, per this eval's no-deadline rule, that a still-running path isn't a failure — only a breach forces a new fee and restarts that one attempt's clock. Sizes where fewer than half the simulated paths resolved within the analysis horizon are excluded from both suggestions (flagged when even the winner is thin) because the ratio is estimated from too few resolved outcomes to trust.`,
    `<b>Auto-detect best account:</b> screens every account configuration across Lucid Trading AND Apex Trader Funding (${L.FIRM_KEYS.map(k => `${L.FIRMS[k].familyKeys.length * L.FIRMS[k].sizes.length} ${L.FIRMS[k].name}`).join(' + ')} = ${L.FIRM_KEYS.reduce((a, k) => a + L.FIRMS[k].familyKeys.length * L.FIRMS[k].sizes.length, 0)} configs), coarsely (~1,200–1,500 sims/point), ranks by net advantage = E[net income once funded] − E[$ cost of getting funded] (eval fee × expected attempts + activation fee, or the flat instant-funding fee for LucidDirect), then re-simulates the top 4 per-account PLUS the top 2 by stacked advantage at your full simulation settings, picks a winner, and finally RE-SIMULATES THE WINNER ALONE with independent seeds — the selection run decides who wins, the fresh run supplies every number reported for it (a selection/estimation split, guarding against the winner's-curse optimism inherent in taking the maximum of 32 noisy estimates). The funded size inside each config is likewise chosen on the lifetime objective: the first-payout sweep nominates the top 3 candidate sizes, each gets a full-year life simulation, best net lifetime income wins. The ranking metric is <b>lifetime advantage</b>: a 250-session (one trading year) simulation of the whole funded-account life — every payout cycle at each firm's real per-request caps (Apex's rising 1st→6th schedule; Lucid's per-plan caps), qualifying days and consistency resetting each cycle exactly as each firm's rules state, equity debited by each withdrawal, Apex PAs closing for good after their 6th payout, LucidFlex and LucidDirect moving live after their 5th (the sim stops collecting there) while LucidPro and LucidDaily keep going, and banked payouts kept even when the account later blows up — minus the expected cost of getting funded. Stacked advantage multiplies that by the firm's concurrent-account ceiling (Apex 20 copy-traded PAs, Lucid 5 funded accounts — both firms explicitly allow same-direction copiers across your own accounts); remember stacked accounts blow up together, so it scales the downside too. Splits (Lucid 90%, Apex 100%), caps, resets and closures are all inside the simulation now; the one residual cross-firm caveat is the one-year window itself — a Lucid account still open at year-end retains value the metric doesn't count, mildly favoring front-loaded income. Treat close cross-firm calls as ties and read the per-account panels. Every candidate is scored on the same objective — it doesn't know your personal risk tolerance, so a smaller, slower, cheaper account can rank below a bigger one that only marginally survives more often.`,
    `<b>Engine:</b> the Monte Carlo was reconciled against the reference Python notebook (pass/breach/qualify within Monte Carlo error at 20k sims; deterministic edge cases exact; zero-edge control converges to the e^(−T/a)=22.3% analytic floor). Trades are dated at ENTRY, so overnight swings are invisible — intraday strategies only. Not financial advice.`,
  ].map(x => `<li>${x}</li>`).join('');
}

/* ================= REPORT + EXPORT ================= */
function renderReport(R) {
  const a = R.assessment, s = R.s, t = R.tier; const vd = computeVerdict(R);
  const info = TIER_INFO[t.tier] || { label: '', desc: '' };
  const recs = buildRecommendations(R).slice(0, 3);
  const good = cssVar('--good-text'), crit = cssVar('--crit');
  const netReal = a.netReal;
  const gen = R.runAt ? new Date(R.runAt) : new Date();

  const tiles = [
    tile('Verdict', vd.v, `${t.tier}-tier · ${t.score}/100`),
    tile('Expectancy / trade', fmtUsd2(netReal), 'at real-market friction', { color: netReal > 0 ? good : crit }),
    tile('Profit factor', a.pf.toFixed(3), vd.clears.pf ? '≥ 1.10 ✓' : '< 1.10'),
    tile('Daily t vs floor', `${a.dailyT.toFixed(2)} / ${a.floor.toFixed(2)}`, `N = ${a.variantCount} variant${a.variantCount === 1 ? '' : 's'}`),
    tile('Years positive', `${a.yearsPositive}/${a.yearsTotal}`, vd.clears.years ? '≥ 65% ✓' : '< 65%'),
    tile('Geometry placebo', R.placebo ? (R.placebo.passes ? 'Beaten' : 'Not beaten') : 'Not run', R.placebo ? `p = ${R.placebo.pValueT.toFixed(3)}` : (a.geometry ? 'too few resolved trades' : 'no bracket detected')),
  ].join('');

  $('reportContainer').innerHTML = `<div class="rpt-page">
    <div class="rpt-title">Strategy Lab — Assessment Report</div>
    <div class="rpt-sub">${s.inst} — ${L.INSTRUMENTS[s.inst].name} · ${a.n.toLocaleString()} trades · ${new Date(a.dateMin * 60000).toISOString().slice(0, 10)} → ${new Date(a.dateMax * 60000).toISOString().slice(0, 10)} · generated ${gen.toISOString().slice(0, 10)}</div>
    <div class="rpt-verdict">
      <div class="rpt-tierBadge tier-${t.tier}">${t.tier}</div>
      <div class="rpt-vmeta">
        <div class="rpt-vlabel">${info.label} — ${t.score}/100 · verdict: ${vd.v}</div>
        <div class="rpt-vdesc">${info.desc} ${vd.reason}</div>
      </div>
    </div>
    <div class="rpt-section-title">Key numbers</div>
    <div class="rpt-tiles">${tiles}</div>
    <div class="rpt-section-title">Top recommendations</div>
    <ol class="rpt-recs">${recs.map(r => `<li>${r.b} <span style="color:var(--muted)">— ${r.c}</span></li>`).join('')}</ol>
    <div class="rpt-foot">Real-market friction ${fmtUsd2(R.realSrc)}/RT per ${s.inst} (backtest charged ${fmtUsd2(R.btSrc)}/RT) · variant count as entered: ${s.variantCount} · Strategy Lab v3.6 · a backtest assessment, not a live result — not financial advice.</div>
  </div>`;
}

function forceLightTheme() {
  const root = document.documentElement;
  const had = root.hasAttribute('data-theme'), prev = root.getAttribute('data-theme');
  root.setAttribute('data-theme', 'light');
  return () => { if (had) root.setAttribute('data-theme', prev); else root.removeAttribute('data-theme'); };
}

$('exportPngBtn').addEventListener('click', async () => {
  if (!STATE.results) return;
  const btn = $('exportPngBtn'), prevTxt = btn.textContent;
  btn.disabled = true; btn.textContent = 'Rendering…';
  const restore = forceLightTheme();
  try {
    renderReport(STATE.results);
    await tick(); await tick();   // let the forced theme settle before html2canvas reads computed styles
    if (typeof html2canvas !== 'function') throw new Error('PNG export library did not load.');
    const canvas = await html2canvas($('reportContainer'), { backgroundColor: '#fcfcfb', scale: 2 });
    await new Promise(resolve => canvas.toBlob(blob => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = `strategy-lab-report-${STATE.results.s.inst}-${new Date().toISOString().slice(0, 10)}.png`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      resolve();
    }));
  } catch (err) {
    alert('PNG export failed: ' + err.message);
  } finally {
    restore(); renderReport(STATE.results);
    btn.disabled = false; btn.textContent = prevTxt;
  }
});

$('exportPrintBtn').addEventListener('click', () => {
  if (!STATE.results) return;
  const restore = forceLightTheme();
  renderReport(STATE.results);
  let done = false;
  const finish = () => { if (done) return; done = true; restore(); renderReport(STATE.results); };
  window.addEventListener('afterprint', finish, { once: true });
  setTimeout(finish, 1500);
  window.print();
});
