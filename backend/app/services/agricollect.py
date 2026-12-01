"""AgriCollect – AI Smart Farmer Grouping (Phase 1).

Small farmers pool produce to supply bulk buyers. "AI" here is a transparent, rule-based matching
engine (ready to be replaced by a learned model later):

  compatibility score (0-100) per farmer entry =
      variety match (20) + quality grade (20) + harvest timing vs deadline (20)
    + distance to the delivery point (25) + expected price vs buyer's target (15)

  group formation: pick compatible entries (same crop, grade >= minimum, harvest before the deadline,
  within the buyer's distance limit, not the buyer themself) and add them until the required quantity
  is reached, using one of three strategies the buyer can compare:
      best_match (highest score first) | nearest (shortest distance) | fewest_farmers (largest first)

Only quantities the farmers themselves entered are used; nothing is "predicted" as available.
Money: on the buyer's confirmation the order value is held from the buyer's wallet (sandbox escrow,
same ledger as existing deals); after delivery it is released farmer-wise.
"""
from __future__ import annotations

import json
import math
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from ..db import service_tx
from .market import haversine_km

GRADE_RANK = {"A": 3, "B": 2, "C": 1}
GRADE_FACTOR = {"A": 1.05, "B": 1.00, "C": 0.92}      # price adjustment for quality, relative to the agreed price
ACTIVE_GROUP = ("proposed", "farmers_approved", "payment_due", "confirmed")
STRATEGIES = ("best_match", "nearest", "fewest_farmers")
IST = ZoneInfo("Asia/Kolkata")


def _f(v):
    return float(v) if isinstance(v, Decimal) else v


def _clean(o):
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (date, datetime)):
        return o.isoformat()
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_clean(v) for v in o]
    return o


def _event(cur, action: str, actor: str | None, group_id=None, requirement_id=None, produce_id=None, **detail):
    cur.execute("""insert into agricollect_events (group_id, requirement_id, produce_id, actor_id, action, detail)
                   values (%s, %s, %s, %s, %s, %s::jsonb)""",
                (group_id, requirement_id, produce_id, actor, action, json.dumps(_clean(detail))))


def _notify(cur, user_id, title: str, body: str, data: dict) -> None:
    cur.execute("select private.notify(%s, 'system', %s, %s, %s::jsonb)", (str(user_id), title, body, json.dumps(_clean(data))))


def _district_point(cur, district: str | None, state: str | None) -> tuple[float | None, float | None]:
    """Approximate coordinates from a known mandi in the same district (or state)."""
    if district:
        cur.execute("select lat, lng from markets where lower(district) = lower(%s) and lat is not null limit 1", (district,))
        r = cur.fetchone()
        if r:
            return float(r["lat"]), float(r["lng"])
    if state:
        cur.execute("select avg(lat) as lat, avg(lng) as lng from markets where lower(state) = lower(%s)", (state,))
        r = cur.fetchone()
        if r and r["lat"] is not None:
            return float(r["lat"]), float(r["lng"])
    return None, None


def _point(cur, lat, lng, district, state):
    return (float(lat), float(lng)) if lat is not None and lng is not None else _district_point(cur, district, state)


def _first_name(name: str | None) -> str:
    return (name or "Farmer").strip().split(" ")[0][:20] or "Farmer"


# ------------------------------------------------------------------ farmer produce
def my_location(user_id: str) -> dict:
    with service_tx() as cur:
        cur.execute("""select p.village, p.district, p.state, f.lat, f.lng from profiles p
                         left join farmer_profiles f on f.id = p.id where p.id = %s""", (user_id,))
        return _clean(cur.fetchone() or {})


def add_produce(user_id: str, d: dict) -> dict:
    with service_tx() as cur:
        cur.execute("select blocked from crops where id = %s", (d["crop_id"],))
        c = cur.fetchone()
        if not c:
            raise ValueError("Unknown crop")
        if c["blocked"]:
            raise ValueError("This crop cannot be traded on AgriConnect")
        cur.execute("""insert into agricollect_produce (farmer_id, crop_id, variety, quantity_qtl, quality_grade, harvest_date,
                              village, district, state, lat, lng, expected_price, notes)
                       values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning *""",
                    (user_id, d["crop_id"], d.get("variety", "").strip(), d["quantity_qtl"], d.get("quality_grade", "B"),
                     d["harvest_date"], d.get("village", "").strip(), d["district"].strip(), d["state"].strip(),
                     d.get("lat"), d.get("lng"), d.get("expected_price"), d.get("notes", "").strip()))
        row = cur.fetchone()
        _event(cur, "produce_added", user_id, produce_id=row["id"], quantity=row["quantity_qtl"], crop=row["crop_id"])
        return _clean(row)


def my_produce(user_id: str) -> list[dict]:
    with service_tx() as cur:
        cur.execute("""select p.*, c.name_en as crop_name from agricollect_produce p join crops c on c.id = p.crop_id
                        where p.farmer_id = %s order by p.created_at desc""", (user_id,))
        return _clean(cur.fetchall())


