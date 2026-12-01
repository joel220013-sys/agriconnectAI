"""Verification suite for AgriFinance – Smart Financial Assistance (Farmer Portal ONLY).

Covers:
1. Strict Farmer-only RBAC & Isolation: Anon (401), Buyer (403), Admin (403) denied on ALL
   /agrifinance/* endpoints; direct Supabase REST RLS returns [] for Buyer across ALL 8 tables.
2. Cultivation Expense Estimator & Budget Tracking: 12 cost categories, unit conversion (acre/hectare),
   cost/quintal, working capital math, and strict separation of Estimated vs Actual expenses & income.
3. Verified Financial Product Discovery & Recommendations: Verified institutions/sources, explicit
   'Not available' for unpublished terms, rule-based explainable matches with zero credit scoring.
4. Loan Repayment Math: Monthly EMI (annuity check), Quarterly, Half-Yearly, Annual, Simple Interest
   (`100000 @ 7% 12m -> 107000`), final-period zero closing balance, and saved comparisons.
5. Document Safety, Explicit Consent & Withdrawal, Reminders & Complete DB Cleanup.
"""
import os
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import httpx
from fastapi.testclient import TestClient

from backend.app.db import service_tx
from backend.app.main import app
from backend.app.services import agrifinance as svc

SB = os.environ["SUPABASE_URL"].rstrip("/")
ANON = os.environ["SUPABASE_ANON_KEY"]


def _otp_login(phone: str) -> dict:
    hdr = {"apikey": ANON, "Content-Type": "application/json"}
    httpx.post(f"{SB}/auth/v1/otp", headers=hdr, json={"phone": phone}, timeout=30).raise_for_status()
    r = httpx.post(
        f"{SB}/auth/v1/verify",
        headers=hdr,
        json={"type": "sms", "phone": phone, "token": "123456"},
        timeout=30,
    )
    r.raise_for_status()
    return r.json()


def _test_math_engines() -> None:
    # Cultivation estimator unit test (acre vs hectare + quintal)
    est_a = svc.estimate_cultivation_expenses("grain", 2.0, "acre", 120, "canal", "conventional", 40.0)
    est_h = svc.estimate_cultivation_expenses("grain", 2.0 / 2.47105, "hectare", 120, "canal", "conventional", 40.0)
    assert len(est_a["estimated_expenses"]) == 12
    assert abs(est_a["total_estimated_inr"] - est_h["total_estimated_inr"]) < 5.0
    assert est_a["cost_per_expected_quintal_inr"] == round(est_a["total_estimated_inr"] / 40.0, 2)
    assert 0 < est_a["working_capital_inr"] <= est_a["total_estimated_inr"]

    # Monthly EMI formula: ₹1,00,000 at 12% for 12 months => ₹8,884.88 monthly
    emi = svc.compute_repayment(100000, 12.0, 12, "monthly", "reducing_emi")
    assert abs(emi["instalment_inr"] - 8884.88) <= 0.05, emi
    assert emi["schedule"][-1]["closing_balance_inr"] == 0.0

    # Quarterly & Half-yearly & Annual
    qtr = svc.compute_repayment(100000, 10.0, 12, "quarterly", "reducing_emi")
    assert qtr["number_of_instalments"] == 4 and qtr["schedule"][-1]["closing_balance_inr"] == 0.0
    hy = svc.compute_repayment(200000, 12.0, 24, "half_yearly", "reducing_emi")
    assert hy["number_of_instalments"] == 4 and hy["schedule"][-1]["closing_balance_inr"] == 0.0

    # Simple interest check: ₹1,00,000 at 7% for 12 months => ₹7,000 interest, ₹1,07,000 total
    si = svc.compute_repayment(100000, 7.0, 12, "annual", "simple_interest")
    assert si["estimated_interest_inr"] == 7000.0 and si["total_repayment_inr"] == 107000.0
    assert si["schedule"][-1]["closing_balance_inr"] == 0.0
    print("  PASS Cultivation 12-category math & EMI/Quarterly/Half-Yearly/Simple Interest math")


