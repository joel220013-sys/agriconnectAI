"""AgriLand handover: a checklist of the papers and checks needed to hand land over.

Flow:  accepted enquiry -> owner starts the handover (buyer/tenant recorded)
       -> buyer confirms -> owner uploads each paper -> admin verifies each item
       -> registration details (sale, and lease > 11 months) -> completed -> listing closed.

The app records and checks papers; the legal transfer happens at the Sub-Registrar
(registration, where Aadhaar e-KYC of both parties is done) and the Tahsildar (mutation).
Aadhaar numbers and ID images are never stored: identity items hold only a short note such as
"Aadhaar ••••1234 seen" written by the admin.
"""
from __future__ import annotations

import re
from typing import Any

from ..db import service_tx
from . import land_trust

# (item_code, required, document type that proves it — None = checked by admin, no file)
SALE = [
    ("rtc_pahani", True, "rtc_pahani"),
    ("mutation_record", True, "mutation_record"),
    ("survey_sketch", True, "survey_sketch"),
    ("ownership_deed", True, "ownership_deed"),
    ("encumbrance_certificate", True, "encumbrance_certificate"),
    ("conversion_order", False, "conversion_order"),
    ("seller_id_verified", True, None),
    ("buyer_id_verified", True, None),
    # some states allow only farmers / residents to buy farmland: staff check the land's state rules
    ("buyer_eligibility_checked", True, None),
    ("sale_agreement", False, "sale_agreement"),
    ("payment_proof", True, "payment_proof"),
    ("stamp_duty_receipt", True, "stamp_duty_receipt"),
    ("registered_deed", True, "registered_deed"),
    ("mutation_order", True, "mutation_order"),
]
RENT = [
    ("rtc_pahani", True, "rtc_pahani"),
    ("lease_agreement", True, "lease_agreement"),
    ("seller_id_verified", True, None),
    ("buyer_id_verified", True, None),
    ("payment_proof", False, "payment_proof"),
]
LEASE_SHORT = RENT + [("encumbrance_certificate", True, "encumbrance_certificate")]
LEASE_LONG = LEASE_SHORT + [("stamp_duty_receipt", True, "stamp_duty_receipt"), ("registered_deed", True, "registered_deed")]

OPEN = ("awaiting_buyer", "signed", "registered")
CLOSED_LISTING = {"sale": "sold", "rent": "rented", "lease": "leased"}
AADHAAR_LIKE = re.compile(r"\d{4}\D?\d{4}\D?\d{4}")


def checklist_for(agreement_type: str, duration_months: int | None) -> list[tuple[str, bool, str | None]]:
    if agreement_type == "sale":
        return SALE
    if agreement_type == "lease":
        # Registration Act s.17: leases longer than 11 months must be registered
        return LEASE_LONG if (duration_months or 0) > 11 else LEASE_SHORT
    return RENT


def doc_type_for(item_code: str) -> str | None:
    for code, _, dt in SALE + LEASE_LONG:
        if code == item_code:
            return dt
    return None


def _notify(cur, user_id, title: str, body: str, data: dict) -> None:
    if user_id:
        cur.execute("select private.notify(%s, 'system', %s, %s, %s::jsonb)",
                    (str(user_id), title, body, __import__("json").dumps(data)))


def _load(cur, agreement_id: str) -> dict | None:
    cur.execute("""select a.*, l.title as listing_title, l.listing_type, l.status as listing_status,
                          po.full_name as owner_name, pp.full_name as party_name
                     from land_agreements a
                     join land_listings l on l.id = a.listing_id
                     left join profiles po on po.id = a.owner_id
                     left join profiles pp on pp.id = a.party_id
                    where a.id = %s::uuid""", (agreement_id,))
    return cur.fetchone()


def _access(a: dict | None, user_id: str, is_admin: bool) -> tuple[bool, bool]:
    if not a:
        raise ValueError("Handover not found")
    is_owner, is_party = str(a["owner_id"]) == user_id, str(a["party_id"] or "") == user_id
    if not (is_owner or is_party or is_admin):
        raise PermissionError("Only the owner, the buyer/tenant and admins can see this handover")
    return is_owner, is_party