def update_produce(user_id: str, produce_id: str, d: dict) -> dict:
    with service_tx() as cur:
        cur.execute("select * from agricollect_produce where id = %s for update", (produce_id,))
        p = cur.fetchone()
        if not p or str(p["farmer_id"]) != user_id:
            raise PermissionError("You can change only your own produce")
        if p["status"] != "open":
            raise ValueError("Only open entries can be changed")
        floor = float(p["committed_qtl"]) + float(p["sold_qtl"])
        if d.get("quantity_qtl") is not None and float(d["quantity_qtl"]) < floor:
            raise ValueError(f"{floor:g} qtl are already promised or sold; quantity cannot go below that")
        locked = float(p["committed_qtl"]) > 0
        if locked and any(k in d for k in ("crop_id", "quality_grade", "variety", "harvest_date")):
            raise ValueError("This produce is part of a group; you can only change quantity, price and notes")
        fields = {k: d[k] for k in ("variety", "quantity_qtl", "quality_grade", "harvest_date", "village", "district",
                                    "state", "lat", "lng", "expected_price", "notes") if k in d}
        if fields:
            cur.execute(f"update agricollect_produce set {', '.join(f'{k} = %s' for k in fields)}, updated_at = now() where id = %s",
                        [*fields.values(), produce_id])
            _event(cur, "produce_updated", user_id, produce_id=produce_id, **fields)
        cur.execute("select * from agricollect_produce where id = %s", (produce_id,))
        return _clean(cur.fetchone())


def withdraw_produce(user_id: str, produce_id: str) -> dict:
    """Withdraw before an order is confirmed: leaves any proposed groups; refused once a buyer has confirmed."""
    with service_tx() as cur:
        cur.execute("select * from agricollect_produce where id = %s for update", (produce_id,))
        p = cur.fetchone()
        if not p or str(p["farmer_id"]) != user_id:
            raise PermissionError("You can withdraw only your own produce")
        cur.execute("""select g.id, g.status from agricollect_members m join agricollect_groups g on g.id = m.group_id
                        where m.produce_id = %s and m.status in ('invited','approved') and g.status = any(%s)""",
                    (produce_id, list(ACTIVE_GROUP)))
        groups = cur.fetchall()
        if any(g["status"] in ("payment_due", "confirmed") for g in groups):
            raise ValueError("A buyer has already confirmed an order with this produce; it cannot be withdrawn now")
        for g in groups:
            cur.execute("update agricollect_members set status = 'removed', responded_at = now() where group_id = %s and produce_id = %s",
                        (g["id"], produce_id))
            _event(cur, "member_withdrew", user_id, group_id=g["id"], produce_id=produce_id)
            _refresh_group(cur, g["id"])
        cur.execute("update agricollect_produce set status = 'withdrawn', updated_at = now() where id = %s", (produce_id,))
        _event(cur, "produce_withdrawn", user_id, produce_id=produce_id)
        return {"id": produce_id, "status": "withdrawn", "left_groups": len(groups)}


# ------------------------------------------------------------------ buyer requirements
def add_requirement(user_id: str, d: dict) -> dict:
    with service_tx() as cur:
        if d["deadline"] < datetime.now(IST).date().isoformat():
            raise ValueError("The delivery deadline is in the past")
        cur.execute("""insert into agricollect_requirements (buyer_id, crop_id, variety, min_grade, quantity_qtl, target_price,
                              delivery_place, delivery_district, delivery_state, delivery_lat, delivery_lng, max_distance_km,
                              deadline, notes)
                       values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning *""",
                    (user_id, d["crop_id"], d.get("variety", "").strip(), d.get("min_grade", "B"), d["quantity_qtl"],
                     d["target_price"], d["delivery_place"].strip(), d.get("delivery_district", "").strip(),
                     d.get("delivery_state", "").strip(), d.get("delivery_lat"), d.get("delivery_lng"),
                     d.get("max_distance_km", 150), d["deadline"], d.get("notes", "").strip()))
        row = cur.fetchone()
        _event(cur, "requirement_added", user_id, requirement_id=row["id"], quantity=row["quantity_qtl"])
        return _clean(row)


def my_requirements(user_id: str) -> list[dict]:
    with service_tx() as cur:
        cur.execute("""select r.*, c.name_en as crop_name,
                              (select g.id from agricollect_groups g where g.requirement_id = r.id
                                order by g.created_at desc limit 1) as latest_group_id
                         from agricollect_requirements r join crops c on c.id = r.crop_id
                        where r.buyer_id = %s order by r.created_at desc""", (user_id,))
        return _clean(cur.fetchall())


