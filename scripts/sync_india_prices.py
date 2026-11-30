"""Fetch today's REAL mandi prices from data.gov.in (Agmarknet) into the shared database.

Why a script: data.gov.in refuses connections from foreign cloud servers (the Render backend is
in Singapore), so prices must be fetched from a computer in India. The website then shows them
on "Live India Prices" because it reads the same Supabase database.

    python scripts/sync_india_prices.py            # all commodities reported today
    python scripts/sync_india_prices.py Tomato     # one commodity (Agmarknet spelling)

Needs DATA_GOV_API_KEY in .env (free, from data.gov.in -> the dataset page -> Generate API Key).
Safe to re-run any time: rows are de-duplicated. Run it daily to build up price history.
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from backend.app.db import pool  # noqa: E402
from backend.app.services import india_prices as ip  # noqa: E402

PAGE = 1000          # records per request
MAX_PAGES = 30       # up to 30,000 records per run
TRIES = 4


def fetch_page(key: str, commodity: str, offset: int) -> list[dict]:
    for attempt in range(1, TRIES + 1):
        try:
            return ip._fetch_data_gov_in(key, commodity=commodity, limit=PAGE, offset=offset, timeout=120)
        except Exception as exc:  # slow / flaky service: back off and retry
            print(f"   page at offset {offset}: try {attempt}/{TRIES} failed - {ip._explain_data_gov_error(exc)}")
            if attempt < TRIES:
                time.sleep(10 * attempt)
    raise SystemExit("data.gov.in is not responding right now. Nothing was changed; try again later.")


def main() -> None:
    key, _ = ip._api_keys()
    if not key:
        raise SystemExit("DATA_GOV_API_KEY is missing in .env")
    commodity = " ".join(sys.argv[1:]).strip()
    pool.open()
    try:
        total_fetched = total_saved = 0
        for page in range(MAX_PAGES):
            rows = fetch_page(key, commodity, page * PAGE)
            saved = ip._upsert_price_rows(rows)
            total_fetched += len(rows)
            total_saved += saved
            print(f"page {page + 1}: fetched {len(rows)} records, saved {saved}")
            if len(rows) < PAGE:
                break
        status = ip.api_sources_status()
        print(f"\nDone: fetched {total_fetched}, saved {total_saved} new/updated records.")
        print(f"Database now holds {status['total_records']} real prices for {status['tracked_crops']} crops, "
              f"{status['tracked_markets']} mandis, {status['tracked_states']} states "
              f"({status['earliest_date']} to {status['latest_date']}).")
    finally:
        pool.close()


if __name__ == "__main__":
    main()