def _recompute(cur, a: dict) -> str:
    """Move the handover to the stage its checklist allows; close the listing when complete."""
    if a["status"] in ("completed", "cancelled"):
        return a["status"]
    cur.execute("select item_code, required, status from handover_checklist_items where agreement_id = %s", (a["id"],))
    items = {r["item_code"]: r for r in cur.fetchall()}
    ok = lambda code: code not in items or items[code]["status"] in ("verified", "not_applicable")  # noqa: E731
    needs_registration = "registered_deed" in items and items["registered_deed"]["required"]
    all_required = all(ok(c) for c, r in items.items() if r["required"])

    if not a["buyer_confirmed_at"]:
        stage = "awaiting_buyer"
    elif needs_registration and not (a["registration_no"] and ok("registered_deed") and ok("stamp_duty_receipt")):
        stage = "signed"
    elif not all_required:
        stage = "registered" if needs_registration else "signed"
    else:
        stage = "completed"

    if stage != a["status"]:
        cur.execute("""update land_agreements set status = %s, updated_at = now(),
                              completed_at = case when %s = 'completed' then now() else completed_at end
                        where id = %s""", (stage, stage, a["id"]))
        if stage == "completed":
            cur.execute("update land_listings set status = %s, updated_at = now() where id = %s",
                        (CLOSED_LISTING[a["agreement_type"]], a["listing_id"]))
            if a["enquiry_id"]:
                cur.execute("update land_enquiries set status = 'closed' where id = %s", (a["enquiry_id"],))
            for uid in (a["owner_id"], a["party_id"]):
                _notify(cur, uid, "Land handover completed",
                        f"All papers for \"{a['listing_title']}\" are verified. The handover is complete.",
                        {"listing_id": str(a["listing_id"]), "agreement_id": str(a["id"])})
    return stage


def _serialize(cur, a: dict) -> dict[str, Any]:
    cur.execute("""select i.*, d.doc_label, d.doc_type, d.created_at as doc_uploaded_at
                     from handover_checklist_items i
                     left join property_documents d on d.id = i.document_id
                    where i.agreement_id = %s
                    order by i.required desc, i.item_code""", (a["id"],))
    items = [{
        "item_code": r["item_code"], "required": r["required"], "status": r["status"], "note": r["note"],
        "doc_type": doc_type_for(r["item_code"]), "document_id": str(r["document_id"]) if r["document_id"] else None,
        "doc_label": r["doc_label"], "doc_uploaded_at": r["doc_uploaded_at"].isoformat() if r["doc_uploaded_at"] else None,
        "verified_at": r["verified_at"].isoformat() if r["verified_at"] else None,
    } for r in cur.fetchall()]
    s = lambda v: v.isoformat() if hasattr(v, "isoformat") else v  # noqa: E731
    return {
        "id": str(a["id"]), "listing_id": str(a["listing_id"]), "property_id": str(a["property_id"]),
        "listing_title": a["listing_title"], "agreement_type": a["agreement_type"], "status": a["status"],
        "owner_id": str(a["owner_id"]), "owner_name": a["owner_name"],
        "party_id": str(a["party_id"]) if a["party_id"] else None, "party_name": a["party_name"],
        "agreed_amount": float(a["agreed_amount"]) if a["agreed_amount"] is not None else None,
        "duration_months": a["duration_months"], "buyer_confirmed_at": s(a["buyer_confirmed_at"]),
        "registration_no": a["registration_no"], "registered_on": s(a["registered_on"]),
        "sub_registrar_office": a["sub_registrar_office"],
        "stamp_duty_paid": float(a["stamp_duty_paid"]) if a["stamp_duty_paid"] is not None else None,
        "mutation_no": a["mutation_no"], "completed_at": s(a["completed_at"]), "created_at": s(a["created_at"]),
        "needs_registration": any(i["item_code"] == "registered_deed" and i["required"] for i in items),
        "items": items,
    }


