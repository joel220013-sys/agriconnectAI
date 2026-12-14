"""AgriLand trust verification: verified land and verified buyers.

Land (per property):
  1. owner uploads the title papers + signs a declaration  -> documents_submitted
  2. staff check the papers online                         -> under_review -> documents_reviewed
  3. owner uploads an OFFICIAL survey report + reference   -> survey_submitted
  4. staff check the survey report                         -> site_inspection_completed  ("Verified land")
  Other users only see verified land. Location and area are locked once papers are submitted.

Buyer (per user):
  details + self-declaration + consent -> staff review and phone call -> verified
  A verified buyer is needed to send an enquiry, book a site visit or start a handover.

Rules that keep this legal:
* AgriConnect checks papers; it is NOT a government approval. Registration is done at the Sub-Registrar office.
* No full Aadhaar / PAN / ID numbers or ID photos are stored: only the ID type and its last 4 characters.
* Staff never look up police records. The buyer declares there is no land-fraud case and may add a
  Police Clearance Certificate they obtained themselves.
"""
from __future__ import annotations

import json
import re
from typing import Any

from ..db import service_tx

VERIFIED = "site_inspection_completed"
REQUIRED_TITLE_DOCS = ("rtc_pahani", "ownership_deed", "encumbrance_certificate", "survey_sketch")
SURVEY_DOC = "survey_report"
OWNER_DECLARATIONS = ("is_owner", "no_dispute", "family_consent", "info_true")
BUYER_DECLARATIONS = ("info_true", "no_land_fraud_case", "consent_call", "consent_data")
OPEN_FOR_OWNER = ("not_submitted", "rejected")          # owner may still edit location/area and (re)submit
LOCKED_FIELDS = ("state", "district", "village", "total_area_acres")
ID_TYPES = ("aadhaar", "voter_id", "pan", "passport", "driving_licence")
PURPOSES = ("cultivation", "investment", "rent_or_lease", "other")
# a full Aadhaar (12 digits) or PAN (ABCDE1234F) must never be written into a note
FULL_ID_LIKE = re.compile(r"\d{4}\D?\d{4}\D?\d{4}|\b[A-Za-z]{5}\d{4}[A-Za-z]\b")

# which status an admin may move a property to, and from where
ADMIN_TARGETS: dict[str, set[str]] = {
    "under_review": {"documents_submitted"},
    "documents_reviewed": {"documents_submitted", "under_review", "survey_submitted"},   # from survey = survey sent back
    VERIFIED: {"survey_submitted"},
    "rejected": {"documents_submitted", "under_review", "documents_reviewed", "survey_submitted", VERIFIED},
}


def _s(v: Any) -> Any:
    return v.isoformat() if hasattr(v, "isoformat") else v


def _notify(cur, user_id, title: str, body: str, data: dict) -> None:
    if user_id:
        cur.execute("select private.notify(%s, 'system', %s, %s, %s::jsonb)", (str(user_id), title, body, json.dumps(data)))


def _no_full_id(*texts: str | None) -> None:
    for t in texts:
        if t and FULL_ID_LIKE.search(t):
            raise ValueError("Do not write Aadhaar, PAN or other full ID numbers. Use only the last 4 digits, e.g. 'Aadhaar ••••1234 seen'.")


# ------------------------------------------------------------------ land

def _row(cur, property_id: str) -> dict:
    cur.execute("select * from property_verification where property_id = %s::uuid", (property_id,))
    r = cur.fetchone()
    if r:
        return r
    cur.execute("""insert into property_verification (property_id, verification_status) values (%s::uuid, 'not_submitted')
                   on conflict (property_id) do nothing""", (property_id,))
    cur.execute("select * from property_verification where property_id = %s::uuid", (property_id,))
    return cur.fetchone()


def _doc_types(cur, property_id: str) -> set[str]:
    cur.execute("select distinct doc_type from property_documents where property_id = %s::uuid", (property_id,))
    return {r["doc_type"] for r in cur.fetchall()}


