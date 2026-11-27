"""Trade Review: a Flask app for reviewing closed trades."""
import logging
import os

from flask import Flask, jsonify, render_template, request

import config
import store
from charges import COST_LABELS

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = Flask(__name__)
app.json.sort_keys = False


def _cached_json(payload, etag, max_age):
    if request.if_none_match.contains(etag):
        resp = app.response_class(status=304)
    else:
        resp = jsonify(payload)
    resp.set_etag(etag)
    resp.headers["Cache-Control"] = f"private, max-age={max_age}"
    return resp


@app.errorhandler(store.DataError)
def data_error(e):
    return jsonify(error=str(e)), 422


@app.errorhandler(Exception)
def unexpected(e):
    code = getattr(e, "code", 500)
    if code == 500:
        app.logger.exception("Unhandled error")
    return jsonify(error="Something went wrong on the server." if code == 500 else str(e)), code


@app.get("/")
def index():
    return render_template("index.html", one_r=config.ONE_R, ema=[config.EMA_FAST, config.EMA_SLOW])


@app.get("/api/trades")
def api_trades():
    trades, version = store.load_trades()
    payload = {
        "version": version,
        "one_r": config.ONE_R,
        "cost_labels": COST_LABELS,
        "slippage_bps": config.SLIPPAGE_BPS,
        "trades": trades,
        "overall": store.kpis(trades),
        "months": store.monthly(trades),
    }
    return _cached_json(payload, f"t-{version}", 30)


@app.get("/api/trades/<trade_id>/chart")
def api_chart(trade_id):
    trades, version = store.load_trades()
    trade = next((t for t in trades if t["id"] == trade_id), None)
    if trade is None:
        return jsonify(error=f"Trade {trade_id} not found"), 404
    # The URL carries the data version, so a cached copy can be kept for a day.
    return _cached_json(store.chart(trade), f"c-{version}-{trade_id}", 86_400)


@app.get("/healthz")
def health():
    return {"ok": True}


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=os.environ.get("FLASK_DEBUG") == "1")
