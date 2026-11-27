"""Loads trades and candles, with caching. Nothing here knows about Flask."""
import csv
import hashlib
import json
import logging
import threading
from collections import OrderedDict
from datetime import date, timedelta

import config
from charges import COST_LABELS, dp_charge, fill_costs

log = logging.getLogger(__name__)
_lock = threading.RLock()


class DataError(Exception):
    pass


# ---------------------------------------------------------------- candles

_candle_mem = {}  # symbol -> (mtime, bars)


def _candle_path(symbol):
    return config.CANDLE_DIR / f"{symbol}.json"


def _read_cache(symbol):
    p = _candle_path(symbol)
    if not p.exists():
        return None
    mtime = p.stat().st_mtime
    hit = _candle_mem.get(symbol)
    if hit and hit[0] == mtime:
        return hit[1]
    bars = json.loads(p.read_text())["bars"]
    _candle_mem[symbol] = (mtime, bars)
    return bars


def _fetch_yf(symbol, start, end):
    import yfinance as yf  # imported lazily so the app runs without it

    df = yf.download(f"{symbol}{config.YF_SUFFIX}", start=start.isoformat(),
                     end=(end + timedelta(days=1)).isoformat(), interval="1d",
                     auto_adjust=False, progress=False, threads=False)
    if df is None or df.empty:
        return []
    if hasattr(df.columns, "levels"):
        df.columns = [c[0] if isinstance(c, tuple) else c for c in df.columns]
    out = []
    for ts, r in df.iterrows():
        out.append({"time": ts.date().isoformat(), "open": round(float(r["Open"]), 2),
                    "high": round(float(r["High"]), 2), "low": round(float(r["Low"]), 2),
                    "close": round(float(r["Close"]), 2)})
    return out


def get_bars(symbol, need_from, need_to):
    """Daily bars covering need_from..need_to. Uses the disk cache, tops it up from Yahoo if allowed."""
    with _lock:
        bars = _read_cache(symbol) or []
        have_from = bars[0]["time"] if bars else None
        have_to = bars[-1]["time"] if bars else None
        missing = (not bars or have_from > need_from.isoformat() or have_to < need_to.isoformat())
        today = date.today()
        if missing and config.ENABLE_YFINANCE and need_to <= today:
            try:
                fresh = _fetch_yf(symbol, need_from - timedelta(days=120), min(need_to + timedelta(days=30), today))
                if fresh:
                    merged = {b["time"]: b for b in bars}
                    merged.update({b["time"]: b for b in fresh})
                    bars = [merged[k] for k in sorted(merged)]
                    config.CANDLE_DIR.mkdir(parents=True, exist_ok=True)
                    _candle_path(symbol).write_text(json.dumps(
                        {"symbol": symbol, "source": "mixed" if have_from else "yfinance", "bars": bars},
                        separators=(",", ":")))
                    _candle_mem.pop(symbol, None)
            except Exception as e:  # network blocked, rate limited, unknown symbol
                log.warning("yfinance failed for %s: %s", symbol, e)
        if not bars:
            raise DataError(f"No price data for {symbol}. Add data/candles/{symbol}.json or enable Yahoo Finance.")
        return bars


def ema(values, period):
    k = 2 / (period + 1)
    out, prev = [], None
    for i, v in enumerate(values):
        if i < period - 1:
            out.append(None)
            continue
        if prev is None:
            prev = sum(values[i - period + 1:i + 1]) / period
        else:
            prev = v * k + prev * (1 - k)
        out.append(round(prev, 2))
    return out


# ---------------------------------------------------------------- trades

_trades_cache = {"key": None, "trades": None, "version": None}


def _num(v):
    v = (v or "").strip()
    return float(v) if v else None


def _parse_rows(path):
    if not path.exists():
        raise DataError(f"Trades file not found: {path.name}")
    rows = []
    with path.open(newline="", encoding="utf-8-sig") as f:
        for i, r in enumerate(csv.DictReader(f), start=2):
            if not any((v or "").strip() for v in r.values()):
                continue
            try:
                rows.append({
                    "trade_id": r["trade_id"].strip() or f"{r['symbol']}-{r['exit_date']}",
                    "symbol": r["symbol"].strip().upper(),
                    "product": (r.get("product") or "CNC").strip().upper(),
                    "qty": int(float(r["qty"])),
                    "entry_date": (r.get("entry_date") or "").strip() or None,
                    "entry_price": float(r["entry_price"]),
                    "exit_date": r["exit_date"].strip(),
                    "exit_price": float(r["exit_price"]),
                    "exit_time": (r.get("exit_time") or "").strip() or None,
                    "note": (r.get("note") or "").strip(),
                    "mtf_margin_pct": _num(r.get("mtf_margin_pct")),
                    "entry_signal": _num(r.get("entry_signal")),
                    "exit_signal": _num(r.get("exit_signal")),
                })
                date.fromisoformat(rows[-1]["exit_date"])
            except (KeyError, ValueError) as e:
                raise DataError(f"trades.csv line {i}: {e}") from None
    return rows