def start_handover(enquiry_id: str, user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""select e.*, l.listing_type, l.status as listing_status, l.title, l.price_total, l.rent_amount,
                              l.lease_amount, l.lease_duration_months
                         from land_enquiries e join land_listings l on l.id = e.listing_id
                        where e.id = %s::uuid""", (enquiry_id,))
        e = cur.fetchone()
        if not e:
            raise ValueError("Enquiry not found")
        if str(e["owner_id"]) != user_id:
            raise PermissionError("Only the landowner can start a handover")
        if e["status"] != "accepted":
            raise ValueError("Accept the enquiry first, then start the handover")
        if e["listing_status"] != "active":
            raise ValueError("This listing is not active")
        if not land_trust.property_is_verified(cur, str(e["property_id"])):
            raise ValueError("The land must be verified before a handover can start")
        if not land_trust.buyer_is_verified(cur, str(e["requester_id"])):
            raise ValueError("The buyer/tenant must be a verified land buyer before a handover can start")
        cur.execute("select 1 from land_agreements where listing_id = %s and status = any(%s)", (e["listing_id"], list(OPEN)))
        if cur.fetchone():
            raise ValueError("A handover is already in progress for this listing")
        amount = e["offered_amount"] or e["price_total"] or e["rent_amount"] or e["lease_amount"]
        duration = e["lease_duration_months"] if e["listing_type"] == "lease" else None
        cur.execute("""insert into land_agreements (listing_id, property_id, owner_id, party_id, agreement_type,
                              agreed_amount, duration_months, terms_summary, status, enquiry_id)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, 'awaiting_buyer', %s) returning id""",
                    (e["listing_id"], e["property_id"], e["owner_id"], e["requester_id"], e["listing_type"], amount,
                     duration, f"Handover started from enquiry by {e['requester_name'] or 'buyer'}", e["id"]))
        agreement_id = cur.fetchone()["id"]
        for code, required, dt in checklist_for(e["listing_type"], duration):
            doc = None
            if dt:   # papers the owner already uploaded for this property are linked automatically
                cur.execute("""select id from property_documents where property_id = %s and doc_type = %s
                                order by created_at desc limit 1""", (e["property_id"], dt))
                doc = cur.fetchone()
            cur.execute("""insert into handover_checklist_items (agreement_id, item_code, required, status, document_id)
                           values (%s, %s, %s, %s, %s)""",
                        (agreement_id, code, required, "uploaded" if doc else "pending", doc["id"] if doc else None))
        _notify(cur, e["requester_id"], "Land handover started",
                f"The owner of \"{e['title']}\" started the handover. Please review and confirm it.",
                {"listing_id": str(e["listing_id"]), "agreement_id": str(agreement_id)})
        return _serialize(cur, _load(cur, str(agreement_id)))


def list_handovers(user_id: str, is_admin: bool, listing_id: str | None = None, open_only: bool = False) -> list[dict]:
    with service_tx() as cur:
        cur.execute("""select a.id from land_agreements a
                        where a.enquiry_id is not null
                          and (%(admin)s or a.owner_id = %(u)s::uuid or a.party_id = %(u)s::uuid)
                          and (%(l)s::uuid is null or a.listing_id = %(l)s::uuid)
                          and (not %(open)s or a.status = any(%(st)s))
                        order by a.created_at desc limit 100""",
                    {"admin": is_admin, "u": user_id, "l": listing_id, "open": open_only, "st": list(OPEN)})
        return [_serialize(cur, _load(cur, str(r["id"]))) for r in cur.fetchall()]


def get_handover(agreement_id: str, user_id: str, is_admin: bool) -> dict[str, Any]:
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        _access(a, user_id, is_admin)
        return _serialize(cur, a)


def confirm(agreement_id: str, user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        _, is_party = _access(a, user_id, False)
        if not is_party:
            raise PermissionError("Only the buyer/tenant confirms the handover")
        if a["status"] != "awaiting_buyer":
            raise ValueError("Nothing to confirm")
        cur.execute("update land_agreements set buyer_confirmed_at = now(), updated_at = now() where id = %s", (a["id"],))
        _notify(cur, a["owner_id"], "Buyer confirmed the handover",
                f"The buyer/tenant confirmed \"{a['listing_title']}\". Upload the remaining papers.",
                {"listing_id": str(a["listing_id"]), "agreement_id": str(a["id"])})
        a = _load(cur, agreement_id)
        _recompute(cur, a)
        return _serialize(cur, _load(cur, agreement_id))


def attach_document(agreement_id: str, item_code: str, document_id: str, user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        is_owner, _ = _access(a, user_id, False)
        if not is_owner:
            raise PermissionError("Only the landowner uploads handover papers")
        if a["status"] not in OPEN:
            raise ValueError("This handover is closed")
        dt = doc_type_for(item_code)
        if not dt:
            raise ValueError("This item is checked by an admin and needs no file")
        cur.execute("select id, property_id, doc_type from property_documents where id = %s::uuid", (document_id,))
        d = cur.fetchone()
        if not d or str(d["property_id"]) != str(a["property_id"]) or d["doc_type"] != dt:
            raise ValueError("Upload a document of the right type for this property")
        cur.execute("""update handover_checklist_items set document_id = %s, status = 'uploaded', note = '',
                              verified_by = null, verified_at = null, updated_at = now()
                        where agreement_id = %s and item_code = %s returning id""", (d["id"], a["id"], item_code))
        if not cur.fetchone():
            raise ValueError("This paper is not part of this handover")
        _recompute(cur, a)
        return _serialize(cur, _load(cur, agreement_id))


def set_registration(agreement_id: str, data: dict[str, Any], user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        is_owner, _ = _access(a, user_id, False)
        if not is_owner:
            raise PermissionError("Only the landowner records registration details")
        if a["status"] not in OPEN:
            raise ValueError("This handover is closed")
        cur.execute("""update land_agreements set registration_no = coalesce(%s, registration_no),
                              registered_on = coalesce(%s, registered_on),
                              sub_registrar_office = coalesce(%s, sub_registrar_office),
                              stamp_duty_paid = coalesce(%s, stamp_duty_paid),
                              mutation_no = coalesce(%s, mutation_no), updated_at = now()
                        where id = %s""",
                    (data.get("registration_no"), data.get("registered_on"), data.get("sub_registrar_office"),
                     data.get("stamp_duty_paid"), data.get("mutation_no"), a["id"]))
        a = _load(cur, agreement_id)
        _recompute(cur, a)
        return _serialize(cur, _load(cur, agreement_id))


def review_item(agreement_id: str, item_code: str, status: str, note: str, admin_id: str) -> dict[str, Any]:
    note = (note or "").strip()
    if AADHAAR_LIKE.search(note):
        raise ValueError("Do not record Aadhaar or ID numbers. Write only the last 4 digits, e.g. 'Aadhaar ••••1234 seen'.")
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        if not a:
            raise ValueError("Handover not found")
        if a["status"] not in OPEN:
            raise ValueError("This handover is closed")
        cur.execute("select * from handover_checklist_items where agreement_id = %s and item_code = %s", (a["id"], item_code))
        it = cur.fetchone()
        if not it:
            raise ValueError("Unknown checklist item")
        if status == "not_applicable" and it["required"]:
            raise ValueError("A required item cannot be skipped")
        if status == "verified" and doc_type_for(item_code) and not it["document_id"]:
            raise ValueError("No document uploaded for this item yet")
        if status == "verified" and not doc_type_for(item_code) and not note:
            raise ValueError("Add a short note on how the ID was checked (last 4 digits only)")
        cur.execute("""update handover_checklist_items set status = %s, note = %s, verified_by = %s,
                              verified_at = now(), updated_at = now() where id = %s""",
                    (status, note[:300], admin_id, it["id"]))
        if status == "rejected":
            _notify(cur, a["owner_id"], "A handover paper was rejected",
                    f"\"{item_code.replace('_', ' ')}\" for \"{a['listing_title']}\" needs attention: {note or 'please re-upload'}.",
                    {"listing_id": str(a["listing_id"]), "agreement_id": str(a["id"])})
        _recompute(cur, a)
        return _serialize(cur, _load(cur, agreement_id))


def cancel(agreement_id: str, user_id: str, is_admin: bool) -> dict[str, Any]:
    with service_tx() as cur:
        a = _load(cur, agreement_id)
        _access(a, user_id, is_admin)
        if a["status"] not in OPEN:
            raise ValueError("This handover is already closed")
        cur.execute("update land_agreements set status = 'cancelled', updated_at = now() where id = %s", (a["id"],))
        for uid in (a["owner_id"], a["party_id"]):
            if str(uid) != user_id:
                _notify(cur, uid, "Land handover cancelled", f"The handover for \"{a['listing_title']}\" was cancelled.",
                        {"listing_id": str(a["listing_id"]), "agreement_id": str(a["id"])})
        return _serialize(cur, _load(cur, agreement_id))


def party_can_view_document(cur, document_id: str, user_id: str) -> bool:
    """The buyer/tenant of a handover may open the papers attached to it."""
    cur.execute("""select 1 from handover_checklist_items i join land_agreements a on a.id = i.agreement_id
                    where i.document_id = %s::uuid and a.party_id = %s::uuid""", (document_id, user_id))
    return cur.fetchone() is not None
