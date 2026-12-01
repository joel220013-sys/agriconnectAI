"""Playwright browser verification for Farmer-only AgriFinance UI, responsiveness, & Buyer Portal protection."""
import json
import os
import pathlib
import sys
import time

import httpx
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from backend.app.db import pool, service_tx

SB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_ANON_KEY"]
REF = SB.split("//")[1].split(".")[0]
WEB = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173"


def otp_login(phone: str) -> dict:
    hdr = {"apikey": KEY, "Content-Type": "application/json"}
    httpx.post(f"{SB}/auth/v1/otp", headers=hdr, json={"phone": phone}, timeout=30).raise_for_status()
    r = httpx.post(
        f"{SB}/auth/v1/verify",
        headers=hdr,
        json={"type": "sms", "phone": phone, "token": "123456"},
        timeout=30,
    )
    r.raise_for_status()
    return r.json()


def cleanup_browser_records(farmer_id: str) -> None:
    pool.open()
    try:
        with service_tx() as cur:
            cur.execute("delete from agrifinance_cultivation_budgets where farmer_id = %s::uuid and variety = '__BROWSER_TEST_VAR__'", (farmer_id,))
            cur.execute("delete from agrifinance_reminders where farmer_id = %s::uuid and title = '__BROWSER_REMINDER__'", (farmer_id,))
    finally:
        pool.close()