def _infer_entry(bars, price, before):
    """Most recent bar before `before` whose range contains the average buy price."""
    idx = [i for i, b in enumerate(bars) if b["time"] < before][-config.ENTRY_LOOKBACK_BARS:]
    for i in reversed(idx):
        b = bars[i]
        if b["low"] <= price <= b["high"]:
            return b["time"]
    return bars[idx[0]]["time"] if idx else exit_date


def _build(rows):
    groups = OrderedDict()
    for r in rows:
        groups.setdefault(r["trade_id"], []).append(r)

    trades = []
    for tid, fills in groups.items():
        sym = fills[0]["symbol"]
        exit_date = max(f["exit_date"] for f in fills)
        estimated = False
        bars = None
        # Undated fills are the base position: they came before any dated add in the
        # same trade, and before the date tracking started if the trade spans it.
        known = [f["entry_date"] for f in fills if f["entry_date"]]
        before = min(known + [exit_date])
        if config.UNDATED_BEFORE and exit_date >= config.UNDATED_BEFORE:
            before = min(before, config.UNDATED_BEFORE)
        for f in fills:
            if not f["entry_date"]:
                if bars is None:
                    try:
                        ed = date.fromisoformat(exit_date)
                        bars = get_bars(sym, ed - timedelta(days=200), ed)
                    except DataError:
                        bars = []
                f["entry_date"] = _infer_entry(bars, f["entry_price"], before) if bars else before
                f["entry_estimated"] = True
                estimated = True
            else:
                f["entry_estimated"] = False

        costs = {k: 0.0 for k, _ in COST_LABELS}
        gross = buy_value = sell_value = funded = 0.0
        for f in fills:
            hold = (date.fromisoformat(f["exit_date"]) - date.fromisoformat(f["entry_date"])).days
            c = fill_costs(f, hold)
            funded += c.pop("_funded")
            for k, v in c.items():
                costs[k] += v
            f["gross"] = round((f["exit_price"] - f["entry_price"]) * f["qty"], 2)
            gross += f["gross"]
            buy_value += f["entry_price"] * f["qty"]
            sell_value += f["exit_price"] * f["qty"]
        costs["dp"] = dp_charge() * len({f["exit_date"] for f in fills})

        qty = sum(f["qty"] for f in fills)
        charges_total = sum(v for k, v in costs.items() if k != "slippage")
        net = gross - costs["slippage"] - charges_total
        entry_date = min(f["entry_date"] for f in fills)
        trades.append({
            "id": tid,
            "symbol": sym,
            "products": sorted({f["product"] for f in fills}),
            "qty": qty,
            "entry_date": entry_date,
            "entry_estimated": estimated,
            "exit_date": exit_date,
            "month": exit_date[:7],
            "avg_entry": round(buy_value / qty, 2),
            "avg_exit": round(sell_value / qty, 2),
            "buy_value": round(buy_value, 2),
            "sell_value": round(sell_value, 2),
            "mtf_funded": round(funded, 2),
            "hold_days": (date.fromisoformat(exit_date) - date.fromisoformat(entry_date)).days,
            "gross": round(gross, 2),
            "costs": {k: round(v, 2) for k, v in costs.items()},
            "charges_total": round(charges_total, 2),
            "net": round(net, 2),
            "net_r": round(net / config.ONE_R, 2),
            "return_pct": round(net / buy_value * 100, 2) if buy_value else 0.0,
            "note": "; ".join(sorted({f["note"] for f in fills if f["note"]})),
            "fills": [{k: f[k] for k in ("product", "qty", "entry_date", "entry_estimated", "entry_price",
                                          "exit_date", "exit_time", "exit_price", "gross")} for f in fills],
        })
    trades.sort(key=lambda t: (t["exit_date"], t["id"]), reverse=True)
    return trades


def _cache_key():
    p = config.TRADES_CSV
    parts = [str(p.stat().st_mtime_ns) if p.exists() else "missing"]
    if config.CANDLE_DIR.exists():
        parts += [f"{c.name}:{c.stat().st_mtime_ns}" for c in sorted(config.CANDLE_DIR.glob("*.json"))]
    return "|".join(parts)


def load_trades():
    """All trades, newest first. Rebuilt only when trades.csv or a candle file changes."""
    with _lock:
        key = _cache_key()
        if _trades_cache["key"] != key:
            trades = _build(_parse_rows(config.TRADES_CSV))
            _trades_cache.update(key=_cache_key(), trades=trades,
                                 version=hashlib.sha1(_cache_key().encode()).hexdigest()[:12])
            _chart_cache.clear()
        return _trades_cache["trades"], _trades_cache["version"]


