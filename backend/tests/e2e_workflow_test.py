"""End-to-end test of the problem statement's mandatory workflow, against the REAL running system
(Supabase database + auth + realtime, FastAPI backend, React frontend in a real browser).

  farmer registered for free -> profile -> lists a crop -> several buyers bid -> farmer sees bids
  live -> accepts one -> listing closes -> transaction recorded -> reward points -> buyer wallet
  balance & history -> buyer adds money through the sandbox payment flow (in the browser)

plus negative tests: invalid input, duplicate rewards, insufficient wallet balance, unauthorized
actions, tampered payment signatures, backend unreachable.

Uses the Supabase test phone numbers (OTP 123456):
  +91 9999999991 farmer   +91 9999999992 buyer 1   +91 9999999993 buyer 2   +91 9999999990 admin
It creates real records marked "E2E test" (listings, bids, deals, sandbox top-ups, a store order).

Run (backend on :8000 and frontend on :5173 running):
  .venv/Scripts/python backend/tests/e2e_workflow_test.py [frontend_url] [backend_url]
Needs:  pip install -r backend/requirements-dev.txt  (playwright; uses the installed Chrome)
"""
import datetime as dt
import json
import os
import sys
import time

import httpx
from dotenv import load_dotenv

load_dotenv(".env")
SB, KEY = os.environ["SUPABASE_URL"], os.environ["SUPABASE_ANON_KEY"]
WEB = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173"
API = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:8000"
REF = SB.split("//")[1].split(".")[0]
H = {"apikey": KEY, "Content-Type": "application/json"}
results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))
    return ok


def login(phone):
    httpx.post(f"{SB}/auth/v1/otp", json={"phone": phone}, headers=H, timeout=30).raise_for_status()
    s = httpx.post(f"{SB}/auth/v1/verify", json={"type": "sms", "phone": phone, "token": "123456"}, headers=H, timeout=30).json()
    return {"tok": s["access_token"], "id": s["user"]["id"], "session": s}


def rest(u, method, path, body=None, params=None):
    hdr = {**H, "Prefer": "return=representation"}
    if u:
        hdr["Authorization"] = f"Bearer {u['tok']}"
    r = httpx.request(method, f"{SB}/rest/v1/{path}", headers=hdr, json=body, params=params, timeout=30)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def rpc(u, fn, args=None):
    return rest(u, "POST", f"rpc/{fn}", args or {})


def api(u, method, path, body=None):
    hdr = {"Authorization": f"Bearer {u['tok']}"} if u else {}
    r = httpx.request(method, API + path, headers=hdr, json=body, timeout=90)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def err(res):
    return (res[1] or {}).get("message") or (res[1] or {}).get("detail") if isinstance(res[1], dict) else str(res[1])


def one(u, table, params):
    s, rows = rest(u, "GET", table, params=params)
    return rows[0] if s == 200 and rows else None


def points(u):
    return one(u, "farmer_profiles", {"id": f"eq.{u['id']}", "select": "reward_points"})["reward_points"]


def wallet(u):
    return one(u, "wallets", {"buyer_id": f"eq.{u['id']}", "select": "balance,held"})


def sandbox_topup(u, amount):
    s, order = api(u, "POST", "/payments/topup/order", {"amount": amount})
    s2, paid = api(u, "POST", "/payments/sandbox/pay", {"provider_order_id": order["provider_order_id"], "method": "upi", "outcome": "success"})
    return order, paid


def browser_page(pw, u, path, fake_media=False):
    args = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] if fake_media else []
    b = pw.chromium.launch(channel="chrome", headless=True, args=args)
    ctx = b.new_context(viewport={"width": 1366, "height": 900})
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))

    def english(route, request):   # the test reads English labels; don't depend on the account's saved language
        try:
            r = route.fetch(); body = r.json()
            for x in (body if isinstance(body, list) else [body]):
                x["preferred_language"] = "en"
            route.fulfill(response=r, json=body)
        except Exception:   # browser already closing at the end of a test step
            pass
    pg.route("**/rest/v1/profiles?select=*&id=eq.*", english)
    pg.goto(WEB + "/login")
    pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }",
                [f"sb-{REF}-auth-token", json.dumps(u["session"])])
    pg.goto(WEB + path)
    return b, pg, errors


