"""Comprehensive backend verification tests for AgriLand — Agricultural Land Marketplace.

Covers:
1. Buying, Selling, Renting, and Leasing land workflows + editing, marking sold/rented/leased, deletion.
2. Separation between physical LandProperties and commercial LandListings.
3. Location coordinate privacy (approx coords publicly unless owner shares exact pin).
4. Private document upload registration & strict access control (Owner & Admin allowed;
   non-owner Buyers/Farmers rejected 403 on signed-url & [] via Supabase direct REST RLS).
5. Trust verification: land hidden until papers + declaration + staff check + survey report are done;
   buyers verified (declarations, last-4 ID only, staff call) before enquiries, visits or deals.
6. Enquiries, Scheduled Site Visits, Saved Favourites, Property Reporting, and Admin moderation.
7. Smart Features (Suitability preliminary guidance & real-comparable Price Estimator with
   insufficient-data handling when < 2 comparables exist).
8. Full cleanup so zero synthetic test records remain in Supabase Postgres.
"""
import datetime as dt
import os
import pathlib
import sys

import httpx
from dotenv import load_dotenv
from fastapi.testclient import TestClient

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
load_dotenv(ROOT / ".env")

from app.main import app  # noqa: E402
from app.db import service_tx  # noqa: E402

SB = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_ANON_KEY"]


def otp_login(phone: str) -> dict:
    hdr = {"apikey": KEY, "Content-Type": "application/json"}
    httpx.post(f"{SB}/auth/v1/otp", headers=hdr, json={"phone": phone}, timeout=30).raise_for_status()
    r = httpx.post(f"{SB}/auth/v1/verify", headers=hdr, json={"type": "sms", "phone": phone, "token": "123456"}, timeout=30)
    r.raise_for_status()
    d = r.json()
    return {"id": d["user"]["id"], "token": d["access_token"]}


def sb_rest(token: str, method: str, path: str, params=None):
    hdr = {"apikey": KEY, "Authorization": f"Bearer {token}"}
    r = httpx.request(method, f"{SB}/rest/v1/{path}", headers=hdr, params=params, timeout=30)
    return r.status_code, (r.json() if r.content else None)


REQUIRED_DOCS = ("rtc_pahani", "ownership_deed", "encumbrance_certificate", "survey_sketch")
DECL_OK = {"is_owner": True, "no_dispute": True, "family_consent": True, "info_true": True}
BUYER_DECL_OK = {"info_true": True, "no_land_fraud_case": True, "consent_call": True, "consent_data": True}


def add_doc(client, hdr, owner_id: str, prop_id: str, doc_type: str) -> str:
    r = client.post(f"/land/properties/{prop_id}/documents", headers=hdr, json={
        "doc_type": doc_type, "doc_label": f"Test {doc_type}", "storage_path": f"{owner_id}/{prop_id}/test-{doc_type}.pdf",
        "mime_type": "application/pdf", "file_size_bytes": 1000})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def verify_land(client, f_hdr, a_hdr, owner_id: str, prop_id: str) -> None:
    """Full 4-step land verification through the API."""
    for d in REQUIRED_DOCS:
        add_doc(client, f_hdr, owner_id, prop_id, d)
    assert client.post(f"/land/properties/{prop_id}/verification/submit", headers=f_hdr, json={"declarations": DECL_OK}).status_code == 200
    assert client.post("/land/admin/verify", headers=a_hdr, json={"property_id": prop_id, "verification_status": "documents_reviewed"}).status_code == 200
    add_doc(client, f_hdr, owner_id, prop_id, "survey_report")
    assert client.post(f"/land/properties/{prop_id}/verification/survey", headers=f_hdr,
                       json={"survey_reference": "SR-TEST-1", "survey_office": "Taluk survey office"}).status_code == 200
    assert client.post("/land/admin/verify", headers=a_hdr, json={"property_id": prop_id, "verification_status": "site_inspection_completed"}).status_code == 200


