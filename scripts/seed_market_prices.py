"""Seed ~1 year of daily mandi prices for the market dashboard and ML model.

Data is SYNTHETIC (source='synthetic') but shaped like Agmarknet data: realistic
base prices (Rs/quintal), crop seasonality, regional differences, volatility and
arrivals that move opposite to price. Replace with real data using
scripts/import_agmarknet.py once you have a data.gov.in API key.

Usage:  python scripts/seed_market_prices.py [--days 365]
"""
import argparse
import datetime as dt
import io
import math
import os
import pathlib
import random

import psycopg
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

# crop: (base Rs/quintal, seasonal amplitude, peak day-of-year, daily volatility, base arrivals tonnes)
CROPS = {
    "rice":         (2400, 0.06, 240, 0.008, 120),
    "wheat":        (2600, 0.07, 30, 0.007, 150),
    "maize":        (2150, 0.08, 200, 0.010, 140),
    "ragi":         (4100, 0.07, 250, 0.008, 40),
    "tomato":       (1800, 0.45, 195, 0.050, 90),
    "onion":        (2300, 0.38, 300, 0.040, 220),
    "potato":       (1500, 0.22, 290, 0.025, 160),
    "green_chilli": (3400, 0.30, 180, 0.040, 30),
    "dry_chilli":   (15500, 0.12, 330, 0.015, 60),
    "turmeric":     (13000, 0.10, 150, 0.012, 35),
    "cotton":       (7100, 0.08, 220, 0.010, 110),
    "sugarcane":    (340, 0.02, 60, 0.002, 400),
    "groundnut":    (6100, 0.09, 200, 0.012, 50),
    "soybean":      (4600, 0.10, 250, 0.012, 130),
    "arecanut":     (48000, 0.08, 120, 0.010, 15),
    "tur":          (8100, 0.10, 260, 0.012, 45),
    "banana":       (1900, 0.25, 120, 0.030, 70),
}

MARKET_CROPS = {
    "Shivamogga APMC":        ["rice", "maize", "arecanut", "ragi", "tomato", "onion", "green_chilli", "banana"],
    "Davangere APMC":         ["maize", "rice", "arecanut", "cotton", "onion", "ragi", "groundnut"],
    "Hubballi APMC":          ["onion", "cotton", "groundnut", "maize", "wheat", "tur", "dry_chilli", "green_chilli"],
    "Bengaluru Yeshwanthpur": ["tomato", "onion", "potato", "green_chilli", "banana", "ragi", "rice"],
    "Mysuru APMC":            ["rice", "ragi", "tomato", "banana", "sugarcane"],
    "Kolar APMC":             ["tomato", "potato", "green_chilli", "ragi"],
    "Belagavi APMC":          ["sugarcane", "wheat", "maize", "onion", "potato", "soybean", "rice"],
    "Chitradurga APMC":       ["groundnut", "maize", "onion", "ragi", "cotton"],
    "Hassan APMC":            ["potato", "maize", "ragi", "rice", "tomato"],
    "Raichur APMC":           ["cotton", "rice", "tur", "groundnut", "dry_chilli"],
    "Sirsi APMC":             ["arecanut", "rice", "banana"],
    "Lasalgaon APMC":         ["onion", "wheat", "soybean", "tomato"],
    "Pune Gultekdi":          ["onion", "potato", "tomato", "green_chilli", "wheat"],
    "Azadpur Mandi":          ["onion", "potato", "tomato", "banana", "wheat"],
    "Koyambedu Market":       ["tomato", "onion", "potato", "banana", "rice"],
    "Guntur Mirchi Yard":     ["dry_chilli", "turmeric", "cotton", "rice", "tur"],
    "Indore Mandi":           ["soybean", "wheat", "onion", "potato", "maize"],
    "Bowenpally Market":      ["tomato", "onion", "potato", "green_chilli", "rice", "turmeric"],
}
METRO = {"Bengaluru Yeshwanthpur", "Azadpur Mandi", "Koyambedu Market", "Pune Gultekdi", "Bowenpally Market"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=365)
    args = ap.parse_args()
    rng = random.Random(42)
    end = dt.date.today() - dt.timedelta(days=1)
    start = end - dt.timedelta(days=args.days - 1)

    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        markets = dict(conn.execute("select name, id from markets").fetchall())
        conn.execute("delete from market_prices where source = 'synthetic'")
        buf = io.StringIO()
        rows = 0
        for mname, crops in MARKET_CROPS.items():
            mid = markets[mname]
            for crop in crops:
                base, amp, peak, vol, arr = CROPS[crop]
                regional = 1 + rng.uniform(-0.06, 0.06) + (0.05 if mname in METRO else 0)
                walk = 0.0
                day = start
                while day <= end:
                    if day.weekday() != 6:  # mandis mostly closed on Sunday
                        doy = day.timetuple().tm_yday
                        seasonal = amp * math.cos(2 * math.pi * (doy - peak) / 365)
                        walk = 0.92 * walk + rng.gauss(0, vol)  # mean-reverting shocks
                        trend = 0.04 * (day - start).days / 365  # mild inflation
                        modal = base * regional * (1 + seasonal + walk + trend)
                        modal = max(modal, base * 0.25)
                        spread = modal * rng.uniform(0.05, 0.15)
                        arrivals = max(1.0, arr * (1 - 0.8 * (seasonal + walk)) * rng.uniform(0.7, 1.3))
                        buf.write(f"{mid}\t{crop}\t{day.isoformat()}\t{modal - spread:.2f}\t"
                                  f"{modal + spread:.2f}\t{modal:.2f}\t{arrivals:.2f}\tsynthetic\n")
                        rows += 1
                    day += dt.timedelta(days=1)
        buf.seek(0)
        with conn.cursor().copy("""copy market_prices (market_id, crop_id, price_date, min_price, max_price,
                                   modal_price, arrivals_tonnes, source) from stdin""") as cp:
            cp.write(buf.read())
        conn.commit()
        print(f"inserted {rows} synthetic price rows ({start} .. {end})")


if __name__ == "__main__":
    main()