def run() -> None:
    farmer = otp_login("919999999991")
    buyer = otp_login("919999999992")
    time.sleep(3)

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)

            # 1. Buyer Portal Isolation
            b_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            b_pg = b_ctx.new_page()
            b_errs = []
            b_pg.on("pageerror", lambda e: b_errs.append(str(e)))
            b_pg.goto(WEB + "/login")
            b_pg.evaluate(
                "([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }",
                [f"sb-{REF}-auth-token", json.dumps(buyer)],
            )
            b_pg.goto(WEB + "/")
            b_pg.wait_for_selector('a[href="/wallet"]', timeout=20000)
            assert b_pg.locator('a[href="/agrifinance"]').count() == 0, "Buyer nav leaked /agrifinance!"
            assert "AgriFinance" not in b_pg.inner_text("header"), "Buyer header leaked AgriFinance!"
            print("  PASS Buyer portal navigation & header contain zero AgriFinance links")

            b_pg.goto(WEB + "/agrifinance")
            b_pg.wait_for_selector('a[href="/wallet"]', timeout=20000)
            b_pg.wait_for_timeout(400)
            assert "/agrifinance" not in b_pg.url, f"Buyer stayed on /agrifinance URL: {b_pg.url}"
            assert "Cultivation Expense Calculator" not in b_pg.inner_text("main")
            assert not b_errs, b_errs
            b_ctx.close()
            print("  PASS Buyer visiting /agrifinance directly is redirected safely away with 0 page errors")

            # 2. Farmer Portal End-to-End Desktop Verification (all 6 tabs)
            f_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            f_pg = f_ctx.new_page()
            f_errs = []
            f_pg.on("pageerror", lambda e: f_errs.append(str(e)))
            f_pg.goto(WEB + "/login")
            f_pg.evaluate(
                "([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }",
                [f"sb-{REF}-auth-token", json.dumps(farmer)],
            )
            f_pg.goto(WEB + "/")
            f_pg.wait_for_selector('a[href="/agrifinance"]', timeout=20000)
            if f_pg.locator("header select").count() > 0:
                f_pg.locator("header select").first.select_option("en")
            f_pg.locator('a[href="/agrifinance"]').first.click()

            # Tab 1: Expense Calculator -> preview + save
            f_pg.wait_for_selector("text=Cultivation Expense Calculator", timeout=20000)
            f_pg.get_by_label("Crop variety").fill("__BROWSER_TEST_VAR__")
            f_pg.get_by_role("button", name="Generate indicative estimate", exact=True).click()
            f_pg.wait_for_selector("text=Planning estimate only", timeout=15000)
            f_pg.get_by_role("button", name="Save cultivation budget", exact=True).click()
            f_pg.wait_for_selector("text=Cultivation budget saved.", timeout=15000)

            # Tab 2: Explore Finance & Matches -> run recommendation + check 'Not available'
            f_pg.get_by_role("button", name="Explore Finance & Matches", exact=True).click()
            f_pg.wait_for_selector("text=Explore Financial Assistance", timeout=15000)
            f_pg.get_by_role("button", name="Find relevant schemes", exact=True).click()
            f_pg.wait_for_selector("text=Informational matches only", timeout=15000)

            # Tab 3: Repayment Calculator -> calculate EMI
            f_pg.get_by_role("button", name="Repayment Calculator", exact=True).click()
            f_pg.wait_for_selector("text=Loan Repayment Calculator", timeout=15000)
            f_pg.get_by_role("button", name="Calculate schedule", exact=True).click()
            f_pg.wait_for_selector("text=Assumptions & disclaimer", timeout=15000)

            # Tab 4: Documents & Connect
            f_pg.get_by_role("button", name="Documents & Connect", exact=True).click()
            f_pg.wait_for_selector("text=Financial Document Checklist", timeout=15000)
            f_pg.wait_for_selector("text=Connect with Authorized Institutions", timeout=15000)

            # Tab 5: Planning & Reminders -> add reminder
            f_pg.get_by_role("button", name="Planning & Reminders", exact=True).click()
            f_pg.wait_for_selector("text=Farm Financial Planning & Cashflow Summary", timeout=15000)
            f_pg.get_by_label("Reminder title").fill("__BROWSER_REMINDER__")
            f_pg.get_by_role("button", name="Add reminder", exact=True).click()
            f_pg.wait_for_selector("text=Reminder saved.", timeout=15000)

            # Tab 6: Financial Awareness
            f_pg.get_by_role("button", name="Financial Awareness", exact=True).click()
            f_pg.wait_for_selector("text=Financial Awareness for Farmers", timeout=15000)
            assert not f_errs, f_errs
            f_ctx.close()
            print("  PASS Farmer exercised all 6 AgriFinance tabs (Budget, Discovery/Match, EMI, Docs/Consent, Planning, Awareness)")

            # 3. Mobile Viewport 390x844 across ALL 6 tabs
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844})
            m_pg = m_ctx.new_page()
            m_errs = []
            m_pg.on("pageerror", lambda e: m_errs.append(str(e)))
            m_pg.goto(WEB + "/login")
            m_pg.evaluate(
                "([k, v]) => { localStorage.setItem(k, v); localStorage.setItem('lang', 'en') }",
                [f"sb-{REF}-auth-token", json.dumps(farmer)],
            )
            m_pg.goto(WEB + "/")
            m_pg.wait_for_selector('a.mobile-nav-link[href="/sell"]', timeout=20000)
            if m_pg.locator("header select").count() > 0:
                m_pg.locator("header select").first.select_option("en")
            baseline_sw = m_pg.evaluate("document.documentElement.scrollWidth")

            m_pg.goto(WEB + "/agrifinance")
            m_pg.wait_for_selector("text=Cultivation Expense Calculator", timeout=20000)
            for tab_name in (
                "Expense Calculator",
                "Explore Finance & Matches",
                "Repayment Calculator",
                "Documents & Connect",
                "Planning & Reminders",
                "Financial Awareness",
            ):
                m_pg.get_by_role("button", name=tab_name, exact=True).click()
                m_pg.wait_for_timeout(200)
                main_sw = m_pg.evaluate("document.querySelector('main').scrollWidth")
                doc_sw = m_pg.evaluate("document.documentElement.scrollWidth")
                assert main_sw <= 390, f"Mobile <main> horizontal overflow on tab {tab_name}: {main_sw} > 390"
                assert doc_sw <= baseline_sw, f"Mobile doc scrollWidth grew on tab {tab_name}: {doc_sw} > {baseline_sw}"
            assert not m_errs, m_errs
            m_ctx.close()
            print("  PASS Mobile viewport (390px) <main> has 0 horizontal overflow across all 6 tabs")

            browser.close()
    finally:
        cleanup_browser_records(farmer["user"]["id"])
        print("  PASS Cleaned up synthetic browser AgriFinance test records")

    print("\nALL AGRIFINANCE BROWSER UI & RBAC CHECKS PASSED")


if __name__ == "__main__":
    run()
