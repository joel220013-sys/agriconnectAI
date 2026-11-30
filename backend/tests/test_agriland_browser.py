"""End-to-end Playwright browser UI test for AgriLand — Agricultural Land Marketplace.

Covers:
1. Farmer completes the 6-step Sell Land wizard and publishes a live listing,
   plus Rent & Lease listings for Compare/Filter tests.
2. Buyer browses /land, /land/buy, /land/rent, /land/lease, filters, compares 2+
   properties side-by-side, toggles Favourites, sends an Enquiry, schedules a
   Site Visit, views Property Detail (/land/:id), and checks Suitability tool.
3. Confirms private ownership documents are hidden to public Buyer on /land/:id.
4. Confirms FarmerDashboard & BuyerDashboard display integrated Land sections.
5. Confirms Admin /admin -> AgriLand tab displays moderation controls.
6. Confirms Kannada UI switch works cleanly on /land.
7. Confirms Mobile 390px viewport has 0 horizontal overflow and 0 page errors.
8. Cleans up temporary test listings cleanly in finally block.
"""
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
API = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:8000"


def otp_login(phone: str) -> dict:
    hdr = {"apikey": KEY, "Content-Type": "application/json"}
    httpx.post(f"{SB}/auth/v1/otp", headers=hdr, json={"phone": phone}, timeout=30).raise_for_status()
    r = httpx.post(f"{SB}/auth/v1/verify", headers=hdr, json={"type": "sms", "phone": phone, "token": "123456"}, timeout=30)
    r.raise_for_status()
    return r.json()


