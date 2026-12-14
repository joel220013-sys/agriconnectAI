"""AgriLand — Agricultural Land Marketplace Service.

Supports Buy, Sell, Rent, and Lease agricultural land workflows, owner &
searcher dashboards, private document signed-URL access, coordinate privacy,
preliminary agronomic suitability, real comparable-based indicative estimation
(no mock data), and Admin verification / moderation.
"""
from __future__ import annotations

from datetime import date, datetime
import hashlib
import os
from typing import Any

import httpx

from .. import config
from ..db import service_tx
from . import land_trust as trust
from .land_handover import party_can_view_document

LISTING_TYPES = ("sale", "rent", "lease")
VERIFICATION_STATUSES = (
    "not_submitted",
    "documents_submitted",
    "under_review",
    "documents_reviewed",
    "survey_submitted",
    "site_inspection_completed",
    "rejected",
)

# Preliminary crop suitability matrix keyed by soil & water profile (matched with real public.crops ids)
_SOIL_CROPS: dict[str, list[dict[str, str]]] = {
    "red": [
        {"crop_id": "ragi", "note": "Thrives in well-drained red sandy loam"},
        {"crop_id": "groundnut", "note": "Well suited for red soils with moderate water"},
        {"crop_id": "maize", "note": "Good kharif/rabi yield with protective irrigation"},
        {"crop_id": "tomato", "note": "Strong horticultural option where borewell/drip is available"},
        {"crop_id": "pigeon_pea", "note": "Deep-rooted pulse ideal for rainfed red soils"},
    ],
    "black": [
        {"crop_id": "cotton", "note": "Moisture-retentive black cotton soil"},
        {"crop_id": "soybean", "note": "Excellent kharif oilseed fit"},
        {"crop_id": "onion", "note": "Strong cash crop with good drainage"},
        {"crop_id": "sorghum", "note": "Drought-tolerant staple in black soil belts"},
        {"crop_id": "chilli", "note": "Suitable with supplemental irrigation"},
    ],
    "alluvial": [
        {"crop_id": "paddy", "note": "High yield where canal/borewell water is assured"},
        {"crop_id": "wheat", "note": "Classic rabi cereal in fertile alluvial plains"},
        {"crop_id": "sugarcane", "note": "Requires year-round irrigation"},
        {"crop_id": "potato", "note": "Loose alluvial loam supports tuber crops"},
        {"crop_id": "mustard", "note": "Low-water rabi oilseed option"},
    ],
    "laterite": [
        {"crop_id": "coconut", "note": "Suited to coastal and humid lateritic belts"},
        {"crop_id": "arecanut", "note": "Requires steady irrigation in sloping laterite"},
        {"crop_id": "ginger", "note": "Well suited to drained laterite with mulch"},
        {"crop_id": "turmeric", "note": "Good perennial/annual spice option"},
        {"crop_id": "banana", "note": "Performs well with organic matter and irrigation"},
    ],
    "loamy": [
        {"crop_id": "tomato", "note": "Balanced fertility & drainage for vegetables"},
        {"crop_id": "maize", "note": "High productivity across seasons"},
        {"crop_id": "onion", "note": "Uniform bulb development in loamy beds"},
        {"crop_id": "chilli", "note": "Strong vegetable crop with drip irrigation"},
        {"crop_id": "wheat", "note": "Reliable rabi grain crop"},
    ],
    "clay": [
        {"crop_id": "paddy", "note": "Water-holding clay soils suit transplanted rice"},
        {"crop_id": "sugarcane", "note": "Good where irrigation and drainage ditches exist"},
        {"crop_id": "chickpea", "note": "Suited as residual-moisture rabi pulse"},
    ],
    "sandy": [
        {"crop_id": "groundnut", "note": "Easy peg penetration in light sandy loam"},
        {"crop_id": "bajra", "note": "Resilient millet for low-rainfall sandy land"},
        {"crop_id": "sesame", "note": "Heat-tolerant low-water oilseed"},
    ],
}


def _f(val: Any, default: float | None = None) -> float | None:
    if val is None:
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _s(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, (datetime, date)):
        return val.isoformat()
    return str(val)


def _approx_coords(lat: float | None, lng: float | None, prop_id: str, exact_shared: bool, privileged: bool) -> tuple[float | None, float | None, bool]:
    """Never expose exact coordinates publicly unless owner permitted or viewer is owner/admin."""
    if lat is None or lng is None:
        return None, None, False
    if exact_shared or privileged:
        return float(lat), float(lng), False
    digest = hashlib.sha256(prop_id.encode("utf-8")).digest()
    dlat = ((digest[0] / 255.0) - 0.5) * 0.022
    dlng = ((digest[1] / 255.0) - 0.5) * 0.022
    return round(float(lat) + dlat, 3), round(float(lng) + dlng, 3), True


