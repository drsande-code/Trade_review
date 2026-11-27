"""Settings for the trade review app. Every value can be overridden with an environment variable."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE_DIR / "data"))
TRADES_CSV = Path(os.environ.get("TRADES_CSV", DATA_DIR / "trades.csv"))
CANDLE_DIR = Path(os.environ.get("CANDLE_DIR", DATA_DIR / "candles"))


def _f(name, default):
    return float(os.environ.get(name, default))


# Risk unit used for R-multiples (same as the dashboard: 1R = Rs 50,000)
ONE_R = _f("ONE_R", 50_000)

# Chart
EMA_FAST = int(os.environ.get("EMA_FAST", 9))
EMA_SLOW = int(os.environ.get("EMA_SLOW", 21))
BARS_BEFORE_ENTRY = int(os.environ.get("BARS_BEFORE_ENTRY", 25))
BARS_AFTER_EXIT = int(os.environ.get("BARS_AFTER_EXIT", 10))
ENTRY_LOOKBACK_BARS = int(os.environ.get("ENTRY_LOOKBACK_BARS", 120))
# Rows with a blank entry_date get an estimated date (the last bar whose range holds
# the buy price). Positions you already held when tracking started are searched
# before this date. Fill entry_date in trades.csv to replace any estimate.
UNDATED_BEFORE = os.environ.get("UNDATED_BEFORE", "2026-11-19")

# Estimated slippage per side, in basis points of turnover (5 bps = 0.05%).
# Fill prices in trades.csv are real fills, so this is a conservative haircut.
# Set SLIPPAGE_BPS=0 to switch it off, or fill entry_signal / exit_signal columns
# to measure it exactly.
SLIPPAGE_BPS = _f("SLIPPAGE_BPS", 5)

# Indian equity charges, NSE, delivery (CNC) and MTF. Rates in fractions.
# Check your broker's charges page and adjust if they change.
CHARGES = {
    "brokerage_cnc_pct": _f("BROKERAGE_CNC_PCT", 0.0),        # zero-brokerage delivery
    "brokerage_cnc_cap": _f("BROKERAGE_CNC_CAP", 0.0),
    "brokerage_mtf_pct": _f("BROKERAGE_MTF_PCT", 0.003),      # 0.3% or Rs 20, lower
    "brokerage_mtf_cap": _f("BROKERAGE_MTF_CAP", 20.0),
    "stt_pct": _f("STT_PCT", 0.001),                          # 0.1% buy and sell
    "exchange_txn_pct": _f("EXCHANGE_TXN_PCT", 0.0000307),    # NSE 0.00307%
    "sebi_pct": _f("SEBI_PCT", 0.000001),                     # Rs 10 / crore
    "stamp_buy_pct": _f("STAMP_BUY_PCT", 0.00015),            # 0.015% buy side
    "gst_pct": _f("GST_PCT", 0.18),                           # on brokerage + txn + SEBI
    "dp_per_scrip_sell": _f("DP_PER_SCRIP", 15.34),           # incl. GST, per scrip per sell day
    "mtf_interest_per_day": _f("MTF_INTEREST_PER_DAY", 0.0004),  # 0.04% / day on funded amount
    "mtf_pledge_per_request": _f("MTF_PLEDGE_FEE", 17.70),    # Rs 15 + GST, pledge and unpledge
    "mtf_margin_default": _f("MTF_MARGIN_DEFAULT", 0.25),     # your own money in an MTF buy
}

# yfinance fallback for symbols not in the candle cache. Set to 0 to disable.
ENABLE_YFINANCE = os.environ.get("ENABLE_YFINANCE", "1") == "1"
YF_SUFFIX = os.environ.get("YF_SUFFIX", ".NS")
