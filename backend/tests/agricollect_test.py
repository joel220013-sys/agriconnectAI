"""AgriCollect end-to-end test against the real API + database (sandbox wallet only).

  python backend/tests/agricollect_test.py [unused] [API]      (default API http://localhost:8000)

Accounts (Supabase test numbers, OTP 123456): farmer 919999999991, buyers 919999999992 / 919999999993,
admin 919999999990. Extra farmers 919999999994-97 are used automatically once they have logged in once.
Test rows carry notes "[ac-test]" and are removed at the start and the end.
"""
import datetime as dt
import os
import sys

import httpx
from dotenv import load_dotenv

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
from backend.app.db import pool, service_tx  # noqa: E402

SB, KEY = os.environ["SUPABASE_URL"], os.environ["SUPABASE_ANON_KEY"]
H = {"apikey": KEY, "Content-Type": "application/json"}
API = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:8000"
TAG = "[ac-test]"
results: list[bool] = []
TODAY = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()
DELIVERY = (13.9299, 75.5681)          # Shivamogga


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))
    return ok


def login(phone):
    httpx.post(f"{SB}/auth/v1/otp", json={"phone": phone}, headers=H, timeout=30).raise_for_status()
    s = httpx.post(f"{SB}/auth/v1/verify", json={"type": "sms", "phone": phone, "token": "123456"}, headers=H, timeout=30).json()
    return {"tok": s["access_token"], "id": s["user"]["id"]}


def api(u, method, path, body=None):
    hdr = {"Authorization": f"Bearer {u['tok']}"} if u else {}
    r = httpx.request(method, API + path, headers=hdr, json=body, timeout=90)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def detail(res):
    return res[1].get("detail") if isinstance(res[1], dict) else str(res[1])


def db(sql, args=()):
    with service_tx() as cur:
        cur.execute(sql, args)
        return cur.fetchall() if cur.description else None


def cleanup():
    db("""delete from agricollect_requirements where notes like %s""", (TAG + "%",))
    db("""delete from agricollect_produce where notes like %s""", (TAG + "%",))


def wallet(u):
    r = db("select balance, held from wallets where buyer_id = %s", (u["id"],))
    return (float(r[0]["balance"]), float(r[0]["held"])) if r else (0.0, 0.0)


def sandbox_topup(u, amount):
    s, order = api(u, "POST", "/payments/topup/order", {"amount": amount})
    s2, paid = api(u, "POST", "/payments/sandbox/pay", {"provider_order_id": order["provider_order_id"], "method": "upi", "outcome": "success"})
    api(u, "POST", "/payments/topup/verify", {k: paid[k] for k in ("provider_order_id", "provider_payment_id", "signature")})


def lot(u, qty, grade, lat, lng, harvest_days=2, variety="Hybrid", price=1800, crop="tomato"):
    s, r = api(u, "POST", "/agricollect/produce", {
        "crop_id": crop, "variety": variety, "quantity_qtl": qty, "quality_grade": grade,
        "harvest_date": (TODAY + dt.timedelta(days=harvest_days)).isoformat(), "village": "Test village",
        "district": "Shivamogga", "state": "Karnataka", "lat": lat, "lng": lng, "expected_price": price, "notes": TAG})
    assert s == 201, (s, r)
    return r["id"]


def requirement(u, qty, price=2000, variety="Hybrid", days=10, max_km=150):
    s, r = api(u, "POST", "/agricollect/requirements", {
        "crop_id": "tomato", "variety": variety, "min_grade": "B", "quantity_qtl": qty, "target_price": price,
        "delivery_place": "Shivamogga APMC yard", "delivery_district": "Shivamogga", "delivery_state": "Karnataka",
        "delivery_lat": DELIVERY[0], "delivery_lng": DELIVERY[1], "max_distance_km": max_km,
        "deadline": (TODAY + dt.timedelta(days=days)).isoformat(), "notes": TAG})
    assert s == 201, (s, r)
    return r["id"]