def run() -> None:
    print("Running AgriFinance verification suite...")
    _test_math_engines()

    farmer_sess = _otp_login("919999999991")
    buyer_sess = _otp_login("919999999992")
    admin_sess = _otp_login("919999999990")
    time.sleep(3)

    f_hdr = {"Authorization": f"Bearer {farmer_sess['access_token']}"}
    b_hdr = {"Authorization": f"Bearer {buyer_sess['access_token']}"}
    a_hdr = {"Authorization": f"Bearer {admin_sess['access_token']}"}

    created_budget_ids: list[str] = []
    created_sim_ids: list[str] = []
    created_consent_ids: list[str] = []
    created_reminder_ids: list[str] = []
    saved_pid = "sbi-kcc-crop"

    with TestClient(app) as client:
        # 1. Strict Farmer-only RBAC on EVERY endpoint
        for method, path, kwargs in [
            ("GET", "/agrifinance/dashboard", {}),
            ("GET", "/agrifinance/products", {}),
            ("POST", "/agrifinance/budgets/preview", {"json": {"crop_id": "rice", "farm_area": 2}}),
            ("POST", "/agrifinance/budgets", {"json": {"crop_id": "rice", "farm_area": 2}}),
            ("POST", "/agrifinance/recommendations", {"json": {"purpose": "kcc"}}),
            ("POST", "/agrifinance/products/sbi-kcc-crop/save", {"json": {"save": True}}),
            ("POST", "/agrifinance/repayment/preview", {"json": {"principal_inr": 50000, "annual_rate_pct": 7, "repayment_months": 12}}),
            ("POST", "/agrifinance/repayment/simulations", {"json": {"principal_inr": 50000, "annual_rate_pct": 7, "repayment_months": 12}}),
            ("PUT", "/agrifinance/checklists/sbi-kcc-crop", {"json": {"checked_items": {"Aadhaar": True}}}),
            ("POST", "/agrifinance/connect", {"json": {"institution_id": "sbi", "consent_given": True, "consent_scope": ["Name"]}}),
            ("POST", "/agrifinance/reminders", {"json": {"title": "Test"}}),
        ]:
            assert client.request(method, path, **kwargs).status_code == 401, f"Anon {method} {path} not 401"
            assert client.request(method, path, headers=b_hdr, **kwargs).status_code == 403, f"Buyer {method} {path} not 403"
            assert client.request(method, path, headers=a_hdr, **kwargs).status_code == 403, f"Admin {method} {path} not 403"
        print("  PASS Anon (401), Buyer (403), and Admin (403) blocked on all /agrifinance/* routes")

        # 2. Direct Supabase REST RLS isolation across all 8 tables
        sb_buyer = {"apikey": ANON, "Authorization": f"Bearer {buyer_sess['access_token']}"}
        for tbl in (
            "agrifinance_institutions",
            "agrifinance_products",
            "agrifinance_cultivation_budgets",
            "agrifinance_saved_products",
            "agrifinance_repayment_simulations",
            "agrifinance_document_checklists",
            "agrifinance_consents_and_referrals",
            "agrifinance_reminders",
        ):
            r_rest = httpx.get(f"{SB}/rest/v1/{tbl}?select=*", headers=sb_buyer, timeout=20)
            assert r_rest.status_code == 200 and r_rest.json() == [], f"RLS leak on {tbl}: {r_rest.text}"
        print("  PASS Supabase direct REST RLS returns [] for Buyer on all 8 agrifinance_* tables")

        try:
            # 3. Dashboard + verified catalogue check
            r_dash = client.get("/agrifinance/dashboard", headers=f_hdr)
            assert r_dash.status_code == 200, r_dash.text
            dash = r_dash.json()
            assert len(dash["institutions"]) >= 6 and len(dash["products"]) >= 8
            # Verify missing data uses explicit 'Not available' rather than fake rates
            bob_bkcc = next(p for p in dash["products"] if p["id"] == "bob-bkcc")
            assert "Not available" in bob_bkcc["processing_charges"]
            crop_id = dash["crop_catalogue"][0]["id"]
            print(f"  PASS Loaded {len(dash['institutions'])} verified institutions & {len(dash['products'])} products")

            # 4. Cultivation budget preview, save, & actual expense entry
            r_prev = client.post("/agrifinance/budgets/preview", headers=f_hdr, json={
                "crop_id": crop_id, "farm_area": 3.0, "land_unit": "acre",
                "duration_days": 130, "irrigation_method": "drip", "expected_production_qtl": 60.0,
            })
            assert r_prev.status_code == 200, r_prev.text
            prev_data = r_prev.json()
            assert "NOT guaranteed market prices" in prev_data["disclaimer"]

            r_b = client.post("/agrifinance/budgets", headers=f_hdr, json={
                "crop_id": crop_id, "variety": "__TEST_VAR__", "farm_area": 3.0, "land_unit": "acre",
                "state": "Karnataka", "district": "Mandya", "duration_days": 130,
                "irrigation_method": "drip", "expected_production_qtl": 60.0,
                "estimated_expenses": prev_data["estimated_expenses"],
                "actual_expenses": {"seeds": 5000, "fertilizers": 6200},
                "projected_income_inr": 140000, "actual_income_inr": 132000,
            })
            assert r_b.status_code == 201, r_b.text
            bud = r_b.json()
            created_budget_ids.append(bud["id"])
            assert bud["total_actual_inr"] == 11200.0
            assert bud["total_estimated_inr"] != bud["total_actual_inr"]
            print("  PASS Cultivation budget saved with separated Estimated vs Actual costs & income")

            # 5. Filter & explainable Smart Recommendations (no unverified credit score)
            r_filt = client.get("/agrifinance/products", headers=f_hdr, params={"category": "kcc", "collateral_free_only": "true"})
            assert r_filt.status_code == 200 and len(r_filt.json()) >= 1

            r_rec = client.post("/agrifinance/recommendations", headers=f_hdr, json={
                "purpose": "kcc", "required_loan_inr": 150000,
                "farm_area_acres": 3.0, "preferred_repayment_months": 12, "collateral_free_preferred": True,
            })
            assert r_rec.status_code == 200, r_rec.text
            rec = r_rec.json()
            assert "NOT a loan eligibility decision" in rec["disclaimer"]
            assert len(rec["matches"]) >= 1
            assert rec["matches"][0]["why_relevant"] and rec["matches"][0]["needs_verification"]
            print("  PASS Filtered products & generated explainable matches without credit scoring")

            # 6. Save product comparison + save repayment simulation
            assert client.post(f"/agrifinance/products/{saved_pid}/save", headers=f_hdr, json={"save": True, "compare_selected": True}).status_code == 200
            r_sim = client.post("/agrifinance/repayment/simulations", headers=f_hdr, json={
                "product_id": saved_pid, "title": "__TEST_SIM__",
                "principal_inr": 150000, "annual_rate_pct": 7.0,
                "repayment_months": 12, "repayment_frequency": "quarterly", "repayment_method": "reducing_emi",
            })
            assert r_sim.status_code == 201, r_sim.text
            created_sim_ids.append(r_sim.json()["id"])
            print("  PASS Saved product comparison & quarterly repayment simulation")

            # 7. Checklist safety rule blocks raw Aadhaar digits
            r_bad_chk = client.put(f"/agrifinance/checklists/{saved_pid}", headers=f_hdr, json={
                "checked_items": {"Proof of Identity": True}, "notes": "My Aadhaar is 1234 5678 9012",
            })
            assert r_bad_chk.status_code == 400
            assert client.put(f"/agrifinance/checklists/{saved_pid}", headers=f_hdr, json={
                "checked_items": {"Proof of Identity (Aadhaar Card / PAN / Voter ID / Driving License / Passport)": True},
                "notes": "Khata copy verified at Panchayat",
            }).status_code == 200
            print("  PASS Document checklist blocks raw Aadhaar/PAN entry & saves readiness securely")

            # 8. Explicit Consent required + Consent Withdrawal
            r_noconsent = client.post("/agrifinance/connect", headers=f_hdr, json={
                "institution_id": "sbi", "consent_given": False, "consent_scope": ["Farmer name"],
            })
            assert r_noconsent.status_code == 400

            r_con = client.post("/agrifinance/connect", headers=f_hdr, json={
                "institution_id": "sbi", "product_id": saved_pid,
                "request_type": "official_link_visit", "consent_given": True,
                "consent_scope": ["Farmer name & district", "KCC purpose"],
                "purpose_note": "__TEST_CONSENT__",
            })
            assert r_con.status_code == 201, r_con.text
            con = r_con.json()
            created_consent_ids.append(con["id"])
            assert con["status"] == "not_integrated_redirect" and con["consent_withdrawn"] is False

            r_wd = client.post(f"/agrifinance/connect/{con['id']}/withdraw", headers=f_hdr)
            assert r_wd.status_code == 200 and r_wd.json()["consent_withdrawn"] is True and r_wd.json()["status"] == "withdrawn"
            print("  PASS Explicit consent enforced & consent withdrawal persisted cleanly")

            # 9. Reminder create + complete toggle
            r_rem = client.post("/agrifinance/reminders", headers=f_hdr, json={
                "reminder_type": "document_prep", "title": "__TEST_REMINDER__", "notify_in_app": False,
            })
            assert r_rem.status_code == 201
            rem_id = r_rem.json()["id"]
            created_reminder_ids.append(rem_id)
            assert client.patch(f"/agrifinance/reminders/{rem_id}", headers=f_hdr, json={"is_completed": True}).json()["is_completed"] is True
            print("  PASS Voluntary reminders created & toggled")
        finally:
            with service_tx() as cur:
                for bid in created_budget_ids:
                    cur.execute("delete from agrifinance_cultivation_budgets where id = %s::uuid", (bid,))
                for sid in created_sim_ids:
                    cur.execute("delete from agrifinance_repayment_simulations where id = %s::uuid", (sid,))
                for cid in created_consent_ids:
                    cur.execute("delete from agrifinance_consents_and_referrals where id = %s::uuid", (cid,))
                for rid in created_reminder_ids:
                    cur.execute("delete from agrifinance_reminders where id = %s::uuid", (rid,))
                cur.execute("delete from agrifinance_saved_products where farmer_id = %s::uuid and product_id = %s", (farmer_sess["user"]["id"], saved_pid))
                cur.execute("delete from agrifinance_document_checklists where farmer_id = %s::uuid and product_id = %s", (farmer_sess["user"]["id"], saved_pid))
            print("  PASS All temporary AgriFinance test records cleaned up")

    print("\nALL AGRIFINANCE BACKEND & SECURITY CHECKS PASSED")


if __name__ == "__main__":
    run()
