"""End-to-end test of the PDF's demonstration requirement, run inside one
transaction that is ROLLED BACK (leaves no data behind).

farmer registers free -> lists crop -> 2 buyers bid (and raise) -> farmer accepts
-> escrow -> delivery confirmed -> points updated; plus wallet top-up, RLS checks,
offer redemption and an equipment order.

Run:  .venv/Scripts/python supabase/tests/demo_flow_test.py
"""
import json
import os
import pathlib
import uuid

import psycopg
from dotenv import load_dotenv

load_dotenv(pathlib.Path(__file__).resolve().parents[2] / ".env")
FARMER, B1, B2 = (str(uuid.uuid4()) for _ in range(3))


def ok(msg):
    print("  PASS", msg)


def as_user(cur, uid):
    cur.execute("reset role")
    cur.execute("select set_config('request.jwt.claims', %s, true)",
                (json.dumps({"sub": uid, "role": "authenticated"}),))
    cur.execute("set local role authenticated")


def as_service(cur):
    cur.execute("reset role")


def expect_error(cur, sql, args, contains):
    cur.execute("savepoint sp")
    try:
        cur.execute(sql, args)
    except psycopg.Error as e:
        cur.execute("rollback to savepoint sp")
        assert contains.lower() in str(e).lower(), f"wrong error: {e}"
        return ok(f"blocked: {contains}")
    raise AssertionError(f"expected error containing {contains!r}")


def points(cur):
    cur.execute("select reward_points from farmer_profiles where id=%s", (FARMER,))
    return cur.fetchone()[0]


