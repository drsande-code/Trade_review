"""Cost model for NSE equity delivery (CNC) and MTF trades."""
from config import CHARGES as C, SLIPPAGE_BPS


def _round_rupee(x):
    # STT is rounded to the nearest rupee (50 paise and above rounds up)
    return float(int(x + 0.5))


def _brokerage(value, product):
    if product == "MTF":
        return min(value * C["brokerage_mtf_pct"], C["brokerage_mtf_cap"])
    if C["brokerage_cnc_pct"] <= 0:
        return 0.0
    b = value * C["brokerage_cnc_pct"]
    return min(b, C["brokerage_cnc_cap"]) if C["brokerage_cnc_cap"] > 0 else b


def fill_costs(fill, hold_days):
    """Costs for one fill (a buy and its matching sell). Returns a dict of rupee amounts."""
    qty, product = fill["qty"], fill["product"]
    buy_v, sell_v = qty * fill["entry_price"], qty * fill["exit_price"]
    turnover = buy_v + sell_v

    brokerage = _brokerage(buy_v, product) + _brokerage(sell_v, product)
    stt = _round_rupee(buy_v * C["stt_pct"]) + _round_rupee(sell_v * C["stt_pct"])
    txn = turnover * C["exchange_txn_pct"]
    sebi = turnover * C["sebi_pct"]
    stamp = buy_v * C["stamp_buy_pct"]
    gst = (brokerage + txn + sebi) * C["gst_pct"]

    mtf_interest = pledge = 0.0
    funded = 0.0
    if product == "MTF":
        margin = fill.get("mtf_margin_pct") or C["mtf_margin_default"]
        funded = buy_v * (1 - margin)
        mtf_interest = funded * C["mtf_interest_per_day"] * max(hold_days, 1)
        pledge = 2 * C["mtf_pledge_per_request"]

    if fill.get("entry_signal") and fill.get("exit_signal"):
        slippage = qty * ((fill["entry_price"] - fill["entry_signal"]) + (fill["exit_signal"] - fill["exit_price"]))
    else:
        slippage = turnover * SLIPPAGE_BPS / 10_000

    return {
        "slippage": slippage,
        "brokerage": brokerage,
        "stt": stt,
        "exchange_txn": txn,
        "sebi": sebi,
        "stamp_duty": stamp,
        "gst": gst,
        "dp": 0.0,  # added once per scrip per sell day at trade level
        "mtf_interest": mtf_interest,
        "mtf_pledge": pledge,
        "_funded": funded,
    }


COST_LABELS = [
    ("slippage", "Slippage (est.)"),
    ("brokerage", "Brokerage"),
    ("stt", "STT"),
    ("exchange_txn", "Exchange txn"),
    ("sebi", "SEBI fee"),
    ("stamp_duty", "Stamp duty"),
    ("gst", "GST"),
    ("dp", "DP charge"),
    ("mtf_interest", "MTF interest"),
    ("mtf_pledge", "MTF pledge"),
]


def dp_charge():
    return C["dp_per_scrip_sell"]
