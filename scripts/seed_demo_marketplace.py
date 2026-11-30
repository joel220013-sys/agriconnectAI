"""Fill the marketplace with demo farmers, listings and live bids so the
Browse page, order books and charts have data during a demo.

Demo accounts use phone numbers starting 9100000 that are not valid Indian
mobile numbers, so they can never log in; they only exist to provide data. All
actions go through the same database functions real users call (place_bid etc.).

Usage:  python scripts/seed_demo_marketplace.py          (re-running replaces old demo data)
        python scripts/seed_demo_marketplace.py --clear   (remove demo data only)
"""
import json
import os
import pathlib
import random
import sys
import uuid

import psycopg
from dotenv import load_dotenv

load_dotenv(pathlib.Path(__file__).resolve().parent.parent / ".env")
rng = random.Random(7)

FARMERS = [
    ("Manjunath Hegde", "kn", "Shivamogga", "Sagara", 14.17, 75.03, ["arecanut", "rice"]),
    ("Lakshmi Bai", "kn", "Davangere", "Harihar", 14.51, 75.80, ["maize", "onion"]),
    ("Ravi Patil", "mr", "Belagavi", "Gokak", 16.17, 74.82, ["sugarcane", "potato"]),
    ("Savitha Gowda", "kn", "Kolar", "Mulbagal", 13.16, 78.39, ["tomato", "green_chilli"]),
    ("Abdul Rasheed", "ur", "Hubballi", "Kundgol", 15.26, 75.25, ["cotton", "groundnut"]),
]
BUYERS = [("FreshMart Retail", "retailer"), ("Deccan Agro Traders", "wholesaler"), ("Sahyadri Foods Pvt", "processor")]
LISTINGS = [  # crop, qty, unit, grade
    ("arecanut", 8, "quintal", "A"), ("rice", 40, "quintal", "B"), ("maize", 60, "quintal", "B"), ("onion", 120, "quintal", "A"),
    ("potato", 80, "quintal", "B"), ("tomato", 25, "quintal", "A"), ("green_chilli", 10, "quintal", "B"),
    ("cotton", 30, "quintal", "A"), ("groundnut", 15, "quintal", "C"),
]


def act_as(cur, uid):
    cur.execute("reset role")
    cur.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": uid, "role": "authenticated"}),))
    cur.execute("set local role authenticated")


def clear(cur):
    cur.execute("reset role")
    cur.execute("delete from auth.users where phone like '9100000%'")


def main():
    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        cur = conn.cursor()
        clear(cur)
        if "--clear" in sys.argv:
            conn.commit(); print("demo data removed"); return

        farmer_ids = {}
        for i, (name, lang, district, village, lat, lng, crops) in enumerate(FARMERS):
            uid = str(uuid.uuid4())
            meta = {"role": "farmer", "full_name": name, "preferred_language": lang, "state": "Karnataka", "district": district, "village": village}
            cur.execute("""insert into auth.users (id, instance_id, aud, role, phone, raw_user_meta_data, created_at, updated_at)
                           values (%s, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', %s, %s, now(), now())""",
                        (uid, f"91000000{i:02d}1", json.dumps(meta)))
            cur.execute("update farmer_profiles set land_acres=%s, crops=%s, farming_type='mixed', lat=%s, lng=%s where id=%s",
                        (rng.choice([2, 3.5, 5, 8]), crops, lat, lng, uid))
            for c in crops:
                farmer_ids[c] = uid

        buyer_ids = []
        for i, (name, btype) in enumerate(BUYERS):
            uid = str(uuid.uuid4())
            cur.execute("""insert into auth.users (id, instance_id, aud, role, phone, raw_user_meta_data, created_at, updated_at)
                           values (%s, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', %s, %s, now(), now())""",
                        (uid, f"91000000{i:02d}2", json.dumps({"role": "buyer", "full_name": name, "business_name": name, "buyer_type": btype})))
            cur.execute("update profiles set state='Karnataka', district='Bengaluru Urban' where id=%s", (uid,))
            cur.execute("update buyer_profiles set verification='approved', verified_at=now() where id=%s", (uid,))
            buyer_ids.append(uid)

        n_bids = 0
        for crop, qty, unit, grade in LISTINGS:
            cur.execute("reset role")
            cur.execute("select avg(modal_price) from market_prices where crop_id=%s and price_date > current_date - 7", (crop,))
            avg = float(cur.fetchone()[0])
            g = {"A": 1.06, "B": 1.0, "C": 0.9}[grade]
            farmer = farmer_ids[crop]
            act_as(cur, farmer)
            cur.execute("""insert into listings (farmer_id, crop_id, quantity, unit, quality_grade, harvest_date, expected_price, min_price,
                                                 description, delivery_options)
                           values (%s,%s,%s,%s,%s, current_date - %s, %s, %s, %s, '{farm_pickup,mandi_handover}') returning id""",
                        (farmer, crop, qty, unit, grade, rng.randint(1, 6), round(avg * g * 1.08), round(avg * g * 0.94),
                         "Freshly harvested, sorted and bagged. (demo listing)"))
            lid = cur.fetchone()[0]
            price = round(avg * g * 0.95)
            for buyer in rng.sample(buyer_ids, k=rng.randint(1, 3)):
                for _ in range(rng.randint(1, 2)):
                    price += rng.choice([10, 20, 25, 50]) if avg < 10000 else rng.choice([200, 500])
                    act_as(cur, buyer)
                    cur.execute("select place_bid(%s, %s, %s, %s)", (lid, price, qty, rng.choice(["farm_pickup", "mandi_handover"])))
                    n_bids += 1
        cur.execute("reset role")
        conn.commit()
        print(f"demo marketplace: {len(FARMERS)} farmers, {len(BUYERS)} buyers, {len(LISTINGS)} listings, {n_bids} bids")


if __name__ == "__main__":
    main()