with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
    cur = conn.cursor()

    # --- signup (what Supabase Auth does on OTP signup) ---
    users = [
        (FARMER, "919900000001", {"role": "farmer", "full_name": "Ramesh Gowda", "preferred_language": "kn",
                                  "state": "Karnataka", "district": "Shivamogga", "village": "Sagara"}),
        (B1, "919900000002", {"role": "buyer", "full_name": "Anita", "business_name": "Anita Traders",
                              "buyer_type": "wholesaler"}),
        (B2, "919900000003", {"role": "admin", "full_name": "Sneaky"}),  # tries to self-assign admin
    ]
    for uid, phone, meta in users:
        cur.execute("""insert into auth.users (id, instance_id, aud, role, phone, raw_user_meta_data, created_at, updated_at)
                       values (%s, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', %s, %s, now(), now())""",
                    (uid, phone, json.dumps(meta)))
    cur.execute("select role from profiles where id=%s", (B2,))
    assert cur.fetchone()[0] == "farmer"
    ok("cannot self-register as admin (falls back to farmer)")
    # turn B2 into a buyer for the rest of the test
    cur.execute("update profiles set role='buyer' where id=%s", (B2,))
    cur.execute("delete from farmer_profiles where id=%s", (B2,))
    cur.execute("insert into buyer_profiles(id) values (%s)", (B2,))
    cur.execute("insert into wallets(buyer_id) values (%s)", (B2,))
    assert points(cur) == 50
    ok("free registration -> +50 points")

    # --- farmer completes profile & lists crop ---
    as_user(cur, FARMER)
    cur.execute("update farmer_profiles set land_acres=4, crops='{tomato,arecanut}', farming_type='mixed' where id=%s", (FARMER,))
    assert points(cur) == 150
    ok("profile complete -> +100 points")
    expect_error(cur, "update farmer_profiles set reward_points=99999 where id=%s", (FARMER,), "permission denied")
    cur.execute("""insert into listings (farmer_id, crop_id, quantity, unit, quality_grade, expected_price, min_price)
                   values (%s,'tomato',20,'quintal','A',2200,1800) returning id, district""", (FARMER,))
    listing, district = cur.fetchone()
    assert district == "Shivamogga"
    ok("listing created, location auto-filled from profile")
    assert points(cur) == 160
    ok("listing -> +10 points")

    # --- buyers bid ---
    as_user(cur, B1)
    expect_error(cur, "select place_bid(%s, 1500)", (listing,), "minimum price")
    cur.execute("select (place_bid(%s, 1900, 20)).id", (listing,))
    bid1 = cur.fetchone()[0]
    as_user(cur, B2)
    cur.execute("select (place_bid(%s, 2000, 20, 'deliver_to_buyer')).id", (listing,))
    bid2 = cur.fetchone()[0]
    as_user(cur, B1)
    expect_error(cur, "select place_bid(%s, 1850, 20)", (listing,), "only increase")
    cur.execute("select (place_bid(%s, 2100, 20)).id", (listing,))
    assert cur.fetchone()[0] == bid1
    cur.execute("select highest_bid, bid_count from listings where id=%s", (listing,))
    assert cur.fetchone() == (2100, 2)
    ok("2 buyers bid, B1 raised to 2100 -> highest_bid & bid_count updated")
    as_user(cur, B2)
    cur.execute("select count(*) from notifications where type='outbid'")
    assert cur.fetchone()[0] == 1
    ok("B2 got an 'outbid' notification")
    expect_error(cur, "select accept_bid(%s)", (bid1,), "only for farmer")
    expect_error(cur, "insert into bids(listing_id,buyer_id,price_per_unit,quantity) values (%s,%s,1,1)",
                 (listing, B2), "permission denied")

    # --- wallet: B1 tops up via backend (service role after payment verification) ---
    as_service(cur)
    cur.execute("insert into payment_orders (buyer_id, amount) values (%s, 50000) returning id", (B1,))
    po = cur.fetchone()[0]
    cur.execute("select balance_after from credit_wallet_topup(%s, 'pay_sandbox_1')", (po,))
    assert cur.fetchone()[0] == 50000
    cur.execute("select balance_after from credit_wallet_topup(%s, 'pay_sandbox_1')", (po,))
    assert cur.fetchone()[0] == 50000
    ok("top-up Rs 50,000 credited (idempotent on retry)")
    as_user(cur, B1)
    expect_error(cur, "select credit_wallet_topup(%s, 'x')", (po,), "permission denied")

    # --- farmer accepts ---
    as_user(cur, FARMER)
    cur.execute("select (t).id, (t).status, (t).total_amount from (select accept_bid(%s) t) s", (bid1,))
    txn, status, total = cur.fetchone()
    assert status == "paid" and total == 42000, (status, total)
    ok("farmer accepted B1 -> transaction paid, Rs 42,000 held in escrow")
    cur.execute("select status from listings where id=%s", (listing,))
    assert cur.fetchone()[0] == "sold"
    cur.execute("select status from bids where id=%s", (bid2,))
    assert cur.fetchone()[0] == "rejected"
    ok("listing closed, other bid rejected")
    assert points(cur) == 260
    ok("sale -> +100 points (total 260)")

    as_user(cur, B1)
    cur.execute("select balance, held from wallets where buyer_id=%s", (B1,))
    assert cur.fetchone() == (8000, 42000)
    ok("buyer wallet: balance 8,000 / held 42,000")
    cur.execute("select count(*) from notifications where type='low_balance'")
    assert cur.fetchone()[0] == 0
    ok("no low-balance alert yet (8,000 > 5,000 threshold)")
    as_user(cur, B2)
    cur.execute("select count(*) from transactions")
    assert cur.fetchone()[0] == 0
    ok("RLS: other buyer cannot see the deal")
    cur.execute("select count(*) from wallets")
    assert cur.fetchone()[0] == 1
    ok("RLS: buyer sees only own wallet")

    # --- delivery ---
    as_user(cur, B1)
    cur.execute("select (confirm_delivery(%s, true, 5)).status", (txn,))
    assert cur.fetchone()[0] == "completed"
    cur.execute("select balance, held from wallets where buyer_id=%s", (B1,))
    assert cur.fetchone() == (8000, 0)
    as_service(cur)
    cur.execute("update wallets set balance = 3000 where buyer_id=%s", (B1,))  # simulate spending
    as_user(cur, B1)
    cur.execute("select count(*) from notifications where type='low_balance'")
    assert cur.fetchone()[0] == 1
    ok("low-balance notification fires when balance drops below 5,000")
    as_user(cur, FARMER)
    assert points(cur) == 335
    ok("delivery confirmed -> payout released, +50 +25 points (total 335)")

    # --- rewards redemption & equipment store ---
    cur.execute("select id from offers where title like '10%% off all GreenGrow%%'")
    offer = cur.fetchone()[0]
    cur.execute("select (redeem_offer(%s)).id", (offer,))
    red = cur.fetchone()[0]
    cur.execute("select id from products where name='Hybrid Tomato Seeds'")
    prod = cur.fetchone()[0]
    cur.execute("""select (o).subtotal, (o).offer_discount, (o).points_discount, (o).total
                   from (select place_order(%s::jsonb, %s, 1000, 'cod', 'Sagara') o) s""",
                (json.dumps([{"product_id": str(prod), "quantity": 2}]), red))
    sub, od, pd, tot = cur.fetchone()
    assert (sub, od, pd, tot) == (760, 76, 136, 548), (sub, od, pd, tot)
    assert points(cur) == 335 - 100 - 136
    ok("coupon (100 pts) + points at checkout: 760 - 76 - 136 = Rs 548")

    conn.rollback()
    print("\nALL TESTS PASSED (rolled back, no data left behind)")
