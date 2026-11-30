"""Import live daily mandi prices from data.gov.in (Agmarknet) into public.market_prices.

Dataset: "Current Daily Price of Various Commodities from Various Markets (Mandi)"
Resource ID: 9ef84268-d588-465a-a308-a864a43d0070 (Government Open Data License - India)

Usage:
  python scripts/import_agmarknet.py [--limit 2000] [--state Karnataka]
Needs DATA_GOV_API_KEY and DATABASE_URL_SESSION in .env.
"""
import argparse
import datetime as dt
import os
import pathlib
import sys

import httpx
import psycopg
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070"
API_URL = f"https://api.data.gov.in/resource/{RESOURCE_ID}"


def _norm(s: str) -> str:
    return "".join(ch for ch in (s or "").lower() if ch.isalnum() or ch == " ").strip()


def _parse_date(val: str) -> dt.date | None:
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return dt.datetime.strptime((val or "").strip(), fmt).date()
        except ValueError:
            pass
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=1000)
    ap.add_argument("--state", default="")
    ap.add_argument("--resource-id", default=RESOURCE_ID)
    args = ap.parse_args()

    api_key = os.environ.get("DATA_GOV_API_KEY", "").strip()
    if not api_key:
        sys.exit("DATA_GOV_API_KEY is not set in .env (get a free key from data.gov.in).")

    params = {"api-key": api_key, "format": "json", "limit": args.limit}
    if args.state:
        params["filters[state]"] = args.state

    url = f"https://api.data.gov.in/resource/{args.resource_id}"
    resp = httpx.get(url, params=params, timeout=45)
    resp.raise_for_status()
    records = resp.json().get("records") or []
    if not records:
        print("No Agmarknet records returned.")
        return

    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        crop_map = {}
        for cid, name_en, aliases in conn.execute("select id, name_en, aliases from public.crops").fetchall():
            crop_map[_norm(cid)] = cid
            crop_map[_norm(name_en)] = cid
            for a in aliases or []:
                crop_map.setdefault(_norm(a), cid)

        market_map = {}
        for mid, mname, mstate in conn.execute("select id, name, state from public.markets").fetchall():
            market_map[(_norm(mname), _norm(mstate))] = mid
            market_map[(_norm(mname.replace("APMC", "")), _norm(mstate))] = mid

        inserted = 0
        with conn.cursor() as cur:
            for r in records:
                cname = _norm(r.get("commodity", ""))
                cid = crop_map.get(cname)
                if not cid:
                    continue
                mname = (r.get("market") or "").strip()
                state = (r.get("state") or "").strip()
                district = (r.get("district") or state).strip()
                if not mname or not state:
                    continue
                mid = market_map.get((_norm(mname), _norm(state)))
                if mid is None:
                    cur.execute(
                        """insert into public.markets (name, state, district) values (%s, %s, %s)
                           on conflict (name, state) do update set district = excluded.district
                           returning id""",
                        (mname, state, district),
                    )
                    mid = cur.fetchone()[0]
                    market_map[(_norm(mname), _norm(state))] = mid

                pdate = _parse_date(r.get("arrival_date", "")) or dt.date.today()
                try:
                    modal = float(r["modal_price"])
                    pmin = float(r.get("min_price") or modal)
                    pmax = float(r.get("max_price") or modal)
                except (KeyError, TypeError, ValueError):
                    continue
                if modal <= 0:
                    continue
                cur.execute(
                    """insert into public.market_prices (market_id, crop_id, price_date, min_price, max_price, modal_price, source)
                       values (%s, %s, %s, %s, %s, %s, 'agmarknet')
                       on conflict (market_id, crop_id, price_date) do update
                         set min_price = excluded.min_price, max_price = excluded.max_price,
                             modal_price = excluded.modal_price, source = 'agmarknet'""",
                    (mid, cid, pdate, pmin, pmax, modal),
                )
                inserted += 1
        conn.commit()
    print(f"imported/updated {inserted} Agmarknet rows from {len(records)} records")


if __name__ == "__main__":
    main()