def cancel_requirement(user_id: str, requirement_id: str) -> dict:
    with service_tx() as cur:
        cur.execute("select * from agricollect_requirements where id = %s for update", (requirement_id,))
        r = cur.fetchone()
        if not r or str(r["buyer_id"]) != user_id:
            raise PermissionError("You can cancel only your own requirements")
        cur.execute("select id, status from agricollect_groups where requirement_id = %s and status = any(%s)",
                    (requirement_id, list(ACTIVE_GROUP)))
        g = cur.fetchone()
        if g and g["status"] in ("payment_due", "confirmed"):
            raise ValueError("Cancel the confirmed order first")
        if g:
            cur.execute("update agricollect_groups set status = 'cancelled', updated_at = now() where id = %s", (g["id"],))
            _notify_members(cur, g["id"], "Bulk order cancelled", "The buyer cancelled this requirement.")
        cur.execute("update agricollect_requirements set status = 'cancelled', updated_at = now() where id = %s", (requirement_id,))
        _event(cur, "requirement_cancelled", user_id, requirement_id=requirement_id)
        return {"id": requirement_id, "status": "cancelled"}


# ------------------------------------------------------------------ matching engine
def _candidates(cur, req: dict) -> list[dict]:
    dlat, dlng = _point(cur, req["delivery_lat"], req["delivery_lng"], req["delivery_district"], req["delivery_state"])
    cur.execute("""select p.*, (p.quantity_qtl - p.committed_qtl - p.sold_qtl) as available_qtl, pr.full_name, f.lat as f_lat, f.lng as f_lng
                     from agricollect_produce p
                     join profiles pr on pr.id = p.farmer_id
                     left join farmer_profiles f on f.id = p.farmer_id
                    where p.crop_id = %s and p.status = 'open' and p.quantity_qtl > p.committed_qtl + p.sold_qtl
                      and p.harvest_date <= %s and p.farmer_id <> %s""",
                (req["crop_id"], req["deadline"], req["buyer_id"]))
    out, wanted_variety = [], (req["variety"] or "").strip().lower()
    for p in cur.fetchall():
        if GRADE_RANK[p["quality_grade"]] < GRADE_RANK[req["min_grade"]]:
            continue
        variety = (p["variety"] or "").strip().lower()
        if wanted_variety and variety and variety != wanted_variety:
            continue                                     # a different named variety is not compatible
        plat, plng = _point(cur, p["lat"] if p["lat"] is not None else p["f_lat"],
                            p["lng"] if p["lng"] is not None else p["f_lng"], p["district"], p["state"])
        dist = haversine_km(plat, plng, dlat, dlng) if None not in (plat, plng, dlat, dlng) else None
        if dist is not None and dist > float(req["max_distance_km"]):
            continue
        days_before = (req["deadline"] - p["harvest_date"]).days
        s_var = 20 if (wanted_variety and variety == wanted_variety) or not wanted_variety else 10
        s_grade = 20 if GRADE_RANK[p["quality_grade"]] > GRADE_RANK[req["min_grade"]] else 16
        s_time = 20 if days_before >= 3 else 14 if days_before >= 1 else 8
        s_dist = 12.5 if dist is None else 25 * max(0.0, 1 - dist / float(req["max_distance_km"]))
        price = _f(p["expected_price"])
        target = float(req["target_price"])
        s_price = 15 if price is None or price <= target else max(0.0, 15 * (1 - (price - target) / target * 3))
        out.append({
            "produce_id": str(p["id"]), "farmer_id": str(p["farmer_id"]), "farmer": _first_name(p["full_name"]),
            "village": p["village"], "district": p["district"], "state": p["state"], "variety": p["variety"],
            "quality_grade": p["quality_grade"], "harvest_date": p["harvest_date"].isoformat(),
            "available_qtl": float(p["available_qtl"]), "expected_price": price,
            "distance_km": round(dist, 1) if dist is not None else None,
            "score": round(s_var + s_grade + s_time + s_dist + s_price, 1),
        })
    return out


def _select(cands: list[dict], need: float, strategy: str) -> list[dict]:
    key = {"best_match": lambda c: (-c["score"], c["distance_km"] or 9999),
           "nearest": lambda c: (c["distance_km"] if c["distance_km"] is not None else 9999, -c["score"]),
           "fewest_farmers": lambda c: (-c["available_qtl"], -c["score"])}[strategy]
    chosen, total = [], 0.0
    for c in sorted(cands, key=key):
        if total >= need - 1e-9:
            break
        take = min(c["available_qtl"], need - total)
        chosen.append({**c, "committed_qtl": round(take, 2)})
        total += take
    return chosen