def _serialize_listing(row: dict[str, Any], viewer_id: str | None, is_admin: bool, saved_ids: set[str]) -> dict[str, Any]:
    owner_id = str(row["owner_id"])
    prop_id = str(row["property_id"])
    lid = str(row["id"])
    privileged = is_admin or (viewer_id == owner_id)
    lat, lng, is_approx = _approx_coords(
        row.get("lat"),
        row.get("lng"),
        prop_id,
        bool(row.get("exact_location_shared")),
        privileged,
    )
    ver_status = row.get("verification_status") or "not_submitted"
    return {
        "id": lid,
        "property_id": prop_id,
        "owner_id": owner_id,
        "owner_name": row.get("owner_name") or "Landowner",
        "owner_role": row.get("owner_role") or "farmer",
        "owner_suspended": bool(row.get("owner_suspended")),
        "listing_type": row["listing_type"],
        "title": row["title"],
        "state": row["state"],
        "district": row["district"],
        "village": row.get("village") or "",
        "landmark": row.get("landmark") or "",
        "total_area_acres": _f(row.get("total_area_acres"), 0.0),
        "soil_type": row.get("soil_type") or "unknown",
        "water_source": row.get("water_source") or "rainfed",
        "water_availability": row.get("water_availability") or "seasonal",
        "has_borewell": bool(row.get("has_borewell")),
        "has_electricity": bool(row.get("has_electricity")),
        "has_road_access": bool(row.get("has_road_access")),
        "road_type": row.get("road_type") or "village_road",
        "current_crops": row.get("current_crops") or "",
        "terrain": row.get("terrain") or "flat",
        "rainfall_mm": row.get("rainfall_mm"),
        "description": row.get("description") or "",
        "images": list(row.get("images") or []),
        "lat": lat,
        "lng": lng,
        "exact_location_shared": bool(row.get("exact_location_shared")),
        "is_approximate_location": is_approx,
        "price_total": _f(row.get("price_total")),
        "price_per_acre": _f(row.get("price_per_acre")),
        "rent_amount": _f(row.get("rent_amount")),
        "rent_period": row.get("rent_period"),
        "rental_duration_text": row.get("rental_duration_text") or "",
        "lease_amount": _f(row.get("lease_amount")),
        "lease_duration_months": row.get("lease_duration_months"),
        "permitted_crop_use": row.get("permitted_crop_use") or "",
        "usage_conditions": row.get("usage_conditions") or "",
        "available_from": _s(row.get("available_from")),
        "available_to": _s(row.get("available_to")),
        "contact_phone": row.get("contact_phone") or "",
        "contact_preferred": row.get("contact_preferred") or "phone_and_message",
        "status": row["status"],
        "is_flagged": bool(row.get("is_flagged")),
        "flag_reason": row.get("flag_reason"),
        "verification_status": ver_status,
        "is_verified_land": ver_status == trust.VERIFIED,
        "verification_note": row.get("verification_note") if privileged else None,
        "documents_count": int(row.get("documents_count") or 0),
        "is_saved": lid in saved_ids,
        "is_owner": viewer_id == owner_id,
        "created_at": _s(row.get("created_at")),
        "updated_at": _s(row.get("updated_at")),
    }


def list_listings(
    viewer_id: str,
    is_admin: bool,
    listing_type: str | None = None,
    q: str | None = None,
    state: str | None = None,
    district: str | None = None,
    village: str | None = None,
    min_budget: float | None = None,
    max_budget: float | None = None,
    min_acres: float | None = None,
    max_acres: float | None = None,
    soil_type: str | None = None,
    water_availability: str | None = None,
    has_road_access: bool | None = None,
    has_electricity: bool | None = None,
    min_duration_months: int | None = None,
    max_duration_months: int | None = None,
    saved_only: bool = False,
    mine_only: bool = False,
    include_inactive: bool = False,
) -> list[dict[str, Any]]:
    conds = []
    params: list[Any] = []

    if not include_inactive:
        if mine_only:
            conds.append("l.status <> 'removed'")
        else:
            conds.append("l.status = 'active'")
            # other users only ever see land that passed all verification steps
            conds.append(f"pv.verification_status = '{trust.VERIFIED}'")
    if listing_type and listing_type in LISTING_TYPES:
        conds.append("l.listing_type = %s")
        params.append(listing_type)
    if mine_only:
        conds.append("l.owner_id = %s::uuid")
        params.append(viewer_id)
    if q and q.strip():
        pat = f"%{q.strip()}%"
        conds.append("(l.title ilike %s or p.state ilike %s or p.district ilike %s or p.village ilike %s or p.current_crops ilike %s or p.description ilike %s)")
        params.extend([pat] * 6)
    if state and state.strip():
        conds.append("p.state ilike %s")
        params.append(f"%{state.strip()}%")
    if district and district.strip():
        conds.append("p.district ilike %s")
        params.append(f"%{district.strip()}%")
    if village and village.strip():
        conds.append("p.village ilike %s")
        params.append(f"%{village.strip()}%")
    if min_acres is not None:
        conds.append("p.total_area_acres >= %s")
        params.append(min_acres)
    if max_acres is not None:
        conds.append("p.total_area_acres <= %s")
        params.append(max_acres)
    if soil_type and soil_type.strip():
        conds.append("p.soil_type = %s")
        params.append(soil_type.strip())
    if water_availability and water_availability.strip():
        conds.append("p.water_availability = %s")
        params.append(water_availability.strip())
    if has_road_access is not None:
        conds.append("p.has_road_access = %s")
        params.append(has_road_access)
    if has_electricity is not None:
        conds.append("p.has_electricity = %s")
        params.append(has_electricity)
    if min_budget is not None:
        conds.append("coalesce(case when l.listing_type = 'sale' then l.price_total when l.listing_type = 'rent' then l.rent_amount else l.lease_amount end, 0) >= %s")
        params.append(min_budget)
    if max_budget is not None:
        conds.append("coalesce(case when l.listing_type = 'sale' then l.price_total when l.listing_type = 'rent' then l.rent_amount else l.lease_amount end, 0) <= %s")
        params.append(max_budget)
    if min_duration_months is not None:
        conds.append("coalesce(l.lease_duration_months, 0) >= %s")
        params.append(min_duration_months)
    if max_duration_months is not None:
        conds.append("coalesce(l.lease_duration_months, 0) <= %s")
        params.append(max_duration_months)
    if saved_only:
        conds.append("exists (select 1 from saved_properties sp where sp.listing_id = l.id and sp.user_id = %s::uuid)")
        params.append(viewer_id)

    where_sql = ("where " + " and ".join(conds)) if conds else ""

    with service_tx() as cur:
        cur.execute("select listing_id::text from saved_properties where user_id = %s::uuid", (viewer_id,))
        saved_ids = {r["listing_id"] for r in cur.fetchall()}

        cur.execute(f"""
            select l.*,
                   p.state, p.district, p.village, p.landmark, p.total_area_acres, p.soil_type,
                   p.water_source, p.water_availability, p.has_borewell, p.has_electricity,
                   p.has_road_access, p.road_type, p.current_crops, p.terrain, p.rainfall_mm,
                   p.description, p.images, p.lat, p.lng, p.exact_location_shared,
                   pr.full_name as owner_name, pr.role::text as owner_role, pr.is_suspended as owner_suspended,
                   pv.verification_status, pv.admin_note as verification_note,
                   (select count(*) from property_documents pd where pd.property_id = p.id) as documents_count
              from land_listings l
              join land_properties p on p.id = l.property_id
              left join profiles pr on pr.id = l.owner_id
              left join property_verification pv on pv.property_id = p.id
              {where_sql}
             order by l.created_at desc
             limit 200
        """, params)
        rows = cur.fetchall()

    return [_serialize_listing(r, viewer_id, is_admin, saved_ids) for r in rows]


