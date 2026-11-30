"""Playwright browser UI test for AI-Based Fake-Bid Detection.

Verifies in a real Chromium browser:
1. Admin dashboard includes the separate Fake-Bid Detection tab (KPI cards, chart,
   dry-run scenario tester, and live alert review modal).
2. Live auction page (/listing/:id) displays the Suspicious Bid Alert with
   Buyer ID, Auction ID, reason for flagging, and non-blocking policy notice
   without altering existing live competitive bidding.
3. Mobile viewport (390px) responsiveness and zero uncaught page errors.
"""
import datetime as dt
import json
import os
import pathlib
import sys

import httpx
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
load_dotenv(ROOT / ".env")

SB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_ANON_KEY"]
REF = SB.split("//")[1].split(".")[0]
WEB = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173"


def otp_login(phone: str) -> dict:
    hdr = {"apikey": KEY, "Content-Type": "application/json"}
    httpx.post(f"{SB}/auth/v1/otp", headers=hdr, json={"phone": phone}, timeout=30).raise_for_status()
    r = httpx.post(f"{SB}/auth/v1/verify", headers=hdr, json={"type": "sms", "phone": phone, "token": "123456"}, timeout=30)
    r.raise_for_status()
    return r.json()


def sb_rest(token: str, method: str, path: str, body=None):
    hdr = {"apikey": KEY, "Authorization": f"Bearer {token}", "Content-Type": "application/json", "Prefer": "return=representation"}
    r = httpx.request(method, f"{SB}/rest/v1/{path}", headers=hdr, json=body, timeout=30)
    return r.status_code, (r.json() if r.content else None)


def sb_rpc(token: str, fn: str, args=None):
    hdr = {"apikey": KEY, "Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    r = httpx.post(f"{SB}/rest/v1/rpc/{fn}", headers=hdr, json=args or {}, timeout=30)
    return r.status_code, (r.json() if r.content else None)


def run() -> None:
    farmer = otp_login("919999999991")
    buyer1 = otp_login("919999999992")
    buyer2 = otp_login("919999999993")
    admin = otp_login("919999999990")

    f_tok = farmer["access_token"]
    f_uid = farmer["user"]["id"]
    b1_tok = buyer1["access_token"]
    b2_tok = buyer2["access_token"]

    # Seed one temporary live tomato 100kg auction with suspicious spike pattern (2100 -> 3500 -> 3600)
    created_lid = None
    try:
        end_at = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=2)).isoformat()
        st, rows = sb_rest(f_tok, "POST", "listings", {
            "farmer_id": f_uid,
            "crop_id": "tomato",
            "quantity": 100,
            "unit": "kg",
            "quality_grade": "A",
            "expected_price": 2200,
            "min_price": 1800,
            "delivery_options": ["farm_pickup"],
            "bid_end_at": end_at,
            "description": "E2E test listing (fake-bid browser verification)",
        })
        assert st == 201 and rows, (st, rows)
        created_lid = rows[0]["id"]

        assert sb_rpc(b1_tok, "place_bid", {"p_listing_id": created_lid, "p_price": 2100, "p_quantity": 100})[0] == 200
        assert sb_rpc(b2_tok, "place_bid", {"p_listing_id": created_lid, "p_price": 3500, "p_quantity": 100})[0] == 200
        assert sb_rpc(b1_tok, "place_bid", {"p_listing_id": created_lid, "p_price": 3600, "p_quantity": 100})[0] == 200

        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)

            # 1. Verify Farmer auction view shows Suspicious Bid Alert alongside intact Live Bidding
            f_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            f_pg = f_ctx.new_page()
            f_errs = []
            f_pg.on("pageerror", lambda e: f_errs.append(str(e)))
            f_pg.goto(WEB + "/login")
            f_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(farmer)])
            f_pg.goto(f"{WEB}/listing/{created_lid}")
            f_pg.wait_for_selector("text=Suspicious Bid Alert", timeout=20000)
            body_txt = f_pg.inner_text("main")
            assert f"Auction ID: {created_lid[:8]}" in body_txt, body_txt
            assert "Buyer ID:" in body_txt, body_txt
            assert "Reason for flagging:" in body_txt, body_txt
            assert "Live bids" in body_txt, "Existing order book title missing!"
            assert not f_errs, f_errs
            f_ctx.close()
            print("  PASS Farmer auction view renders Suspicious Bid Alert + Auction/Buyer IDs + reasons + existing Order Book")

            # 2. Verify Admin Dashboard Fake-Bid Detection section + Scenario Tester + Review Modal
            a_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            a_pg = a_ctx.new_page()
            a_errs = []
            a_pg.on("pageerror", lambda e: a_errs.append(str(e)))
            a_pg.goto(WEB + "/login")
            a_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(admin)])
            a_pg.goto(WEB + "/admin")
            a_pg.wait_for_selector("text=Fake-Bid Detection", timeout=20000)
            a_pg.get_by_role("button", name="Fake-Bid Detection").click()
            a_pg.wait_for_selector("text=Total Bids Analysed", timeout=20000)
            a_pg.wait_for_selector("text=Normal Bids", timeout=20000)
            a_pg.wait_for_selector("text=Suspicious Bids", timeout=20000)
            a_pg.wait_for_selector(f"text={created_lid[:8]}", timeout=20000)

            # Dry-run Scenario Tester
            a_pg.get_by_role("button", name="Test Suspicious Scenario", exact=False).click()
            a_pg.wait_for_selector("text=100 kg Tomato", timeout=20000)

            # Admin Review Workflow on the live flagged row
            row = a_pg.locator("tbody tr", has_text=created_lid[:8]).first
            row.get_by_role("button", name="Review").click()
            dlg = a_pg.get_by_role("dialog")
            dlg.locator("select").select_option("Under Review")
            dlg.locator("textarea").fill("Playwright browser verification check")
            dlg.get_by_role("button", name="Save").click()
            a_pg.wait_for_selector("text=Admin verification status updated.", timeout=20000)
            assert not a_errs, a_errs
            a_ctx.close()
            print("  PASS Admin Fake-Bid Detection tab, dry-run tester, and review modal work cleanly")

            # 3. Mobile viewport (390px) check on Admin Fake-Bid Detection
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844})
            m_pg = m_ctx.new_page()
            m_errs = []
            m_pg.on("pageerror", lambda e: m_errs.append(str(e)))
            m_pg.goto(WEB + "/login")
            m_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(admin)])
            m_pg.goto(WEB + "/admin")
            m_pg.get_by_role("button", name="Fake-Bid Detection").click()
            m_pg.wait_for_selector("text=Total Bids Analysed", timeout=20000)
            main_sw = m_pg.evaluate("document.querySelector('main').scrollWidth")
            assert main_sw <= 390, f"Mobile horizontal overflow on Admin Fake-Bid tab: {main_sw} > 390"
            assert not m_errs, m_errs
            m_ctx.close()
            print("  PASS Mobile viewport (390px) Admin Fake-Bid Detection has 0 horizontal overflow and 0 page errors")

            browser.close()
    finally:
        if created_lid:
            sb_rpc(f_tok, "cancel_listing", {"p_listing_id": created_lid})
            from app.db import pool, service_tx
            pool.open(wait=True)
            try:
                with service_tx() as cur:
                    cur.execute("delete from listings where id = %s::uuid", (created_lid,))
            finally:
                pool.close()

    print("\nALL FAKE-BID BROWSER UI & REVIEW WORKFLOW CHECKS PASSED")


if __name__ == "__main__":
    run()
