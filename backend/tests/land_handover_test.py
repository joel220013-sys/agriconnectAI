"""End-to-end test of the AgriLand handover checklist against the running backend + database.

  owner lists land -> land verified (papers, staff check, survey report) -> verified buyer enquires -> owner accepts -> owner starts handover -> listing cannot be
  marked sold directly -> buyer confirms -> owner uploads papers -> admin verifies (Aadhaar numbers
  refused) -> registration details -> handover completed -> listing sold; outsiders see nothing.

Run with backend on :8000:  python backend/tests/land_handover_test.py [backend_url]
Uses the Supabase test numbers (OTP 123456). Deletes its own listing at the end.
"""
import os
import sys
import time

import httpx
from dotenv import load_dotenv

load_dotenv(".env")
SB, KEY = os.environ["SUPABASE_URL"], os.environ["SUPABASE_ANON_KEY"]
API = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
H = {"apikey": KEY, "Content-Type": "application/json"}
results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))


def login(phone):
    httpx.post(f"{SB}/auth/v1/otp", json={"phone": phone}, headers=H, timeout=30).raise_for_status()
    s = httpx.post(f"{SB}/auth/v1/verify", json={"type": "sms", "phone": phone, "token": "123456"}, headers=H, timeout=30).json()
    return {"tok": s["access_token"], "id": s["user"]["id"]}


def api(u, method, path, body=None):
    r = httpx.request(method, API + path, headers={"Authorization": f"Bearer {u['tok']}"} if u else {}, json=body, timeout=90)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, r.text


def upload_doc(u, prop_id, doc_type):
    """Upload a tiny PDF to the private bucket as the owner, then register it."""
    path = f"{u['id']}/{prop_id}/{int(time.time() * 1000)}-{doc_type}.pdf"
    r = httpx.post(f"{SB}/storage/v1/object/land-documents/{path}", content=b"%PDF-1.4\n% e2e test\n",
                   headers={"apikey": KEY, "Authorization": f"Bearer {u['tok']}", "Content-Type": "application/pdf"}, timeout=30)
    r.raise_for_status()
    s, d = api(u, "POST", f"/land/properties/{prop_id}/documents",
               {"doc_type": doc_type, "doc_label": f"E2E {doc_type}", "storage_path": path, "mime_type": "application/pdf", "file_size_bytes": 20})
    assert s == 201, (s, d)
    return d["id"]


def verify_land(O, A, pid):
    """The 4 land verification steps: papers + declaration -> staff check -> survey report -> verified."""
    for d in ("rtc_pahani", "ownership_deed", "encumbrance_certificate", "survey_sketch"):
        upload_doc(O, pid, d)
    decl = {"is_owner": True, "no_dispute": True, "family_consent": True, "info_true": True}
    steps = [api(O, "POST", f"/land/properties/{pid}/verification/submit", {"declarations": decl})[0],
             api(A, "POST", "/land/admin/verify", {"property_id": pid, "verification_status": "documents_reviewed"})[0]]
    upload_doc(O, pid, "survey_report")
    steps += [api(O, "POST", f"/land/properties/{pid}/verification/survey", {"survey_reference": "E2E-SR-1", "survey_office": "E2E survey office"})[0],
              api(A, "POST", "/land/admin/verify", {"property_id": pid, "verification_status": "site_inspection_completed"})[0]]
    return steps


def ensure_verified_buyer(B, A):
    """The test buyer applies once; staff record the call and verify (kept verified between runs)."""
    if api(B, "GET", "/land/buyer-verification/me")[1].get("status") == "verified":
        return True
    api(B, "PUT", "/land/buyer-verification/me", {
        "legal_name": "Test Buyer", "id_type": "aadhaar", "id_last4": "0000", "home_state": "Karnataka",
        "declarations": {"info_true": True, "no_land_fraud_case": True, "consent_call": True, "consent_data": True}})
    api(A, "POST", f"/land/admin/buyer-verifications/{B['id']}", {"action": "record_call", "note": "E2E test call"})
    s, r = api(A, "POST", f"/land/admin/buyer-verifications/{B['id']}", {"action": "verify", "note": "E2E ID ••••0000 checked"})
    return s == 200 and r.get("status") == "verified"


