"""Playwright browser verification for Farmer-only AgriShield UI, responsiveness, & Buyer Portal protection."""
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
TEST_FARM_NAME = "__BROWSER_TEST_AGRISHIELD_PLOT__"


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


def cleanup_browser_farms() -> None:
    pool.open()
    try:
        with service_tx() as cur:
            cur.execute("select id::text from agrishield_farms where farm_name = %s", (TEST_FARM_NAME,))
            fids = [r["id"] for r in cur.fetchall()]
            for fid in fids:
                cur.execute("delete from agrishield_alerts where farm_id = %s::uuid", (fid,))
                cur.execute("delete from agrishield_risk_assessments where farm_id = %s::uuid", (fid,))
                cur.execute("delete from agrishield_satellite_observations where farm_id = %s::uuid", (fid,))
                cur.execute("delete from agrishield_soil_observations where farm_id = %s::uuid", (fid,))
                cur.execute("delete from agrishield_crop_records where farm_id = %s::uuid", (fid,))
                cur.execute("delete from agrishield_farms where id = %s::uuid", (fid,))
                cur.execute("delete from notifications where data->>'farm_id' = %s", (fid,))
    finally:
        pool.close()


def run() -> None:
    farmer = otp_login("919999999991")
    buyer = otp_login("919999999992")
    time.sleep(3)

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)

            # 1. Buyer portal isolation check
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
            assert b_pg.locator('a[href="/agrishield"]').count() == 0, "Buyer nav leaked /agrishield!"
            assert "AgriShield" not in b_pg.inner_text("header"), "Buyer header leaked AgriShield!"
            print("  PASS Buyer portal navigation & header contain zero AgriShield links")

            # Direct URL access by Buyer must redirect safely away from AgriShield
            b_pg.goto(WEB + "/agrishield")
            b_pg.wait_for_selector('a[href="/wallet"]', timeout=20000)
            b_pg.wait_for_timeout(400)
            assert "/agrishield" not in b_pg.url, f"Buyer stayed on /agrishield URL: {b_pg.url}"
            assert "agrishield-weather-heading" not in b_pg.content(), "Buyer saw AgriShield main content!"
            assert not b_errs, b_errs
            b_ctx.close()
            print("  PASS Buyer visiting /agrishield directly is redirected safely away with 0 page errors")

            # 2. Farmer portal Desktop end-to-end verification (create farm, add crop, weather 3d/14d, soil log)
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
            f_pg.wait_for_selector('a[href="/agrishield"]', timeout=20000)
            if f_pg.locator("header select").count() > 0:
                f_pg.locator("header select").first.select_option("en")
            f_pg.locator('a[href="/agrishield"]').first.click()
            f_pg.wait_for_selector("#agrishield-setup-heading", timeout=20000)

            # Switch to new farm plot if another plot exists, else create directly
            if f_pg.get_by_role("button", name="+ Add another plot", exact=True).count() > 0:
                f_pg.get_by_role("button", name="+ Add another plot", exact=True).click()
            f_pg.get_by_label("Farm plot name").fill(TEST_FARM_NAME)
            f_pg.get_by_label("State").fill("Karnataka")
            f_pg.get_by_label("District").fill("Mandya")
            f_pg.get_by_label("Village / Town").fill("Kirugavalu")
            f_pg.get_by_role("button", name="Save new farm", exact=True).click()
            f_pg.wait_for_selector("text=Farm profile saved.", timeout=30000)

            # Add crop and verify intelligence sections load
            f_pg.get_by_role("button", name="Add crop to AgriShield", exact=True).click()
            f_pg.wait_for_selector("text=Crop registered for risk monitoring.", timeout=20000)

            f_pg.wait_for_selector("#agrishield-weather-heading", timeout=20000)
            f_pg.wait_for_selector("text=Recent Historical Climate Baseline", timeout=20000)
            f_pg.wait_for_selector("text=Soil Conditions & Public Satellite Indicators", timeout=20000)
            f_pg.wait_for_selector("text=Predictive Risk & Data Transparency", timeout=20000)

            # Toggle 14-Day forecast & log field soil observation
            f_pg.get_by_role("button", name="14-Day", exact=True).click()
            f_pg.wait_for_selector("text=Extended Outlook (14 Days)", timeout=10000)
            f_pg.get_by_role("button", name="Log field check", exact=True).click()
            f_pg.get_by_label("Observed moisture (%)").fill("36.5")
            f_pg.get_by_role("button", name="Save observation", exact=True).click()
            f_pg.wait_for_selector("text=Field soil observation logged.", timeout=20000)
            f_pg.get_by_role("button", name="3-Day", exact=True).click()
            assert not f_errs, f_errs
            f_ctx.close()
            print("  PASS Farmer created plot, added crop, toggled 3d/14d weather, checked Historical/Satellite & logged Soil")

            # 3. Mobile viewport responsive check (390x844) while test farm exists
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
            baseline_sw = m_pg.evaluate("document.documentElement.scrollWidth")

            m_pg.goto(WEB + "/agrishield")
            m_pg.wait_for_selector("#agrishield-weather-heading", timeout=30000)
            main_sw = m_pg.evaluate("document.querySelector('main').scrollWidth")
            doc_sw = m_pg.evaluate("document.documentElement.scrollWidth")
            assert main_sw <= 390, f"Mobile <main> horizontal overflow on /agrishield: {main_sw} > 390"
            assert doc_sw <= baseline_sw, f"Mobile doc scrollWidth grew on /agrishield: {doc_sw} > {baseline_sw}"
            assert not m_errs, m_errs
            m_ctx.close()
            print("  PASS Mobile viewport (390px) <main> has 0 horizontal overflow and 0 page errors")

            browser.close()
    finally:
        cleanup_browser_farms()
        print("  PASS Cleaned up synthetic browser test plot")

    print("\nALL AGRISHIELD BROWSER UI & RBAC CHECKS PASSED")


if __name__ == "__main__":
    run()
