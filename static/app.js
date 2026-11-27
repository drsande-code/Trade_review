/* Trade Review front end. No framework: one state object, render functions, small caches. */
(() => {
  'use strict';

  const API = window.TR_API || '';
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ------------------------------------------------------------ formatting
  const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const inr = (v, sign = false) => {
    if (v == null || isNaN(v)) return '—';
    const s = sign ? (v > 0 ? '+' : v < 0 ? '−' : '') : (v < 0 ? '−' : '');
    return `${s}₹${nf0.format(Math.abs(Math.round(v)))}`;
  };
  const inr2 = (v) => (v == null ? '—' : `${v < 0 ? '−' : ''}₹${nf2.format(Math.abs(v))}`);
  const px = (v) => (v == null ? '—' : nf2.format(v));
  const pct = (v, sign = false) => (v == null ? '—' : `${sign && v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%`);
  const rr = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}R`);
  const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = (m) => `${MON[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  const dateLabel = (d) => (d ? `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}` : '—');
  const dateLong = (d) => (d ? `${dateLabel(d)} ${d.slice(0, 4)}` : '—');

  // ------------------------------------------------------------ storage (never throws)
  const store = {
    get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); }
      catch (e) { // quota: drop cached charts and retry once
        try { Object.keys(localStorage).filter((x) => x.startsWith('tr:c:')).forEach((x) => localStorage.removeItem(x)); localStorage.setItem(k, JSON.stringify(v)); } catch (e2) { /* give up quietly */ }
      }
    },
    prune(version) {
      try { Object.keys(localStorage).filter((x) => x.startsWith('tr:c:') && !x.startsWith(`tr:c:${version}:`)).forEach((x) => localStorage.removeItem(x)); } catch (e) { /* ignore */ }
    },
  };

  async function getJSON(url, { timeout = 15000 } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(API + url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      let body = null;
      try { body = await res.json(); } catch (e) { /* non-JSON */ }
      if (!res.ok) throw new Error((body && body.error) || `Request failed (${res.status})`);
      return body;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('The server took too long to answer.');
      if (e instanceof TypeError) throw new Error('Could not reach the server. Check your connection.');
      throw e;
    } finally { clearTimeout(t); }
  }

  // ------------------------------------------------------------ state
  const S = {
    data: null,          // /api/trades payload
    period: 'all',       // 'all' or 'YYYY-MM'
    list: [],            // trades in the current period
    selId: null,
    charts: new Map(),   // version:id -> payload
    inflight: new Map(),
  };
  try { S.period = sessionStorage.getItem('tr:period') || 'all'; S.selId = sessionStorage.getItem('tr:sel'); } catch (e) { /* ignore */ }

  // ------------------------------------------------------------ loading trades
  async function loadTrades({ quiet = false } = {}) {
    const cached = store.get('tr:trades');
    if (!S.data && cached) { S.data = cached; renderAll(); }
    if (!S.data) renderSkeleton();
    $('#refresh').classList.add('spin');
    try {
      const fresh = await getJSON('/api/trades');
      const changed = !S.data || S.data.version !== fresh.version;
      S.data = fresh;
      store.set('tr:trades', fresh);
      store.prune(fresh.version);
      hideBanner();
      if (changed || !quiet) renderAll();
    } catch (e) {
      if (S.data) showBanner(`Showing saved data. ${e.message}`);
      else { showBanner(e.message); renderLoadError(e.message); }
    } finally {
      $('#refresh').classList.remove('spin');
    }
  }

  function showBanner(msg) { $('#banner-text').textContent = msg; $('#banner').hidden = false; }
  function hideBanner() { $('#banner').hidden = true; }

  // ------------------------------------------------------------ rendering
  function renderSkeleton() {
    document.querySelectorAll('.kpi').forEach((k) => { k.querySelector('.v').className = 'v skel'; k.querySelector('.s').className = 's skel'; });
    const list = $('#list'); list.replaceChildren();
    for (let i = 0; i < 7; i++) { const it = el('div', 'item'); it.append(el('span', 'skel skel-line'), el('span', 'skel skel-line')); it.style.gridTemplateColumns = '2fr 1fr'; list.append(it); }
    $('#months-body').replaceChildren(); const tr = el('tr'); const td = el('td'); td.colSpan = 9; td.append(el('span', 'skel skel-line')); tr.append(td); $('#months-body').append(tr);
    overlay('loading');
    $('#costs').replaceChildren(skelRows(8)); $('#details').replaceChildren(skelRows(8));
  }
  function skelRows(n) { const w = el('div', 'rows'); for (let i = 0; i < n; i++) w.append(el('span', 'skel skel-line')); return w; }

  function renderLoadError(msg) {
    document.querySelectorAll('.kpi').forEach((k) => { const v = k.querySelector('.v'); v.className = 'v'; v.textContent = '—'; const s = k.querySelector('.s'); s.className = 's'; s.textContent = ''; });
    $('#list').replaceChildren(emptyBox('Could not load trades', msg, true));
    $('#months-body').replaceChildren();
    overlay('error', msg);
    $('#costs').replaceChildren(); $('#details').replaceChildren();
  }

  function emptyBox(title, text, retry) {
    const b = el('div', 'empty');
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h10M4 17h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    b.append(el('b', null, title));
    if (text) b.append(el('span', 'small', text));
    if (retry) { const btn = el('button', 'btn', 'Try again'); btn.onclick = () => loadTrades(); b.append(btn); }
    return b;
  }

  function renderAll() {
    const d = S.data;
    if (!d) return;
    const months = d.months.map((m) => m.month);
    if (S.period !== 'all' && !months.includes(S.period)) S.period = 'all';
    S.list = S.period === 'all' ? d.trades : d.trades.filter((t) => t.month === S.period);
    if (!S.list.some((t) => t.id === S.selId)) S.selId = S.list.length ? S.list[0].id : null;
    renderPeriods(months);
    renderMonths();
    renderList();
    select(S.selId, { scroll: true, force: true });
  }

  function renderPeriods(months) {
    const box = $('#periods'); box.replaceChildren();
    const opts = [['all', 'Cumulative'], ...months.slice().reverse().map((m) => [m, monthLabel(m)])];
    opts.forEach(([v, label]) => {
      const b = el('button', null, label);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(S.period === v));
      b.onclick = () => setPeriod(v);
      box.append(b);
    });
  }

  function setPeriod(p) {
    S.period = p;
    try { sessionStorage.setItem('tr:period', p); } catch (e) { /* ignore */ }
    renderAll();
  }

  function kpiFor() {
    const d = S.data;
    if (S.period === 'all') return { k: d.overall, cum: null };
    const m = d.months.find((x) => x.month === S.period);
    return { k: m, cum: m };
  }

  function setKpi(key, value, sub, cls = '') {
    const card = document.querySelector(`.kpi[data-k="${key}"]`);
    const v = card.querySelector('.v'), s = card.querySelector('.s');
    v.className = `v ${cls}`; v.textContent = value;
    s.className = 's'; s.textContent = sub;
  }

  function renderKpis() {
    const { k, cum } = kpiFor();
    const oneR = S.data.one_r;
    if (!k || !k.trades) {
      ['trades', 'winrate', 'net', 'gross', 'pf'].forEach((x) => setKpi(x, '—', 'No trades in this period'));
    } else {
      const scope = cum ? monthLabel(S.period) : 'All time';
      setKpi('trades', String(k.trades), `${k.wins} won · ${k.losses} lost · ${scope}`);
      setKpi('winrate', k.win_rate == null ? '—' : `${k.win_rate.toFixed(1)}%`,
        `Avg win ${inr(k.avg_win)} · avg loss ${inr(k.avg_loss)}`);
      setKpi('net', inr(k.net, true), cum ? `Cumulative ${inr(cum.cum_net, true)} · ${rr(cum.cum_net / oneR)}` : `${rr(k.net_r)} · after all costs`, tone(k.net));
      setKpi('gross', inr(k.gross, true), cum ? `Cumulative ${inr(cum.cum_gross, true)} · costs ${inr(k.costs)}` : `Costs ${inr(k.costs)}`, tone(k.gross));
      const pf = k.pf_infinite ? '∞' : k.profit_factor == null ? '—' : k.profit_factor.toFixed(2);
      setKpi('pf', pf, k.profit_factor == null && !k.pf_infinite ? 'Needs a winning trade' : (k.profit_factor >= 1 || k.pf_infinite ? 'Net wins ÷ net losses' : 'Below 1: losses outweigh wins'),
        k.pf_infinite || k.profit_factor >= 1 ? 'up' : k.profit_factor != null ? 'down' : '');
    }
    const t = current();
    if (t) setKpi('sel', inr(t.net, true), `${t.symbol} · ${rr(t.net_r)} · ${pct(t.return_pct, true)}`, tone(t.net));
    else setKpi('sel', '—', 'Pick a trade');
  }

  function renderMonths() {
    const body = $('#months-body'); body.replaceChildren();
    const d = S.data, oneR = d.one_r;
    if (!d.months.length) {
      const tr = el('tr'); const td = el('td', 'muted', 'No closed trades yet.'); td.colSpan = 9; td.style.textAlign = 'center'; tr.append(td); body.append(tr);
      $('#months-note').textContent = '';
      return;
    }
    d.months.slice().reverse().forEach((m) => {
      const tr = el('tr'); if (S.period === m.month) tr.className = 'on';
      const pf = m.pf_infinite ? '∞' : m.profit_factor == null ? '—' : m.profit_factor.toFixed(2);
      [[monthLabel(m.month)], [m.trades], [m.win_rate == null ? '—' : `${m.win_rate.toFixed(0)}%`], [inr(m.gross, true), tone(m.gross)],
        [inr(m.costs)], [inr(m.net, true), tone(m.net)], [pf], [inr(m.cum_net, true), tone(m.cum_net)], [rr(m.cum_net / oneR), tone(m.cum_net)]]
        .forEach(([v, c]) => tr.append(el('td', c || '', String(v))));
      tr.onclick = () => setPeriod(S.period === m.month ? 'all' : m.month);
      body.append(tr);
    });
    const o = d.overall, tr = el('tr');
    const pf = o.pf_infinite ? '∞' : o.profit_factor == null ? '—' : o.profit_factor.toFixed(2);
    [['All time'], [o.trades], [o.win_rate == null ? '—' : `${o.win_rate.toFixed(0)}%`], [inr(o.gross, true), tone(o.gross)], [inr(o.costs)],
      [inr(o.net, true), tone(o.net)], [pf], [inr(o.net, true), tone(o.net)], [rr(o.net_r), tone(o.net)]].forEach(([v, c]) => tr.append(el('td', c || '', String(v))));
    tr.onclick = () => setPeriod('all'); if (S.period === 'all') tr.className = 'on';
    body.append(tr);
    $('#months-note').textContent = 'By exit month · tap a row to filter';
  }

  function renderList() {
    const list = $('#list'); list.replaceChildren();
    $('#count').textContent = S.list.length ? `· ${S.list.length}` : '';
    if (!S.list.length) {
      list.append(S.data.trades.length ? emptyBox('No trades this month', 'Pick another month or Cumulative.') : emptyBox('No closed trades yet', 'Add rows to data/trades.csv and reload.'));
      return;
    }
    S.list.forEach((t) => {
      const it = el('div', 'item');
      it.id = `t-${cssId(t.id)}`; it.dataset.id = t.id;
      it.setAttribute('role', 'option');
      it.setAttribute('aria-selected', 'false');
      const sym = el('div', 'sym'); sym.append(el('span', null, t.symbol));
      t.products.forEach((p) => sym.append(el('span', `tag ${p === 'MTF' ? 'mtf' : ''}`, p)));
      it.append(sym, el('div', `pnl ${tone(t.net)}`, inr(t.net, true)),
        el('div', 'meta', `${dateLabel(t.entry_date)}${t.entry_estimated ? '≈' : ''} → ${dateLabel(t.exit_date)} · ${t.qty} sh`),
        el('div', `r ${tone(t.net)}`, `${rr(t.net_r)} · ${pct(t.return_pct, true)}`));
      it.onclick = () => { select(t.id); list.focus({ preventScroll: true }); };
      list.append(it);
    });
  }
  const cssId = (s) => s.replace(/[^a-zA-Z0-9_-]/g, '_');
  const current = () => (S.data ? S.data.trades.find((t) => t.id === S.selId) : null);

  // ------------------------------------------------------------ selection + keyboard
  let chartTimer = null;
  function select(id, { scroll = true, force = false } = {}) {
    if (!force && id === S.selId && current()) return;
    S.selId = id;
    try { if (id) sessionStorage.setItem('tr:sel', id); } catch (e) { /* ignore */ }
    const list = $('#list');
    list.querySelectorAll('.item[aria-selected="true"]').forEach((n) => n.setAttribute('aria-selected', 'false'));
    const node = id ? document.getElementById(`t-${cssId(id)}`) : null;
    if (node) {
      node.setAttribute('aria-selected', 'true');
      list.setAttribute('aria-activedescendant', node.id);
      if (scroll) node.scrollIntoView({ block: 'nearest' });
    }
    renderKpis();
    const t = current();
    renderCosts(t); renderDetails(t);
    // Details update at once; the chart waits a beat so holding an arrow key stays smooth.
    clearTimeout(chartTimer);
    if (!t) { overlay(S.data && S.data.trades.length ? 'empty-month' : 'empty'); setChartHead(null); return; }
    setChartHead(t);
    const key = `${S.data.version}:${t.id}`;
    if (S.charts.has(key)) showChart(t, S.charts.get(key));
    else { overlay('loading'); chartTimer = setTimeout(() => loadChart(t), 90); }
  }

  function move(step) {
    if (!S.list.length) return;
    const i = S.list.findIndex((t) => t.id === S.selId);
    const j = step === 'home' ? 0 : step === 'end' ? S.list.length - 1 : Math.max(0, Math.min(S.list.length - 1, (i < 0 ? 0 : i) + step));
    select(S.list[j].id);
  }

  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const map = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1, PageDown: 5, PageUp: -5, Home: 'home', End: 'end' };
    if (e.key in map) { e.preventDefault(); move(map[e.key]); }
  });

  // ------------------------------------------------------------ chart data with caching + prefetch
  function fetchChart(t) {
    const v = S.data.version, key = `${v}:${t.id}`;
    if (S.charts.has(key)) return Promise.resolve(S.charts.get(key));
    const saved = store.get(`tr:c:${key}`);
    if (saved) { S.charts.set(key, saved); return Promise.resolve(saved); }
    if (S.inflight.has(key)) return S.inflight.get(key);
    const p = getJSON(`/api/trades/${encodeURIComponent(t.id)}/chart?v=${v}`)
      .then((c) => { S.charts.set(key, c); store.set(`tr:c:${key}`, c); return c; })
      .finally(() => S.inflight.delete(key));
    S.inflight.set(key, p);
    return p;
  }

  async function loadChart(t) {
    try {
      const c = await fetchChart(t);
      if (S.selId === t.id) showChart(t, c);
    } catch (e) {
      if (S.selId === t.id) overlay('error', e.message, () => loadChart(t));
    }
    prefetchAround(t.id);
  }

  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  function prefetchAround(id) {
    const i = S.list.findIndex((t) => t.id === id);
    [1, -1, 2, -2].map((d) => S.list[i + d]).filter(Boolean).forEach((t) => idle(() => fetchChart(t).catch(() => {})));
  }

  // ------------------------------------------------------------ chart drawing
  let chart = null, candleS, fastS, slowS, priceLines = [];
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function chartTheme() {
    return {
      layout: { background: { type: 'solid', color: 'transparent' }, textColor: cssVar('--muted'), fontFamily: cssVar('--font') || 'system-ui', fontSize: 11 },
      grid: { vertLines: { color: cssVar('--grid') }, horzLines: { color: cssVar('--grid') } },
      rightPriceScale: { borderColor: cssVar('--border') },
      timeScale: { borderColor: cssVar('--border') },
      crosshair: { vertLine: { color: cssVar('--faint'), labelBackgroundColor: cssVar('--raise') }, horzLine: { color: cssVar('--faint'), labelBackgroundColor: cssVar('--raise') } },
    };
  }

  function ensureChart() {
    if (chart || !window.LightweightCharts) return chart;
    const LC = window.LightweightCharts;
    chart = LC.createChart($('#chart'), { autoSize: true, ...chartTheme(), timeScale: { borderColor: cssVar('--border'), rightOffset: 3, barSpacing: 9 }, localization: { priceFormatter: (p) => nf2.format(p) } });
    candleS = chart.addCandlestickSeries({ upColor: cssVar('--up'), downColor: cssVar('--down'), wickUpColor: cssVar('--up'), wickDownColor: cssVar('--down'), borderVisible: false });
    fastS = chart.addLineSeries({ color: cssVar('--ema-f'), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    slowS = chart.addLineSeries({ color: cssVar('--ema-s'), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    return chart;
  }

  function retheme() {
    if (!chart) return;
    chart.applyOptions(chartTheme());
    candleS.applyOptions({ upColor: cssVar('--up'), downColor: cssVar('--down'), wickUpColor: cssVar('--up'), wickDownColor: cssVar('--down') });
    fastS.applyOptions({ color: cssVar('--ema-f') });
    slowS.applyOptions({ color: cssVar('--ema-s') });
    const t = current(); const c = t && S.charts.get(`${S.data.version}:${t.id}`);
    if (c) drawMarkers(c);
  }

  function drawMarkers(c) {
    const up = cssVar('--up'), down = cssVar('--down');
    candleS.setMarkers(c.markers.map((m) => (m.kind === 'entry'
      ? { time: m.time, position: 'belowBar', color: up, shape: 'arrowUp', text: `B${m.estimated ? '≈' : ''}${m.product === 'MTF' ? ' MTF' : ''}` }
      : { time: m.time, position: 'aboveBar', color: down, shape: 'arrowDown', text: 'S' })));
    priceLines.forEach((l) => candleS.removePriceLine(l));
    priceLines = [
      candleS.createPriceLine({ price: c.avg_entry, color: up, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: innerWidth < 640 ? '' : 'Avg buy' }),
      candleS.createPriceLine({ price: c.avg_exit, color: down, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: innerWidth < 640 ? '' : 'Avg sell' }),
    ];
  }

  function showChart(t, c) {
    if (!ensureChart()) { overlay('error', 'The chart library did not load.'); return; }
    if (!c.candles || !c.candles.length) { overlay('nodata'); return; }
    candleS.setData(c.candles);
    fastS.setData(c.ema_fast);
    slowS.setData(c.ema_slow);
    $('#lg-f').textContent = c.ema_periods[0]; $('#lg-s').textContent = c.ema_periods[1];
    drawMarkers(c);
    chart.timeScale().fitContent();
    overlay(null);
    const est = c.markers.some((m) => m.estimated);
    $('#chart-foot').textContent = `Daily candles, ${dateLong(c.candles[0].time)} to ${dateLong(c.candles[c.candles.length - 1].time)}. `
      + (est ? 'B≈ marks an estimated entry date (the last day the price traded at your buy average). Add entry_date in trades.csv to fix it.' : '');
  }

  function setChartHead(t) {
    $('#chart-title').textContent = t ? `${t.symbol}` : 'Chart';
    $('#chart-sub').textContent = t ? `${dateLong(t.entry_date)}${t.entry_estimated ? ' (est.)' : ''} → ${dateLong(t.exit_date)} · ${t.hold_days} day${t.hold_days === 1 ? '' : 's'} held` : '';
    if (!t) $('#chart-foot').textContent = '';
  }

  function overlay(state, msg, retry) {
    const o = $('#chart-overlay');
    if (!state) { o.hidden = true; return; }
    o.hidden = false; o.replaceChildren();
    const m = el('div', 'msg');
    if (state === 'loading') { m.append(el('div', 'spinner'), el('span', 'muted small', 'Loading candles…')); }
    else if (state === 'error') {
      m.append(el('h4', null, 'Chart unavailable'), el('span', 'muted small', msg || 'Something went wrong.'));
      if (retry) { const b = el('button', 'btn', 'Retry'); b.onclick = retry; m.append(b); }
    } else if (state === 'nodata') m.append(el('h4', null, 'No candles for this period'), el('span', 'muted small', 'Price history does not cover these dates.'));
    else if (state === 'empty-month') m.append(el('h4', null, 'Nothing to chart'), el('span', 'muted small', 'No trades in this month.'));
    else m.append(el('h4', null, 'No trades yet'), el('span', 'muted small', 'Closed trades will appear here.'));
    o.append(m);
  }

  // ------------------------------------------------------------ cost + detail cards
  function row(k, v, cls = '', vcls = '') { const r = el('div', `row ${cls}`); r.append(el('span', 'k', k), el('span', `v ${vcls}`, v)); return r; }

  const COST_COLORS = ['#a78bfa', '#94a3b8', '#f87171', '#fb923c', '#facc15', '#f472b6', '#60a5fa', '#2dd4bf', '#f5b544', '#c084fc'];

  function renderCosts(t) {
    const box = $('#costs'); box.replaceChildren();
    $('#cost-sub').textContent = '';
    if (!t) { box.append(emptyBox('No trade selected')); return; }
    const labels = S.data.cost_labels;
    const totalCost = t.costs.slippage + t.charges_total;
    const bar = el('div', 'bar');
    labels.forEach(([k], i) => { const v = t.costs[k]; if (v > 0) { const s = el('i'); s.style.width = `${(v / totalCost) * 100}%`; s.style.background = COST_COLORS[i]; s.title = `${k}: ${inr2(v)}`; bar.append(s); } });
    const rows = el('div', 'rows');
    rows.append(row('Gross P&L', inr2(t.gross), 'strong', tone(t.gross)));
    labels.forEach(([k, label], i) => {
      const v = t.costs[k];
      if (k === 'slippage') {
        const sr = row(`${label}${v && S.data.slippage_bps ? ` · ${S.data.slippage_bps} bps/side` : ''}`, v ? `−${inr2(v)}` : '₹0.00');
        const dot = el('i'); dot.style.cssText = `display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:7px;background:${COST_COLORS[i]}`;
        sr.firstChild.prepend(dot);
        rows.append(sr, row('Charges', `−${inr2(t.charges_total)}`, 'strong'));
        return;
      }
      const r = row(label, v ? `−${inr2(v)}` : '₹0.00', 'sub', v ? '' : 'muted');
      const dot = el('i'); dot.style.cssText = `display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:7px;background:${COST_COLORS[i]}`;
      r.firstChild.prepend(dot);
      rows.append(r);
    });
    rows.append(row('Net P&L', inr2(t.net), 'total', tone(t.net)));
    const turnover = t.buy_value + t.sell_value;
    $('#cost-sub').textContent = `${inr(totalCost)} · ${(totalCost / turnover * 100).toFixed(3)}% of turnover`;
    box.append(bar, rows);
  }

  function renderDetails(t) {
    const box = $('#details'); box.replaceChildren();
    $('#det-sub').textContent = '';
    if (!t) { box.append(emptyBox('No trade selected')); return; }
    $('#det-sub').textContent = t.products.join(' + ');
    const rows = el('div', 'rows');
    rows.append(
      row('Quantity', `${nf0.format(t.qty)} sh`),
      row('Avg buy → avg sell', `${px(t.avg_entry)} → ${px(t.avg_exit)}`),
      row('Price move', pct((t.avg_exit / t.avg_entry - 1) * 100, true), '', tone(t.avg_exit - t.avg_entry)),
      row('Invested', inr(t.buy_value)),
    );
    if (t.mtf_funded) rows.append(row('MTF funded by broker', inr(t.mtf_funded)));
    const ed = row('Entry date', `${dateLong(t.entry_date)}${t.entry_estimated ? ' ≈' : ''}`);
    if (t.entry_estimated) { ed.lastChild.classList.add('est'); ed.lastChild.title = 'Estimated: add entry_date in trades.csv'; }
    rows.append(ed, row('Exit date', dateLong(t.exit_date)), row('Held', `${t.hold_days} day${t.hold_days === 1 ? '' : 's'}`),
      row('Net R · return', `${rr(t.net_r)} · ${pct(t.return_pct, true)}`, 'strong', tone(t.net)));
    if (t.note) rows.append(row('Note', t.note));
    box.append(rows);

    if (t.fills.length > 1) {
      const tb = el('table', 'fills');
      tb.innerHTML = '<thead><tr><th>Fill</th><th>Qty</th><th>Bought</th><th>Sold</th><th>Gross</th></tr></thead>';
      const body = el('tbody');
      t.fills.forEach((f) => {
        const tr = el('tr');
        [`${f.product} · ${dateLabel(f.entry_date)}${f.entry_estimated ? '≈' : ''}`, nf0.format(f.qty), px(f.entry_price), px(f.exit_price)].forEach((v) => tr.append(el('td', null, v)));
        tr.append(el('td', tone(f.gross), inr(f.gross, true)));
        body.append(tr);
      });
      tb.append(body); box.append(tb);
    }
  }

  // ------------------------------------------------------------ theme + wiring
  function setTheme(th) {
    document.documentElement.dataset.theme = th;
    try { localStorage.setItem('tr:theme', th); } catch (e) { /* ignore */ }
    $('#theme').setAttribute('aria-label', th === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    retheme();
  }
  $('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  $('#refresh').onclick = () => loadTrades();
  $('#banner-retry').onclick = () => loadTrades();
  setTheme(document.documentElement.dataset.theme || 'dark');

  // Pick up edits to trades.csv when the tab comes back into view
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.data) loadTrades({ quiet: true }); });

  loadTrades();
})();