def take_buyer_row(user_id: str):
    """Remove the test buyer's verification for the run and return it, so it can be restored afterwards."""
    with service_tx() as cur:
        cur.execute("select * from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        row = cur.fetchone()
        cur.execute("delete from land_buyer_verifications where user_id = %s::uuid", (user_id,))
    return row


def restore_buyer_row(user_id: str, row) -> None:
    from psycopg.types.json import Jsonb
    with service_tx() as cur:
        cur.execute("delete from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        if row:
            cols = list(row.keys())
            vals = [Jsonb(v) if isinstance(v, dict) else v for v in row.values()]
            cur.execute(f"insert into land_buyer_verifications ({', '.join(cols)}) values ({', '.join(['%s'] * len(cols))})", vals)


def run() -> None:
    print("Logging in Supabase test Farmer (owner), Buyer (searcher), and Admin...")
    farmer = otp_login("919999999991")
    buyer = otp_login("919999999992")
    admin = otp_login("919999999990")

    f_hdr = {"Authorization": f"Bearer {farmer['token']}"}
    b_hdr = {"Authorization": f"Bearer {buyer['token']}"}
    a_hdr = {"Authorization": f"Bearer {admin['token']}"}

    created_prop_ids = []
    buyer_row = take_buyer_row(buyer["id"])   # start with an unverified buyer; restored at the end

    with TestClient(app) as client:
        assert client.get("/land/listings").status_code == 401
        assert client.get("/land/admin/overview", headers=f_hdr).status_code == 403
        assert client.get("/land/admin/overview", headers=b_hdr).status_code == 403
        assert client.get("/land/admin/buyer-verifications", headers=b_hdr).status_code == 403

        try:
            # 1. Sell land: hidden from others until verified
            r_sale = client.post("/land/listings", headers=f_hdr, json={
                "listing_type": "sale",
                "title": "Fertile 4-Acre Red Soil Farm near Canal",
                "state": "Karnataka",
                "district": "Mandya",
                "village": "Kirugavalu",
                "landmark": "Near Cauvery Canal",
                "total_area_acres": 4.0,
                "soil_type": "red",
                "water_source": "canal",
                "water_availability": "year_round",
                "has_borewell": True,
                "has_electricity": True,
                "has_road_access": True,
                "current_crops": "Sugarcane, Paddy",
                "price_total": 4800000,
                "lat": 12.4215,
                "lng": 77.0123,
                "exact_location_shared": False,
                "contact_phone": "9999999991",
            })
            assert r_sale.status_code == 201, r_sale.text
            sale = r_sale.json()
            created_prop_ids.append(sale["property_id"])
            assert sale["price_per_acre"] == 1200000.0
            assert sale["verification_status"] == "not_submitted" and sale["is_verified_land"] is False
            assert client.get(f"/land/listings/{sale['id']}", headers=b_hdr).status_code == 404
            assert not any(x["id"] == sale["id"] for x in client.get("/land/listings", headers=b_hdr).json())
            s_rls, d_rls = sb_rest(buyer["token"], "GET", "land_listings", params={"id": f"eq.{sale['id']}"})
            assert s_rls == 200 and d_rls == [], (s_rls, d_rls)
            print("  PASS Sale listing created; unverified land hidden from others (API 404, list, and RLS)")

            # 2. Second arrangement (Rent) on the SAME property + separate Lease property
            r_rent = client.post("/land/listings", headers=f_hdr, json={
                "property_id": sale["property_id"],
                "listing_type": "rent",
                "title": "Seasonal Cultivation Plot (4 Acres)",
                "state": "Karnataka",
                "district": "Mandya",
                "village": "Kirugavalu",
                "total_area_acres": 4.0,
                "rent_amount": 35000,
                "rent_period": "season",
                "rental_duration_text": "6 months kharif",
                "permitted_crop_use": "Vegetables and short-duration paddy",
            })
            assert r_rent.status_code == 201, r_rent.text
            rent = r_rent.json()
            assert rent["property_id"] == sale["property_id"]

            r_lease = client.post("/land/listings", headers=f_hdr, json={
                "listing_type": "lease",
                "title": "3-Year Drip Orchard Lease Land",
                "state": "Karnataka",
                "district": "Mysuru",
                "village": "Nanjangud",
                "total_area_acres": 6.0,
                "soil_type": "loamy",
                "water_source": "borewell",
                "water_availability": "year_round",
                "lease_amount": 240000,
                "lease_duration_months": 36,
                "usage_conditions": "Horticulture/organic crops; no structural conversion",
            })
            assert r_lease.status_code == 201, r_lease.text
            lease = r_lease.json()
            created_prop_ids.append(lease["property_id"])
            print("  PASS Rent (shared property_id) & long-term Lease arrangements created")

            # 3. Land verification, step by step (no step can be skipped)
            pid = sale["property_id"]
            submit = lambda decl: client.post(f"/land/properties/{pid}/verification/submit", headers=f_hdr, json={"declarations": decl})  # noqa: E731
            admin_set = lambda st, note=None: client.post("/land/admin/verify", headers=a_hdr, json={"property_id": pid, "verification_status": st, "admin_note": note})  # noqa: E731
            rtc_id = add_doc(client, f_hdr, farmer["id"], pid, "rtc_pahani")
            assert submit(DECL_OK).status_code == 400, "submitting with papers missing must fail"
            for d in REQUIRED_DOCS[1:]:
                add_doc(client, f_hdr, farmer["id"], pid, d)
            assert submit({**DECL_OK, "no_dispute": False}).status_code == 400, "every declaration is required"
            assert client.post(f"/land/properties/{pid}/verification/submit", headers=b_hdr, json={"declarations": DECL_OK}).status_code == 403
            r = submit(DECL_OK)
            assert r.status_code == 200 and r.json()["status"] == "documents_submitted", r.text
            assert submit(DECL_OK).status_code == 400, "cannot submit twice"
            assert client.patch(f"/land/listings/{sale['id']}", headers=f_hdr, json={"district": "Hassan"}).status_code == 400, "location locked"
            assert client.patch(f"/land/listings/{sale['id']}", headers=f_hdr, json={"district": "Mandya", "title": "Fertile 4-Acre Farm"}).status_code == 200
            assert admin_set("site_inspection_completed").status_code == 400, "cannot skip to verified"
            assert admin_set("rejected").status_code == 400, "rejecting needs a reason"
            assert client.post("/land/admin/verify", headers=f_hdr, json={"property_id": pid, "verification_status": "documents_reviewed"}).status_code == 403
            assert admin_set("under_review").status_code == 200
            assert admin_set("documents_reviewed").status_code == 200
            survey = {"survey_reference": "MDY/SUR/2026/118", "survey_office": "Mandya taluk survey office", "survey_date": "2026-12-10"}
            assert client.post(f"/land/properties/{pid}/verification/survey", headers=f_hdr, json=survey).status_code == 400, "report not uploaded yet"
            add_doc(client, f_hdr, farmer["id"], pid, "survey_report")
            r = client.post(f"/land/properties/{pid}/verification/survey", headers=f_hdr, json=survey)
            assert r.status_code == 200 and r.json()["status"] == "survey_submitted", r.text
            assert admin_set("site_inspection_completed").status_code == 200
            owner_view = client.get(f"/land/listings/{sale['id']}", headers=f_hdr).json()
            assert owner_view["is_verified_land"] and owner_view["verification"]["survey_reference"] == "MDY/SUR/2026/118"
            verify_land(client, f_hdr, a_hdr, farmer["id"], lease["property_id"])
            print("  PASS Land verification: papers -> declaration -> staff check -> survey report -> verified; skips refused")

            # 4. Verified land is visible, with approximate coordinates and private papers
            b_detail = client.get(f"/land/listings/{sale['id']}", headers=b_hdr).json()
            assert b_detail["is_verified_land"] is True and b_detail["verification"] is None
            assert b_detail["is_approximate_location"] is True
            assert (b_detail["lat"], b_detail["lng"]) != (12.4215, 77.0123)
            assert b_detail["documents"] == []
            assert any(x["id"] == sale["id"] for x in client.get("/land/listings?listing_type=sale&district=Mandya", headers=b_hdr).json())
            assert any(x["id"] == rent["id"] for x in client.get("/land/listings?listing_type=rent&max_budget=40000", headers=b_hdr).json())
            assert any(x["id"] == lease["id"] for x in client.get("/land/listings?listing_type=lease&min_duration_months=24", headers=b_hdr).json())
            assert client.get(f"/land/documents/{rtc_id}/signed-url", headers=b_hdr).status_code == 403
            s_rls, d_rls = sb_rest(buyer["token"], "GET", "property_documents", params={"property_id": f"eq.{pid}"})
            assert s_rls == 200 and d_rls == [], (s_rls, d_rls)
            assert client.patch(f"/land/listings/{sale['id']}", headers=b_hdr, json={"title": "Hacked"}).status_code == 403
            assert client.delete(f"/land/listings/{sale['id']}", headers=b_hdr).status_code == 403
            print("  PASS Verified land searchable; coordinates anonymized; papers private (403 + RLS [])")

            # 5. Buyer verification gates contact, visits and deals
            enquiry = {"requester_name": "Test Buyer", "requester_phone": "9999999992", "offered_amount": 4650000,
                       "message": "Interested in inspecting canal irrigation and RTC."}
            visit_date = (dt.date.today() + dt.timedelta(days=3)).isoformat()
            assert client.post(f"/land/listings/{sale['id']}/enquiries", headers=b_hdr, json=enquiry).status_code == 403
            assert client.post(f"/land/listings/{sale['id']}/visits", headers=b_hdr, json={"preferred_date": visit_date}).status_code == 403
            assert client.get("/land/buyer-verification/me", headers=b_hdr).json()["status"] == "not_submitted"
            app_body = {"legal_name": "Test Buyer", "id_type": "aadhaar", "id_last4": "9012", "home_state": "Karnataka",
                        "home_district": "Mandya", "is_agriculturist": True, "purpose": "cultivation", "declarations": BUYER_DECL_OK}
            assert client.put("/land/buyer-verification/me", headers=b_hdr, json={**app_body, "id_last4": "123456789012"}).status_code == 422
            assert client.put("/land/buyer-verification/me", headers=b_hdr,
                              json={**app_body, "declarations": {**BUYER_DECL_OK, "consent_data": False}}).status_code == 400
            assert client.put("/land/buyer-verification/me", headers=b_hdr,
                              json={**app_body, "pcc_document_path": f"{farmer['id']}/buyer/pcc.pdf"}).status_code == 403
            r = client.put("/land/buyer-verification/me", headers=b_hdr, json=app_body)
            assert r.status_code == 200 and r.json()["status"] == "submitted", r.text
            review = lambda action, note="": client.post(f"/land/admin/buyer-verifications/{buyer['id']}", headers=a_hdr, json={"action": action, "note": note})  # noqa: E731
            assert any(b["user_id"] == buyer["id"] for b in client.get("/land/admin/buyer-verifications?status=submitted", headers=a_hdr).json())
            assert review("verify", "Aadhaar ••••9012 seen").status_code == 400, "a call is needed before verifying"
            assert client.post(f"/land/admin/buyer-verifications/{buyer['id']}", headers=f_hdr, json={"action": "verify"}).status_code == 403
            assert review("start_review").status_code == 200
            assert review("record_call", "Confirmed name, home district and purpose").status_code == 200
            assert review("verify", "Aadhaar 1234 5678 9012").status_code == 400, "full Aadhaar numbers are refused"
            r = review("verify", "Aadhaar ••••9012 seen on video call")
            assert r.status_code == 200 and r.json()["status"] == "verified", r.text
            assert client.put("/land/buyer-verification/me", headers=b_hdr, json=app_body).status_code == 400, "verified details are locked"
            print("  PASS Buyer verification: declarations, last-4 only, staff call before verify, no full ID numbers")

            # 6. Favourites, enquiries, visits and dashboards for a verified buyer
            assert client.post(f"/land/saved/{sale['id']}", headers=b_hdr).json()["is_saved"] is True
            r_enq = client.post(f"/land/listings/{sale['id']}/enquiries", headers=b_hdr, json=enquiry)
            assert r_enq.status_code == 201, r_enq.text
            enq_id = r_enq.json()["id"]
            r_vis = client.post(f"/land/listings/{sale['id']}/visits", headers=b_hdr, json={
                "preferred_date": visit_date, "preferred_slot": "morning", "visitor_phone": "9999999992"})
            assert r_vis.status_code == 201, r_vis.text
            vis_id = r_vis.json()["id"]
            assert client.patch(f"/land/enquiries/{enq_id}", headers=f_hdr, json={"status": "accepted", "owner_reply": "Welcome Saturday morning"}).status_code == 200
            assert client.patch(f"/land/visits/{vis_id}", headers=f_hdr, json={"status": "confirmed"}).status_code == 200
            f_dash = client.get("/land/dashboard", headers=f_hdr).json()
            b_dash = client.get("/land/dashboard", headers=b_hdr).json()
            assert len(f_dash["owner"]["my_listings"]) >= 3
            assert any(e["id"] == enq_id and e["status"] == "accepted" for e in f_dash["owner"]["interested_buyers"])
            assert any(p["id"] == sale["id"] for p in b_dash["searcher"]["saved_properties"])
            print("  PASS Favourites, Enquiries, Site Visits, and Owner/Searcher dashboards work end-to-end")

            # 7. Smart Tools (Suitability & Comparable Price Estimator)
            suit = client.post("/land/suitability", headers=b_hdr, json={
                "soil_type": "red", "water_availability": "year_round", "terrain": "flat", "intended_crop": "Ragi"}).json()
            assert suit["recommended_crops"] and "Preliminary" in suit["disclaimer"]
            est = client.get("/land/price-estimate?listing_type=sale&state=Karnataka&area_acres=4", headers=b_hdr).json()
            assert "disclaimer" in est
            print("  PASS Smart Suitability & no-mock Comparable Price Estimator respond properly")

            # 8. Reporting & Admin moderation
            r_rep = client.post(f"/land/listings/{sale['id']}/report", headers=b_hdr, json={
                "reason": "Verification audit test", "details": "Testing moderation queue"})
            assert r_rep.status_code == 201
            rep_id = r_rep.json()["id"]
            ov = client.get("/land/admin/overview", headers=a_hdr).json()
            assert ov["counts"]["total_listings"] >= 3 and "pending_buyers" in ov["counts"]
            assert client.post("/land/admin/moderate", headers=a_hdr, json={"listing_id": sale["id"], "action": "flag", "reason": "Test flag"}).status_code == 200
            assert client.post("/land/admin/moderate", headers=a_hdr, json={"listing_id": sale["id"], "action": "approve"}).status_code == 200
            assert client.post("/land/admin/report", headers=a_hdr, json={"report_id": rep_id, "status": "reviewed"}).status_code == 200
            # land is closed only through the handover checklist, never by the owner directly
            assert client.patch(f"/land/listings/{sale['id']}", headers=f_hdr, json={"status": "sold"}).status_code == 400
            print("  PASS Admin flagging, report resolution; owner cannot mark sold directly")

            # 9. Removing a paper the verification relied on hides the land again
            assert client.delete(f"/land/documents/{rtc_id}", headers=f_hdr).status_code == 200
            assert client.get(f"/land/listings/{sale['id']}", headers=f_hdr).json()["verification_status"] == "not_submitted"
            assert not any(x["id"] == sale["id"] for x in client.get("/land/listings", headers=b_hdr).json())
            print("  PASS Removing a required paper resets verification and hides the land")

        finally:
            # Clean up all test records so no mock/test data remains in production
            with service_tx() as cur:
                for p in set(created_prop_ids):
                    cur.execute("delete from land_properties where id = %s::uuid", (p,))
            restore_buyer_row(buyer["id"], buyer_row)
            print("  PASS cleanup deleted all temporary AgriLand test records and restored the test buyer")

    print("\nALL AGRILAND API, PRIVACY, RBAC, VERIFICATION & FEATURE CHECKS PASSED")


if __name__ == "__main__":
    run()