def _plan(req: dict, chosen: list[dict], price: float, packaging: float, rate: float) -> dict:
    total = sum(c["committed_qtl"] for c in chosen)
    transport = sum(c["committed_qtl"] * (c["distance_km"] or 0) * rate for c in chosen)   # shared truck pool
    members = []
    for c in chosen:
        gross = c["committed_qtl"] * price * GRADE_FACTOR[c["quality_grade"]]
        t_share = transport * c["committed_qtl"] / total if total else 0
        p_share = c["committed_qtl"] * packaging
        members.append({**c, "gross_amount": round(gross, 2), "transport_share": round(t_share, 2),
                        "packaging_share": round(p_share, 2), "net_amount": round(gross - t_share - p_share, 2)})
    need = float(req["quantity_qtl"])
    return {
        "members": members, "farmers": len(members), "total_qtl": round(total, 2), "required_qtl": need,
        "coverage_pct": round(min(100.0, 100 * total / need), 1) if need else 0,
        "match_score": round(sum(m["score"] * m["committed_qtl"] for m in members) / total, 1) if total else 0,
        "order_value": round(sum(m["gross_amount"] for m in members), 2),
        "transport_cost": round(transport, 2), "packaging_cost": round(total * packaging, 2),
        "farmers_receive": round(sum(m["net_amount"] for m in members), 2),
        "avg_distance_km": round(sum((m["distance_km"] or 0) * m["committed_qtl"] for m in members) / total, 1) if total else None,
        "price_per_qtl": price,
    }


def preview_groups(user_id: str, requirement_id: str) -> dict:
    """Compare the three grouping strategies for a requirement (nothing is saved)."""
    with service_tx() as cur:
        req = _own_requirement(cur, user_id, requirement_id)
        cands = _candidates(cur, req)
        price = float(req["target_price"])
        return {"requirement": _clean(req), "candidates": len(cands),
                "options": {s: _plan(req, _select(cands, float(req["quantity_qtl"]), s), price, 15.0, 0.35) for s in STRATEGIES}}


def _own_requirement(cur, user_id, requirement_id, lock=False):
    cur.execute(f"select * from agricollect_requirements where id = %s{' for update' if lock else ''}", (requirement_id,))
    req = cur.fetchone()
    if not req or str(req["buyer_id"]) != user_id:
        raise PermissionError("You can use only your own requirements")
    return req


def propose_group(user_id: str, requirement_id: str, strategy: str = "best_match", packaging: float = 15.0) -> dict:
    if strategy not in STRATEGIES:
        raise ValueError("Unknown strategy")
    with service_tx() as cur:
        req = _own_requirement(cur, user_id, requirement_id, lock=True)
        if req["status"] not in ("open",):
            raise ValueError("This requirement already has an active group or is closed")
        plan = _plan(req, _select(_candidates(cur, req), float(req["quantity_qtl"]), strategy), float(req["target_price"]), packaging, 0.35)
        if not plan["members"]:
            raise ValueError("No compatible farmers yet (same crop, grade, harvest before the deadline, within distance)")
        cur.execute("""insert into agricollect_groups (requirement_id, buyer_id, crop_id, price_per_qtl, packaging_cost_per_qtl,
                              strategy, match_score) values (%s,%s,%s,%s,%s,%s,%s) returning id, order_no""",
                    (requirement_id, user_id, req["crop_id"], req["target_price"], packaging, strategy, plan["match_score"]))
        g = cur.fetchone()
        for m in plan["members"]:
            cur.execute("""insert into agricollect_members (group_id, produce_id, farmer_id, committed_qtl, quality_grade,
                                  distance_km, score) values (%s,%s,%s,%s,%s,%s,%s)""",
                        (g["id"], m["produce_id"], m["farmer_id"], m["committed_qtl"], m["quality_grade"], m["distance_km"], m["score"]))
            _notify(cur, m["farmer_id"], "Invitation to a bulk order group",
                    f"A buyer needs {plan['required_qtl']:g} qtl. You are invited to supply {m['committed_qtl']:g} qtl at about "
                    f"Rs {m['net_amount']:,.0f} for you after shared costs. Open AgriCollect to approve or decline.",
                    {"agricollect_group_id": str(g["id"])})
        cur.execute("update agricollect_requirements set status = 'grouped', updated_at = now() where id = %s", (requirement_id,))
        _event(cur, "group_proposed", user_id, group_id=g["id"], requirement_id=requirement_id, strategy=strategy,
               farmers=plan["farmers"], total_qtl=plan["total_qtl"])
        _recalc_payments(cur, g["id"])
        return get_group(user_id, str(g["id"]), False, cur=cur)


# ------------------------------------------------------------------ groups
def _recalc_payments(cur, group_id) -> None:
    """Farmer-wise breakdown from the ACTIVE members (declined/removed members drop out)."""
    cur.execute("select * from agricollect_groups where id = %s", (group_id,))
    g = cur.fetchone()
    cur.execute("select * from agricollect_members where group_id = %s and status in ('invited','approved')", (group_id,))
    ms = cur.fetchall()
    total = sum(float(m["committed_qtl"]) for m in ms)
    rate, price, pack = float(g["transport_rate_per_qtl_km"]), float(g["price_per_qtl"]), float(g["packaging_cost_per_qtl"])
    transport = sum(float(m["committed_qtl"]) * float(m["distance_km"] or 0) * rate for m in ms)
    for m in ms:
        q = float(m["committed_qtl"])
        gross = q * price * GRADE_FACTOR[m["quality_grade"]]
        t_share = transport * q / total if total else 0
        p_share = q * pack
        cur.execute("""update agricollect_members set gross_amount = %s, transport_share = %s, packaging_share = %s,
                              net_amount = %s where id = %s""",
                    (round(gross, 2), round(t_share, 2), round(p_share, 2), round(gross - t_share - p_share, 2), m["id"]))