def _property(cur, property_id: str) -> dict:
    cur.execute("select id, owner_id, title from land_properties where id = %s::uuid", (property_id,))
    p = cur.fetchone()
    if not p:
        raise ValueError("Property not found")
    return p


def property_is_verified(cur, property_id: str) -> bool:
    cur.execute("select verification_status from property_verification where property_id = %s::uuid", (property_id,))
    r = cur.fetchone()
    return bool(r) and r["verification_status"] == VERIFIED


def verification_detail(cur, property_id: str) -> dict[str, Any]:
    """Full verification state for the owner and admins (not shown to other users)."""
    v = _row(cur, property_id)
    have = _doc_types(cur, property_id)
    status = v["verification_status"]
    missing = [d for d in REQUIRED_TITLE_DOCS if d not in have]
    return {
        "status": status,
        "admin_note": v["admin_note"],
        "required_docs": {d: d in have for d in REQUIRED_TITLE_DOCS},
        "missing_docs": missing,
        "survey_report_uploaded": SURVEY_DOC in have,
        "declaration": dict(v["owner_declaration"] or {}),
        "submitted_at": _s(v["submitted_at"]),
        "survey_reference": v["survey_reference"],
        "survey_office": v["survey_office"],
        "survey_date": _s(v["survey_date"]),
        "survey_submitted_at": _s(v["survey_submitted_at"]),
        "reviewed_at": _s(v["reviewed_at"]),
        "can_submit": status in OPEN_FOR_OWNER and not missing,
        "can_submit_survey": status == "documents_reviewed" and SURVEY_DOC in have,
        "location_locked": status not in OPEN_FOR_OWNER,
        "is_verified": status == VERIFIED,
    }


def submit_for_review(property_id: str, user_id: str, declarations: dict[str, Any]) -> dict[str, Any]:
    """Step 1 -> 2: the owner sends the papers and the declaration for the staff check."""
    with service_tx() as cur:
        p = _property(cur, property_id)
        if str(p["owner_id"]) != user_id:
            raise PermissionError("Only the landowner can submit this land for verification")
        v = _row(cur, property_id)
        if v["verification_status"] not in OPEN_FOR_OWNER:
            raise ValueError("This land has already been submitted for verification")
        missing = [d for d in REQUIRED_TITLE_DOCS if d not in _doc_types(cur, property_id)]
        if missing:
            raise ValueError("Upload these papers first: " + ", ".join(m.replace("_", " ") for m in missing))
        if not all(declarations.get(k) is True for k in OWNER_DECLARATIONS):
            raise ValueError("Please tick every declaration before submitting")
        decl = {k: True for k in OWNER_DECLARATIONS}
        cur.execute("""update property_verification
                          set verification_status = 'documents_submitted', owner_declaration = %s::jsonb,
                              submitted_at = now(), admin_note = null, reviewed_by = null, reviewed_at = null
                        where property_id = %s::uuid""", (json.dumps(decl), property_id))
        return verification_detail(cur, property_id)


def submit_survey(property_id: str, user_id: str, survey_reference: str, survey_office: str, survey_date: Any) -> dict[str, Any]:
    """Step 3: the owner adds the official survey report's details (the report itself is uploaded as a paper)."""
    survey_reference, survey_office = (survey_reference or "").strip(), (survey_office or "").strip()
    with service_tx() as cur:
        p = _property(cur, property_id)
        if str(p["owner_id"]) != user_id:
            raise PermissionError("Only the landowner can submit the survey report")
        v = _row(cur, property_id)
        if v["verification_status"] != "documents_reviewed":
            raise ValueError("The survey report is sent after our staff have checked your papers")
        if SURVEY_DOC not in _doc_types(cur, property_id):
            raise ValueError("Upload the official survey report first")
        if len(survey_reference) < 2 or len(survey_office) < 2:
            raise ValueError("Enter the survey report's reference number and the office or surveyor who made it")
        cur.execute("""update property_verification
                          set verification_status = 'survey_submitted', survey_reference = %s, survey_office = %s,
                              survey_date = %s, survey_submitted_at = now(), admin_note = null
                        where property_id = %s::uuid""", (survey_reference[:80], survey_office[:160], survey_date, property_id))
        return verification_detail(cur, property_id)


