"""AgriMachine Sharing Network — Farmer Portal ONLY service layer.

Strictly isolated from Buyer Portal tables and logic. All routes call this
through the `require_farmer` FastAPI dependency (`user.role == 'farmer'`).
"""
from __future__ import annotations

import datetime as dt
import math
from decimal import Decimal
from typing import Any

import psycopg
from fastapi import HTTPException, status

from ..db import service_tx, user_tx

MACHINE_CATEGORIES = (
    "tractor", "harvester", "rotavator", "power_tiller", "seed_drill",
    "irrigation_pump", "sprayer", "drone", "thresher", "other",
)
OPERATOR_SPECIALTIES = ("tractor", "harvester", "drone", "sprayer", "other")

# Seasonal demand profile by month (1..12) in Indian cropping cycles (Kharif Jun-Oct, Rabi Oct-Mar, Zaid Mar-May)
SEASONAL_DEMAND: dict[str, dict[int, str]] = {
    "tractor":         {1: "medium", 2: "medium", 3: "medium", 4: "low",    5: "high",   6: "high",   7: "high",   8: "medium", 9: "medium", 10: "high",   11: "high",   12: "medium"},
    "rotavator":       {1: "low",    2: "low",    3: "low",    4: "medium", 5: "high",   6: "high",   7: "high",   8: "low",    9: "medium", 10: "high",   11: "high",   12: "low"},
    "power_tiller":    {1: "medium", 2: "medium", 3: "low",    4: "low",    5: "high",   6: "high",   7: "high",   8: "medium", 9: "medium", 10: "high",   11: "high",   12: "medium"},
    "seed_drill":      {1: "low",    2: "low",    3: "low",    4: "low",    5: "medium", 6: "high",   7: "high",   8: "low",    9: "low",    10: "high",   11: "high",   12: "low"},
    "irrigation_pump": {1: "high",   2: "high",   3: "high",   4: "high",   5: "high",   6: "medium", 7: "low",    8: "low",    9: "medium", 10: "medium", 11: "high",   12: "high"},
    "sprayer":         {1: "high",   2: "medium", 3: "low",    4: "low",    5: "low",    6: "low",    7: "medium", 8: "high",   9: "high",   10: "medium", 11: "medium", 12: "high"},
    "drone":           {1: "high",   2: "medium", 3: "low",    4: "low",    5: "low",    6: "low",    7: "medium", 8: "high",   9: "high",   10: "medium", 11: "medium", 12: "high"},
    "harvester":       {1: "low",    2: "medium", 3: "high",   4: "high",   5: "medium", 6: "low",    7: "low",    8: "low",    9: "medium", 10: "high",   11: "high",   12: "medium"},
    "thresher":        {1: "low",    2: "medium", 3: "high",   4: "high",   5: "medium", 6: "low",    7: "low",    8: "low",    9: "low",    10: "high",   11: "high",   12: "medium"},
    "other":           {m: "medium" for m in range(1, 13)},
}

SEASON_ACTIVITY_LABEL: dict[str, dict[int, str]] = {
    "tractor":         {5: "Pre-monsoon tillage", 6: "Kharif land preparation", 7: "Sowing haulage", 10: "Rabi tillage", 11: "Rabi land prep"},
    "rotavator":       {5: "Soil pulverization", 6: "Kharif seedbed prep", 7: "Puddling", 10: "Paddy residue incorporation", 11: "Rabi seedbed prep"},
    "harvester":       {3: "Rabi wheat/gram harvest", 4: "Peak Rabi harvesting", 10: "Kharif paddy harvest", 11: "Kharif harvest & post-harvest"},
    "thresher":        {3: "Rabi threshing", 4: "Peak wheat/pulse threshing", 10: "Maize/pulse threshing", 11: "Paddy/grain threshing"},
    "drone":           {1: "Rabi micronutrient spray", 8: "Kharif pest/foliar spray", 9: "Flowering-stage protection", 12: "Rabi pest control"},
    "sprayer":         {1: "Rabi pest protection", 8: "Kharif weed/pest spray", 9: "Late Kharif crop care", 12: "Winter spray cycle"},
    "irrigation_pump": {1: "Rabi critical irrigation", 2: "Grain-fill irrigation", 3: "Summer/Zaid irrigation", 4: "Dry-spell irrigation", 5: "Nursery/pre-sowing"},
    "seed_drill":      {6: "Kharif line sowing", 7: "Soybean/maize sowing", 10: "Zero-till wheat/pulse sowing", 11: "Peak Rabi sowing"},
}


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 1)


