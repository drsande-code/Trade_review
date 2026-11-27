# Trade Review

A Flask web app for reviewing closed trades. It is separate from the live dashboard artifact.

- **KPI row:** total trades, win rate, net and gross P&L, profit factor, and the selected trade's P&L. Pick Cumulative or a single month at the top.
- **Month-wise table:** one row per exit month with a running cumulative net and R. Tap a row to filter by that month.
- **Trade list:** scrolls, and you move through it with ↑ ↓ (also j/k, PgUp/PgDn, Home/End).
- **Chart:** daily candles with EMA 9 and EMA 21, B/S markers for entries and exits, and dashed lines at the average buy and sell price.
- **Cost card:** gross P&L, slippage, each charge line, and net P&L.
- **Look:** dark theme with a light toggle (remembered), and loading, empty and error states.
- **Caching:**
  - On the server, trades are rebuilt only when `trades.csv` or a candle file changes, chart payloads are held in memory, and responses carry ETags.
  - In the browser, trades and charts are saved in localStorage keyed by data version, the two trades either side of the current one are fetched in advance, and saved data is shown while the app refreshes.

## Run locally

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python app.py            # http://localhost:5000
```

## Deploy on Render (free)

1. Push this folder to a GitHub repository.
2. On render.com, choose **New → Blueprint** and pick the repository. Render reads `render.yaml`.
3. Open the `*.onrender.com` URL on your phone.

The `Procfile` also works on Railway and Heroku-style hosts. On PythonAnywhere, point the WSGI file at `app:app`.

## Adding trades

Add one line per fill to `data/trades.csv`. Fills with the same `trade_id` are grouped into one trade.

| column | notes |
|---|---|
| trade_id | Shared by all fills of one trade, e.g. `FEDERALBNK-2026-11-25` |
| symbol | NSE symbol, e.g. `COFORGE` |
| product | `CNC` (delivery) or `MTF` |
| qty, entry_price, exit_price | Fill quantity and prices |
| entry_date, exit_date | `YYYY-MM-DD`. If entry_date is blank, the app estimates it and marks it ≈ |
| exit_time, note | Optional |
| mtf_margin_pct | Optional: your own share of an MTF buy (0.25 = 25%) |
| entry_signal, exit_signal | Optional columns. With both filled in, slippage is measured exactly instead of estimated |

Candles for these trades are cached in `data/candles/` from TradingView. For a symbol that isn't cached, the app fetches it from Yahoo Finance (`SYMBOL.NS`) and saves it. Yahoo sometimes blocks cloud servers, so if a new symbol's chart says "unavailable", ask Claude to add its candle file.

## Cost model (all set in `config.py`, all can be overridden with environment variables)

- **Brokerage:** ₹0 for delivery. MTF is 0.3% or ₹20 per order, whichever is lower.
- **STT:** 0.1% on the buy and the sell.
- **NSE transaction charge:** 0.00307%.
- **SEBI fee:** ₹10 per crore.
- **Stamp duty:** 0.015% on the buy side.
- **GST:** 18% on brokerage, transaction charge and SEBI fee.
- **DP charge:** ₹15.34 per scrip per sell day.
- **MTF:** interest of 0.04% a day on the amount the broker funds, plus a ₹15 + GST fee to pledge and another to unpledge.
- **Slippage:** an estimate of 5 bps per side (`SLIPPAGE_BPS`). The prices in the file are real fills, so set it to 0 if you don't want this extra haircut.