def main():
    O, B, X, A = (login(p) for p in ("919999999991", "919999999992", "919999999993", "919999999990"))
    s, lst = api(O, "POST", "/land/listings", {
        "listing_type": "sale", "title": "E2E test farmland (handover)", "state": "Karnataka", "district": "Shivamogga",
        "village": "E2E", "total_area_acres": 2, "price_total": 1500000})
    check("owner listed land for sale", s == 201, s)
    lid, pid = lst["id"], lst["property_id"]
    try:
        check("unverified land is hidden from buyers", api(B, "GET", f"/land/listings/{lid}")[0] == 404)
        steps = verify_land(O, A, pid)
        check("land verified in 4 steps", steps == [200, 200, 200, 200], steps)
        check("buyer is a verified land buyer", ensure_verified_buyer(B, A))
        s, enq = api(B, "POST", f"/land/listings/{lid}/enquiries", {"enquiry_type": "buy", "message": "E2E test: interested", "offered_amount": 1400000})
        check("buyer sent an enquiry", s == 201, s)
        check("handover cannot start before the enquiry is accepted", api(O, "POST", "/land/handovers", {"enquiry_id": enq["id"]})[0] == 400)
        api(O, "PATCH", f"/land/enquiries/{enq['id']}", {"status": "accepted"})
        check("a non-owner cannot start the handover", api(B, "POST", "/land/handovers", {"enquiry_id": enq["id"]})[0] == 403)
        s, ho = api(O, "POST", "/land/handovers", {"enquiry_id": enq["id"]})
        check("owner started the handover; buyer recorded", s == 201 and ho["party_id"] == B["id"] and ho["status"] == "awaiting_buyer", s)
        codes = {i["item_code"] for i in ho["items"]}
        check("sale checklist has title papers, EC, IDs, payment, registration and mutation",
              {"rtc_pahani", "encumbrance_certificate", "seller_id_verified", "buyer_id_verified", "buyer_eligibility_checked",
               "registered_deed", "mutation_order"} <= codes)
        check("a second handover for the same listing is refused", api(O, "POST", "/land/handovers", {"enquiry_id": enq["id"]})[0] == 400)
        check("listing cannot be marked sold directly", api(O, "PATCH", f"/land/listings/{lid}", {"status": "sold"})[0] == 400)
        check("an outsider cannot see the handover", api(X, "GET", f"/land/handovers/{ho['id']}")[0] == 403)
        check("only the buyer confirms", api(O, "POST", f"/land/handovers/{ho['id']}/confirm")[0] == 403)
        s, ho = api(B, "POST", f"/land/handovers/{ho['id']}/confirm")
        check("buyer confirmed", s == 200 and ho["status"] == "signed", ho.get("status") if isinstance(ho, dict) else ho)

        for it in ho["items"]:
            if it["doc_type"] and it["required"]:
                doc = upload_doc(O, pid, it["doc_type"])
                s, ho = api(O, "POST", f"/land/handovers/{ho['id']}/items/{it['item_code']}/document", {"document_id": doc})
                assert s == 200, (it["item_code"], s, ho)
        check("owner uploaded every required paper", all(i["status"] == "uploaded" for i in ho["items"] if i["doc_type"] and i["required"]))
        first_doc = next(i["document_id"] for i in ho["items"] if i["document_id"])
        # access is granted (not 403); producing the link itself needs the storage signing key on the server
        check("the buyer may open papers attached to the handover", api(B, "GET", f"/land/documents/{first_doc}/signed-url")[0] != 403)
        check("an outsider may not open them", api(X, "GET", f"/land/documents/{first_doc}/signed-url")[0] == 403)
        check("only admins verify papers", api(O, "POST", f"/land/handovers/{ho['id']}/items/rtc_pahani/review", {"status": "verified"})[0] == 403)
        s, r = api(A, "POST", f"/land/handovers/{ho['id']}/items/seller_id_verified/review", {"status": "verified", "note": "Aadhaar 1234 5678 9012"})
        check("a full Aadhaar number in the note is refused", s == 400, r.get("detail") if isinstance(r, dict) else r)
        for it in ho["items"]:
            if it["required"]:
                note = "" if it["doc_type"] else "Aadhaar ••••9012 seen in person"
                s, ho = api(A, "POST", f"/land/handovers/{ho['id']}/items/{it['item_code']}/review", {"status": "verified", "note": note})
                assert s == 200, (it["item_code"], s, ho)
        check("not complete until registration details are entered", ho["status"] == "signed", ho["status"])
        s, ho = api(O, "PATCH", f"/land/handovers/{ho['id']}/registration",
                    {"registration_no": "SHM-E2E-0001", "registered_on": "2026-12-01", "sub_registrar_office": "Shivamogga",
                     "stamp_duty_paid": 84000, "mutation_no": "MR-E2E-1"})
        check("handover completed after registration and all checks", s == 200 and ho["status"] == "completed", ho.get("status"))
        s, l2 = api(O, "GET", f"/land/listings/{lid}")
        check("listing closed as sold", l2.get("status") == "sold", l2.get("status"))
    finally:
        api(O, "DELETE", f"/land/listings/{lid}")
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