def admin_set_status(property_id: str, target: str, note: str | None, admin_id: str) -> dict[str, Any]:
    """Staff decision. Only the moves in ADMIN_TARGETS are allowed, so no step can be skipped."""
    note = (note or "").strip() or None
    _no_full_id(note)
    if target not in ADMIN_TARGETS:
        raise ValueError("Staff can only mark land as under review, papers checked, verified or rejected")
    with service_tx() as cur:
        p = _property(cur, property_id)
        v = _row(cur, property_id)
        cur_status = v["verification_status"]
        if cur_status not in ADMIN_TARGETS[target]:
            raise ValueError(f"Cannot move from '{cur_status.replace('_', ' ')}' to '{target.replace('_', ' ')}'")
        have = _doc_types(cur, property_id)
        if target == "documents_reviewed" and any(d not in have for d in REQUIRED_TITLE_DOCS):
            raise ValueError("Some required papers are missing")
        if target == VERIFIED and not (SURVEY_DOC in have and v["survey_reference"]):
            raise ValueError("The official survey report and its reference number are needed to verify the land")
        if target == "rejected" and not note:
            raise ValueError("Write the reason so the owner knows what to fix")
        if target == "documents_reviewed" and cur_status == "survey_submitted" and not note:
            raise ValueError("Write why the survey report is sent back")
        cur.execute("""update property_verification
                          set verification_status = %s, admin_note = %s, reviewed_by = %s::uuid, reviewed_at = now()
                        where property_id = %s::uuid""", (target, note, admin_id, property_id))
        messages = {
            "under_review": ("Land papers under review", "Our staff are checking the papers for \"{t}\"."),
            "documents_reviewed": ("Land papers checked", "The papers for \"{t}\" are fine. Next, upload the official survey report."),
            VERIFIED: ("Your land is verified", "\"{t}\" is verified and now visible to verified buyers."),
            "rejected": ("Land verification needs changes", "\"{t}\": {n}"),
        }
        title, body = messages[target]
        if target == "documents_reviewed" and cur_status == "survey_submitted":
            title, body = "Survey report sent back", "\"{t}\": {n}"
        cur.execute("select id from land_listings where property_id = %s::uuid order by created_at limit 1", (property_id,))
        first = cur.fetchone()
        _notify(cur, p["owner_id"], title, body.format(t=p["title"], n=note or ""),
                {"property_id": property_id, "listing_id": str(first["id"]) if first else None})
        return {"property_id": property_id, "verification_status": target, "admin_note": note}


def on_document_removed(cur, property_id: str, doc_type: str) -> None:
    """Removing a paper the verification relied on sends the land back to step 1."""
    if doc_type not in REQUIRED_TITLE_DOCS + (SURVEY_DOC,):
        return
    if doc_type in _doc_types(cur, property_id):   # another copy of the same paper is still there
        return
    cur.execute("""update property_verification
                      set verification_status = 'not_submitted',
                          admin_note = 'A verification paper was removed. Upload it again and resubmit.'
                    where property_id = %s::uuid and verification_status not in ('not_submitted', 'rejected')""",
                (property_id,))


def check_location_lock(cur, property_id: str, changes: dict[str, Any]) -> None:
    """Once papers are submitted, the place and size of the land cannot change (they are what was checked)."""
    v = _row(cur, property_id)
    if v["verification_status"] in OPEN_FOR_OWNER:
        return
    cur.execute("select state, district, village, total_area_acres from land_properties where id = %s::uuid", (property_id,))
    cur_p = cur.fetchone()
    for k in LOCKED_FIELDS:
        if k not in changes or changes[k] is None:
            continue
        old, new = cur_p[k], changes[k]
        same = (abs(float(old) - float(new)) < 0.005) if k == "total_area_acres" else ((old or "").strip().lower() == str(new).strip().lower())
        if not same:
            raise ValueError("Location and area cannot be changed after the land is submitted for verification. "
                             "Contact support if they are wrong.")