def _refresh_group(cur, group_id) -> None:
    """After a farmer responds or leaves: recompute payments and move the group to its next status."""
    cur.execute("select * from agricollect_groups where id = %s for update", (group_id,))
    g = cur.fetchone()
    if g["status"] not in ("proposed", "farmers_approved"):
        return
    _recalc_payments(cur, group_id)
    cur.execute("select status, count(*) as n from agricollect_members where group_id = %s group by status", (group_id,))
    n = {r["status"]: r["n"] for r in cur.fetchall()}
    if n.get("invited"):
        new = "proposed"
    elif n.get("approved"):
        new = "farmers_approved"
    else:
        new = "cancelled"
    if new != g["status"]:
        cur.execute("update agricollect_groups set status = %s, updated_at = now() where id = %s", (new, group_id))
        if new == "farmers_approved":
            _notify(cur, g["buyer_id"], "Farmer group ready",
                    f"All invited farmers have responded to order {g['order_no']}. Review and confirm the order.",
                    {"agricollect_group_id": str(group_id)})
        if new == "cancelled":
            cur.execute("update agricollect_requirements set status = 'open', updated_at = now() where id = %s", (g["requirement_id"],))
            _notify(cur, g["buyer_id"], "Farmer group could not be formed",
                    f"No farmer accepted order {g['order_no']}. You can propose a new group.", {"agricollect_group_id": str(group_id)})
        _event(cur, f"group_{new}", None, group_id=group_id)


def respond(user_id: str, group_id: str, approve: bool) -> dict:
    with service_tx() as cur:
        cur.execute("""select m.* from agricollect_members m join agricollect_groups g on g.id = m.group_id
                        where m.group_id = %s and m.farmer_id = %s and m.status = 'invited' and g.status = 'proposed' for update of m""",
                    (group_id, user_id))
        rows = cur.fetchall()
        if not rows:
            raise ValueError("No pending invitation for you in this group")
        for m in rows:
            cur.execute("update agricollect_members set status = %s, responded_at = now() where id = %s",
                        ("approved" if approve else "declined", m["id"]))
        _event(cur, "member_approved" if approve else "member_declined", user_id, group_id=group_id)
        _refresh_group(cur, group_id)
        return get_group(user_id, group_id, False, cur=cur)


def _notify_members(cur, group_id, title, body) -> None:
    cur.execute("select distinct farmer_id from agricollect_members where group_id = %s and status in ('invited','approved')", (group_id,))
    for r in cur.fetchall():
        _notify(cur, r["farmer_id"], title, body, {"agricollect_group_id": str(group_id)})


def _hold(cur, g) -> bool:
    """Sandbox escrow: hold the order value from the buyer's wallet (same ledger as existing deals)."""
    cur.execute("select coalesce(sum(gross_amount), 0) as v from agricollect_members where group_id = %s and status = 'approved'", (g["id"],))
    value = float(cur.fetchone()["v"])
    cur.execute("select * from wallets where buyer_id = %s for update", (g["buyer_id"],))
    w = cur.fetchone()
    if not w or float(w["balance"]) < value:
        return False
    cur.execute("update wallets set balance = balance - %s, held = held + %s, updated_at = now() where buyer_id = %s returning *",
                (value, value, g["buyer_id"]))
    w = cur.fetchone()
    cur.execute("""insert into wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, description)
                   values (%s, 'hold', %s, %s, %s, %s)""",
                (g["buyer_id"], value, w["balance"], w["held"], f"AgriCollect order {g['order_no']}: payment held in escrow"))
    cur.execute("update agricollect_groups set status = 'confirmed', held_amount = %s, confirmed_at = now(), updated_at = now() where id = %s",
                (value, g["id"]))
    _notify(cur, g["buyer_id"], "Payment held safely", f"Rs {value:,.0f} for order {g['order_no']} is held until delivery.",
            {"agricollect_group_id": str(g["id"])})
    _notify_members(cur, g["id"], "Bulk order confirmed and paid",
                    f"The buyer confirmed order {g['order_no']}; payment is held safely and released to you after delivery.")
    return True


def buyer_confirm(user_id: str, group_id: str) -> dict:
    with service_tx() as cur:
        cur.execute("select * from agricollect_groups where id = %s for update", (group_id,))
        g = cur.fetchone()
        if not g or str(g["buyer_id"]) != user_id:
            raise PermissionError("Only the buyer of this order can confirm it")
        if g["status"] not in ("farmers_approved", "payment_due"):
            raise ValueError("The order can be confirmed after all invited farmers have responded")
        cur.execute("update agricollect_members set status = 'removed' where group_id = %s and status = 'declined'", (group_id,))
        ok = _hold(cur, g)
        if not ok:
            cur.execute("update agricollect_groups set status = 'payment_due', updated_at = now() where id = %s", (group_id,))
        _event(cur, "buyer_confirmed" if ok else "payment_due", user_id, group_id=group_id)
        return get_group(user_id, group_id, False, cur=cur)