def _plain(row: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        if isinstance(v, Decimal):
            out[k] = float(v)
        elif isinstance(v, (dt.date, dt.datetime)):
            out[k] = v.isoformat()
        elif isinstance(v, list) and v and isinstance(v[0], (dt.date, dt.datetime)):
            out[k] = [x.isoformat() for x in v]
        elif v is not None and not isinstance(v, (str, int, float, bool, list, dict)):
            out[k] = str(v)
        else:
            out[k] = v
    return out


def search_equipment(
    uid: str,
    q: str = "",
    category: str = "",
    village: str = "",
    district: str = "",
    pin_code: str = "",
    lat: float | None = None,
    lng: float | None = None,
    max_km: float | None = None,
    available_only: bool = False,
    max_daily_rate: float | None = None,
    owner_only: bool = False,
) -> list[dict]:
    qn = f"%{q.strip()}%" if q.strip() else None
    cat = category.strip() if category.strip() in MACHINE_CATEGORIES else None
    vil = f"%{village.strip()}%" if village.strip() else None
    dist = f"%{district.strip()}%" if district.strip() else None
    pin = f"%{pin_code.strip()}%" if pin_code.strip() else None

    with user_tx(uid) as cur:
        cur.execute("""
            select m.*, p.full_name as owner_name, p.district as owner_district, p.state as owner_state
              from public.agri_machines m
              join public.profiles p on p.id = m.owner_id
             where m.active
               and (not %(owner_only)s or m.owner_id = %(uid)s::uuid)
               and (not %(avail)s or m.is_available)
               and (%(cat)s::text is null or m.category = %(cat)s)
               and (%(max_rate)s::numeric is null or m.daily_rate <= %(max_rate)s)
               and (%(vil)s::text is null or m.village ilike %(vil)s)
               and (%(dist)s::text is null or m.district ilike %(dist)s)
               and (%(pin)s::text is null or m.pin_code ilike %(pin)s)
               and (%(qn)s::text is null or m.name ilike %(qn)s or m.brand_model ilike %(qn)s
                    or m.description ilike %(qn)s or m.spec_summary ilike %(qn)s
                    or m.category ilike %(qn)s)
             order by m.created_at desc
        """, {
            "uid": uid,
            "owner_only": owner_only,
            "avail": available_only,
            "cat": cat,
            "max_rate": max_daily_rate,
            "vil": vil,
            "dist": dist,
            "pin": pin,
            "qn": qn,
        })
        rows = [_plain(r) for r in cur.fetchall()]

        if rows:
            mids = [r["id"] for r in rows]
            cur.execute("""
                select machine_id, start_date, end_date, status
                  from public.agri_machine_bookings
                 where machine_id = any(%s::uuid[])
                   and status in ('requested', 'confirmed')
                   and end_date >= current_date
                 order by start_date asc
            """, (mids,))
            booked: dict[str, list[dict]] = {}
            for b in cur.fetchall():
                booked.setdefault(str(b["machine_id"]), []).append(_plain(b))
            for r in rows:
                r["booked_ranges"] = booked.get(r["id"], [])

    if lat is not None and lng is not None:
        filtered = []
        for r in rows:
            if r.get("lat") is not None and r.get("lng") is not None:
                d = _haversine_km(lat, lng, float(r["lat"]), float(r["lng"]))
                r["distance_km"] = d
                if max_km is not None and d > max_km:
                    continue
            else:
                r["distance_km"] = None
            filtered.append(r)
        filtered.sort(key=lambda x: (x["distance_km"] is None, x["distance_km"] or 99999, x["daily_rate"]))
        return filtered

    for r in rows:
        r["distance_km"] = None
    return rows


def get_equipment_detail(uid: str, machine_id: str) -> dict:
    with user_tx(uid) as cur:
        cur.execute("""
            select m.*, p.full_name as owner_name, p.village as owner_village,
                   p.district as owner_district, p.state as owner_state
              from public.agri_machines m
              join public.profiles p on p.id = m.owner_id
             where m.id = %s::uuid
        """, (machine_id,))
        m = cur.fetchone()
        if not m:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Equipment not found")
        cur.execute("""
            select * from public.agri_machine_maintenance
             where machine_id = %s::uuid
             order by service_date desc
        """, (machine_id,))
        maint = [_plain(r) for r in cur.fetchall()]
        cur.execute("""
            select id, start_date, end_date, status
              from public.agri_machine_bookings
             where machine_id = %s::uuid
               and status in ('requested', 'confirmed')
               and end_date >= current_date
             order by start_date asc
        """, (machine_id,))
        booked = [_plain(r) for r in cur.fetchall()]
        cur.execute("""
            select b.rating, b.review_text, b.created_at, p.full_name as renter_name
              from public.agri_machine_bookings b
              join public.profiles p on p.id = b.renter_id
             where b.machine_id = %s::uuid and b.rating is not null
             order by b.created_at desc
             limit 20
        """, (machine_id,))
        reviews = [_plain(r) for r in cur.fetchall()]

    out = _plain(m)
    out["maintenance"] = maint
    out["booked_ranges"] = booked
    out["reviews"] = reviews
    return out


def create_equipment(uid: str, body: dict) -> dict:
    cat = (body.get("category") or "").strip()
    if cat not in MACHINE_CATEGORIES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid machinery category")
    daily_rate = float(body.get("daily_rate") or 0)
    if daily_rate <= 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Daily rate must be positive")
    hourly_rate = float(body["hourly_rate"]) if body.get("hourly_rate") not in (None, "", 0) else None
    photos = body.get("photos") or [f"/images/machinery/{cat}.svg"]
    avail_from = body.get("available_from") or dt.date.today().isoformat()
    avail_to = body.get("available_to") or None

    with user_tx(uid) as cur:
        cur.execute("""
            insert into public.agri_machines (
              owner_id, name, category, brand_model, spec_summary, description, photos,
              hourly_rate, daily_rate, operator_available, operator_name, operator_daily_rate,
              village, district, state, pin_code, lat, lng,
              available_from, available_to, is_available, is_sample
            ) values (
              %s::uuid, %s, %s, %s, %s, %s, %s,
              %s, %s, %s, %s, %s,
              %s, %s, %s, %s, %s, %s,
              %s, %s, %s, false
            )
            returning *
        """, (
            uid,
            (body["name"] or "").strip(),
            cat,
            (body.get("brand_model") or "").strip(),
            (body.get("spec_summary") or "").strip(),
            (body.get("description") or "").strip(),
            photos,
            hourly_rate,
            daily_rate,
            bool(body.get("operator_available")),
            (body.get("operator_name") or "").strip(),
            float(body.get("operator_daily_rate") or 0),
            (body.get("village") or "").strip(),
            (body["district"] or "").strip(),
            (body["state"] or "Karnataka").strip(),
            (body.get("pin_code") or "").strip(),
            body.get("lat"),
            body.get("lng"),
            avail_from,
            avail_to,
            bool(body.get("is_available", True)),
        ))
        return _plain(cur.fetchone())


def update_equipment(uid: str, machine_id: str, body: dict) -> dict:
    allowed = {
        "name", "brand_model", "spec_summary", "description", "hourly_rate", "daily_rate",
        "operator_available", "operator_name", "operator_daily_rate", "village", "district",
        "state", "pin_code", "lat", "lng", "available_from", "available_to",
        "unavailable_dates", "is_available", "photos",
    }
    updates = {k: v for k, v in body.items() if k in allowed}
    if not updates:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No fields to update")
    sets = ", ".join(f"{k} = %({k})s" for k in updates)
    params = {**updates, "mid": machine_id, "uid": uid}
    with user_tx(uid) as cur:
        cur.execute(f"""
            update public.agri_machines set {sets}
             where id = %(mid)s::uuid and owner_id = %(uid)s::uuid
            returning *
        """, params)
        row = cur.fetchone()
    if not row:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not found or not owned by you")
    return _plain(row)


def search_operators(
    uid: str,
    specialty: str = "",
    q: str = "",
    district: str = "",
    pin_code: str = "",
    lat: float | None = None,
    lng: float | None = None,
    available_only: bool = False,
) -> list[dict]:
    sp = specialty.strip() if specialty.strip() in OPERATOR_SPECIALTIES else None
    qn = f"%{q.strip()}%" if q.strip() else None
    dist = f"%{district.strip()}%" if district.strip() else None
    pin = f"%{pin_code.strip()}%" if pin_code.strip() else None
    with user_tx(uid) as cur:
        cur.execute("""
            select o.*, p.full_name as owner_name
              from public.agri_operators o
              join public.profiles p on p.id = o.owner_id
             where o.active
               and (not %(avail)s or o.is_available)
               and (%(sp)s::text is null or o.specialty = %(sp)s)
               and (%(dist)s::text is null or o.district ilike %(dist)s or o.village ilike %(dist)s)
               and (%(pin)s::text is null or o.pin_code ilike %(pin)s)
               and (%(qn)s::text is null or o.full_name ilike %(qn)s or o.certifications ilike %(qn)s or o.specialty ilike %(qn)s)
             order by o.experience_years desc, o.daily_rate asc
        """, {"avail": available_only, "sp": sp, "dist": dist, "pin": pin, "qn": qn})
        rows = [_plain(r) for r in cur.fetchall()]
    for r in rows:
        if lat is not None and lng is not None and r.get("lat") is not None and r.get("lng") is not None:
            r["distance_km"] = _haversine_km(lat, lng, float(r["lat"]), float(r["lng"]))
        else:
            r["distance_km"] = None
    if lat is not None and lng is not None:
        rows.sort(key=lambda x: (x["distance_km"] is None, x["distance_km"] or 99999))
    return rows


def create_operator(uid: str, body: dict) -> dict:
    sp = (body.get("specialty") or "").strip()
    if sp not in OPERATOR_SPECIALTIES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid operator specialty")
    daily = float(body.get("daily_rate") or 0)
    if daily <= 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Daily rate must be positive")
    hourly = float(body["hourly_rate"]) if body.get("hourly_rate") not in (None, "", 0) else None
    with user_tx(uid) as cur:
        cur.execute("""
            insert into public.agri_operators (
              owner_id, full_name, specialty, experience_years, certifications,
              daily_rate, hourly_rate, village, district, state, pin_code, lat, lng, phone, is_available, is_sample
            ) values (%s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true, false)
            returning *
        """, (
            uid,
            (body["full_name"] or "").strip(),
            sp,
            int(body.get("experience_years") or 1),
            (body.get("certifications") or "").strip(),
            daily,
            hourly,
            (body.get("village") or "").strip(),
            (body["district"] or "").strip(),
            (body.get("state") or "Karnataka").strip(),
            (body.get("pin_code") or "").strip(),
            body.get("lat"),
            body.get("lng"),
            (body.get("phone") or "").strip(),
        ))
        return _plain(cur.fetchone())


def compute_rental_quote(
    duration_mode: str,
    days_count: int,
    hours_count: int,
    daily_rate: float,
    hourly_rate: float | None,
    include_operator: bool,
    operator_daily_rate: float,
    operator_hourly_rate: float | None = None,
) -> dict[str, float]:
    if duration_mode == "hourly":
        hr = hourly_rate or round(daily_rate / 6.0, 2)
        m_cost = round(hr * hours_count, 2)
        o_hr = operator_hourly_rate or round(operator_daily_rate / 6.0, 2)
        o_cost = round(o_hr * hours_count, 2) if include_operator else 0.0
    else:
        m_cost = round(daily_rate * days_count, 2)
        o_cost = round(operator_daily_rate * days_count, 2) if include_operator else 0.0
    return {
        "machine_cost": m_cost,
        "operator_cost": o_cost,
        "total_cost": round(m_cost + o_cost, 2),
    }


def create_booking(uid: str, body: dict) -> dict:
    start_d = dt.date.fromisoformat(str(body["start_date"])[:10])
    end_d = dt.date.fromisoformat(str(body.get("end_date") or body["start_date"])[:10])
    if end_d < start_d:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "End date cannot be before start date")
    days_count = (end_d - start_d).days + 1
    duration_mode = "hourly" if body.get("duration_mode") == "hourly" else "daily"
    duration_hours = int(body.get("duration_hours") or 4) if duration_mode == "hourly" else None

    machine_id = body.get("machine_id") or None
    operator_id = body.get("operator_id") or None
    if not machine_id and not operator_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Select equipment or an operator")

    include_operator = bool(body.get("include_operator"))

    with user_tx(uid) as cur:
        owner_id = None
        if machine_id:
            cur.execute("select * from public.agri_machines where id = %s::uuid", (machine_id,))
            m = cur.fetchone()
            if not m:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Equipment not found")
            owner_id = str(m["owner_id"])
            m_daily = float(m["daily_rate"])
            m_hourly = float(m["hourly_rate"]) if m["hourly_rate"] is not None else None
            op_daily = float(m["operator_daily_rate"]) if (include_operator and m["operator_available"]) else 0.0
            op_hourly = None
            if include_operator and not m["operator_available"] and not operator_id:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Operator is not offered with this machine")
            booking_type = "equipment"
            if operator_id:
                cur.execute("select * from public.agri_operators where id = %s::uuid", (operator_id,))
                op = cur.fetchone()
                if not op:
                    raise HTTPException(status.HTTP_404_NOT_FOUND, "Operator not found")
                op_daily = float(op["daily_rate"])
                op_hourly = float(op["hourly_rate"]) if op["hourly_rate"] is not None else None
                include_operator = True
            quote = compute_rental_quote(duration_mode, days_count, duration_hours or 0, m_daily, m_hourly, include_operator, op_daily, op_hourly)
        else:
            cur.execute("select * from public.agri_operators where id = %s::uuid", (operator_id,))
            op = cur.fetchone()
            if not op:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Operator not found")
            owner_id = str(op["owner_id"])
            booking_type = "operator"
            include_operator = True
            op_daily = float(op["daily_rate"])
            op_hourly = float(op["hourly_rate"]) if op["hourly_rate"] is not None else None
            quote = compute_rental_quote(duration_mode, days_count, duration_hours or 0, 0.0, None, True, op_daily, op_hourly)
            # Separate operator cost vs machine cost cleanly for operator-only booking
            quote["operator_cost"] = compute_rental_quote(duration_mode, days_count, duration_hours or 0, op_daily, op_hourly, False, 0.0)["machine_cost"]
            quote["machine_cost"] = 0.0
            quote["total_cost"] = quote["operator_cost"]

        try:
            cur.execute("""
                insert into public.agri_machine_bookings (
                  machine_id, operator_id, renter_id, owner_id, booking_type,
                  start_date, end_date, duration_mode, duration_hours,
                  farm_village, farm_district, farm_state, farm_pin_code, farm_lat, farm_lng,
                  include_operator, machine_cost, operator_cost, total_cost, status, notes
                ) values (
                  %s::uuid, %s::uuid, %s::uuid, %s::uuid, %s,
                  %s, %s, %s, %s,
                  %s, %s, %s, %s, %s, %s,
                  %s, %s, %s, %s, 'requested', %s
                )
                returning *
            """, (
                machine_id,
                operator_id,
                uid,
                owner_id,
                booking_type,
                start_d,
                end_d,
                duration_mode,
                duration_hours,
                (body.get("farm_village") or "").strip(),
                (body["farm_district"] or "").strip(),
                (body.get("farm_state") or "Karnataka").strip(),
                (body.get("farm_pin_code") or "").strip(),
                body.get("farm_lat"),
                body.get("farm_lng"),
                include_operator,
                quote["machine_cost"],
                quote["operator_cost"],
                quote["total_cost"],
                (body.get("notes") or "").strip(),
            ))
            booking = _plain(cur.fetchone())
        except psycopg.Error as exc:
            msg = str(exc).split("\n")[0]
            if exc.sqlstate == "23505" or "Double booking prevented" in msg:
                raise HTTPException(status.HTTP_409_CONFLICT, msg) from exc
            raise HTTPException(status.HTTP_400_BAD_REQUEST, msg) from exc

    # Notify equipment/operator owner via service_tx (respecting existing notification feed)
    if owner_id and owner_id != uid:
        with service_tx() as scur:
            scur.execute("""
                insert into public.notifications (user_id, type, title, body, data)
                values (%s::uuid, 'machinery', %s, %s, %s::jsonb)
            """, (
                owner_id,
                f"Equipment booking request ({booking['booking_no']})",
                f"{start_d.isoformat()} to {end_d.isoformat()} — Rs {quote['total_cost']:.0f}",
                f'{{"booking_id": "{booking["id"]}"}}',
            ))
    return booking