def main():
    from playwright.sync_api import sync_playwright

    print("Logging in test accounts (Supabase phone OTP, test numbers)")
    F, B1, B2, A = (login(p) for p in ("919999999991", "919999999992", "919999999993", "919999999990"))

    print("\n1-2. Free registration and profile")
    reg = one(F, "reward_ledger", {"farmer_id": f"eq.{F['id']}", "rule_code": "eq.register", "select": "points"})
    prof = one(F, "profiles", {"id": f"eq.{F['id']}", "select": "role,preferred_language,profile_completed"})
    check("farmer account exists with role 'farmer', registered without any fee", prof and prof["role"] == "farmer")
    check("free registration earned +50 points", reg and reg["points"] == 50)
    check("profile has a preferred language", prof and prof["preferred_language"])
    s, _ = rest(B1, "PATCH", "profiles", {"role": "admin"}, {"id": f"eq.{B1['id']}"})
    check("a user cannot change their own role", s in (401, 403), f"HTTP {s}")

    print("\n3. Farmer lists a crop")
    p0 = points(F)
    today_listings = len(rest(F, "GET", "reward_ledger", params={"farmer_id": f"eq.{F['id']}", "rule_code": "eq.listing_created",
                                                                   "created_at": f"gte.{dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date().isoformat()}T00:00:00+05:30", "select": "id"})[1])
    end = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=2)).isoformat()
    base = {"farmer_id": F["id"], "crop_id": "tomato", "quantity": 10, "unit": "quintal", "quality_grade": "A",
            "expected_price": 2000, "min_price": 1500, "delivery_options": ["farm_pickup", "mandi_handover"],
            "bid_end_at": end, "description": "E2E test listing (automated end-to-end test)"}
    for label, bad in [("negative quantity", {"quantity": -5}), ("minimum price above expected price", {"min_price": 2500}),
                       ("bidding deadline in the past", {"bid_end_at": "2020-01-01T00:00:00Z"}),
                       ("unit not allowed for the crop (tomato by cubic_ft)", {"unit": "cubic_ft"}),
                       ("listing a blocked crop (cannabis)", {"crop_id": "cannabis"})]:
        s, _ = rest(F, "POST", "listings", {**base, **bad})
        check(f"invalid listing rejected: {label}", s >= 400, f"HTTP {s}")
    s, _ = rest(B1, "POST", "listings", {**base, "farmer_id": B1["id"]})
    check("a buyer cannot create a listing", s >= 400, f"HTTP {s}")
    s, rows = rest(F, "POST", "listings", base)
    check("farmer published the listing", s == 201, f"HTTP {s}")
    L = rows[0]
    p1 = points(F)
    check("listing points follow the daily cap (+10 for each of the first 5 listings a day, then 0)",
          (p1 - p0) == (10 if today_listings < 5 else 0), f"+{p1 - p0}, {today_listings} rewarded listings today before this")

    with sync_playwright() as pw:
        print("\n4-5. Multiple buyers bid; the farmer sees them live (real browser, no reload)")
        fb, fpage, ferr = browser_page(pw, F, f"/listing/{L['id']}")
        fpage.wait_for_selector("text=Live bids", timeout=30000)
        check("bid below the minimum price is refused", rpc(B1, "place_bid", {"p_listing_id": L["id"], "p_price": 1400, "p_quantity": 10})[0] >= 400)
        check("farmer cannot bid on own listing", rpc(F, "place_bid", {"p_listing_id": L["id"], "p_price": 1600})[0] >= 400)
        check("anonymous user cannot bid", rpc(None, "place_bid", {"p_listing_id": L["id"], "p_price": 1600})[0] >= 400)
        s1 = rpc(B1, "place_bid", {"p_listing_id": L["id"], "p_price": 1600, "p_quantity": 10, "p_delivery_mode": "farm_pickup"})
        s2 = rpc(B2, "place_bid", {"p_listing_id": L["id"], "p_price": 1650, "p_quantity": 8, "p_delivery_mode": "mandi_handover"})
        check("buyer 1 bid Rs 1,600 and buyer 2 bid Rs 1,650", s1[0] == 200 and s2[0] == 200, f"{err(s1) or ''} {err(s2) or ''}")
        check("a buyer cannot lower their bid", rpc(B2, "place_bid", {"p_listing_id": L["id"], "p_price": 1600, "p_quantity": 8})[0] >= 400)
        s3 = rpc(B1, "place_bid", {"p_listing_id": L["id"], "p_price": 1700, "p_quantity": 10, "p_delivery_mode": "farm_pickup"})
        check("buyer 1 raised the bid to Rs 1,700", s3[0] == 200, err(s3))
        try:
            fpage.wait_for_function("() => { const t = document.querySelector('tbody'); return t && t.innerText.includes('1,700') && t.querySelectorAll('tr').length >= 2 }", timeout=20000)
            live = True
        except Exception:
            live = False
        check("farmer's open page updated live: both bids shown, best Rs 1,700", live)
        rows_txt = fpage.locator("tbody").inner_text() if fpage.locator("tbody").count() else ""
        check("farmer can compare buyer names, prices, quantities and delivery terms",
              all(x in rows_txt for x in ("1,700", "1,650", "10", "8")) and ("Buyer picks up" in rows_txt or "mandi" in rows_txt.lower()),
              " | ".join(rows_txt.splitlines())[:300])
        time.sleep(2)
        outbid = rest(B2, "GET", "notifications", params={"user_id": f"eq.{B2['id']}", "type": "eq.outbid", "order": "created_at.desc", "limit": "1",
                                                          "created_at": f"gte.{(dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=3)).isoformat()}"})[1]
        check("buyer 2 received an 'outbid' notification", bool(outbid))

        print("\n6-9. Farmer accepts; listing closes; transaction and points")
        bids = rest(F, "GET", "bids", params={"listing_id": f"eq.{L['id']}", "status": "eq.active", "order": "price_per_unit.desc"})[1]
        top = bids[0]
        check("a buyer cannot accept bids", rpc(B2, "accept_bid", {"p_bid_id": top["id"]})[0] >= 400)
        need = 17000 - float(wallet(B1)["balance"])
        if need > 0:   # setup: buyer 1 adds money through the verified sandbox flow so the deal can be paid
            o_, paid_ = sandbox_topup(B1, max(100, need + 500))
            api(B1, "POST", "/payments/topup/verify", {k: paid_[k] for k in ("provider_order_id", "provider_payment_id", "signature")})
        w_before = wallet(B1)
        p_before = points(F)
        acc = rpc(F, "accept_bid", {"p_bid_id": top["id"]})
        check("farmer accepted buyer 1's Rs 1,700 bid", acc[0] == 200, err(acc))
        L2 = one(F, "listings", {"id": f"eq.{L['id']}", "select": "status,accepted_bid_id"})
        check("listing closed automatically (status sold)", L2["status"] == "sold")
        other = one(F, "bids", {"listing_id": f"eq.{L['id']}", "buyer_id": f"eq.{B2['id']}", "select": "status"})
        check("the other buyer's bid was rejected", other and other["status"] == "rejected")
        check("accepting again is refused (already closed)", rpc(F, "accept_bid", {"p_bid_id": top["id"]})[0] >= 400)
        tx = one(F, "transactions", {"listing_id": f"eq.{L['id']}", "select": "*"})
        check("transaction recorded: Rs 17,000, paid from wallet into escrow", tx and float(tx["total_amount"]) == 17000 and tx["status"] == "paid",
              tx and f"{tx['receipt_no']} {tx['status']}")
        w_after = wallet(B1)
        check("buyer wallet: Rs 17,000 moved from balance to held",
              float(w_before["balance"]) - float(w_after["balance"]) == 17000 and float(w_after["held"]) - float(w_before["held"]) == 17000)
        p_after = points(F)
        check("farmer earned +100 points for the sale", p_after - p_before == 100, f"+{p_after - p_before}")
        try:
            fpage.wait_for_selector("text=Bidding closed — crop sold", timeout=20000)
            closed_ui = True
        except Exception:
            closed_ui = False
        check("farmer's open page switched to 'Bidding closed — crop sold' live", closed_ui)
        check("no browser errors on the farmer's page", not ferr, "; ".join(ferr)[:200])
        fb.close()

        print("\n   Delivery, payout, quality points (and no duplicates)")
        p_before = points(F)
        d = rpc(B1, "confirm_delivery", {"p_transaction_id": tx["id"], "p_quality_ok": True, "p_rating": 5})
        check("buyer confirmed delivery; escrow released to the farmer", d[0] == 200, err(d))
        check("confirming delivery twice is refused", rpc(B1, "confirm_delivery", {"p_transaction_id": tx["id"]})[0] >= 400)
        p_after = points(F)
        check("farmer earned +50 delivery and +25 accurate-quality points, once", p_after - p_before == 75, f"+{p_after - p_before}")
        sale_rows = rest(F, "GET", "reward_ledger", params={"reference_id": f"eq.{tx['id']}", "select": "rule_code"})[1]
        codes = sorted(r["rule_code"] for r in sale_rows)
        check("exactly one ledger entry per reward for this deal", len(codes) == len(set(codes)), ", ".join(codes))

        print("\n10-11. Buyer wallet: balance, history, receipts, sandbox top-up")
        hist = rest(B1, "GET", "wallet_entries", params={"buyer_id": f"eq.{B1['id']}", "order": "created_at.desc", "limit": "10"})[1]
        check("wallet history lists the hold and release for the deal", any(e.get("transaction_id") == tx["id"] for e in hist))
        s, rc = api(B1, "GET", f"/payments/receipt/{hist[0]['id']}")
        check("digital receipt available for a wallet entry", s == 200, f"HTTP {s}")
        check("top-up below Rs 100 refused", api(B1, "POST", "/payments/topup/order", {"amount": 50})[0] == 422)
        check("a farmer cannot top up a wallet", api(F, "POST", "/payments/topup/order", {"amount": 500})[0] == 403)
        order, paid = sandbox_topup(B1, 2000)
        bad = api(B1, "POST", "/payments/topup/verify", {**{k: paid[k] for k in ("provider_order_id", "provider_payment_id")}, "signature": "0" * 64})
        check("tampered payment signature is rejected and nothing is credited", bad[0] == 400, err(bad))
        w0 = wallet(B1)
        ok = api(B1, "POST", "/payments/topup/verify", {k: paid[k] for k in ("provider_order_id", "provider_payment_id", "signature")})
        again = api(B1, "POST", "/payments/topup/verify", {k: paid[k] for k in ("provider_order_id", "provider_payment_id", "signature")})
        w1 = wallet(B1)
        check("verified sandbox top-up of Rs 2,000 credited once (retry is idempotent)",
              ok[0] == 200 and again[0] == 200 and float(w1["balance"]) - float(w0["balance"]) == 2000, f"receipt {ok[1].get('receipt_no')}")

        bb, bpage, berr = browser_page(pw, B1, "/wallet")
        bpage.wait_for_selector("text=Add money", timeout=30000)
        w0 = wallet(B1)
        bpage.get_by_role("button", name="Add money").first.click()
        bpage.locator("input[type=number]").first.fill("1000")
        bpage.get_by_role("button", name="Pay ₹1,000").first.click()
        bpage.get_by_role("dialog", name="Payment").get_by_role("button", name="Pay ₹1,000").click()   # UPI success@agripay
        try:
            bpage.wait_for_selector("text=Payment successful", timeout=30000)
            time.sleep(4)
            ui_ok = True
        except Exception:
            ui_ok = False
        w1 = wallet(B1)
        check("buyer added Rs 1,000 in the browser through the sandbox UPI checkout",
              ui_ok and float(w1["balance"]) - float(w0["balance"]) == 1000, f"balance {w0['balance']} -> {w1['balance']}")
        check("no browser errors on the wallet page", not berr, "; ".join(berr)[:200])
        bb.close()

    print("\n   Insufficient balance, and refunds on cancellation")
    wb2 = wallet(B2)
    big = rest(F, "POST", "listings", {**base, "crop_id": "onion", "quantity": 5, "min_price": 2500, "expected_price": 3200})[1][0]
    # a bid worth more than buyer 2's whole balance (and above the minimum price)
    rb = rpc(B2, "place_bid", {"p_listing_id": big["id"], "p_price": max(2500, float(wb2["balance"]) / 5 + 100), "p_quantity": 5})
    check("buyer 2 bid more than their wallet balance", rb[0] == 200, err(rb))
    b2bid = one(F, "bids", {"listing_id": f"eq.{big['id']}", "select": "id"})
    rpc(F, "accept_bid", {"p_bid_id": b2bid["id"]})
    t2 = one(F, "transactions", {"listing_id": f"eq.{big['id']}", "select": "*"})
    check("deal larger than the buyer's balance waits as 'pending payment' (nothing taken)",
          t2 and t2["status"] == "pending_payment" and wallet(B2)["balance"] == wb2["balance"])
    pay = rpc(B2, "pay_transaction", {"p_transaction_id": t2["id"]})
    check("paying with insufficient balance is refused", pay[0] >= 400, err(pay))
    c = rpc(B2, "cancel_transaction", {"p_transaction_id": t2["id"], "p_reason": "E2E test"})
    check("unpaid deal cancelled; listing reopens", c[0] == 200 and one(F, "listings", {"id": f"eq.{big['id']}", "select": "status"})["status"] == "active")
    rpc(F, "cancel_listing", {"p_listing_id": big["id"]})

    small = rest(F, "POST", "listings", {**base, "crop_id": "maize", "quantity": 2, "min_price": 1000, "expected_price": 1300})[1][0]
    rpc(B1, "place_bid", {"p_listing_id": small["id"], "p_price": 1100, "p_quantity": 2})
    rpc(F, "accept_bid", {"p_bid_id": one(F, "bids", {"listing_id": f"eq.{small['id']}", "select": "id"})["id"]})
    t3 = one(F, "transactions", {"listing_id": f"eq.{small['id']}", "select": "*"})
    w0 = wallet(B1)
    c = rpc(B1, "cancel_transaction", {"p_transaction_id": t3["id"], "p_reason": "E2E test refund"})
    w1 = wallet(B1)
    check("paid deal cancelled: Rs 2,200 refunded from escrow to the buyer's balance",
          c[0] == 200 and float(w1["balance"]) - float(w0["balance"]) == 2200 and float(w0["held"]) - float(w1["held"]) == 2200)
    rpc(F, "cancel_listing", {"p_listing_id": small["id"]})

    print("\n   Rewards: no duplicates")
    first = rpc(F, "claim_daily_checkin")
    second = rpc(F, "claim_daily_checkin")
    pts = points(F)
    third = rpc(F, "claim_daily_checkin")
    check("daily check-in gives points at most once a day", second[0] >= 400 or points(F) == pts,
          f"1st HTTP {first[0]}, 2nd HTTP {second[0]}")
    check("points cannot be edited by the farmer", rest(F, "PATCH", "farmer_profiles", {"reward_points": 99999}, {"id": f"eq.{F['id']}"})[0] >= 400)

    print("\n   Unauthorized actions")
    check("non-admin cannot use admin functions", rpc(B1, "admin_stats")[0] >= 400)
    s, rows = rest(B1, "PATCH", "listings", {"min_price": 1}, {"id": f"eq.{L['id']}"})
    check("a buyer cannot edit a farmer's listing", s >= 400 or rows == [], f"HTTP {s}")
    check("a buyer cannot see another buyer's wallet", rest(B1, "GET", "wallets", params={"buyer_id": f"eq.{B2['id']}"})[1] == [])
    check("a buyer cannot see other people's deals", rest(B2, "GET", "transactions", params={"id": f"eq.{tx['id']}"})[1] == [])
    check("anonymous user cannot use the AI agent", api(None, "POST", "/agent/chat", {"message": "hi"})[0] == 401)
    check("a buyer cannot pay a store order", api(B1, "POST", "/payments/store/order", {"order_id": L["id"]})[0] == 403)
    check("anonymous user cannot trigger a price refresh", api(None, "POST", "/india-prices/sync", {})[0] == 401)

    print("\n   Direct chat with verified buyers only")
    s, _ = rest(B2, "POST", "direct_messages", {"listing_id": L["id"], "sender_id": B2["id"], "receiver_id": F["id"], "body": "E2E test"})
    check("unverified buyer without a deal cannot message the farmer", s >= 400, f"HTTP {s}")
    s, _ = rest(B1, "POST", "direct_messages", {"listing_id": L["id"], "sender_id": B1["id"], "receiver_id": F["id"], "body": "E2E test: deal done, thanks"})
    check("buyer with a deal on the listing can message the farmer", s == 201, f"HTTP {s}")

    print("\n   Agri Store: server-verified sandbox payment, ship guard, refund")
    prod = rest(F, "GET", "products", params={"active": "eq.true", "stock": "gt.0", "order": "farmer_price.asc", "limit": "1"})[1][0]
    o = rpc(F, "place_order", {"p_items": [{"product_id": prod["id"], "quantity": 1}], "p_payment_method": "sandbox", "p_address": "E2E test"})
    order = o[1]
    check("online-payment order saved as 'payment pending'", o[0] == 200 and order["payment_status"] == "pending", err(o))
    ship = rpc(A, "admin_update_order_status", {"p_order_id": order["id"], "p_status": "shipped"})
    check("an unpaid online order cannot be shipped", ship[0] >= 400, err(ship))
    s, po = api(F, "POST", "/payments/store/order", {"order_id": order["id"]})
    s2, paid = api(F, "POST", "/payments/sandbox/pay", {"provider_order_id": po["provider_order_id"], "method": "card", "outcome": "success"})
    bad = api(F, "POST", "/payments/store/verify", {**{k: paid[k] for k in ("provider_order_id", "provider_payment_id")}, "signature": "f" * 64})
    check("tampered store payment signature rejected", bad[0] == 400)
    v = api(F, "POST", "/payments/store/verify", {k: paid[k] for k in ("provider_order_id", "provider_payment_id", "signature")})
    v2 = api(F, "POST", "/payments/store/verify", {k: paid[k] for k in ("provider_order_id", "provider_payment_id", "signature")})
    check("store order marked paid only after server verification (retry idempotent)",
          v[0] == 200 and v[1]["payment_status"] == "paid" and v2[0] == 200, err(v))
    check("a paid order cannot be paid again", api(F, "POST", "/payments/store/order", {"order_id": order["id"]})[0] == 400)
    cx = rpc(F, "cancel_order", {"p_order_id": order["id"]})
    after = one(F, "orders", {"id": f"eq.{order['id']}", "select": "status,payment_status"})
    check("cancelling a paid order records a refund", cx[0] == 200 and after["payment_status"] == "refunded", after and after["payment_status"])

    print("\n   AI agent (basic mode) and admin")
    s, r = api(F, "POST", "/agent/chat", {"message": "Where should I sell 20 quintal onion?", "language": "en"})
    check("agent recommends markets from real data", s == 200 and "recommend_markets" in r.get("tools_used", []))
    s, r = api(F, "POST", "/agent/chat", {"message": "I want to sell 10 quintal tomato grade A", "language": "en"})
    check("agent prepares a pre-filled listing", s == 200 and any(a["type"] == "open_listing_form" for a in r.get("actions", [])))
    s, st = rpc(A, "admin_stats")
    check("admin dashboard stats load for the admin", s == 200 and st.get("transactions", 0) >= 1, json.dumps(st)[:120] if s == 200 else err((s, st)))
    s, alltx = rest(A, "GET", "transactions", params={"select": "id", "limit": "500"})
    check("admin can see all users' transactions", s == 200 and len(alltx) >= 2, f"{len(alltx)} visible")

    with sync_playwright() as pw:
        print("\n   Backend unreachable: the app shows an error instead of breaking")
        b, pg, errs = browser_page(pw, F, "/")
        pg.wait_for_selector("text=Hear my summary", timeout=30000)
        pg.route(API + "/**", lambda route: route.abort())
        pg.goto(WEB + "/market")
        try:
            pg.wait_for_selector("[role=alert]", timeout=25000)   # reads are retried once before giving up
        except Exception:
            pass
        body = pg.inner_text("body")
        alerts = pg.locator("[role=alert]").all_inner_texts()
        check("Market page still renders with the backend down and explains the problem",
              len(body) > 100 and "Something went wrong" not in body and any("server" in a.lower() for a in alerts), "; ".join(alerts)[:120])
        check("no crash (no uncaught page errors)", not errs, "; ".join(errs)[:200])
        b.close()

    n, ok = len(results), sum(results)
    print(f"\n{ok}/{n} checks passed")
    sys.exit(0 if ok == n else 1)


if __name__ == "__main__":
    main()