def get_listing_detail(listing_id: str, viewer_id: str, is_admin: bool) -> dict[str, Any] | None:
    with service_tx() as cur:
        cur.execute("""
            select l.*,
                   p.state, p.district, p.village, p.landmark, p.total_area_acres, p.soil_type,
                   p.water_source, p.water_availability, p.has_borewell, p.has_electricity,
                   p.has_road_access, p.road_type, p.current_crops, p.terrain, p.rainfall_mm,
                   p.description, p.images, p.lat, p.lng, p.exact_location_shared,
                   pr.full_name as owner_name, pr.role::text as owner_role, pr.is_suspended as owner_suspended,
                   pv.verification_status, pv.admin_note as verification_note,
                   (select count(*) from property_documents pd where pd.property_id = p.id) as documents_count
              from land_listings l
              join land_properties p on p.id = l.property_id
              left join profiles pr on pr.id = l.owner_id
              left join property_verification pv on pv.property_id = p.id
             where l.id = %s::uuid
        """, (listing_id,))
        row = cur.fetchone()
        if not row:
            return None

        privileged = is_admin or str(row["owner_id"]) == viewer_id
        if not privileged and row.get("verification_status") != trust.VERIFIED:
            # unverified land is hidden, except from someone already in a conversation or deal about it
            cur.execute("""select 1 from land_enquiries where listing_id = %(l)s::uuid and requester_id = %(u)s::uuid
                           union all
                           select 1 from land_agreements where listing_id = %(l)s::uuid and party_id = %(u)s::uuid
                           limit 1""", {"l": listing_id, "u": viewer_id})
            if not cur.fetchone():
                return None

        cur.execute("select 1 from saved_properties where user_id = %s::uuid and listing_id = %s::uuid", (viewer_id, listing_id))
        saved_ids = {listing_id} if cur.fetchone() else set()

        item = _serialize_listing(row, viewer_id, is_admin, saved_ids)

        # Document metadata strictly exposed ONLY to property owner or Admin
        if is_admin or str(row["owner_id"]) == viewer_id:
            cur.execute("""
                select id, doc_type, doc_label, mime_type, file_size_bytes, created_at
                  from property_documents
                 where property_id = %s::uuid
                 order by created_at desc
            """, (str(row["property_id"]),))
            item["documents"] = [{
                "id": str(d["id"]),
                "doc_type": d["doc_type"],
                "doc_label": d["doc_label"],
                "mime_type": d["mime_type"],
                "file_size_bytes": d["file_size_bytes"],
                "created_at": _s(d["created_at"]),
            } for d in cur.fetchall()]
            item["verification"] = trust.verification_detail(cur, str(row["property_id"]))
        else:
            item["documents"] = []
            item["verification"] = None

        # Also list other active arrangements linked to the same physical property
        cur.execute("""
            select id, listing_type, title, status, price_total, rent_amount, lease_amount
              from land_listings
             where property_id = %s::uuid and id <> %s::uuid and status in ('active', 'sold', 'rented', 'leased')
        """, (str(row["property_id"]), listing_id))
        item["other_arrangements"] = [{
            "id": str(x["id"]),
            "listing_type": x["listing_type"],
            "title": x["title"],
            "status": x["status"],
            "price_total": _f(x["price_total"]),
            "rent_amount": _f(x["rent_amount"]),
            "lease_amount": _f(x["lease_amount"]),
        } for x in cur.fetchall()]

    return item