def buyer_delivered(user_id: str, group_id: str) -> dict:
    """Buyer confirms delivery: escrow released and split farmer-wise (each paid exactly once)."""
    with service_tx() as cur:
        cur.execute("select * from agricollect_groups where id = %s for update", (group_id,))
        g = cur.fetchone()
        if not g or str(g["buyer_id"]) != user_id:
            raise PermissionError("Only the buyer of this order can confirm delivery")
        if g["status"] != "confirmed":
            raise ValueError("Delivery can be confirmed only for a paid order")
        cur.execute("select * from agricollect_members where group_id = %s and status = 'approved' and paid_at is null", (group_id,))
        ms = cur.fetchall()
        value = float(g["held_amount"])
        cur.execute("update wallets set held = held - %s, updated_at = now() where buyer_id = %s returning *", (value, g["buyer_id"]))
        w = cur.fetchone()
        paid = sum(float(m["net_amount"]) for m in ms)
        cur.execute("""insert into wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, description)
                       values (%s, 'release_to_farmer', %s, %s, %s, %s)""",
                    (g["buyer_id"], value, w["balance"], w["held"],
                     f"AgriCollect order {g['order_no']} delivered: Rs {paid:,.0f} to {len(ms)} farmers, "
                     f"Rs {value - paid:,.0f} shared transport & packaging"))
        # close the group first (its trigger frees the commitments), then record each sale
        cur.execute("update agricollect_groups set status = 'completed', completed_at = now(), updated_at = now() where id = %s", (group_id,))
        for m in ms:
            cur.execute("update agricollect_members set paid_at = now() where id = %s", (m["id"],))
            cur.execute("""update agricollect_produce set sold_qtl = sold_qtl + %s,
                                  status = case when quantity_qtl - sold_qtl - %s <= 0 then 'sold' else status end,
                                  updated_at = now() where id = %s""",
                        (m["committed_qtl"], m["committed_qtl"], m["produce_id"]))
            _notify(cur, m["farmer_id"], "AgriCollect payment released",
                    f"Order {g['order_no']} delivered. Rs {float(m['net_amount']):,.0f} released to you "
                    f"(Rs {float(m['gross_amount']):,.0f} minus shared transport and packaging).", {"agricollect_group_id": str(group_id)})
        cur.execute("update agricollect_requirements set status = 'fulfilled', updated_at = now() where id = %s", (g["requirement_id"],))
        _event(cur, "delivered_and_paid", user_id, group_id=group_id, released=value, farmers=len(ms))
        return get_group(user_id, group_id, False, cur=cur)


def pay_due(user_id: str, group_id: str) -> dict:
    with service_tx() as cur:
        cur.execute("select * from agricollect_groups where id = %s for update", (group_id,))
        g = cur.fetchone()
        if not g or str(g["buyer_id"]) != user_id:
            raise PermissionError("Only the buyer of this order can pay for it")
        if g["status"] != "payment_due":
            raise ValueError("Nothing to pay")
        if not _hold(cur, g):
            raise ValueError("Insufficient wallet balance. Add money to your wallet, then pay.")
        _event(cur, "buyer_paid", user_id, group_id=group_id)
        return get_group(user_id, group_id, False, cur=cur)


def cancel_group(user_id: str, group_id: str, is_admin: bool) -> dict:
    with service_tx() as cur:
        cur.execute("select * from agricollect_groups where id = %s for update", (group_id,))
        g = cur.fetchone()
        if not g or (str(g["buyer_id"]) != user_id and not is_admin):
            raise PermissionError("Only the buyer (or an admin) can cancel this order")
        if g["status"] not in ACTIVE_GROUP:
            raise ValueError("This order is already closed")
        if g["status"] == "confirmed" and float(g["held_amount"]) > 0:   # refund the escrow
            v = float(g["held_amount"])
            cur.execute("update wallets set balance = balance + %s, held = held - %s, updated_at = now() where buyer_id = %s returning *",
                        (v, v, g["buyer_id"]))
            w = cur.fetchone()
            cur.execute("""insert into wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, description)
                           values (%s, 'refund', %s, %s, %s, %s)""",
                        (g["buyer_id"], v, w["balance"], w["held"], f"AgriCollect order {g['order_no']} cancelled: refund"))
        cur.execute("update agricollect_groups set status = 'cancelled', held_amount = 0, updated_at = now() where id = %s", (group_id,))
        cur.execute("update agricollect_requirements set status = 'open', updated_at = now() where id = %s", (g["requirement_id"],))
        _notify_members(cur, group_id, "Bulk order cancelled", f"Order {g['order_no']} was cancelled; your produce is free again.")
        _event(cur, "group_cancelled", user_id, group_id=group_id)
        return get_group(user_id, group_id, True, cur=cur)


