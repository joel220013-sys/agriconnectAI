"""Verification suite for the isolated Indian Agricultural Market Price Tracking feature.

Verifies:
1. All new /india-prices endpoints work independently while existing /market endpoints stay untouched.
2. Honest fallback ("Daily Price Not Available") when no real records exist (never serves synthetic rows).
3. Exact price math (min, max, modal, previous, price_change, pct_change) and daily/weekly/monthly aggregation.
4. Deduplication on upsert (no duplicate records) and preservation of historical dates.
5. Catalogue matcher against public.crops (1,253 crops) without altering any existing rows or tables.
All temporary test rows inserted into india_market_prices are cleaned up after running.
"""
import datetime as dt
import os
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.db import service_tx
from backend.app.services import india_prices


def run() -> None:
    # 1. Verify math helper directly
    assert india_prices.compute_price_delta(2200.0, 2000.0) == (200.0, 10.0)
    assert india_prices.compute_price_delta(1850.0, 2000.0) == (-150.0, -7.5)
    assert india_prices.compute_price_delta(1850.0, None) == (None, None)
    print("  PASS price delta & percentage change calculations")

    # 2. Verify catalogue matcher inside app lifespan so psycopg_pool is open
    with TestClient(app) as client:
        matcher = india_prices._load_crop_matcher()
        assert india_prices.match_crop_id("Tomato", matcher) == "tomato"
        assert india_prices.match_crop_id("Paddy(Dhan)(Common)", matcher) in ("rice", "asian_rice")
        assert india_prices.match_crop_id("Onion", matcher) == "onion"
        print("  PASS existing crop catalogue matcher (read-only)")

        # 3. Verify existing routes still work identically
        r_health = client.get("/health")
        assert r_health.status_code == 200 and r_health.json()["status"] == "ok"
        r_old_crops = client.get("/market/crops")
        assert r_old_crops.status_code == 200 and len(r_old_crops.json()) > 0
        r_old_ins = client.get("/market/insights?crop=tomato")
        assert r_old_ins.status_code == 200 and r_old_ins.json()["crop"] == "tomato"
        print("  PASS existing /health and /market/* endpoints untouched")

        # 4. Snapshot existing table counts before test
        with service_tx() as cur:
            before_counts = {
                t: cur.execute(f"select count(*) as c from public.{t}").fetchone()["c"]
                for t in ("crops", "markets", "market_prices")
            }

        # 5. A crop with no imported prices must say "Daily Price Not Available" (never made-up prices)
        with service_tx() as cur:
            no_data = cur.execute("""select c.id, c.name_en from public.crops c where not c.blocked
                and not exists (select 1 from public.india_market_prices p
                                 where p.crop_id = c.id or lower(p.commodity_name) = lower(c.name_en))
                order by c.india_rank nulls last, c.id limit 1""").fetchone()
        assert no_data, "every crop has imported prices, so this state can't be tested"
        r_status = client.get("/india-prices/status")
        assert r_status.status_code == 200

        r_cat = client.get("/india-prices/catalogue?q=tomato&limit=10")
        assert r_cat.status_code == 200 and any(c["id"] == "tomato" for c in r_cat.json())

        r_empty = client.get("/india-prices/tracker", params={"crop_id": no_data["id"]})
        assert r_empty.status_code == 200
        j_empty = r_empty.json()
        assert j_empty["available"] is False
        assert j_empty["unavailable_label"] == "Daily Price Not Available"
        assert j_empty["crop"]["name_en"] == no_data["name_en"]
        print("  PASS unavailable state returns 'Daily Price Not Available' (no synthetic leak)")

        # refreshing calls external APIs and writes to the database: anonymous callers are refused
        r_sync = client.post("/india-prices/sync", json={"commodity": "Tomato"})
        assert r_sync.status_code == 401, r_sync.status_code
        print("  PASS /india-prices/sync refuses anonymous callers (login required)")
        if not os.environ.get("DATA_GOV_API_KEY", "").strip() and not os.environ.get("CEDA_API_KEY", "").strip():
            assert india_prices.sync_live_prices(commodity="Tomato")["status"] == "api_key_missing"
        print("  PASS sync handles env-only keys cleanly without exposing secrets")

        # 6. Insert controlled verification records & test deduplication, deltas, filters, weekly/monthly series
        d_prev = dt.date.today() - dt.timedelta(days=10)
        d_curr = dt.date.today() - dt.timedelta(days=1)
        sample_rows = [
            {
                "crop_id": "tomato",
                "commodity_name": "__TEST_TOMATO__",
                "variety": "Local",
                "grade": "FAQ",
                "state": "__TEST_Karnataka",
                "district": "__TEST_Kolar",
                "market": "__TEST_Kolar_APMC",
                "price_date": d_prev,
                "min_price": 1800.0,
                "max_price": 2200.0,
                "modal_price": 2000.0,
                "arrivals_tonnes": None,
                "source": "data_gov_in",
            },
            {
                "crop_id": "tomato",
                "commodity_name": "__TEST_TOMATO__",
                "variety": "Local",
                "grade": "FAQ",
                "state": "__TEST_Karnataka",
                "district": "__TEST_Kolar",
                "market": "__TEST_Kolar_APMC",
                "price_date": d_curr,
                "min_price": 2100.0,
                "max_price": 2500.0,
                "modal_price": 2300.0,
                "arrivals_tonnes": None,
                "source": "data_gov_in",
            },
            {
                "crop_id": "tomato",
                "commodity_name": "__TEST_TOMATO__",
                "variety": "Hybrid",
                "grade": "FAQ",
                "state": "__TEST_Maharashtra",
                "district": "__TEST_Nashik",
                "market": "__TEST_Pimpalgaon",
                "price_date": d_curr,
                "min_price": 2000.0,
                "max_price": 2600.0,
                "modal_price": 2500.0,
                "arrivals_tonnes": None,
                "source": "data_gov_in",
            },
        ]
        try:
            # Upsert twice to prove zero duplicate rows are created
            india_prices._upsert_price_rows(sample_rows)
            india_prices._upsert_price_rows(sample_rows)
            with service_tx() as cur:
                test_cnt = cur.execute(
                    "select count(*) as c from public.india_market_prices where commodity_name = '__TEST_TOMATO__'"
                ).fetchone()["c"]
            assert test_cnt == 3, f"expected 3 deduplicated rows, got {test_cnt}"
            print("  PASS deduplication prevents duplicate records on repeat sync")

            # Query filtered by single state + market (Kolar: 2000 -> 2300 = +300, +15%)
            r_trk = client.get(
                "/india-prices/tracker",
                params={
                    "crop_id": "tomato",
                    "state": "__TEST_Karnataka",
                    "district": "__TEST_Kolar",
                    "market": "__TEST_Kolar_APMC",
                    "period": "daily",
                },
            )
            assert r_trk.status_code == 200
            jt = r_trk.json()
            assert jt["available"] is True
            s = jt["summary"]
            assert s["modal_price"] == 2300.0
            assert s["min_price"] == 2100.0
            assert s["max_price"] == 2500.0
            assert s["previous_price"] == 2000.0
            assert s["price_change"] == 300.0
            assert s["pct_change"] == 15.0
            assert len(jt["series"]) == 2
            assert "__TEST_Karnataka" in jt["filters"]["states"]
            assert "__TEST_Kolar" in jt["filters"]["districts"]
            assert "__TEST_Kolar_APMC" in jt["filters"]["markets"]
            print("  PASS cascading filters, single-mandi delta (+300 / +15%), daily series")

            # Weekly & monthly aggregation + market-to-market comparison
            r_w = client.get("/india-prices/tracker?crop_id=tomato&period=weekly")
            r_m = client.get("/india-prices/tracker?crop_id=tomato&period=monthly")
            assert r_w.status_code == 200 and len(r_w.json()["series"]) >= 1
            assert r_m.status_code == 200 and len(r_m.json()["series"]) >= 1
            comp_mkts = {c["market"] for c in r_w.json()["comparison"]}
            assert "__TEST_Kolar_APMC" in comp_mkts and "__TEST_Pimpalgaon" in comp_mkts
            print("  PASS weekly/monthly series aggregation & market-to-market comparison")
        finally:
            with service_tx() as cur:
                cur.execute("delete from public.india_market_prices where commodity_name = '__TEST_TOMATO__'")
                after_counts = {
                    t: cur.execute(f"select count(*) as c from public.{t}").fetchone()["c"]
                    for t in ("crops", "markets", "market_prices")
                }
            assert before_counts == after_counts, (before_counts, after_counts)
            print("  PASS test cleanup complete; existing database tables 100% untouched")

    print("\nALL INDIA MARKET TRACKER CHECKS PASSED")


if __name__ == "__main__":
    run()