def main():
    pool.open()
    cleanup()
    F, B, B2, A = (login(p) for p in ("919999999991", "919999999992", "919999999993", "919999999990"))
    extra_phones = [r["phone"] for r in db("""select u.phone from auth.users u join profiles p on p.id = u.id
                                               where u.phone in ('919999999994','919999999995','919999999996','919999999997')
                                                 and p.role = 'farmer' order by u.phone""")]
    EXTRA = [login(p) for p in extra_phones]
    print(f"Farmers: 1 main + {len(EXTRA)} extra")

    print("\nRole-based access")
    check("anonymous refused", api(None, "GET", "/agricollect/produce")[0] == 401)
    check("buyer cannot add farmer produce", api(B, "GET", "/agricollect/produce")[0] == 403)
    check("farmer cannot post a bulk requirement", api(F, "GET", "/agricollect/requirements")[0] == 403)
    s, r = api(F, "POST", "/agricollect/produce", {"crop_id": "tomato", "quantity_qtl": -5, "harvest_date": TODAY.isoformat(),
                                                   "district": "Shivamogga", "state": "Karnataka"})
    check("negative quantity rejected", s == 422, s)

    print("\nFarmer produce entries")
    L1 = lot(F, 30, "A", 13.99, 75.62)                      # ~9 km
    L2 = lot(F, 40, "B", 14.20, 75.40, variety="")          # ~35 km, variety not stated (compatible)
    L3 = lot(F, 50, "B", 14.40, 75.20)                      # ~66 km
    X1 = lot(F, 40, "C", 13.95, 75.58)                      # grade below minimum
    X2 = lot(F, 40, "A", 13.96, 75.59, harvest_days=20)     # harvest after the deadline
    X3 = lot(F, 40, "A", 12.97, 77.59)                      # Bengaluru, ~250 km: too far
    X4 = lot(F, 40, "A", 13.94, 75.57, variety="Cherry")    # different variety
    excluded = {X1, X2, X3, X4}
    check("farmer sees own entries", len(api(F, "GET", "/agricollect/produce")[1]) >= 7)

    print("\nMatching engine (preview)")
    R1 = requirement(B, 100)
    s, pv = api(B, "GET", f"/agricollect/requirements/{R1}/preview")
    check("preview returns 3 strategies", s == 200 and set(pv["options"]) == {"best_match", "nearest", "fewest_farmers"}, s)
    ids = {m["produce_id"] for o in pv["options"].values() for m in o["members"]}
    check("wrong grade / late harvest / too far / other variety never matched", not (ids & excluded), ids & excluded)
    bm = pv["options"]["best_match"]
    check("best match reaches the full 100 qtl", abs(bm["total_qtl"] - 100) < 0.01 and bm["coverage_pct"] == 100, bm["total_qtl"])
    check("nearest strategy starts with the closest lot", pv["options"]["nearest"]["members"][0]["produce_id"] == L1)
    check("fewest-farmers strategy starts with the largest lot", pv["options"]["fewest_farmers"]["members"][0]["produce_id"] == L3)
    sums_ok = all(abs(o["order_value"] - o["transport_cost"] - o["packaging_cost"] - o["farmers_receive"]) < 1 for o in pv["options"].values())
    check("payment split adds up (value - transport - packaging = farmers receive)", sums_ok)
    s, _ = api(B2, "GET", f"/agricollect/requirements/{R1}/preview")
    check("another buyer cannot preview my requirement", s == 403, s)

    print("\nGroup proposal")
    s, g = api(B, "POST", f"/agricollect/requirements/{R1}/propose", {"strategy": "best_match"})
    check("group proposed", s == 201 and g["status"] == "proposed" and g["order_no"].startswith("AC-"), (s, detail((s, g))))
    G1 = g["id"]
    check("group total = requirement", abs(g["total_qtl"] - 100) < 0.01, g["total_qtl"])
    s, _ = api(B, "POST", f"/agricollect/requirements/{R1}/propose", {"strategy": "nearest"})
    check("second active group for the same requirement refused", s == 400, s)
    notes = db("select count(*) as n from notifications where user_id = %s and title = 'Invitation to a bulk order group' and data->>'agricollect_group_id' = %s",
               (F["id"], G1))
    check("farmer notified of the invitation", notes[0]["n"] >= 1)
    a = {r["id"]: (float(r["committed_qtl"]), float(r["quantity_qtl"])) for r in
         db("select id::text, committed_qtl, quantity_qtl from agricollect_produce where id in (%s,%s,%s)", (L1, L2, L3))}
    check("committed quantities recorded on the lots", abs(sum(c for c, _ in a.values()) - 100) < 0.01, a)
    check("outsider buyer cannot see the group", api(B2, "GET", f"/agricollect/groups/{G1}")[0] == 403)
    check("admin can see the group", api(A, "GET", f"/agricollect/groups/{G1}")[0] == 200)
    s, fg = api(F, "GET", f"/agricollect/groups/{G1}")
    check("farmer member can see the group", s == 200 and any(m.get("is_me") for m in fg["members"]))
    check("no phone numbers before the order is confirmed", all(not m.get("phone") for m in api(B, "GET", f"/agricollect/groups/{G1}")[1]["members"]))
    s, _ = api(B, "POST", f"/agricollect/groups/{G1}/confirm")
    check("buyer cannot confirm before farmers respond", s == 400, s)

    print("\nNo over-allocation")
    partial = next((pid for pid, (c, q) in a.items() if c < q), None)
    R2 = requirement(B, 60)
    s, g2 = api(B, "POST", f"/agricollect/requirements/{R2}/propose", {"strategy": "best_match"})
    check("second requirement can only use what is left", s == 201 and g2["total_qtl"] <= 20.01, (s, g2.get("total_qtl") if isinstance(g2, dict) else g2))
    try:
        db("update agricollect_members set committed_qtl = 500 where group_id = %s", (g2["id"],))
        check("database refuses promising more than the lot holds", False)
    except Exception as exc:  # noqa: BLE001
        check("database refuses promising more than the lot holds", "Over-allocation" in str(exc), str(exc).split("\n")[0])
    s, _ = api(B, "POST", f"/agricollect/groups/{g2['id']}/cancel")
    check("buyer cancels the second group", s == 200, s)
    left = db("select committed_qtl from agricollect_produce where id = %s", (partial,))[0]["committed_qtl"] if partial else None
    check("cancelling frees the commitment", partial is None or float(left) == a[partial][0], left)

    print("\nInsufficient wallet -> payment due")
    R3 = requirement(B, 5, price=5_000_000)
    s, g3 = api(B, "POST", f"/agricollect/requirements/{R3}/propose", {"strategy": "best_match"})
    api(F, "POST", f"/agricollect/groups/{g3['id']}/respond", {"approve": True})
    before = wallet(B)
    s, g3c = api(B, "POST", f"/agricollect/groups/{g3['id']}/confirm")
    check("order waits as payment due when the wallet is short", s == 200 and g3c["status"] == "payment_due", (s, g3c.get("status")))
    check("nothing taken from the wallet", wallet(B) == before)
    s, r = api(B, "POST", f"/agricollect/groups/{g3['id']}/pay")
    check("pay refused with a clear message", s == 400 and "wallet" in detail((s, r)).lower(), detail((s, r)))
    check("payment-due order can be cancelled", api(B, "POST", f"/agricollect/groups/{g3['id']}/cancel")[0] == 200)

    print("\nApproval, escrow and delivery")
    s, r = api(F, "POST", f"/agricollect/groups/{G1}/respond", {"approve": True})
    check("farmer approves", s == 200 and r["status"] == "farmers_approved", (s, r.get("status") if isinstance(r, dict) else r))
    s, again = api(F, "POST", f"/agricollect/groups/{G1}/respond", {"approve": False})
    check("cannot respond twice", s == 400, s)
    g = api(B, "GET", f"/agricollect/groups/{G1}")[1]
    a_member = next(m for m in g["members"] if m["quality_grade"] == "A")
    check("grade A paid 5% above the agreed price", abs(a_member["gross_amount"] - a_member["committed_qtl"] * 2000 * 1.05) < 0.5)
    value = g["order_value"]
    bal, held = wallet(B)
    if bal < value:
        sandbox_topup(B, int(value - bal) + 1000)
        bal, held = wallet(B)
    s, gc = api(B, "POST", f"/agricollect/groups/{G1}/confirm")
    check("buyer confirms -> paid into escrow", s == 200 and gc["status"] == "confirmed" and abs(gc["held_amount"] - value) < 0.01, (s, gc.get("status")))
    bal2, held2 = wallet(B)
    check("wallet: balance down and held up by the order value", abs((bal - bal2) - value) < 0.01 and abs((held2 - held) - value) < 0.01)
    check("phone numbers visible to the buyer after payment", any(m.get("phone") for m in gc["members"]))
    s, r = api(F, "POST", f"/agricollect/produce/{L1}/withdraw")
    check("farmer cannot withdraw produce from a paid order", s == 400, detail((s, r)))
    s, gd = api(B, "POST", f"/agricollect/groups/{G1}/delivered")
    check("delivery confirmed -> completed", s == 200 and gd["status"] == "completed", s)
    bal3, held3 = wallet(B)
    check("escrow released (held back to before)", abs(held3 - held) < 0.01 and abs(bal3 - bal2) < 0.01)
    check("every farmer share marked paid", all(m["paid_at"] for m in gd["members"] if m["status"] == "approved"))
    check("delivery cannot be paid twice", api(B, "POST", f"/agricollect/groups/{G1}/delivered")[0] == 400)
    rel = db("select count(*) as n from wallet_entries where entry_type = 'release_to_farmer' and description like %s", (f"%{gd['order_no']}%",))
    check("exactly one release entry in the ledger", rel[0]["n"] == 1, rel[0]["n"])
    sold = db("select sum(sold_qtl) as s, sum(committed_qtl) as c from agricollect_produce where id in (%s,%s,%s)", (L1, L2, L3))[0]
    check("lots record 100 qtl sold and no open commitment", abs(float(sold["s"]) - 100) < 0.01 and float(sold["c"]) == 0, sold)
    dash = api(F, "GET", "/agricollect/farmer/dashboard")[1]
    check("farmer dashboard shows the payout", dash["paid_total"] > 0, dash["paid_total"])
    events = {e["action"] for e in gd["events"]}
    check("audit trail recorded", {"group_proposed", "member_approved", "buyer_confirmed", "delivered_and_paid"} <= events, events)

    print("\nDiscovery")
    if EXTRA:
        lot(EXTRA[0], 25, "B", 14.05, 75.70)
    R4 = requirement(B, 10)
    s, dm = api(F, "GET", "/agricollect/demand")
    check("farmer sees matching buyer demand with estimated earnings", s == 200 and any(d["requirement_id"] == R4 and d["estimated_earnings"] > 0 for d in dm), s)
    s, nb = api(F, "GET", "/agricollect/nearby?crop_id=tomato&radius_km=100")
    check("nearby farmers list works and hides contact details", s == 200 and all("phone" not in x for x in nb), len(nb) if s == 200 else nb)
    if EXTRA:
        check("another farmer's lot is visible nearby", len(nb) >= 1)
    s, w = api(F, "POST", f"/agricollect/produce/{L2}/withdraw")
    check("farmer withdraws produce that is not in a paid order", s == 200 and w["status"] == "withdrawn", s)
    check("buyer cancels a requirement", api(B, "POST", f"/agricollect/requirements/{R4}/cancel")[0] == 200)

    cleanup()
    print(f"\n{sum(results)}/{len(results)} passed")
    pool.close()
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
