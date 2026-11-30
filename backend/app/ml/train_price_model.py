"""Module 8 — ML price prediction (XGBoost).

One global gradient-boosted model for all (mandi, crop) series. Features are
scale-free (ratios to the latest price) so tomato at Rs 1,800 and arecanut at
Rs 48,000 share one model. Direct multi-horizon: one model per horizon h=1..14 trading days, each
predicting the log return from today to day h. Evaluated on the last 30
trading days against a naive "price stays the same" baseline.

Writes: backend/app/ml/models/price_xgb.json  and rows in public.price_forecasts
Usage:  python -m backend.app.ml.train_price_model      (from project root)
"""
import datetime as dt
import json
import os
import pathlib

import numpy as np
import pandas as pd
import psycopg
import xgboost as xgb
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parents[3]
load_dotenv(ROOT / ".env")
MODEL_DIR = pathlib.Path(__file__).resolve().parent / "models"
HORIZON = 14
HOLDOUT = 30
MODEL_NAME = "xgboost-v1"
FEATURES = ["r1", "r7", "r14", "r28", "ma7", "ma28", "vol7", "vol28", "arr_ratio", "doy_sin", "doy_cos", "dow", "crop_code"]


def load() -> pd.DataFrame:
    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        df = pd.read_sql("select market_id, crop_id, price_date, modal_price::float as p, "
                         "coalesce(arrivals_tonnes, 0)::float as arr from market_prices "
                         "order by market_id, crop_id, price_date", conn)
    df["price_date"] = pd.to_datetime(df["price_date"])
    return df


def features(g: pd.DataFrame) -> pd.DataFrame:
    """Scale-free features for one (market, crop) series sorted by date."""
    p, lp = g["p"], np.log(g["p"])
    out = pd.DataFrame(index=g.index)
    out["r1"] = lp - lp.shift(1)
    out["r7"] = lp - lp.shift(7)
    out["r14"] = lp - lp.shift(14)
    out["r28"] = lp - lp.shift(28)
    out["ma7"] = np.log(p.rolling(7).mean()) - lp
    out["ma28"] = np.log(p.rolling(28).mean()) - lp
    out["vol7"] = out["r1"].rolling(7).std()
    out["vol28"] = out["r1"].rolling(28).std()
    out["arr_ratio"] = np.log1p(g["arr"]) - np.log1p(g["arr"].rolling(28).mean())
    doy = g["price_date"].dt.day_of_year
    out["doy_sin"] = np.sin(2 * np.pi * doy / 365)
    out["doy_cos"] = np.cos(2 * np.pi * doy / 365)
    out["dow"] = g["price_date"].dt.day_of_week
    return out


def build(df: pd.DataFrame, crop_codes: dict) -> pd.DataFrame:
    parts = []
    for (_, crop), g in df.groupby(["market_id", "crop_id"], sort=False):
        g = g.sort_values("price_date")
        f = features(g)
        f["crop_code"] = crop_codes[crop]
        for h in range(1, HORIZON + 1):
            f[f"y{h}"] = np.log(g["p"].shift(-h)) - np.log(g["p"])   # log return to day t+h
        f["t"] = np.arange(len(g))
        f["n"] = len(g)
        parts.append(pd.concat([g, f], axis=1))
    return pd.concat(parts).dropna(subset=FEATURES)


def next_trading_day(d: pd.Timestamp) -> pd.Timestamp:
    d = d + pd.Timedelta(days=1)
    return d + pd.Timedelta(days=1) if d.day_of_week == 6 else d   # mandis closed Sunday


def main() -> None:
    df = load()
    crop_codes = {c: i for i, c in enumerate(sorted(df["crop_id"].unique()))}
    data = build(df, crop_codes)
    params = dict(n_estimators=250, max_depth=5, learning_rate=0.05, subsample=0.8,
                  colsample_bytree=0.8, min_child_weight=20, reg_lambda=1.0)

    # --- evaluation: forecast origins in the last HOLDOUT trading days ---
    cutoff = data["n"] - HOLDOUT - HORIZON
    metrics = {"model": MODEL_NAME, "trained_at": dt.datetime.now().isoformat(timespec="seconds"), "horizons": {}}
    resid_sd = {}
    for h in range(1, HORIZON + 1):
        y = f"y{h}"
        tr = data[(data["t"] < cutoff - h) & data[y].notna()]       # no target leakage into test window
        te = data[(data["t"] >= cutoff) & data[y].notna()]
        m = xgb.XGBRegressor(**params).fit(tr[FEATURES], tr[y], verbose=False)
        pr = m.predict(te[FEATURES])
        actual = te["p"] * np.exp(te[y])
        mape_m = float(np.mean(np.abs(te["p"] * np.exp(pr) - actual) / actual) * 100)
        mape_n = float(np.mean(np.abs(te["p"] - actual) / actual) * 100)
        resid_sd[h] = float(np.std(te[y] - pr))
        if h in (1, 7, 14):
            metrics["horizons"][f"day_{h}"] = {"mape_model_pct": round(mape_m, 2), "mape_naive_pct": round(mape_n, 2),
                                               "improvement_pct": round(100 * (mape_n - mape_m) / mape_n, 1)}
    metrics["test_origins"] = int((data["t"] >= cutoff).sum())
    print(json.dumps(metrics, indent=2))
    MODEL_DIR.mkdir(exist_ok=True)
    (MODEL_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2))

    # --- retrain each horizon on all data and forecast from the latest day of every series ---
    latest = data.sort_values("t").groupby(["market_id", "crop_id"]).tail(1)
    preds = {}
    for h in range(1, HORIZON + 1):
        y = f"y{h}"
        full = data[data[y].notna()]
        m = xgb.XGBRegressor(**params).fit(full[FEATURES], full[y], verbose=False)
        if h in (7, 14):
            m.save_model(MODEL_DIR / f"price_xgb_h{h}.json")
        preds[h] = m.predict(latest[FEATURES])

    rows = []
    for i, r in enumerate(latest.itertuples()):
        d = r.price_date
        for h in range(1, HORIZON + 1):
            d = next_trading_day(d)
            p = float(r.p * np.exp(preds[h][i]))
            band = 1.96 * resid_sd[h]
            rows.append((int(r.market_id), r.crop_id, d.date(), round(p, 2),
                         round(p * np.exp(-band), 2), round(p * np.exp(band), 2)))

    fc = pd.DataFrame(rows, columns=["market_id", "crop_id", "d", "p", "lo", "hi"])
    agg = fc.groupby(["crop_id", "d"], as_index=False)[["p", "lo", "hi"]].mean()   # all-India view

    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        conn.execute("delete from price_forecasts where model = %s", (MODEL_NAME,))
        with conn.cursor() as cur:
            cur.executemany("""insert into price_forecasts (market_id, crop_id, forecast_date, predicted_price,
                               lower_bound, upper_bound, model) values (%s,%s,%s,%s,%s,%s,%s)""",
                            [(*r, MODEL_NAME) for r in rows])
            cur.executemany("""insert into price_forecasts (market_id, crop_id, forecast_date, predicted_price,
                               lower_bound, upper_bound, model) values (null,%s,%s,%s,%s,%s,%s)""",
                            [(r.crop_id, r.d, round(r.p, 2), round(r.lo, 2), round(r.hi, 2), MODEL_NAME)
                             for r in agg.itertuples()])
        conn.commit()
    print(f"wrote {len(rows)} mandi forecasts + {len(agg)} all-India forecasts")


if __name__ == "__main__":
    main()