def list_bookings(uid: str, mode: str = "renter") -> list[dict]:
    col = "b.owner_id" if mode == "owner" else "b.renter_id"
    with user_tx(uid) as cur:
        cur.execute(f"""
            select b.*,
                   m.name as machine_name, m.category as machine_category, m.photos as machine_photos,
                   m.district as machine_district, m.state as machine_state,
                   op.full_name as operator_name, op.specialty as operator_specialty,
                   rp.full_name as renter_name,
                   op_own.full_name as owner_name
              from public.agri_machine_bookings b
              left join public.agri_machines m on m.id = b.machine_id
              left join public.agri_operators op on op.id = b.operator_id
              join public.profiles rp on rp.id = b.renter_id
              join public.profiles op_own on op_own.id = b.owner_id
             where {col} = %s::uuid
             order by b.created_at desc
        """, (uid,))
        return [_plain(r) for r in cur.fetchall()]


def update_booking_status(uid: str, booking_id: str, next_status: str, owner_note: str = "") -> dict:
    with user_tx(uid) as cur:
        cur.execute("select * from public.agri_machine_bookings where id = %s::uuid", (booking_id,))
        b = cur.fetchone()
        if not b:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Booking not found")
        cur_status = b["status"]
        is_owner = str(b["owner_id"]) == uid
        is_renter = str(b["renter_id"]) == uid

        if next_status in ("confirmed", "rejected") and (not is_owner or cur_status != "requested"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner can confirm or reject a requested booking")
        if next_status == "completed" and (not is_owner or cur_status != "confirmed"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a confirmed booking can be marked completed")
        if next_status == "cancelled" and (not is_renter or cur_status not in ("requested", "confirmed")):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the renting farmer can cancel an active booking")

        try:
            cur.execute("""
                update public.agri_machine_bookings
                   set status = %s,
                       owner_note = case when %s <> '' then %s else owner_note end
                 where id = %s::uuid
                returning *
            """, (next_status, owner_note.strip(), owner_note.strip(), booking_id))
            updated = _plain(cur.fetchone())
        except psycopg.Error as exc:
            raise HTTPException(status.HTTP_409_CONFLICT, str(exc).split("\n")[0]) from exc

    target_user = str(b["renter_id"]) if is_owner else str(b["owner_id"])
    if target_user != uid:
        with service_tx() as scur:
            scur.execute("""
                insert into public.notifications (user_id, type, title, body, data)
                values (%s::uuid, 'machinery', %s, %s, %s::jsonb)
            """, (
                target_user,
                f"Booking {next_status} ({b['booking_no']})",
                owner_note.strip() or f"Booking status updated to {next_status}",
                f'{{"booking_id": "{booking_id}"}}',
            ))
    return updated


def add_booking_review(uid: str, booking_id: str, rating: int, review_text: str = "") -> dict:
    if rating < 1 or rating > 5:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Rating must be 1 to 5")
    with user_tx(uid) as cur:
        cur.execute("""
            update public.agri_machine_bookings
               set rating = %s, review_text = %s
             where id = %s::uuid and renter_id = %s::uuid and status = 'completed'
            returning *
        """, (rating, review_text.strip(), booking_id, uid))
        row = cur.fetchone()
    if not row:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only completed bookings you rented can be reviewed")
    return _plain(row)


def list_maintenance(uid: str, machine_id: str) -> list[dict]:
    with user_tx(uid) as cur:
        cur.execute("""
            select mt.*, m.name as machine_name
              from public.agri_machine_maintenance mt
              join public.agri_machines m on m.id = mt.machine_id
             where (%s = '' or mt.machine_id = %s::uuid)
             order by mt.service_date desc
        """, (machine_id, machine_id or "00000000-0000-0000-0000-000000000000"))
        return [_plain(r) for r in cur.fetchall()]


def list_owner_maintenance(uid: str) -> list[dict]:
    with user_tx(uid) as cur:
        cur.execute("""
            select mt.*, m.name as machine_name, m.category
              from public.agri_machine_maintenance mt
              join public.agri_machines m on m.id = mt.machine_id
             where mt.owner_id = %s::uuid
             order by mt.service_date desc
        """, (uid,))
        return [_plain(r) for r in cur.fetchall()]


def add_maintenance(uid: str, body: dict) -> dict:
    mid = body["machine_id"]
    with user_tx(uid) as cur:
        cur.execute("select id from public.agri_machines where id = %s::uuid and owner_id = %s::uuid", (mid, uid))
        if not cur.fetchone():
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the machine owner can log maintenance")
        cur.execute("""
            insert into public.agri_machine_maintenance (
              machine_id, owner_id, service_date, service_type, description, cost, hours_meter, next_service_date
            ) values (%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s)
            returning *
        """, (
            mid,
            uid,
            dt.date.fromisoformat(str(body["service_date"])[:10]),
            (body["service_type"] or "").strip(),
            (body.get("description") or "").strip(),
            float(body.get("cost") or 0),
            int(body["hours_meter"]) if body.get("hours_meter") not in (None, "") else None,
            dt.date.fromisoformat(str(body["next_service_date"])[:10]) if body.get("next_service_date") else None,
        ))
        return _plain(cur.fetchone())


def owner_earnings_summary(uid: str) -> dict:
    with user_tx(uid) as cur:
        cur.execute("""
            select
              coalesce(sum(total_cost) filter (where status = 'completed'), 0) as completed_earnings,
              coalesce(sum(total_cost) filter (where status = 'confirmed'), 0) as confirmed_upcoming,
              coalesce(sum(total_cost) filter (where status = 'requested'), 0) as pending_value,
              count(*) filter (where status = 'completed') as completed_count,
              count(*) filter (where status = 'confirmed') as confirmed_count,
              count(*) filter (where status = 'requested') as requested_count
              from public.agri_machine_bookings
             where owner_id = %s::uuid
        """, (uid,))
        summary = _plain(cur.fetchone() or {})
        cur.execute("""
            select coalesce(sum(cost), 0) as maintenance_spent
              from public.agri_machine_maintenance
             where owner_id = %s::uuid
        """, (uid,))
        mcost = _plain(cur.fetchone() or {})
    summary["maintenance_spent"] = mcost.get("maintenance_spent", 0.0)
    summary["net_earnings"] = round(float(summary.get("completed_earnings", 0)) - float(summary["maintenance_spent"]), 2)
    return summary


def recommend_machinery(
    uid: str,
    category: str = "",
    max_daily_rate: float | None = None,
    lat: float | None = None,
    lng: float | None = None,
) -> dict:
    """AI/rule-based machinery recommendations based on farmer profile, budget, distance, availability & crop season."""
    with user_tx(uid) as cur:
        cur.execute("""
            select p.district, p.state, fp.crops, fp.lat, fp.lng
              from public.profiles p
              join public.farmer_profiles fp on fp.id = p.id
             where p.id = %s::uuid
        """, (uid,))
        prof = cur.fetchone() or {}

    f_lat = lat if lat is not None else prof.get("lat")
    f_lng = lng if lng is not None else prof.get("lng")
    f_dist = (prof.get("district") or "").lower()
    f_crops = prof.get("crops") or []
    month = dt.date.today().month

    machines = search_equipment(uid, category=category, lat=f_lat, lng=f_lng, available_only=True)
    scored = []
    for m in machines:
        score = 50.0
        reasons: list[str] = []

        cat = m["category"]
        demand = SEASONAL_DEMAND.get(cat, {}).get(month, "medium")
        season_note = SEASON_ACTIVITY_LABEL.get(cat, {}).get(month)
        if demand == "high":
            score += 20
            reasons.append(season_note or "Peak demand in current farm season")
        elif demand == "medium":
            score += 10

        rate = float(m["daily_rate"])
        if max_daily_rate is not None:
            if rate <= max_daily_rate:
                score += 22
                reasons.append(f"Within budget (Rs {rate:.0f}/day)")
            else:
                score -= 25
        elif rate <= 2500:
            score += 8

        dist_km = m.get("distance_km")
        if dist_km is not None:
            score += max(0.0, 25.0 - min(dist_km, 250.0) / 10.0)
            reasons.append(f"{dist_km} km from your farm")
        elif f_dist and f_dist in (m.get("district") or "").lower():
            score += 18
            reasons.append(f"In your district ({m['district']})")

        if m.get("operator_available"):
            score += 8
            reasons.append("Operator available")
        if float(m.get("rating_avg") or 0) >= 4.0:
            score += 7
            reasons.append(f"Rated {m['rating_avg']}★")
        if f_crops and cat in ("harvester", "thresher", "sprayer", "drone"):
            score += 5
            reasons.append(f"Fits registered crops ({', '.join(f_crops[:2])})")

        scored.append({
            **m,
            "recommendation_score": round(score, 1),
            "seasonal_demand": demand,
            "reasons": reasons[:4],
        })

    scored.sort(key=lambda x: x["recommendation_score"], reverse=True)
    return {
        "month": month,
        "season": "Kharif" if 6 <= month <= 9 else ("Rabi" if month in (10, 11, 12, 1, 2) else "Zaid / Summer"),
        "location_used": f_lat is not None and f_lng is not None,
        "recommendations": scored[:6],
    }


def predict_availability(uid: str, category: str = "", district: str = "") -> dict:
    """Predict upcoming seasonal demand & availability windows, clearly separated from confirmed bookings."""
    cat = category.strip() if category.strip() in MACHINE_CATEGORIES else "tractor"
    today = dt.date.today()

    with user_tx(uid) as cur:
        cur.execute("""
            select count(*) as total_machines,
                   count(*) filter (where is_available) as available_machines
              from public.agri_machines
             where active and category = %s
               and (%s = '' or district ilike %s)
        """, (cat, district.strip(), f"%{district.strip()}%"))
        mstat = _plain(cur.fetchone() or {})
        total_m = int(mstat.get("total_machines") or 0)

        cur.execute("""
            select b.start_date, b.end_date, b.status
              from public.agri_machine_bookings b
              join public.agri_machines m on m.id = b.machine_id
             where m.category = %s
               and b.status in ('requested', 'confirmed')
               and b.end_date >= current_date
               and b.start_date <= current_date + 35
        """, (cat,))
        active_bookings = cur.fetchall()

    # Build 4 upcoming 7-day forecast windows combining confirmed bookings + seasonal demand model
    weeks = []
    for w in range(4):
        w_start = today + dt.timedelta(days=w * 7)
        w_end = w_start + dt.timedelta(days=6)
        confirmed_overlap = sum(
            1 for b in active_bookings
            if b["start_date"] <= w_end and b["end_date"] >= w_start
        )
        m_num = w_start.month
        seasonal_level = SEASONAL_DEMAND.get(cat, {}).get(m_num, "medium")
        utilization_pct = round(min(100.0, (confirmed_overlap / max(1, total_m)) * 100), 1)
        # Combined predicted pressure: seasonal prior + confirmed load
        if seasonal_level == "high" or utilization_pct >= 65:
            predicted_availability = "tight"
        elif seasonal_level == "low" and utilization_pct < 30:
            predicted_availability = "high"
        else:
            predicted_availability = "moderate"
        weeks.append({
            "week_label": f"{w_start.strftime('%d %b')} – {w_end.strftime('%d %b')}",
            "start_date": w_start.isoformat(),
            "end_date": w_end.isoformat(),
            "confirmed_bookings_count": confirmed_overlap,
            "total_machines": total_m,
            "confirmed_free_machines": max(0, total_m - confirmed_overlap),
            "predicted_demand_level": seasonal_level,
            "predicted_availability": predicted_availability,
            "seasonal_activity": SEASON_ACTIVITY_LABEL.get(cat, {}).get(m_num, ""),
            "is_prediction": True,
        })

    monthly_map = SEASONAL_DEMAND.get(cat, {})
    high_months = [dt.date(2026, m, 1).strftime("%b") for m in range(1, 13) if monthly_map.get(m) == "high"]
    low_months = [dt.date(2026, m, 1).strftime("%b") for m in range(1, 13) if monthly_map.get(m) == "low"]

    return {
        "category": cat,
        "total_machines": total_m,
        "available_now": int(mstat.get("available_machines") or 0),
        "confirmed_active_bookings": len(active_bookings),
        "high_demand_periods": high_months,
        "low_demand_periods": low_months,
        "weekly_outlook": weeks,
        "distinction_note": "Confirmed bookings reflect live database reservations; demand periods and tightness ratings are seasonal estimates.",
    }