def create_property_and_listing(data: dict[str, Any], owner_id: str) -> dict[str, Any]:
    ltype = data["listing_type"]
    if ltype not in LISTING_TYPES:
        raise ValueError("Invalid listing type")

    areas = float(data["total_area_acres"])
    price_total = _f(data.get("price_total"))
    price_per_acre = _f(data.get("price_per_acre"))
    if ltype == "sale":
        if price_total and not price_per_acre and areas > 0:
            price_per_acre = round(price_total / areas, 2)
        elif price_per_acre and not price_total and areas > 0:
            price_total = round(price_per_acre * areas, 2)
        if not price_total or price_total <= 0:
            raise ValueError("Total price or price per acre is required for sale listings")
    elif ltype == "rent" and (not _f(data.get("rent_amount")) or float(data["rent_amount"]) <= 0):
        raise ValueError("Rent amount is required for rent listings")
    elif ltype == "lease" and (not _f(data.get("lease_amount")) or float(data["lease_amount"]) <= 0):
        raise ValueError("Lease amount is required for lease listings")

    images = [str(u).strip() for u in (data.get("images") or []) if str(u).strip()]
    prop_id = data.get("property_id")

    with service_tx() as cur:
        if prop_id:
            cur.execute("select id, owner_id from land_properties where id = %s::uuid", (prop_id,))
            ex = cur.fetchone()
            if not ex:
                raise ValueError("Referenced property not found")
            if str(ex["owner_id"]) != owner_id:
                raise PermissionError("You do not own that property")
            trust.check_location_lock(cur, prop_id, data)
            cur.execute("""
                update land_properties set
                  title = %s, state = %s, district = %s, village = %s, landmark = %s,
                  total_area_acres = %s, soil_type = %s, water_source = %s, water_availability = %s,
                  has_borewell = %s, has_electricity = %s, has_road_access = %s, road_type = %s,
                  current_crops = %s, terrain = %s, rainfall_mm = %s, description = %s,
                  images = case when cardinality(%s::text[]) > 0 then %s::text[] else images end,
                  lat = coalesce(%s, lat), lng = coalesce(%s, lng),
                  exact_location_shared = %s
                where id = %s::uuid
            """, (
                data["title"].strip(), data["state"].strip(), data["district"].strip(),
                (data.get("village") or "").strip(), (data.get("landmark") or "").strip(),
                areas, data.get("soil_type") or "unknown", data.get("water_source") or "rainfed",
                data.get("water_availability") or "seasonal",
                bool(data.get("has_borewell")), bool(data.get("has_electricity")),
                bool(data.get("has_road_access", True)), (data.get("road_type") or "village_road").strip(),
                (data.get("current_crops") or "").strip(), data.get("terrain") or "flat",
                data.get("rainfall_mm"), (data.get("description") or "").strip(),
                images, images, _f(data.get("lat")), _f(data.get("lng")),
                bool(data.get("exact_location_shared")), prop_id,
            ))
        else:
            cur.execute("""
                insert into land_properties (
                  owner_id, title, state, district, village, landmark, total_area_acres,
                  soil_type, water_source, water_availability, has_borewell, has_electricity,
                  has_road_access, road_type, current_crops, terrain, rainfall_mm, description,
                  images, lat, lng, exact_location_shared
                ) values (
                  %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::text[], %s, %s, %s
                ) returning id
            """, (
                owner_id, data["title"].strip(), data["state"].strip(), data["district"].strip(),
                (data.get("village") or "").strip(), (data.get("landmark") or "").strip(),
                areas, data.get("soil_type") or "unknown", data.get("water_source") or "rainfed",
                data.get("water_availability") or "seasonal",
                bool(data.get("has_borewell")), bool(data.get("has_electricity")),
                bool(data.get("has_road_access", True)), (data.get("road_type") or "village_road").strip(),
                (data.get("current_crops") or "").strip(), data.get("terrain") or "flat",
                data.get("rainfall_mm"), (data.get("description") or "").strip(),
                images, _f(data.get("lat")), _f(data.get("lng")), bool(data.get("exact_location_shared")),
            ))
            prop_id = str(cur.fetchone()["id"])

            cur.execute("""
                insert into property_verification (property_id, verification_status)
                values (%s::uuid, 'not_submitted')
                on conflict (property_id) do nothing
            """, (prop_id,))

        if images:
            cur.execute("delete from property_images where property_id = %s::uuid", (prop_id,))
            for idx, url in enumerate(images):
                cur.execute("""
                    insert into property_images (property_id, owner_id, image_url, sort_order)
                    values (%s::uuid, %s::uuid, %s, %s)
                """, (prop_id, owner_id, url, idx))

        cur.execute("""
            insert into land_listings (
              property_id, owner_id, listing_type, title, price_total, price_per_acre,
              rent_amount, rent_period, rental_duration_text, lease_amount, lease_duration_months,
              permitted_crop_use, usage_conditions, available_from, available_to,
              contact_phone, contact_preferred, status
            ) values (
              %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, coalesce(%s::date, current_date),
              %s::date, %s, %s, 'active'
            ) returning id
        """, (
            prop_id, owner_id, ltype, data["title"].strip(),
            price_total if ltype == "sale" else None,
            price_per_acre if ltype == "sale" else None,
            _f(data.get("rent_amount")) if ltype == "rent" else None,
            (data.get("rent_period") or "season") if ltype == "rent" else None,
            (data.get("rental_duration_text") or "").strip(),
            _f(data.get("lease_amount")) if ltype == "lease" else None,
            data.get("lease_duration_months") if ltype == "lease" else None,
            (data.get("permitted_crop_use") or "").strip(),
            (data.get("usage_conditions") or "").strip(),
            data.get("available_from") or None,
            data.get("available_to") or None,
            (data.get("contact_phone") or "").strip(),
            (data.get("contact_preferred") or "phone_and_message").strip(),
        ))
        listing_id = str(cur.fetchone()["id"])

    return get_listing_detail(listing_id, owner_id, False)


