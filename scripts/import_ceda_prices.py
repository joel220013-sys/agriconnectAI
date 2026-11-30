"""Import REAL Agmarknet price history from CEDA (Centre for Economic Data & Analysis, Ashoka University).

CEDA republishes official Agmarknet mandi prices through a free API (non-commercial use, credit
"Source: CEDA, Ashoka University - Agmarknet"). It answers quickly and is a reliable second source
when data.gov.in is down. Its data is published with a delay, so the newest dates may be weeks or
months old; the app always shows the actual date of each price.

Saves into public.india_market_prices (source = 'ceda'), shown on the "Live India Prices" page:
  * national average for every CEDA commodity that matches the app's crop catalogue
  * state averages for the most commonly traded Indian crops

    python -u scripts/import_ceda_prices.py [days=730] [state_crops=15]

Needs CEDA_API_KEY in .env (free: https://api.ceda.ashoka.edu.in/ -> email -> OTP -> key).
Safe to re-run: rows are de-duplicated.
"""
import datetime as dt
import os
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")
from backend.app.db import pool, public_tx  # noqa: E402
from backend.app.services import india_prices as ip  # noqa: E402

BASE = "https://api.ceda.ashoka.edu.in/v1/agmarknet"
DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 730
STATE_CROPS = int(sys.argv[2]) if len(sys.argv) > 2 else 15


def call(method: str, path: str, headers: dict, body: dict | None = None) -> list:
    for attempt in range(4):
        try:
            r = httpx.request(method, BASE + path, headers=headers, json=body, timeout=90)
            if r.status_code == 401:
                raise SystemExit("CEDA rejected the API key (expired or wrong). Get a new one at https://api.ceda.ashoka.edu.in/")
            r.raise_for_status()
            return (r.json().get("output") or {}).get("data") or []
        except (httpx.TimeoutException, httpx.TransportError, httpx.HTTPStatusError) as exc:
            if attempt == 3:
                print(f"   giving up on {path} {body or ''}: {exc}")
                return []
            time.sleep(3 * (attempt + 1))
    return []


def rows_from(data: list, name: str, crop_id: str, state: str, district: str, market: str) -> list[dict]:
    out = []
    for r in data:
        try:
            day = dt.date.fromisoformat(str(r["date"])[:10])
            modal = float(r["modal_price"])
        except (KeyError, TypeError, ValueError):
            continue
        if modal <= 0:
            continue
        lo = float(r.get("min_price") or modal)
        hi = float(r.get("max_price") or modal)
        out.append({"crop_id": crop_id, "commodity_name": name, "variety": "", "grade": "", "state": state,
                    "district": district, "market": market, "price_date": day,
                    "min_price": round(min(lo, modal), 2), "max_price": round(max(hi, modal), 2),
                    "modal_price": round(modal, 2), "arrivals_tonnes": None, "source": "ceda"})
    return out


def main() -> None:
    key = os.environ.get("CEDA_API_KEY", "").strip()
    if not key:
        raise SystemExit("CEDA_API_KEY is missing in .env")
    hdr = {"Authorization": f"Bearer {key}"}
    pool.open()
    try:
        commodities = call("GET", "/commodities", hdr)
        geos = call("GET", "/geographies", hdr)
        states = sorted({(g["census_state_id"], g["census_state_name"]) for g in geos})
        matcher = ip._load_crop_matcher()
        with public_tx() as cur:
            cur.execute("select id, india_rank from crops")
            rank = {r["id"]: r["india_rank"] or 9999 for r in cur.fetchall()}
        mapped = []
        for c in commodities:
            cid = ip.match_crop_id(c["commodity_name"], matcher)
            if cid:
                mapped.append((rank.get(cid, 9999), c["commodity_id"], c["commodity_name"], cid))
        mapped.sort()
        print(f"CEDA: {len(commodities)} commodities, {len(mapped)} match the app's crop catalogue, {len(states)} states")

        today = dt.date.today()
        window = {"from_date": str(today - dt.timedelta(days=DAYS)), "to_date": str(today)}
        saved = 0
        for i, (_, ceda_id, name, crop_id) in enumerate(mapped, 1):
            data = call("POST", "/prices", hdr, {"commodity_id": ceda_id, "state_id": 0, **window})
            n = ip._upsert_price_rows(rows_from(data, name, crop_id, "All India", "All India", "National average"))
            saved += n
            print(f"[{i}/{len(mapped)}] {name} -> {crop_id}: {n} national rows")

        for _, ceda_id, name, crop_id in mapped[:STATE_CROPS]:
            got = 0
            for sid, sname in states:
                data = call("POST", "/prices", hdr, {"commodity_id": ceda_id, "state_id": sid, **window})
                got += ip._upsert_price_rows(rows_from(data, name, crop_id, sname, "All districts", "State average"))
            saved += got
            print(f"state averages for {name}: {got} rows")

        s = ip.api_sources_status()
        print(f"\nDone: saved {saved} rows. Database holds {s['total_records']} real prices for {s['tracked_crops']} crops "
              f"across {s['tracked_states']} states ({s['earliest_date']} to {s['latest_date']}).")
    finally:
        pool.close()


if __name__ == "__main__":
    main()
