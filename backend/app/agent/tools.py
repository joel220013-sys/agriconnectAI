"""Tools the AI agricultural agent can call (Module 4).

Every tool runs with the *logged-in user's* identity (user_tx -> Row Level
Security), so the agent can never read another farmer's or buyer's data.
Tools only READ data or prepare drafts; money/bid actions stay with the user.
"""
import json
from decimal import Decimal
from datetime import date, datetime

from ..db import user_tx
from ..services import market

TOOLS = [
    {"name": "find_crop",
     "description": "Find the crop id for any crop name, including Indian/local names (e.g. 'bhindi', 'arhar', 'adike'). Use it before other tools whenever you are not sure of the exact crop id. The catalogue has ~1,250 crops.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string", "description": "crop name in English or a local name in Latin letters"}},
                      "required": ["query"], "additionalProperties": False}},
    {"name": "get_market_prices",
     "description": "Latest mandi (APMC market) prices for a crop across markets, with 7/30-day change and a demand signal. Prices are Rs per quintal.",
     "input_schema": {"type": "object", "properties": {
         "crop": {"type": "string", "description": "crop id, e.g. tomato, onion, rice, arecanut"},
         "state": {"type": "string", "description": "optional Indian state name to filter, e.g. Karnataka"}},
         "required": ["crop"], "additionalProperties": False}},
    {"name": "recommend_markets",
     "description": "Rank markets by the NET amount the farmer would receive after transport cost (from the farmer's location) and mandi commission/fees, and compare with live bids on AgriConnect.",
     "input_schema": {"type": "object", "properties": {
         "crop": {"type": "string"}, "quantity": {"type": "number"},
         "unit": {"type": "string", "enum": ["kg", "quintal", "tonne"]}},
         "required": ["crop", "quantity", "unit"], "additionalProperties": False}},
    {"name": "get_price_forecast",
     "description": "Machine-learning (XGBoost) price forecast for the next 14 trading days for a crop (all-India average), with expected direction.",
     "input_schema": {"type": "object", "properties": {"crop": {"type": "string"}},
                      "required": ["crop"], "additionalProperties": False}},
    {"name": "get_my_listings",
     "description": "FARMER: the user's own produce listings with status, highest bid, number of bids and the top bids.",
     "input_schema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_bids_for_listing",
     "description": "All active bids on one listing: buyer name, verified status, price per unit, quantity, total and delivery terms. Use to compare offers.",
     "input_schema": {"type": "object", "properties": {"listing_id": {"type": "string"}},
                      "required": ["listing_id"], "additionalProperties": False}},
    {"name": "search_listings",
     "description": "BUYER: search open produce listings by crop and/or district.",
     "input_schema": {"type": "object", "properties": {
         "crop": {"type": "string"}, "district": {"type": "string"}}, "additionalProperties": False}},
    {"name": "get_my_transactions",
     "description": "The user's deals (accepted bids): amount, payment/escrow status, delivery status.",
     "input_schema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_my_rewards",
     "description": "FARMER: reward points balance, recent points history, how to earn more, and offers the farmer can afford now.",
     "input_schema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_offers",
     "description": "Company-sponsored offers and equipment/seed/fertilizer products with farmer-exclusive prices.",
     "input_schema": {"type": "object", "properties": {
         "category": {"type": "string", "enum": ["seeds", "fertilizer", "pesticide", "tools", "equipment", "irrigation"]}},
         "additionalProperties": False}},
    {"name": "get_wallet",
     "description": "BUYER: prepaid wallet balance, money held in escrow, recent wallet transactions and payments due.",
     "input_schema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "prepare_listing_draft",
     "description": "FARMER: prepare a produce listing with suggested expected price and minimum price based on current market prices. Does NOT publish it; the app opens a pre-filled form for the farmer to confirm.",
     "input_schema": {"type": "object", "properties": {
         "crop": {"type": "string"}, "quantity": {"type": "number"},
         "unit": {"type": "string", "enum": ["kg", "quintal", "tonne"]},
         "quality_grade": {"type": "string", "enum": ["A", "B", "C"]},
         "expected_price": {"type": "number", "description": "optional, per unit"}},
         "required": ["crop", "quantity", "unit", "quality_grade"], "additionalProperties": False}},
]


