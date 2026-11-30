"""Playwright browser check verifying Farmer-only AgriMachine UI & Buyer Portal protection."""
import json
import os
import pathlib
import sys

import httpx
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

load_dotenv(pathlib.Path(__file__).resolve().parents[2] / ".env")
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


def run() -> None:
    farmer = otp_login("919999999991")
    buyer = otp_login("919999999992")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)

        # 1. Buyer portal verification
        b_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
        b_pg = b_ctx.new_page()
        b_errs = []
        b_pg.on("pageerror", lambda e: b_errs.append(str(e)))
        b_pg.goto(WEB + "/login")
        b_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(buyer)])
        b_pg.goto(WEB + "/")
        b_pg.wait_for_selector("text=Available balance", timeout=20000)
        assert b_pg.locator('a[href="/machinery"]').count() == 0, "Buyer nav leaked /machinery link!"
        assert "AgriMachine" not in b_pg.inner_text("header"), "Buyer header contains AgriMachine!"
        print("  PASS Buyer portal navigation & dashboard contain zero AgriMachine links")

        # Direct URL access by Buyer must be denied
        b_pg.goto(WEB + "/machinery")
        b_pg.wait_for_selector("text=Farmer Portal Only", timeout=20000)
        assert "John Deere" not in b_pg.inner_text("main"), "Buyer saw equipment cards!"
        assert not b_errs, b_errs
        b_ctx.close()
        print("  PASS Buyer visiting /machinery directly sees explicit 403 Farmer Portal Only denial")

        # 2. Farmer portal verification (all tabs + owner switcher + mobile)
        f_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
        f_pg = f_ctx.new_page()
        f_errs = []
        f_pg.on("pageerror", lambda e: f_errs.append(str(e)))
        f_pg.goto(WEB + "/login")
        f_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(farmer)])
        f_pg.goto(WEB + "/")
        f_pg.wait_for_selector('a[href="/machinery"]', timeout=20000)
        f_pg.locator('a[href="/machinery"]').first.click()
        f_pg.wait_for_selector("text=AgriMachine Sharing Network", timeout=20000)
        f_pg.wait_for_selector("text=John Deere 5050D Tractor", timeout=20000)
        for tab_label in ("Nearby Equipment", "Book Equipment", "Find Operators", "My Bookings", "My Equipment", "Rental Earnings", "Maintenance Records"):
            f_pg.get_by_role("button", name=tab_label, exact=True).click()
            f_pg.wait_for_timeout(300)
        assert not f_errs, f_errs
        f_ctx.close()
        print("  PASS Farmer portal renders AgriMachine Sharing Network and all 8 tabs with 0 page errors")

        # 3. Mobile viewport responsive sanity check (Farmer across all 8 tabs)
        m_ctx = browser.new_context(viewport={"width": 390, "height": 844})
        m_pg = m_ctx.new_page()
        m_errs = []
        m_pg.on("pageerror", lambda e: m_errs.append(str(e)))
        m_pg.goto(WEB + "/login")
        m_pg.evaluate("([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }", [f"sb-{REF}-auth-token", json.dumps(farmer)])
        m_pg.goto(WEB + "/")
        m_pg.wait_for_selector("text=Active listings", timeout=20000)
        baseline_sw = m_pg.evaluate("document.documentElement.scrollWidth")

        m_pg.goto(WEB + "/machinery")
        m_pg.wait_for_selector("text=John Deere 5050D Tractor", timeout=20000)
        m_nav = m_pg.locator("main nav").first
        for tab_label in ("Find Equipment", "Nearby Equipment", "Book Equipment", "Find Operators", "My Bookings", "My Equipment", "Rental Earnings", "Maintenance Records"):
            m_nav.get_by_role("button", name=tab_label, exact=True).click()
            m_pg.wait_for_timeout(200)
            main_sw = m_pg.evaluate("document.querySelector('main').scrollWidth")
            doc_sw = m_pg.evaluate("document.documentElement.scrollWidth")
            assert main_sw <= 390, f"Mobile <main> horizontal overflow on tab {tab_label}: {main_sw} > 390"
            assert doc_sw <= baseline_sw, f"Mobile doc scrollWidth grew on tab {tab_label}: {doc_sw} > {baseline_sw}"
        assert not m_errs, m_errs
        m_ctx.close()
        print("  PASS Mobile viewport (390px) <main> has 0 horizontal overflow across all 8 tabs and 0 page errors")

        browser.close()
    print("\nALL AGRIMACHINE BROWSER UI & RBAC CHECKS PASSED")


if __name__ == "__main__":
    run()