# ---------------------------------------------------------------- stats

def kpis(trades):
    wins = [t for t in trades if t["net"] > 0]
    losses = [t for t in trades if t["net"] <= 0]
    win_sum = sum(t["net"] for t in wins)
    loss_sum = -sum(t["net"] for t in losses)
    n = len(trades)
    return {
        "trades": n,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate": round(len(wins) / n * 100, 1) if n else None,
        "gross": round(sum(t["gross"] for t in trades), 2),
        "net": round(sum(t["net"] for t in trades), 2),
        "costs": round(sum(t["gross"] - t["net"] for t in trades), 2),
        "net_r": round(sum(t["net"] for t in trades) / config.ONE_R, 2),
        "profit_factor": (round(win_sum / loss_sum, 2) if loss_sum > 0 else None),
        "pf_infinite": loss_sum == 0 and win_sum > 0,
        "avg_win": round(win_sum / len(wins), 2) if wins else None,
        "avg_loss": round(-loss_sum / len(losses), 2) if losses else None,
    }


def monthly(trades):
    months = sorted({t["month"] for t in trades})
    out, cum_net, cum_gross, cum_n = [], 0.0, 0.0, 0
    for m in months:
        k = kpis([t for t in trades if t["month"] == m])
        cum_net += k["net"]
        cum_gross += k["gross"]
        cum_n += k["trades"]
        out.append({"month": m, **k, "cum_net": round(cum_net, 2), "cum_gross": round(cum_gross, 2),
                    "cum_trades": cum_n})
    return out


# ---------------------------------------------------------------- chart payload

_chart_cache = OrderedDict()
_CHART_CACHE_MAX = 256


def chart(trade):
    with _lock:
        if trade["id"] in _chart_cache:
            _chart_cache.move_to_end(trade["id"])
            return _chart_cache[trade["id"]]

    ed, xd = date.fromisoformat(trade["entry_date"]), date.fromisoformat(trade["exit_date"])
    bars = get_bars(trade["symbol"], ed - timedelta(days=90), xd)
    closes = [b["close"] for b in bars]
    fast, slow = ema(closes, config.EMA_FAST), ema(closes, config.EMA_SLOW)

    times = [b["time"] for b in bars]
    i0 = next((i for i, t in enumerate(times) if t >= trade["entry_date"]), 0)
    i1 = next((i for i, t in enumerate(times) if t >= trade["exit_date"]), len(times) - 1)
    lo, hi = max(0, i0 - config.BARS_BEFORE_ENTRY), min(len(bars), i1 + config.BARS_AFTER_EXIT + 1)

    def snap(d):  # marker must sit on a bar that exists
        return next((t for t in times[lo:hi] if t >= d), times[hi - 1])

    markers = []
    seen = set()
    for f in trade["fills"]:
        key = ("B", f["entry_date"], f["entry_price"])
        if key not in seen:
            seen.add(key)
            markers.append({"time": snap(f["entry_date"]), "kind": "entry", "price": f["entry_price"],
                            "estimated": f["entry_estimated"], "product": f["product"]})
        key = ("S", f["exit_date"], f["exit_price"])
        if key not in seen:
            seen.add(key)
            markers.append({"time": snap(f["exit_date"]), "kind": "exit", "price": f["exit_price"],
                            "product": f["product"]})

    # One marker per bar and side: several fills on the same day become one label
    merged = OrderedDict()
    for m in sorted(markers, key=lambda m: (m["time"], m["kind"])):
        k = (m["time"], m["kind"])
        if k in merged:
            merged[k]["prices"].append(m["price"])
            merged[k]["estimated"] = merged[k].get("estimated") or m.get("estimated", False)
            if m["product"] != merged[k]["product"]:
                merged[k]["product"] = "MIX"
        else:
            merged[k] = {**m, "prices": [m["price"]]}
    markers = list(merged.values())

    payload = {
        "id": trade["id"],
        "symbol": trade["symbol"],
        "candles": bars[lo:hi],
        "ema_fast": [{"time": times[i], "value": fast[i]} for i in range(lo, hi) if fast[i] is not None],
        "ema_slow": [{"time": times[i], "value": slow[i]} for i in range(lo, hi) if slow[i] is not None],
        "ema_periods": [config.EMA_FAST, config.EMA_SLOW],
        "markers": sorted(markers, key=lambda m: m["time"]),
        "avg_entry": trade["avg_entry"],
        "avg_exit": trade["avg_exit"],
    }
    with _lock:
        _chart_cache[trade["id"]] = payload
        while len(_chart_cache) > _CHART_CACHE_MAX:
            _chart_cache.popitem(last=False)
    return payload
