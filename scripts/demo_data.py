"""Sample listings and bids for the hackathon demo. Every one is labelled [DEMO] and belongs to the test logins.

  python scripts/demo_data.py add       add them (does nothing if they already exist)
  python scripts/demo_data.py status    show what is there
  python scripts/demo_data.py remove    delete them and undo the test buyer's district

Needs migration 20261205000001 (stops app users bidding on them). Creates no sales, payments, points,
notifications or bid history. Only listings that are BOTH labelled [DEMO] and owned by the test farmer are removed.
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.stdout.reconfigure(encoding="utf-8")
from backend.app.db import pool, service_tx  # noqa: E402

FARMER, BUYER_1, BUYER_2 = "919999999991", "919999999992", "919999999993"
STATE_FILE = ROOT / "scripts" / "demo_data_undo.log"          # *.log is git-ignored
DAYS = 14
NOTE = "[DEMO] Sample listing for the hackathon demo. Not real produce. Bidding is turned off."
BUYER_PLACE = ("Shivamogga", "Karnataka")

# crop, grade, quantity (quintal), expected price, minimum price, district, lat, lng, [bid by buyer 1, bid by buyer 2]
# Every bid price is different, so "Should I accept the 2,100 bid?" always means one bid.
LISTINGS = [
    ("tomato", "A", 20, 2100, 1800, "Shivamogga", 13.93, 75.57, [1900, 1850]),
    ("tomato", "A", 25, 2100, 1800, "Davanagere", 14.46, 75.92, [1870, 1950]),
    ("tomato", "A", 15, 2150, 1800, "Chikkamagaluru", 13.32, 75.77, [2000, 1880]),
    ("tomato", "A", 20, 2200, 1800, "Shivamogga", 13.93, 75.57, [2100, 1890]),
    ("rice", "A", 30, 3200, 2900, "Shivamogga", 13.93, 75.57, []),
    ("rice", "B", 40, 2900, 2600, "Davanagere", 14.46, 75.92, []),
    ("rice", "A", 25, 3150, 2850, "Chikkamagaluru", 13.32, 75.77, []),
]


def people(cur) -> dict[str, str]:
    cur.execute("select phone, id::text as id from auth.users where phone = any(%s)", ([FARMER, BUYER_1, BUYER_2],))
    found = {r["phone"]: r["id"] for r in cur.fetchall()}
    missing = [p for p in (FARMER, BUYER_1, BUYER_2) if p not in found]
    if missing:
        sys.exit(f"Test login not found: {', '.join(missing)}. Nothing was changed.")
    return found


def existing(cur, farmer: str) -> list[dict]:
    cur.execute("""select l.id::text as id, l.crop_id, l.quality_grade::text as grade, l.district, l.highest_bid, l.bid_count
                     from listings l where l.farmer_id = %s and l.description like '[DEMO]%%' order by l.crop_id, l.created_at, l.id""",
                (farmer,))
    return cur.fetchall()


def show(rows: list[dict]) -> None:
    for r in rows:
        print(f"  {r['crop_id']:7} grade {r['grade']}  {r['district'] or '-':15} bids={r['bid_count']}  highest={r['highest_bid'] or '-'}")


def add() -> None:
    with service_tx() as cur:                                  # all or nothing
        cur.execute("select count(*) as n from pg_trigger where tgname in ('bids_demo_guard', 'listings_demo_label')")
        if cur.fetchone()["n"] != 2:
            sys.exit("The demo protection migration isn't applied yet. Nothing was changed.")
        who = people(cur)
        rows = existing(cur, who[FARMER])
        if rows:
            print(f"Already there: {len(rows)} demo listings. Nothing was changed.")
            return show(rows)
        for crop, grade, qty, expected, minimum, district, lat, lng, bids in LISTINGS:
            cur.execute("""insert into listings (farmer_id, crop_id, quantity, unit, quality_grade, harvest_date, expected_price,
                                  min_price, description, state, district, lat, lng, bid_end_at)
                           values (%s, %s, %s, 'quintal', %s, current_date, %s, %s, %s, 'Karnataka', %s, %s, %s,
                                   now() + make_interval(days => %s)) returning id""",
                        (who[FARMER], crop, qty, grade, expected, minimum, NOTE, district, lat, lng, DAYS))
            listing = cur.fetchone()["id"]
            for buyer, price in zip((BUYER_1, BUYER_2), bids):
                cur.execute("""insert into bids (listing_id, buyer_id, price_per_unit, quantity, note)
                               values (%s, %s, %s, %s, 'Demo bid')""", (listing, who[buyer], price, qty))
            cur.execute("select private.refresh_listing_stats(%s)", (listing,))
        # "near me" needs the buyer's district; never overwrite one that is already set
        cur.execute("select district, state from profiles where id = %s for update", (who[BUYER_1],))
        before = cur.fetchone()
        if not before["district"]:
            STATE_FILE.write_text(json.dumps({"district": before["district"], "state": before["state"]}), encoding="utf-8")
            cur.execute("update profiles set district = %s, state = %s where id = %s", (*BUYER_PLACE, who[BUYER_1]))
            print(f"Test buyer ...{BUYER_1[-4:]}: district set to {BUYER_PLACE[0]} (it was empty)")
        rows = existing(cur, who[FARMER])
    print(f"Added {len(rows)} demo listings (they close after {DAYS} days):")
    show(rows)


def remove() -> None:
    with service_tx() as cur:
        who = people(cur)
        rows = existing(cur, who[FARMER])
        cur.execute("select count(*) as n from transactions where listing_id = any(%s::uuid[])", ([r["id"] for r in rows],))
        if cur.fetchone()["n"]:
            sys.exit("A demo listing has a deal, which should be impossible. Nothing was deleted; please check it first.")
        cur.execute("delete from listings where id = any(%s::uuid[])", ([r["id"] for r in rows],))
        print(f"Removed {cur.rowcount} demo listings and their bids")
        if STATE_FILE.exists():
            old = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            cur.execute("update profiles set district = %s, state = %s where id = %s and district = %s",
                        (old["district"], old["state"], who[BUYER_1], BUYER_PLACE[0]))
            print("Test buyer's district put back" if cur.rowcount else "Test buyer's district was changed since, so it was left alone")
        else:
            print("No saved district to put back (it is only saved on the computer that ran 'add')")
    STATE_FILE.unlink(missing_ok=True)


def status() -> None:
    with service_tx() as cur:
        rows = existing(cur, people(cur)[FARMER])
    print(f"{len(rows)} demo listings")
    show(rows)


if __name__ == "__main__":
    action = {"add": add, "remove": remove, "status": status}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    if not action:
        sys.exit(__doc__)
    pool.open()
    try:
        action()
    finally:
        pool.close()