# ------------------------------------------------------------------ buyers

def buyer_is_verified(cur, user_id: str) -> bool:
    cur.execute("select status from land_buyer_verifications where user_id = %s::uuid", (user_id,))
    r = cur.fetchone()
    return bool(r) and r["status"] == "verified"


def _ser_buyer(r: dict | None, admin: bool = False) -> dict[str, Any]:
    if not r:
        return {"status": "not_submitted"}
    out = {
        "status": r["status"],
        "legal_name": r["legal_name"],
        "id_type": r["id_type"],
        "id_last4": r["id_last4"],
        "home_state": r["home_state"],
        "home_district": r["home_district"],
        "is_agriculturist": bool(r["is_agriculturist"]),
        "purpose": r["purpose"],
        "declarations": dict(r["declarations"] or {}),
        "has_pcc": bool(r["pcc_document_path"]),
        "call_done": bool(r["call_done_at"]),
        "admin_note": r["admin_note"],
        "submitted_at": _s(r["submitted_at"]),
        "reviewed_at": _s(r["reviewed_at"]),
    }
    if admin:
        out.update({
            "user_id": str(r["user_id"]),
            "call_done_at": _s(r["call_done_at"]),
            "call_note": r["call_note"],
            "id_check_note": r["id_check_note"],
            "profile_name": r.get("profile_name"),
            "phone": r.get("phone"),
            "role": r.get("role"),
        })
    return out