def get_group(user_id: str, group_id: str, is_admin: bool, cur=None) -> dict:
    """Buyer, member farmers and admins only. Members are shown by first name + village + distance;
    phone numbers appear only after the order is confirmed and paid."""
    if cur is None:
        with service_tx() as c:
            return get_group(user_id, group_id, is_admin, cur=c)
    cur.execute("""select g.*, c.name_en as crop_name, r.quantity_qtl as required_qtl, r.delivery_place, r.deadline,
                          r.min_grade, r.variety as wanted_variety, b.full_name as buyer_name
                     from agricollect_groups g join crops c on c.id = g.crop_id
                     join agricollect_requirements r on r.id = g.requirement_id
                     join profiles b on b.id = g.buyer_id where g.id = %s""", (group_id,))
    g = cur.fetchone()
    if not g:
        raise ValueError("Group not found")
    cur.execute("""select m.*, p.full_name, u.phone as profile_phone, ap.village, ap.district, ap.harvest_date, ap.variety
                     from agricollect_members m join profiles p on p.id = m.farmer_id
                     left join auth.users u on u.id = m.farmer_id
                     join agricollect_produce ap on ap.id = m.produce_id
                    where m.group_id = %s order by m.score desc nulls last""", (group_id,))
    ms = cur.fetchall()
    is_buyer = str(g["buyer_id"]) == user_id
    my = [m for m in ms if str(m["farmer_id"]) == user_id]
    if not (is_buyer or my or is_admin):
        raise PermissionError("Only the buyer and the farmers in this group can see it")
    paid_up = g["status"] in ("confirmed", "completed")
    members = [{
        "farmer": _first_name(m["full_name"]), "village": m["village"], "district": m["district"],
        "committed_qtl": _f(m["committed_qtl"]), "quality_grade": m["quality_grade"], "variety": m["variety"],
        "harvest_date": m["harvest_date"].isoformat(), "distance_km": _f(m["distance_km"]), "score": _f(m["score"]),
        "status": m["status"], "gross_amount": _f(m["gross_amount"]), "transport_share": _f(m["transport_share"]),
        "packaging_share": _f(m["packaging_share"]), "net_amount": _f(m["net_amount"]),
        "paid_at": m["paid_at"].isoformat() if m["paid_at"] else None, "is_me": str(m["farmer_id"]) == user_id,
        "phone": m.get("profile_phone") if (paid_up and (is_buyer or is_admin)) else None,
    } for m in ms]
    active = [m for m in members if m["status"] in ("invited", "approved")]
    total = sum(m["committed_qtl"] for m in active)
    cur.execute("select action, created_at from agricollect_events where group_id = %s order by created_at", (group_id,))
    events = [{"action": e["action"], "at": e["created_at"].isoformat()} for e in cur.fetchall()]
    return _clean({
        "id": str(g["id"]), "order_no": g["order_no"], "status": g["status"], "crop_id": g["crop_id"], "crop_name": g["crop_name"],
        "required_qtl": g["required_qtl"], "total_qtl": total, "price_per_qtl": g["price_per_qtl"],
        "packaging_cost_per_qtl": g["packaging_cost_per_qtl"], "strategy": g["strategy"], "match_score": g["match_score"],
        "delivery_place": g["delivery_place"], "deadline": g["deadline"], "min_grade": g["min_grade"],
        "buyer_name": _first_name(g["buyer_name"]), "held_amount": g["held_amount"],
        "order_value": sum(m["gross_amount"] or 0 for m in active),
        "transport_cost": sum(m["transport_share"] or 0 for m in active),
        "packaging_cost": sum(m["packaging_share"] or 0 for m in active),
        "farmers_receive": sum(m["net_amount"] or 0 for m in active),
        "coverage_pct": round(min(100.0, 100 * total / float(g["required_qtl"])), 1) if g["required_qtl"] else 0,
        "members": members if (is_buyer or is_admin) else [m for m in members if m["is_me"]] + [
            {k: m[k] for k in ("farmer", "village", "committed_qtl", "distance_km", "status")} for m in members if not m["is_me"]],
        "role": "buyer" if is_buyer else "admin" if is_admin else "farmer",
        "events": events, "created_at": g["created_at"],
    })


def my_groups(user_id: str, role: str) -> list[dict]:
    with service_tx() as cur:
        if role == "buyer":
            cur.execute("select id from agricollect_groups where buyer_id = %s order by created_at desc limit 50", (user_id,))
        else:
            cur.execute("""select distinct g.id, g.created_at from agricollect_groups g join agricollect_members m on m.group_id = g.id
                            where m.farmer_id = %s order by g.created_at desc limit 50""", (user_id,))
        return [get_group(user_id, str(r["id"]), False, cur=cur) for r in cur.fetchall()]