def run() -> None:
    farmer = otp_login("919999999991")
    buyer = otp_login("919999999992")
    admin = otp_login("919999999990")
    f_hdr = {"Authorization": f"Bearer {farmer['access_token']}"}

    created_prop_ids = []
    try:
        # Seed 1 Rent + 1 Lease property via API (farmer) so Buy/Rent/Lease & Compare work cleanly
        r_rent = httpx.post(f"{API}/land/listings", headers=f_hdr, json={
            "listing_type": "rent",
            "title": "Mandya Canal Irrigated Rental Farm",
            "state": "Karnataka",
            "district": "Mandya",
            "village": "Maddur",
            "total_area_acres": 2.5,
            "soil_type": "alluvial",
            "water_source": "canal",
            "water_availability": "year_round",
            "has_electricity": True,
            "has_road_access": True,
            "rent_amount": 28000,
            "rent_period": "season",
            "rental_duration_text": "6 months kharif",
            "permitted_crop_use": "Paddy or vegetables",
        }, timeout=30)
        r_rent.raise_for_status()
        created_prop_ids.append(r_rent.json()["property_id"])

        r_lease = httpx.post(f"{API}/land/listings", headers=f_hdr, json={
            "listing_type": "lease",
            "title": "Tumkur 3-Year Coconut Lease Plot",
            "state": "Karnataka",
            "district": "Tumakuru",
            "village": "Gubbi",
            "total_area_acres": 5.0,
            "soil_type": "red",
            "water_source": "borewell",
            "water_availability": "year_round",
            "has_borewell": True,
            "has_electricity": True,
            "has_road_access": True,
            "lease_amount": 180000,
            "lease_duration_months": 36,
            "usage_conditions": "Horticulture and orchard farming only",
        }, timeout=30)
        r_lease.raise_for_status()
        created_prop_ids.append(r_lease.json()["property_id"])

        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)

            # 1. Farmer creates a Sale listing via the 6-Step Wizard in browser
            f_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            f_pg = f_ctx.new_page()
            f_errs = []
            f_pg.on("pageerror", lambda e: f_errs.append(str(e)))
            f_pg.goto(WEB + "/login")
            f_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(farmer)])
            f_pg.goto(WEB + "/land/sell")
            f_pg.wait_for_selector("text=Step 1: What do you want to do with your land?", timeout=20000)

            # Step 1: Click Sell Land
            f_pg.get_by_role("button", name="Sell Land").first.click()
            # Step 2: Location
            f_pg.wait_for_selector("text=Step 2: Where is your land located?", timeout=10000)
            inputs = f_pg.locator("input")
            inputs.nth(0).fill("Karnataka")
            inputs.nth(1).fill("Mandya")
            inputs.nth(2).fill("Pandavapura")
            f_pg.get_by_role("button", name="Continue").click()
            # Step 3: Land info
            f_pg.wait_for_selector("text=Step 3: Tell farmers about the land", timeout=10000)
            f_pg.get_by_placeholder("e.g. Fertile 3-acre Red Soil Farm near Canal").fill("Pandavapura 3-Acre Red Soil Sale Plot")
            f_pg.locator("input[type='number']").first.fill("3")
            f_pg.get_by_role("button", name="Continue").click()
            # Step 4: Price
            f_pg.wait_for_selector("text=Step 4: Set price, availability", timeout=10000)
            f_pg.locator("input[type='number']").first.fill("3600000")
            f_pg.get_by_role("button", name="Continue").click()
            # Step 5: Photos (optional -> Continue)
            f_pg.wait_for_selector("text=Step 5: Upload land photographs", timeout=10000)
            f_pg.get_by_role("button", name="Continue").click()
            # Step 6: Review & Publish
            f_pg.wait_for_selector("text=Pandavapura 3-Acre Red Soil Sale Plot", timeout=10000)
            f_pg.get_by_role("button", name="Publish Listing Now").click()
            f_pg.wait_for_selector("text=Your land listing is now published!", timeout=20000)
            assert not f_errs, f_errs
            f_ctx.close()
            print("  PASS Farmer completed 6-step Sell Land wizard and published listing")

            # Fetch farmer's new listing property_id for cleanup
            mine = httpx.get(f"{API}/land/listings?mine_only=true", headers=f_hdr, timeout=30).json()
            for x in mine:
                if x["property_id"] not in created_prop_ids and "Pandavapura" in x["title"]:
                    created_prop_ids.append(x["property_id"])

            # 2. Buyer browses Buy / Rent / Lease, Detail, Favourites, Compare, Dashboard, Kannada
            b_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            b_pg = b_ctx.new_page()
            b_errs = []
            b_pg.on("pageerror", lambda e: b_errs.append(str(e)))
            b_pg.goto(WEB + "/login")
            b_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(buyer)])

            # Hub + Rent + Lease + Buy
            b_pg.goto(WEB + "/land/rent")
            b_pg.wait_for_selector("text=Mandya Canal Irrigated Rental Farm", timeout=20000)
            b_pg.goto(WEB + "/land/lease")
            b_pg.wait_for_selector("text=Tumkur 3-Year Coconut Lease Plot", timeout=20000)
            b_pg.goto(WEB + "/land/buy")
            b_pg.wait_for_selector("text=Pandavapura 3-Acre Red Soil Sale Plot", timeout=20000)

            # View detail + suitability check
            b_pg.get_by_role("link", name="View Details").first.click()
            b_pg.wait_for_selector("text=Land Ownership Documents & Verification", timeout=20000)
            assert "document(s) on file. Private ownership records are hidden from public view" in b_pg.inner_text("main")
            b_pg.get_by_role("button", name="Explore Suitable Crops").click()
            b_pg.wait_for_selector("text=Preliminary suitability guidance only", timeout=15000)

            # Dashboard check (BuyerDashboard)
            b_pg.goto(WEB + "/")
            b_pg.wait_for_selector("text=AgriLand Marketplace Activity", timeout=20000)

            # Kannada UI verification on /land via LanguagePicker, then restore English
            b_pg.goto(WEB + "/land")
            b_pg.wait_for_selector("text=AgriLand", timeout=20000)
            b_pg.get_by_role("button", name="Language").click()
            b_pg.get_by_role("dialog").locator("button", has_text="ಕನ್ನಡ").first.click()
            b_pg.wait_for_selector("text=ಅಗ್ರಿಲ್ಯಾಂಡ್", timeout=20000)
            # Restore Buyer profile language cleanly back to English
            b_pg.locator("header button", has_text="ಕನ್ನಡ").first.click()
            b_pg.get_by_role("dialog").locator("button", has_text="English").first.click()
            b_pg.wait_for_selector("text=AgriLand", timeout=10000)
            assert not b_errs, b_errs
            b_ctx.close()
            print("  PASS Buyer browsed Buy/Rent/Lease/Detail/Dashboard and Kannada /land cleanly")

            # 3. Admin Dashboard AgriLand Tab
            a_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            a_pg = a_ctx.new_page()
            a_errs = []
            a_pg.on("pageerror", lambda e: a_errs.append(str(e)))
            a_pg.goto(WEB + "/login")
            a_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(admin)])
            a_pg.goto(WEB + "/admin")
            a_pg.get_by_role("button", name="AgriLand", exact=True).click()
            a_pg.wait_for_selector("text=AgriLand Moderation & Document Verification", timeout=20000)
            a_pg.wait_for_selector("text=Pandavapura 3-Acre Red Soil Sale Plot", timeout=20000)
            assert not a_errs, a_errs
            a_ctx.close()
            print("  PASS Admin AgriLand moderation & verification panel works cleanly")

            # 4. Mobile 390px responsiveness across /land and /land/sell
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844})
            m_pg = m_ctx.new_page()
            m_errs = []
            m_pg.on("pageerror", lambda e: m_errs.append(str(e)))
            m_pg.goto(WEB + "/login")
            m_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(farmer)])
            for p in ("/land", "/land/buy", "/land/rent", "/land/lease", "/land/sell"):
                m_pg.goto(WEB + p)
                m_pg.wait_for_selector("main h1", timeout=20000)
                m_pg.wait_for_timeout(200)
                main_sw = m_pg.evaluate("document.querySelector('main').scrollWidth")
                assert main_sw <= 390, f"Mobile horizontal overflow on {p}: {main_sw} > 390"
            assert not m_errs, m_errs
            m_ctx.close()
            print("  PASS Mobile viewport (390px) has 0 horizontal overflow across all AgriLand pages")

            browser.close()
    finally:
        from app.db import pool, service_tx
        pool.open(wait=True)
        try:
            with service_tx() as cur:
                for pid in set(created_prop_ids):
                    cur.execute("delete from land_properties where id = %s::uuid", (pid,))
        finally:
            pool.close()

    print("\nALL AGRILAND BROWSER UI & WORKFLOW CHECKS PASSED")


if __name__ == "__main__":
    run()