def update_listing(listing_id: str, data: dict[str, Any], user_id: str, is_admin: bool) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            select l.*, p.id as prop_id, p.total_area_acres
              from land_listings l
              join land_properties p on p.id = l.property_id
             where l.id = %s::uuid
        """, (listing_id,))
        row = cur.fetchone()
        if not row:
            raise ValueError("Listing not found")
        if not is_admin and str(row["owner_id"]) != user_id:
            raise PermissionError("Only the landowner or admin can update this listing")
        if data.get("status") in ("sold", "rented", "leased") and not is_admin:
            raise ValueError("Land is marked sold/rented/leased only by completing the handover checklist: "
                             "accept a buyer's enquiry, start the handover and upload the papers.")

        prop_id = str(row["prop_id"])
        # Property updates when supplied
        prop_fields = {}
        for k in (
            "title", "state", "district", "village", "landmark", "total_area_acres",
            "soil_type", "water_source", "water_availability", "has_borewell",
            "has_electricity", "has_road_access", "road_type", "current_crops",
            "terrain", "rainfall_mm", "description", "lat", "lng", "exact_location_shared",
        ):
            if k in data and data[k] is not None:
                prop_fields[k] = data[k]
        if "images" in data and data["images"] is not None:
            imgs = [str(u).strip() for u in data["images"] if str(u).strip()]
            prop_fields["images"] = imgs
            cur.execute("delete from property_images where property_id = %s::uuid", (prop_id,))
            for idx, url in enumerate(imgs):
                cur.execute("""
                    insert into property_images (property_id, owner_id, image_url, sort_order)
                    values (%s::uuid, %s::uuid, %s, %s)
                """, (prop_id, str(row["owner_id"]), url, idx))

        if prop_fields and not is_admin:
            trust.check_location_lock(cur, prop_id, prop_fields)
        if prop_fields:
            sets = ", ".join(f"{k} = %s" for k in prop_fields)
            cur.execute(f"update land_properties set {sets} where id = %s::uuid", [*prop_fields.values(), prop_id])

        # Listing updates
        list_fields = {}
        for k in (
            "title", "price_total", "price_per_acre", "rent_amount", "rent_period",
            "rental_duration_text", "lease_amount", "lease_duration_months",
            "permitted_crop_use", "usage_conditions", "available_from", "available_to",
            "contact_phone", "status",
        ):
            if k in data and data[k] is not None:
                list_fields[k] = data[k]

        areas = _f(prop_fields.get("total_area_acres"), _f(row["total_area_acres"], 1.0)) or 1.0
        if "price_total" in list_fields and "price_per_acre" not in list_fields and row["listing_type"] == "sale":
            list_fields["price_per_acre"] = round(float(list_fields["price_total"]) / areas, 2)

        if list_fields:
            sets = ", ".join(f"{k} = %s" for k in list_fields)
            cur.execute(f"update land_listings set {sets} where id = %s::uuid", [*list_fields.values(), listing_id])

        # (agreements are created by the handover checklist — services/land_handover.py — not here)

    return get_listing_detail(listing_id, user_id, is_admin)


def delete_listing(listing_id: str, user_id: str, is_admin: bool) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, owner_id, property_id from land_listings where id = %s::uuid", (listing_id,))
        row = cur.fetchone()
        if not row:
            raise ValueError("Listing not found")
        if not is_admin and str(row["owner_id"]) != user_id:
            raise PermissionError("Only the landowner or admin can delete this listing")
        cur.execute("delete from land_listings where id = %s::uuid", (listing_id,))
        cur.execute("select count(*) as cnt from land_listings where property_id = %s::uuid", (str(row["property_id"]),))
        if cur.fetchone()["cnt"] == 0:
            cur.execute("delete from land_properties where id = %s::uuid", (str(row["property_id"]),))
    return {"deleted": listing_id}


def toggle_saved(listing_id: str, user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id from saved_properties where user_id = %s::uuid and listing_id = %s::uuid", (user_id, listing_id))
        ex = cur.fetchone()
        if ex:
            cur.execute("delete from saved_properties where id = %s::uuid", (str(ex["id"]),))
            return {"listing_id": listing_id, "is_saved": False}
        cur.execute("""
            insert into saved_properties (user_id, listing_id)
            values (%s::uuid, %s::uuid)
            on conflict (user_id, listing_id) do nothing
        """, (user_id, listing_id))
        return {"listing_id": listing_id, "is_saved": True}


def register_document(property_id: str, doc_type: str, doc_label: str, storage_path: str, mime_type: str, file_size_bytes: int, user_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, owner_id from land_properties where id = %s::uuid", (property_id,))
        prop = cur.fetchone()
        if not prop:
            raise ValueError("Property not found")
        if str(prop["owner_id"]) != user_id:
            raise PermissionError("Only the property owner can upload verification documents")

        cur.execute("""
            insert into property_documents (property_id, owner_id, doc_type, doc_label, storage_path, mime_type, file_size_bytes)
            values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s)
            returning *
        """, (property_id, user_id, doc_type, doc_label.strip(), storage_path, mime_type, file_size_bytes))
        doc = cur.fetchone()
        # Uploading does not change the status: the owner submits for verification once every paper is there
        # (services/land_trust.py), and only staff can mark land as checked or verified.
        vstatus = trust.verification_detail(cur, property_id)["status"]

    return {
        "id": str(doc["id"]),
        "property_id": property_id,
        "doc_type": doc["doc_type"],
        "doc_label": doc["doc_label"],
        "verification_status": vstatus,
        "created_at": _s(doc["created_at"]),
    }


def get_document_signed_url(doc_id: str, user_id: str, is_admin: bool) -> dict[str, str]:
    with service_tx() as cur:
        cur.execute("select id, owner_id, storage_path, doc_label from property_documents where id = %s::uuid", (doc_id,))
        doc = cur.fetchone()
        # the buyer/tenant of a handover may open the papers attached to that handover
        party_ok = bool(doc) and party_can_view_document(cur, doc_id, user_id)
    if not doc:
        raise ValueError("Document not found")
    if not is_admin and str(doc["owner_id"]) != user_id and not party_ok:
        raise PermissionError("Access denied: ownership documents are private")
    return {"signed_url": sign_private_path(doc["storage_path"]), "doc_label": doc["doc_label"]}


def sign_private_path(storage_path: str) -> str:
    """A 2-minute link to a file in the private land-documents bucket (callers check access first)."""
    svc_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not svc_key:
        raise RuntimeError("Document signing unavailable")
    url = f"{config.SUPABASE_URL}/storage/v1/object/sign/land-documents/{storage_path.lstrip('/')}"
    resp = httpx.post(
        url,
        headers={"apikey": svc_key, "Authorization": f"Bearer {svc_key}", "Content-Type": "application/json"},
        json={"expiresIn": 120},
        timeout=15,
    )
    resp.raise_for_status()
    signed = resp.json().get("signedURL") or ""
    return signed if signed.startswith("http") else f"{config.SUPABASE_URL}/storage/v1{signed}"


def delete_document(doc_id: str, user_id: str, is_admin: bool) -> dict[str, str]:
    with service_tx() as cur:
        cur.execute("select id, owner_id, storage_path, property_id, doc_type from property_documents where id = %s::uuid", (doc_id,))
        doc = cur.fetchone()
        if not doc:
            raise ValueError("Document not found")
        if not is_admin and str(doc["owner_id"]) != user_id:
            raise PermissionError("Access denied")
        cur.execute("delete from property_documents where id = %s::uuid", (doc_id,))
        trust.on_document_removed(cur, str(doc["property_id"]), doc["doc_type"])
    return {"deleted": doc_id}


def _require_trusted(cur, lst: dict, user_id: str) -> None:
    """Contact, visits and deals need verified land AND a verified buyer (services/land_trust.py)."""
    if lst["status"] != "active" or not trust.property_is_verified(cur, str(lst["property_id"])):
        raise ValueError("This land is not open for enquiries")
    if not trust.buyer_is_verified(cur, user_id):
        raise PermissionError("Verify yourself as a land buyer first: AgriLand → Verify to buy. "
                              "It protects farmers and takes one staff call.")


def create_enquiry(listing_id: str, user_id: str, user_name: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, property_id, owner_id, listing_type, status from land_listings where id = %s::uuid", (listing_id,))
        lst = cur.fetchone()
        if not lst:
            raise ValueError("Listing not found")
        if str(lst["owner_id"]) == user_id:
            raise ValueError("You cannot send an enquiry on your own property")
        _require_trusted(cur, lst, user_id)
        etype = data.get("enquiry_type") or ("buy" if lst["listing_type"] == "sale" else lst["listing_type"])
        cur.execute("""
            insert into land_enquiries (
              listing_id, property_id, owner_id, requester_id, enquiry_type,
              requester_name, requester_phone, offered_amount, preferred_duration, message, status
            ) values (%s::uuid, %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, 'pending')
            returning *
        """, (
            listing_id, str(lst["property_id"]), str(lst["owner_id"]), user_id, etype,
            (data.get("requester_name") or user_name or "User").strip(),
            (data.get("requester_phone") or "").strip(),
            _f(data.get("offered_amount")),
            (data.get("preferred_duration") or "").strip(),
            data["message"].strip(),
        ))
        row = cur.fetchone()
    return {
        "id": str(row["id"]),
        "listing_id": str(row["listing_id"]),
        "enquiry_type": row["enquiry_type"],
        "status": row["status"],
        "created_at": _s(row["created_at"]),
    }


def update_enquiry(enquiry_id: str, user_id: str, is_admin: bool, status: str, owner_reply: str | None) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select * from land_enquiries where id = %s::uuid", (enquiry_id,))
        row = cur.fetchone()
        if not row:
            raise ValueError("Enquiry not found")
        is_owner = str(row["owner_id"]) == user_id
        is_req = str(row["requester_id"]) == user_id
        if not (is_owner or is_req or is_admin):
            raise PermissionError("Access denied")
        if not (is_owner or is_admin) and status != "closed":
            raise PermissionError("Only the landowner can accept or respond to an enquiry")
        cur.execute("""
            update land_enquiries set status = %s, owner_reply = coalesce(%s, owner_reply)
             where id = %s::uuid returning *
        """, (status, (owner_reply or "").strip() or None, enquiry_id))
        up = cur.fetchone()
    return {"id": str(up["id"]), "status": up["status"], "owner_reply": up["owner_reply"]}


def create_visit(listing_id: str, user_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, property_id, owner_id, status from land_listings where id = %s::uuid", (listing_id,))
        lst = cur.fetchone()
        if not lst:
            raise ValueError("Listing not found")
        if str(lst["owner_id"]) == user_id:
            raise ValueError("Owners do not need to schedule a site visit on their own land")
        _require_trusted(cur, lst, user_id)
        cur.execute("""
            insert into site_visits (
              listing_id, property_id, owner_id, visitor_id, preferred_date, preferred_slot, visitor_phone, visitor_note, status
            ) values (%s::uuid, %s::uuid, %s::uuid, %s::uuid, %s::date, %s, %s, %s, 'requested')
            returning *
        """, (
            listing_id, str(lst["property_id"]), str(lst["owner_id"]), user_id,
            data["preferred_date"], data.get("preferred_slot") or "morning",
            (data.get("visitor_phone") or "").strip(),
            (data.get("visitor_note") or "").strip(),
        ))
        v = cur.fetchone()
    return {"id": str(v["id"]), "status": v["status"], "preferred_date": _s(v["preferred_date"])}


def update_visit(visit_id: str, user_id: str, is_admin: bool, status: str, owner_note: str | None) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select * from site_visits where id = %s::uuid", (visit_id,))
        v = cur.fetchone()
        if not v:
            raise ValueError("Site visit not found")
        is_owner = str(v["owner_id"]) == user_id
        is_visitor = str(v["visitor_id"]) == user_id
        if not (is_owner or is_visitor or is_admin):
            raise PermissionError("Access denied")
        if not (is_owner or is_admin) and status != "cancelled":
            raise PermissionError("Only the landowner can confirm site visits")
        cur.execute("""
            update site_visits set status = %s, owner_note = coalesce(%s, owner_note)
             where id = %s::uuid returning *
        """, (status, (owner_note or "").strip() or None, visit_id))
        up = cur.fetchone()
    return {"id": str(up["id"]), "status": up["status"]}


def my_dashboard(user_id: str, is_admin: bool) -> dict[str, Any]:
    mine = list_listings(user_id, is_admin, mine_only=True)
    saved = list_listings(user_id, is_admin, saved_only=True)

    with service_tx() as cur:
        cur.execute("""
            select e.*, l.title as listing_title, l.listing_type, p.district, p.state
              from land_enquiries e
              join land_listings l on l.id = e.listing_id
              join land_properties p on p.id = e.property_id
             where e.owner_id = %s::uuid
             order by e.created_at desc
        """, (user_id,))
        enq_received = cur.fetchall()

        cur.execute("""
            select e.*, l.title as listing_title, l.listing_type, p.district, p.state
              from land_enquiries e
              join land_listings l on l.id = e.listing_id
              join land_properties p on p.id = e.property_id
             where e.requester_id = %s::uuid
             order by e.created_at desc
        """, (user_id,))
        enq_sent = cur.fetchall()

        cur.execute("""
            select v.*, l.title as listing_title, l.listing_type, pr.full_name as visitor_name
              from site_visits v
              join land_listings l on l.id = v.listing_id
              left join profiles pr on pr.id = v.visitor_id
             where v.owner_id = %s::uuid
             order by v.preferred_date asc
        """, (user_id,))
        visits_received = cur.fetchall()

        cur.execute("""
            select v.*, l.title as listing_title, l.listing_type, p.district, p.state
              from site_visits v
              join land_listings l on l.id = v.listing_id
              join land_properties p on p.id = v.property_id
             where v.visitor_id = %s::uuid
             order by v.preferred_date asc
        """, (user_id,))
        visits_requested = cur.fetchall()

        cur.execute("""
            select a.*, l.title as listing_title
              from land_agreements a
              join land_listings l on l.id = a.listing_id
             where a.owner_id = %s::uuid or a.party_id = %s::uuid
             order by a.created_at desc
        """, (user_id, user_id))
        agreements = cur.fetchall()

    def ser_enq(r):
        return {
            "id": str(r["id"]),
            "listing_id": str(r["listing_id"]),
            "listing_title": r["listing_title"],
            "listing_type": r["listing_type"],
            "location": f"{r['district']}, {r['state']}",
            "enquiry_type": r["enquiry_type"],
            "requester_name": r["requester_name"],
            "requester_phone": r["requester_phone"],
            "offered_amount": _f(r["offered_amount"]),
            "preferred_duration": r["preferred_duration"],
            "message": r["message"],
            "owner_reply": r["owner_reply"],
            "status": r["status"],
            "created_at": _s(r["created_at"]),
        }

    def ser_visit(r):
        return {
            "id": str(r["id"]),
            "listing_id": str(r["listing_id"]),
            "listing_title": r["listing_title"],
            "listing_type": r["listing_type"],
            "visitor_name": r.get("visitor_name") or "",
            "visitor_phone": r["visitor_phone"],
            "preferred_date": _s(r["preferred_date"]),
            "preferred_slot": r["preferred_slot"],
            "visitor_note": r["visitor_note"],
            "owner_note": r["owner_note"],
            "status": r["status"],
        }

    enq_r = [ser_enq(r) for r in enq_received]
    interested_listing_ids = {r["listing_id"] for r in enq_sent}
    return {
        "owner": {
            "my_listings": mine,
            "active_listings": [x for x in mine if x["status"] == "active"],
            "pending_enquiries": [e for e in enq_r if e["status"] == "pending"],
            "enquiries": enq_r,
            "interested_buyers": [e for e in enq_r if e["enquiry_type"] == "buy"],
            "rental_enquiries": [e for e in enq_r if e["enquiry_type"] == "rent"],
            "lease_enquiries": [e for e in enq_r if e["enquiry_type"] == "lease"],
            "site_visits": [ser_visit(v) for v in visits_received],
            "completed_transactions": [{
                "id": str(a["id"]),
                "listing_id": str(a["listing_id"]),
                "listing_title": a["listing_title"],
                "agreement_type": a["agreement_type"],
                "agreed_amount": _f(a["agreed_amount"]),
                "status": a["status"],
                "created_at": _s(a["created_at"]),
            } for a in agreements],
        },
        "searcher": {
            "saved_properties": saved,
            "my_enquiries": [ser_enq(r) for r in enq_sent],
            "scheduled_visits": [ser_visit(v) for v in visits_requested],
            "interested_count": len(interested_listing_ids),
        },
    }


def evaluate_suitability(soil_type: str, water_availability: str, rainfall_mm: int | None, terrain: str, intended_crop: str | None) -> dict[str, Any]:
    soil = (soil_type or "loamy").lower()
    base = list(_SOIL_CROPS.get(soil, _SOIL_CROPS["loamy"]))

    with service_tx() as cur:
        cur.execute("select id, name_en from crops")
        crop_names = {r["id"]: r["name_en"] for r in cur.fetchall()}

    recommendations = []
    for item in base:
        cid = item["crop_id"]
        note = item["note"]
        if water_availability in ("limited", "none") and cid in ("paddy", "sugarcane", "arecanut", "banana"):
            continue
        if terrain in ("undulating", "gentle_slope") and cid == "paddy":
            note = "Consider terraced bunding for paddy on sloping ground"
        recommendations.append({
            "crop_id": cid,
            "crop_name": crop_names.get(cid, cid.replace("_", " ").title()),
            "suitability": "High" if water_availability == "year_round" else "Moderate",
            "reason": note,
        })

    if not recommendations:
        recommendations.append({
            "crop_id": "ragi",
            "crop_name": crop_names.get("ragi", "Ragi"),
            "suitability": "Moderate",
            "reason": "Resilient dryland millet suited for rainfed / limited-water conditions",
        })

    intended_note = None
    if intended_crop and intended_crop.strip():
        ic = intended_crop.strip().lower()
        match = next((r for r in recommendations if ic in r["crop_name"].lower() or ic == r["crop_id"]), None)
        if match:
            intended_note = f"{match['crop_name']} appears compatible with {soil} soil and {water_availability.replace('_', ' ')} water."
        else:
            intended_note = f"{intended_crop.strip()} may need tailored soil testing and local irrigation planning before planting on {soil} soil."

    return {
        "soil_type": soil,
        "water_availability": water_availability,
        "terrain": terrain,
        "rainfall_mm": rainfall_mm,
        "intended_crop_note": intended_note,
        "recommended_crops": recommendations[:6],
        "disclaimer": "Preliminary suitability guidance only. Please consult your local Krishi Vigyan Kendra (KVK), soil health card lab, and agricultural officer before cropping decisions.",
    }


def estimate_price_from_comparables(
    listing_type: str,
    state: str | None,
    district: str | None,
    area_acres: float,
    water_availability: str | None,
    has_road_access: bool | None,
) -> dict[str, Any]:
    """Compute an indicative range ONLY from real comparable listings in Postgres (no mock data)."""
    ltype = listing_type if listing_type in LISTING_TYPES else "sale"
    conds = ["l.listing_type = %s", "l.status in ('active', 'sold', 'rented', 'leased')"]
    params: list[Any] = [ltype]

    if state and state.strip():
        conds.append("p.state ilike %s")
        params.append(f"%{state.strip()}%")
    if district and district.strip():
        conds.append("p.district ilike %s")
        params.append(f"%{district.strip()}%")

    where_sql = " and ".join(conds)
    with service_tx() as cur:
        cur.execute(f"""
            select p.total_area_acres, l.price_total, l.price_per_acre, l.rent_amount, l.lease_amount,
                   p.water_availability, p.has_road_access
              from land_listings l
              join land_properties p on p.id = l.property_id
             where {where_sql}
             limit 100
        """, params)
        rows = cur.fetchall()

    rates = []
    for r in rows:
        acres = max(_f(r["total_area_acres"], 1.0) or 1.0, 0.01)
        if ltype == "sale":
            per_acre = _f(r["price_per_acre"]) or ((_f(r["price_total"]) or 0) / acres)
        elif ltype == "rent":
            per_acre = (_f(r["rent_amount"]) or 0) / acres
        else:
            per_acre = (_f(r["lease_amount"]) or 0) / acres
        if per_acre > 0:
            rates.append(per_acre)

    if len(rates) < 2:
        return {
            "listing_type": ltype,
            "comparable_count": len(rates),
            "has_sufficient_data": False,
            "message": "Insufficient comparable listings in this region to calculate a reliable indicative range yet.",
            "disclaimer": "Indicative estimates rely strictly on listed comparable properties — never an official property valuation.",
        }

    rates.sort()
    mid = rates[len(rates) // 2]
    factor = 1.0
    if water_availability == "year_round":
        factor *= 1.08
    elif water_availability in ("limited", "none"):
        factor *= 0.90
    if has_road_access is False:
        factor *= 0.92

    low_per_acre = round(rates[0] * factor, 0)
    mid_per_acre = round(mid * factor, 0)
    high_per_acre = round(rates[-1] * factor, 0)

    return {
        "listing_type": ltype,
        "comparable_count": len(rates),
        "has_sufficient_data": True,
        "per_acre_low": low_per_acre,
        "per_acre_median": mid_per_acre,
        "per_acre_high": high_per_acre,
        "estimated_total_low": round(low_per_acre * area_acres, 0),
        "estimated_total_high": round(high_per_acre * area_acres, 0),
        "disclaimer": "Preliminary indicative range based solely on live listed comparables — NOT an official government guidance value or certified valuation.",
    }


def create_report(listing_id: str, reporter_id: str, reason: str, details: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id from land_listings where id = %s::uuid", (listing_id,))
        if not cur.fetchone():
            raise ValueError("Listing not found")
        cur.execute("""
            insert into land_reports (listing_id, reporter_id, reason, details, status)
            values (%s::uuid, %s::uuid, %s, %s, 'open')
            returning id, status, created_at
        """, (listing_id, reporter_id, reason.strip(), (details or "").strip()))
        r = cur.fetchone()
    return {"id": str(r["id"]), "status": r["status"], "created_at": _s(r["created_at"])}


def admin_overview(admin_id: str) -> dict[str, Any]:
    listings = list_listings(admin_id, True, include_inactive=True)
    with service_tx() as cur:
        cur.execute("""
            select pd.*, p.title as property_title
              from property_documents pd
              join land_properties p on p.id = pd.property_id
             order by pd.created_at desc limit 200
        """)
        docs = [{
            "id": str(d["id"]),
            "property_id": str(d["property_id"]),
            "property_title": d["property_title"],
            "owner_id": str(d["owner_id"]),
            "doc_type": d["doc_type"],
            "doc_label": d["doc_label"],
            "mime_type": d["mime_type"],
            "created_at": _s(d["created_at"]),
        } for d in cur.fetchall()]

        cur.execute("""
            select lr.*, l.title as listing_title, pr.full_name as reporter_name
              from land_reports lr
              join land_listings l on l.id = lr.listing_id
              left join profiles pr on pr.id = lr.reporter_id
             order by lr.created_at desc limit 100
        """)
        reports = [{
            "id": str(r["id"]),
            "listing_id": str(r["listing_id"]),
            "listing_title": r["listing_title"],
            "reporter_name": r["reporter_name"] or "User",
            "reason": r["reason"],
            "details": r["details"],
            "status": r["status"],
            "admin_note": r["admin_note"],
            "created_at": _s(r["created_at"]),
        } for r in cur.fetchall()]

        cur.execute("""
            select e.*, l.title as listing_title
              from land_enquiries e
              join land_listings l on l.id = e.listing_id
             order by e.created_at desc limit 100
        """)
        enquiries = [{
            "id": str(e["id"]),
            "listing_id": str(e["listing_id"]),
            "listing_title": e["listing_title"],
            "enquiry_type": e["enquiry_type"],
            "requester_name": e["requester_name"],
            "requester_phone": e["requester_phone"],
            "message": e["message"],
            "status": e["status"],
            "created_at": _s(e["created_at"]),
        } for e in cur.fetchall()]

        cur.execute("select count(*) as n from land_buyer_verifications where status in ('submitted', 'under_review')")
        pending_buyers = cur.fetchone()["n"]

    return {
        "listings": listings,
        "documents": docs,
        "reports": reports,
        "enquiries": enquiries,
        "counts": {
            "total_listings": len(listings),
            "sale": sum(1 for l in listings if l["listing_type"] == "sale"),
            "rent": sum(1 for l in listings if l["listing_type"] == "rent"),
            "lease": sum(1 for l in listings if l["listing_type"] == "lease"),
            "flagged": sum(1 for l in listings if l["is_flagged"]),
            "open_reports": sum(1 for r in reports if r["status"] == "open"),
            # one property can have several listings: count each property once
            "pending_docs": len({l["property_id"] for l in listings
                                 if l["verification_status"] in ("documents_submitted", "under_review", "survey_submitted")}),
            "pending_buyers": pending_buyers,
        },
    }


def admin_verify_property(property_id: str, verification_status: str, admin_note: str | None, admin_id: str) -> dict[str, Any]:
    """Staff decision on land verification; the allowed steps are enforced in land_trust.admin_set_status."""
    return trust.admin_set_status(property_id, verification_status, admin_note, admin_id)


def admin_moderate_listing(listing_id: str, action: str, reason: str | None, admin_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, owner_id from land_listings where id = %s::uuid", (listing_id,))
        row = cur.fetchone()
        if not row:
            raise ValueError("Listing not found")

        if action == "approve":
            cur.execute("update land_listings set status = 'active', is_flagged = false, flag_reason = null where id = %s::uuid", (listing_id,))
        elif action == "reject":
            cur.execute("update land_listings set status = 'rejected', is_flagged = true, flag_reason = %s where id = %s::uuid", ((reason or "Rejected by admin").strip(), listing_id))
        elif action == "flag":
            cur.execute("update land_listings set is_flagged = true, flag_reason = %s where id = %s::uuid", ((reason or "Flagged for admin review").strip(), listing_id))
        elif action == "unflag":
            cur.execute("update land_listings set is_flagged = false, flag_reason = null where id = %s::uuid", (listing_id,))
        elif action == "suspend_owner":
            owner_uid = str(row["owner_id"])
            if owner_uid == admin_id:
                raise ValueError("Cannot suspend own admin account")
            cur.execute("update profiles set is_suspended = true where id = %s::uuid and role <> 'admin'", (owner_uid,))
            cur.execute("update land_listings set status = 'paused', is_flagged = true, flag_reason = coalesce(%s, 'Account suspended') where owner_id = %s::uuid", ((reason or "").strip() or None, owner_uid))
        else:
            raise ValueError("Unsupported moderation action")
    return {"listing_id": listing_id, "action": action}


def admin_update_report(report_id: str, status: str, admin_note: str | None, admin_id: str) -> dict[str, Any]:
    if status not in ("open", "reviewed", "dismissed"):
        raise ValueError("Invalid report status")
    with service_tx() as cur:
        cur.execute("""
            update land_reports set status = %s, admin_note = %s, reviewed_by = %s::uuid
             where id = %s::uuid returning id, status
        """, (status, (admin_note or "").strip() or None, admin_id, report_id))
        r = cur.fetchone()
        if not r:
            raise ValueError("Report not found")
    return {"id": str(r["id"]), "status": r["status"]}