# ------------------------------------------------------------------ discovery & dashboard
def nearby_farmers(user_id: str, crop_id: str, radius_km: float = 50) -> list[dict]:
    """Other farmers with open produce of the same crop near me. Approximate distance only; no phone/address."""
    with service_tx() as cur:
        loc = my_location(user_id)
        mlat, mlng = _point(cur, loc.get("lat"), loc.get("lng"), loc.get("district"), loc.get("state"))
        cur.execute("""select p.*, pr.full_name, f.lat as f_lat, f.lng as f_lng, (p.quantity_qtl - p.committed_qtl - p.sold_qtl) as available_qtl
                         from agricollect_produce p join profiles pr on pr.id = p.farmer_id
                         left join farmer_profiles f on f.id = p.farmer_id
                        where p.crop_id = %s and p.status = 'open' and p.farmer_id <> %s and p.quantity_qtl > p.committed_qtl + p.sold_qtl""",
                    (crop_id, user_id))
        out = []
        for p in cur.fetchall():
            plat, plng = _point(cur, p["lat"] if p["lat"] is not None else p["f_lat"], p["lng"] if p["lng"] is not None else p["f_lng"],
                                p["district"], p["state"])
            dist = haversine_km(mlat, mlng, plat, plng) if None not in (mlat, mlng, plat, plng) else None
            if dist is not None and dist > radius_km:
                continue
            out.append({"farmer": _first_name(p["full_name"]), "village": p["village"], "district": p["district"], "state": p["state"],
                        "variety": p["variety"], "quality_grade": p["quality_grade"], "available_qtl": _f(p["available_qtl"]),
                        "harvest_date": p["harvest_date"].isoformat(), "distance_km": round(dist) if dist is not None else None,
                        # approximate map point (about 2 km precision), never the exact farm location
                        "lat": round(plat, 2) if plat is not None else None, "lng": round(plng, 2) if plng is not None else None})
        return sorted(out, key=lambda x: x["distance_km"] if x["distance_km"] is not None else 9999)


def buyer_demand_for_me(user_id: str) -> list[dict]:
    """Open bulk requirements my produce could help fill, with my estimated earnings."""
    with service_tx() as cur:
        cur.execute("select * from agricollect_produce where farmer_id = %s and status = 'open' and quantity_qtl > committed_qtl + sold_qtl", (user_id,))
        mine = cur.fetchall()
        if not mine:
            return []
        cur.execute("""select r.*, c.name_en as crop_name from agricollect_requirements r join crops c on c.id = r.crop_id
                        where r.status = 'open' and r.deadline >= current_date and r.crop_id = any(%s) and r.buyer_id <> %s
                        order by r.deadline limit 50""", ([p["crop_id"] for p in mine], user_id))
        out = []
        for r in cur.fetchall():
            for c in _candidates(cur, r):
                if c["farmer_id"] != user_id:
                    continue
                q = min(c["available_qtl"], float(r["quantity_qtl"]))
                out.append({"requirement_id": str(r["id"]), "crop_id": r["crop_id"], "crop_name": r["crop_name"], "required_qtl": _f(r["quantity_qtl"]),
                            "target_price": _f(r["target_price"]), "deadline": r["deadline"].isoformat(),
                            "delivery_place": r["delivery_place"], "min_grade": r["min_grade"], "my_available_qtl": c["available_qtl"],
                            "distance_km": c["distance_km"], "match_score": c["score"],
                            "estimated_earnings": round(q * float(r["target_price"]) * GRADE_FACTOR[c["quality_grade"]]
                                                        - q * (c["distance_km"] or 0) * 0.35 - q * 15, 0)})
        return sorted(out, key=lambda x: -x["match_score"])


def farmer_dashboard(user_id: str) -> dict:
    with service_tx() as cur:
        cur.execute("""select count(*) filter (where status = 'open') as open_entries,
                              coalesce(sum(quantity_qtl - committed_qtl - sold_qtl) filter (where status = 'open'), 0) as available_qtl,
                              coalesce(sum(committed_qtl) filter (where status = 'open'), 0) as committed_qtl
                         from agricollect_produce where farmer_id = %s""", (user_id,))
        a = cur.fetchone()
        cur.execute("""select count(distinct g.id) filter (where m.status = 'invited' and g.status = 'proposed') as invitations,
                              count(distinct g.id) filter (where m.status = 'approved' and g.status in ('proposed','farmers_approved','payment_due','confirmed')) as active_groups,
                              count(distinct g.id) filter (where g.status = 'completed' and m.status = 'approved') as completed,
                              coalesce(sum(m.net_amount) filter (where m.status = 'approved' and g.status in ('farmers_approved','payment_due','confirmed')), 0) as expected_earnings,
                              coalesce(sum(m.net_amount) filter (where m.paid_at is not null), 0) as paid_total
                         from agricollect_members m join agricollect_groups g on g.id = m.group_id where m.farmer_id = %s""", (user_id,))
        b = cur.fetchone()
        return _clean({**a, **b})