def get_buyer(user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select * from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        return _ser_buyer(cur.fetchone())


def submit_buyer(user_id: str, data: dict[str, Any]) -> dict[str, Any]:
    legal_name = (data.get("legal_name") or "").strip()
    id_last4 = (data.get("id_last4") or "").strip()
    home_state = (data.get("home_state") or "").strip()
    home_district = (data.get("home_district") or "").strip()
    pcc = (data.get("pcc_document_path") or "").strip() or None
    _no_full_id(legal_name, home_state, home_district)
    if data.get("id_type") not in ID_TYPES:
        raise ValueError("Choose an ID type")
    if not re.fullmatch(r"[0-9A-Za-z]{4}", id_last4):
        raise ValueError("Enter only the LAST 4 characters of your ID, never the full number")
    if data.get("purpose", "cultivation") not in PURPOSES:
        raise ValueError("Choose why you want land")
    if len(legal_name) < 2 or len(home_state) < 2:
        raise ValueError("Enter your name as on your ID and your home state")
    decl = data.get("declarations") or {}
    if not all(decl.get(k) is True for k in BUYER_DECLARATIONS):
        raise ValueError("Please tick every declaration and give consent before submitting")
    if pcc and not pcc.startswith(f"{user_id}/"):
        raise PermissionError("The certificate must be uploaded from your own account")
    with service_tx() as cur:
        cur.execute("select status from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        ex = cur.fetchone()
        if ex and ex["status"] == "verified":
            raise ValueError("You are already verified. Contact support to change your details.")
        cur.execute("""
            insert into land_buyer_verifications (user_id, status, legal_name, id_type, id_last4, home_state, home_district,
                                                  is_agriculturist, purpose, declarations, pcc_document_path, submitted_at)
            values (%s::uuid, 'submitted', %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, now())
            on conflict (user_id) do update set
              status = 'submitted', legal_name = excluded.legal_name, id_type = excluded.id_type,
              id_last4 = excluded.id_last4, home_state = excluded.home_state, home_district = excluded.home_district,
              is_agriculturist = excluded.is_agriculturist, purpose = excluded.purpose,
              declarations = excluded.declarations,
              pcc_document_path = coalesce(excluded.pcc_document_path, land_buyer_verifications.pcc_document_path),
              submitted_at = now(), call_done_at = null, call_note = null, id_check_note = null,
              admin_note = null, reviewed_by = null, reviewed_at = null
            returning *
        """, (user_id, legal_name[:120], data["id_type"], id_last4, home_state[:100], home_district[:100],
              bool(data.get("is_agriculturist")), data.get("purpose") or "cultivation",
              json.dumps({k: True for k in BUYER_DECLARATIONS}), pcc))
        return _ser_buyer(cur.fetchone())


def admin_list_buyers(status: str | None = None) -> list[dict[str, Any]]:
    with service_tx() as cur:
        cur.execute("""
            select b.*, p.full_name as profile_name, p.role::text as role, u.phone
              from land_buyer_verifications b
              join profiles p on p.id = b.user_id
              left join auth.users u on u.id = b.user_id
             where (%(s)s::text is null or b.status = %(s)s)
             order by case b.status when 'submitted' then 0 when 'under_review' then 1 else 2 end, b.submitted_at
             limit 200
        """, {"s": status})
        return [_ser_buyer(r, admin=True) for r in cur.fetchall()]


def admin_review_buyer(user_id: str, action: str, note: str | None, admin_id: str) -> dict[str, Any]:
    """start_review | record_call (note: what was confirmed) | verify (note: how the ID was checked) | reject (note: why)."""
    note = (note or "").strip()
    _no_full_id(note)
    with service_tx() as cur:
        cur.execute("select * from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        b = cur.fetchone()
        if not b:
            raise ValueError("This person has not applied for verification")
        if action == "start_review":
            if b["status"] != "submitted":
                raise ValueError("Already reviewed")
            cur.execute("update land_buyer_verifications set status = 'under_review' where user_id = %s::uuid", (user_id,))
        elif action == "record_call":
            if b["status"] not in ("submitted", "under_review"):
                raise ValueError("The call is recorded while the application is open")
            if len(note) < 3:
                raise ValueError("Write what was confirmed on the call")
            cur.execute("""update land_buyer_verifications set status = 'under_review', call_done_at = now(), call_note = %s
                            where user_id = %s::uuid""", (note[:300], user_id))
        elif action == "verify":
            if b["status"] not in ("submitted", "under_review"):
                raise ValueError("Only an open application can be verified")
            if not b["call_done_at"]:
                raise ValueError("Call the buyer and record the call before verifying")
            if len(note) < 3:
                raise ValueError("Write how the ID was checked (last 4 digits only)")
            cur.execute("""update land_buyer_verifications
                              set status = 'verified', id_check_note = %s, reviewed_by = %s::uuid, reviewed_at = now(), admin_note = null
                            where user_id = %s::uuid""", (note[:300], admin_id, user_id))
            _notify(cur, user_id, "You are a verified land buyer",
                    "You can now contact landowners, book site visits and make offers on AgriLand.", {"kind": "land_buyer_verified"})
        elif action == "reject":
            if len(note) < 3:
                raise ValueError("Write the reason so the person knows what to fix")
            cur.execute("""update land_buyer_verifications
                              set status = 'rejected', admin_note = %s, reviewed_by = %s::uuid, reviewed_at = now()
                            where user_id = %s::uuid""", (note[:600], admin_id, user_id))
            _notify(cur, user_id, "Land buyer verification needs changes", note[:200], {"kind": "land_buyer_rejected"})
        else:
            raise ValueError("Unknown action")
        cur.execute("""select b.*, p.full_name as profile_name, p.role::text as role, u.phone
                         from land_buyer_verifications b join profiles p on p.id = b.user_id
                         left join auth.users u on u.id = b.user_id where b.user_id = %s::uuid""", (user_id,))
        return _ser_buyer(cur.fetchone(), admin=True)


def buyer_pcc_path(user_id: str) -> str:
    with service_tx() as cur:
        cur.execute("select pcc_document_path from land_buyer_verifications where user_id = %s::uuid", (user_id,))
        r = cur.fetchone()
    if not r or not r["pcc_document_path"]:
        raise ValueError("No certificate uploaded")
    return r["pcc_document_path"]