def _clean(o):
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (date, datetime)):
        return o.isoformat()
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_clean(v) for v in o]
    return o if isinstance(o, (str, int, float, bool, type(None))) else str(o)


def _user_location(uid: str):
    with user_tx(uid) as cur:
        cur.execute("""select f.lat, f.lng, p.district, p.state from profiles p
                       left join farmer_profiles f on f.id = p.id where p.id = %s""", (uid,))
        r = cur.fetchone() or {}
        if r.get("lat") is not None:
            return r["lat"], r["lng"]
        if r.get("district"):
            cur.execute("select lat, lng from markets where lower(district) = lower(%s) limit 1", (r["district"],))
            m = cur.fetchone()
            if m:
                return m["lat"], m["lng"]
    return None, None


def run_tool(name: str, args: dict, uid: str, role: str) -> tuple[str, dict | None]:
    """Execute a tool. Returns (json result for the model, optional UI action)."""
    action = None
    if name == "find_crop":
        q = f"%{args['query'].strip().lower()}%"
        with user_tx(uid) as cur:
            cur.execute("""select id, name_en, category, flags, blocked,
                                  exists (select 1 from market_prices mp where mp.crop_id = c.id) as has_price_data
                             from crops c
                            where lower(name_en) like %(q)s or exists (select 1 from unnest(aliases) a where lower(a) like %(q)s)
                            order by (lower(name_en) = %(e)s) desc, india_rank nulls last, name_en limit 8""",
                        {"q": q, "e": args["query"].strip().lower()})
            res = {"matches": cur.fetchall(),
                   "note": "blocked crops cannot be traded on AgriConnect (illegal without a government licence)"}
    elif name == "get_market_prices":
        res = market.crop_insights(args["crop"], args.get("state"))
        if "markets" in res:
            res["markets"] = [{k: m[k] for k in ("market", "state", "modal_price", "change_7d_pct",
                                                 "change_30d_pct", "demand_signal")} for m in res["markets"][:8]]
    elif name == "recommend_markets":
        lat, lng = _user_location(uid)
        res = market.recommend_markets(args["crop"], args["quantity"], args["unit"], lat, lng, limit=5)
    elif name == "get_price_forecast":
        f = market.forecast(args["crop"])
        res = {"crop": args["crop"], "model": f["model"], "trend": f["trend"],
               "points": f["forecast"][::3]}  # every 3rd day keeps it short
    elif name == "get_my_listings":
        with user_tx(uid) as cur:
            cur.execute("""select l.id, c.name_en as crop, l.quantity, l.unit, l.quality_grade, l.expected_price,
                                  l.min_price, l.status, l.highest_bid, l.bid_count, l.created_at::date as listed_on
                             from listings l join crops c on c.id = l.crop_id
                            where l.farmer_id = %s order by l.created_at desc limit 10""", (uid,))
            res = {"listings": cur.fetchall()}
    elif name == "get_bids_for_listing":
        with user_tx(uid) as cur:
            cur.execute("""select b.id as bid_id, p.full_name as buyer, coalesce(bp.business_name, '') as business,
                                  bp.verification::text as verification, b.price_per_unit, b.quantity, b.total_amount,
                                  b.delivery_mode, b.delivery_by, b.note, b.updated_at
                             from bids b join profiles p on p.id = b.buyer_id
                             left join buyer_profiles bp on bp.id = b.buyer_id
                            where b.listing_id = %s and b.status = 'active'
                            order by b.price_per_unit desc""", (args["listing_id"],))
            res = {"bids": cur.fetchall()}
    elif name == "search_listings":
        with user_tx(uid) as cur:
            cur.execute("""select l.id, c.name_en as crop, l.quantity, l.unit, l.quality_grade, l.expected_price,
                                  l.min_price, l.highest_bid, l.bid_count, l.district, l.state, l.harvest_date
                             from listings l join crops c on c.id = l.crop_id
                            where l.status = 'active' and coalesce(l.description, '') not like '[DEMO]%%'
                              and (%(crop)s::text is null or l.crop_id = %(crop)s)
                              and (%(district)s::text is null or lower(l.district) = lower(%(district)s))
                            order by l.created_at desc limit 15""",
                        {"crop": args.get("crop"), "district": args.get("district")})
            res = {"listings": cur.fetchall()}
    elif name == "get_my_transactions":
        with user_tx(uid) as cur:
            cur.execute("""select t.receipt_no, c.name_en as crop, t.quantity, t.unit, t.price_per_unit, t.total_amount,
                                  t.status::text, t.payout_status, t.created_at::date as date
                             from transactions t join crops c on c.id = t.crop_id
                            order by t.created_at desc limit 10""")
            res = {"transactions": cur.fetchall()}
    elif name == "get_my_rewards":
        with user_tx(uid) as cur:
            cur.execute("select reward_points, lifetime_points from farmer_profiles where id = %s", (uid,))
            bal = cur.fetchone() or {"reward_points": 0, "lifetime_points": 0}
            cur.execute("select points, reason, created_at::date as date from reward_ledger order by created_at desc limit 8")
            hist = cur.fetchall()
            cur.execute("select description, points, daily_cap from reward_rules where active and points > 0 order by points desc")
            rules = cur.fetchall()
            cur.execute("""select title, points_cost, discount_percent from offers
                            where active and points_cost <= %s order by points_cost desc limit 5""", (bal["reward_points"],))
            afford = cur.fetchall()
        res = {"balance": bal, "recent": hist, "how_to_earn": rules, "offers_you_can_unlock": afford,
               "note": "Points are loyalty credits (1 point = Rs 1 discount at checkout, max 20% of bill). Not cash, not a loan."}
    elif name == "get_offers":
        with user_tx(uid) as cur:
            cur.execute("""select o.title, o.description, o.discount_percent, o.max_discount, o.points_cost, co.name as company
                             from offers o join companies co on co.id = o.company_id
                            where o.active and (%(c)s::text is null or o.category = %(c)s
                                  or o.product_id in (select id from products where category = %(c)s))""",
                        {"c": args.get("category")})
            offers = cur.fetchall()
            cur.execute("""select name, category, mrp, farmer_price, rating from products
                            where active and (%(c)s::text is null or category = %(c)s) order by rating desc limit 8""",
                        {"c": args.get("category")})
            res = {"offers": offers, "products": cur.fetchall()}
    elif name == "get_wallet":
        with user_tx(uid) as cur:
            cur.execute("select balance, held, low_balance_threshold from wallets where buyer_id = %s", (uid,))
            w = cur.fetchone()
            cur.execute("select entry_type::text, amount, balance_after, description, created_at::date as date "
                        "from wallet_entries order by created_at desc limit 6")
            ent = cur.fetchall()
            cur.execute("select receipt_no, total_amount from transactions where buyer_id = %s and status = 'pending_payment'", (uid,))
            due = cur.fetchall()
        res = {"wallet": w, "recent": ent, "payments_due": due} if w else {"error": "Only buyers have a wallet"}
    elif name == "prepare_listing_draft":
        ins = market.crop_insights(args["crop"])
        if "error" in ins:
            res = ins
        else:
            factor = {"kg": 0.01, "quintal": 1, "tonne": 10}[args["unit"]]
            grade = {"A": 1.08, "B": 1.0, "C": 0.88}[args["quality_grade"]]
            avg = ins["average_price"] or 0
            top = max((m["modal_price"] for m in ins["markets"]), default=avg)
            expected = args.get("expected_price") or round(top * grade * factor, 2)
            minimum = round(min(expected, avg * grade * 0.95 * factor), 2)
            draft = {"crop_id": args["crop"], "quantity": args["quantity"], "unit": args["unit"],
                     "quality_grade": args["quality_grade"], "expected_price": expected, "min_price": minimum}
            res = {"draft": draft, "market_average_per_quintal": avg, "best_market_per_quintal": top,
                   "data_source": ins.get("data_source"),
                   "explanation": "Expected price ~ best mandi price adjusted for grade; minimum ~ 95% of average mandi price."}
            action = {"type": "open_listing_form", "prefill": draft}
    else:
        res = {"error": f"unknown tool {name}"}
    return json.dumps(_clean(res), ensure_ascii=False), action
