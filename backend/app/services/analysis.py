"""Real analysis for the assistant. Python does ALL the maths and decides yes / no; the AI may only explain it.

Where numbers come from, in order:
1. This platform's own sales and live bids: same crop, same unit, same grade where there are enough of them.
   Rows made by the automated tests ("E2E test...") never count. Listings marked "[DEMO]" are only ever
   compared with other demo listings, and the answer says so.
2. Real mandi prices (CEDA / data.gov.in), always shown with their date.
3. The generated demo mandi prices: used ONLY for the market trend, always labelled "demo", and never
   for a price suggestion or a yes / no.

Other people's sales are used as anonymous totals only: no names, ids or phone numbers leave this module.
Functions take an open cursor, so tests can run them inside a transaction that is rolled back.
"""
from __future__ import annotations

import datetime as dt
import statistics

from .market import crop_insights, haversine_km

MIN_COMPARABLES = 3
SALES_DAYS = 90
NOT_TEST = "coalesce(l.description, '') not ilike 'E2E test%%'"
IS_DEMO = "(coalesce(l.description, '') like '[DEMO]%%')"


def _num(v) -> float | None:
    return None if v is None else round(float(v), 2)


def _crop_name(cur, crop: str) -> str:
    cur.execute("select name_en from crops where id = %s", (crop,))
    r = cur.fetchone()
    return r["name_en"] if r else crop


# ---------------------------------------------------------------- data
def _comparables(cur, crop: str, unit: str, *, demo: bool, skip_listing: str | None = None) -> list[dict]:
    """Anonymous prices for the same crop and unit: recent sales, plus the HIGHEST live bid on each open listing.

    Losing bids never count, and neither do other bids on the listing being judged: the top bid always beats
    those, so a few low bids would make any offer look good."""
    cur.execute(f"""
        select t.price_per_unit as price, l.quality_grade::text as grade, t.created_at as at, 'sale' as kind
          from transactions t join listings l on l.id = t.listing_id
         where t.crop_id = %(crop)s and t.unit = %(unit)s and t.status in ('paid', 'completed')
           and t.created_at > now() - make_interval(days => %(days)s) and {NOT_TEST} and {IS_DEMO} = %(demo)s
        union all
        select max(b.price_per_unit), l.quality_grade::text, max(b.updated_at), 'bid'
          from bids b join listings l on l.id = b.listing_id
         where l.crop_id = %(crop)s and l.unit = %(unit)s and b.status = 'active' and l.status = 'active'
           and (l.bid_end_at is null or l.bid_end_at > now()) and {NOT_TEST} and {IS_DEMO} = %(demo)s
           and (%(skip)s::uuid is null or l.id <> %(skip)s::uuid)
         group by l.id, l.quality_grade""",
                {"crop": crop, "unit": unit, "days": SALES_DAYS, "demo": demo, "skip": skip_listing})
    return [{**r, "price": float(r["price"])} for r in cur.fetchall()]


def _same_grade(rows: list[dict], grade: str | None) -> tuple[list[dict], bool]:
    """Use only the same grade when there are enough of them; otherwise every grade (and say so)."""
    same = [r for r in rows if grade and r["grade"] == grade]
    return (same, True) if len(same) >= MIN_COMPARABLES else (rows, False)


def confidence(n: int) -> str:
    return "high" if n >= 10 else "medium" if n >= 5 else "low"


def direction(change_pct: float | None) -> str:
    return "unknown" if change_pct is None else "rising" if change_pct > 3 else "falling" if change_pct < -3 else "stable"


def sales_trend(rows: list[dict], now: dt.datetime | None = None) -> tuple[str, float | None]:
    """Last 7 days against the 23 days before, from real SALES only; needs at least 3 sales in each period."""
    now = now or dt.datetime.now(dt.timezone.utc)
    sales = [(r["price"], (now - r["at"]).total_seconds() / 86400) for r in rows if r["kind"] == "sale"]
    new = [p for p, age in sales if age <= 7]
    old = [p for p, age in sales if 7 < age <= 30]
    if len(new) < 3 or len(old) < 3:
        return "unknown", None
    pct = round(100 * (statistics.mean(new) / statistics.mean(old) - 1), 1)
    return direction(pct), pct


def mandi_reference(cur, crop: str) -> dict | None:
    """Latest REAL national-average mandi price, with its date and age."""
    cur.execute("""select price_date, round(avg(modal_price), 0) as price from india_market_prices
                    where crop_id = %s and state = 'All India' group by price_date order by price_date desc limit 1""", (crop,))
    r = cur.fetchone()
    if not r:
        return None
    d = r["price_date"]
    return {"price_per_quintal": float(r["price"]), "date": f"{d.day} {d:%b %Y}", "age_days": (dt.date.today() - d).days}


# ---------------------------------------------------------------- the decision (pure maths, easy to test)
def decide(price: float, comparables: list[float], trend: str, hours_left: float | None) -> dict:
    """Yes / no from comparable prices. Rising market with time left: ask for a little more before saying yes."""
    n = len(comparables)
    if n < MIN_COMPARABLES:
        return {"verdict": "not_enough_data", "comparables": n, "average": None, "difference_pct": None, "confidence": "low"}
    avg = statistics.mean(comparables)
    diff = 100 * (price / avg - 1)
    wait = trend == "rising" and (hours_left is None or hours_left > 6)
    return {"verdict": "yes" if diff >= (2 if wait else -3) else "no", "comparables": n, "average": round(avg, 2),
            "difference_pct": round(abs(diff), 1), "above": diff >= 0, "confidence": confidence(n)}


def price_range(prices: list[float]) -> tuple[float, float]:
    """The middle half of prices, so one odd sale cannot stretch the range (all of them when there are only 3)."""
    if len(prices) < 4:
        return round(min(prices), 2), round(max(prices), 2)
    q = statistics.quantiles(prices, n=4, method="inclusive")
    return round(q[0], 2), round(q[2], 2)


# ---------------------------------------------------------------- the four analyses
def analyse_price(cur, user_id: str, crop: str, grade: str | None = None) -> dict:
    """"What is the best price for my tomatoes?" """
    cur.execute(f"""select l.unit, l.quality_grade::text as grade, {IS_DEMO} as demo from listings l
                     where l.farmer_id = %s and l.crop_id = %s and l.status = 'active' and {NOT_TEST}
                     order by l.created_at desc limit 1""", (user_id, crop))
    mine = cur.fetchone() or {}
    unit, demo, grade = mine.get("unit") or "quintal", bool(mine.get("demo")), grade or mine.get("grade")
    # the best live bid across ALL the farmer's open listings of this crop, not just the newest one
    cur.execute(f"""select max(b.price_per_unit) as best from bids b join listings l on l.id = b.listing_id
                     where l.farmer_id = %s and l.crop_id = %s and l.unit = %s and l.status = 'active' and b.status = 'active'
                       and (l.bid_end_at is null or l.bid_end_at > now()) and {NOT_TEST} and {IS_DEMO} = %s""",
                (user_id, crop, unit, demo))
    best = cur.fetchone()["best"]
    rows, same = _same_grade(_comparables(cur, crop, unit, demo=demo), grade)
    f = {"type": "price", "crop": _crop_name(cur, crop), "crop_id": crop, "unit": unit, "grade": grade, "same_grade": same,
         "demo_data": demo, "comparables": len(rows), "my_highest_bid": _num(best),
         "mandi": mandi_reference(cur, crop), "trend": sales_trend(rows)[0], "confidence": confidence(len(rows))}
    if len(rows) >= MIN_COMPARABLES:
        prices = [r["price"] for r in rows]
        low, high = price_range(prices)
        f |= {"low": low, "high": high, "average": round(statistics.mean(prices), 2), "highest": max(prices), "lowest": min(prices)}
    return f


def analyse_bid(cur, user_id: str, crop: str | None = None, amount: float | None = None) -> dict:
    """"Should I accept this bid?" Only ever looks at bids on the farmer's OWN open listings."""
    cur.execute(f"""
        select l.id::text as listing_id, l.crop_id, c.name_en as crop, l.unit, l.quantity, l.quality_grade::text as grade,
               l.min_price, l.bid_end_at, {IS_DEMO} as demo,
               b.price_per_unit as price, b.quantity as bid_quantity,
               coalesce(bp.verification::text = 'approved', false) as verified
          from listings l join crops c on c.id = l.crop_id join bids b on b.listing_id = l.id and b.status = 'active'
          left join buyer_profiles bp on bp.id = b.buyer_id
         where l.farmer_id = %s and l.status = 'active' and (%s::text is null or l.crop_id = %s)
         order by l.created_at desc, b.price_per_unit desc""", (user_id, crop, crop))
    rows = cur.fetchall()
    base = {"type": "bid", "trend": "unknown", "confidence": "low"}
    if not rows:
        return {**base, "verdict": "no_bids", "crop": _crop_name(cur, crop) if crop else None}
    chosen = [r for r in rows if amount is not None and abs(float(r["price"]) - amount) < 0.01]
    pool = chosen or rows
    if len({r["listing_id"] for r in pool}) > 1:
        return {**base, "verdict": "which_listing", "crops": list(dict.fromkeys(r["crop"] for r in pool))[:4]}
    b = pool[0]
    on_listing = [r for r in rows if r["listing_id"] == b["listing_id"]]
    comps, same = _same_grade(_comparables(cur, b["crop_id"], b["unit"], demo=b["demo"],
                                           skip_listing=b["listing_id"]), b["grade"])
    trend, change = sales_trend(comps)
    hours = None if b["bid_end_at"] is None else (b["bid_end_at"] - dt.datetime.now(dt.timezone.utc)).total_seconds() / 3600
    f = {**base, "crop": b["crop"], "crop_id": b["crop_id"], "listing_id": b["listing_id"], "unit": b["unit"], "grade": b["grade"],
         "bid": _num(b["price"]), "bid_quantity": _num(b["bid_quantity"]), "listing_quantity": _num(b["quantity"]),
         "highest_bid": _num(max(r["price"] for r in on_listing)), "lowest_bid": _num(min(r["price"] for r in on_listing)),
         "bids_on_listing": len(on_listing), "min_price": _num(b["min_price"]), "buyer_verified": b["verified"],
         "hours_left": None if hours is None else max(0, round(hours)), "bidding_ended": hours is not None and hours <= 0,
         "trend": trend, "trend_change_pct": None if change is None else abs(change), "same_grade": same, "demo_data": b["demo"],
         **decide(float(b["price"]), [c["price"] for c in comps], trend, hours)}
    if not b["verified"]:
        f["confidence"] = "low"
    return f


def analyse_trend(cur, crop: str) -> dict:
    """"How is the market for onions this week?" """
    f = {"type": "trend", "crop": _crop_name(cur, crop), "crop_id": crop, "mandi": mandi_reference(cur, crop), "change_pct": None}
    trend, change = sales_trend(_comparables(cur, crop, "quintal", demo=False))
    if change is not None:
        return {**f, "source": "platform", "trend": trend, "change_pct": abs(change), "confidence": "medium"}
    ins = crop_insights(crop)
    changes = [float(x["change_7d_pct"]) for x in ins.get("markets", []) if x["change_7d_pct"] is not None]
    if not changes:
        return {**f, "source": "none", "trend": "unknown", "confidence": "low"}
    avg = round(statistics.mean(changes), 1)
    real = ins.get("data_source") == "real"
    return {**f, "source": "mandi" if real else "demo", "trend": direction(avg), "change_pct": abs(avg), "markets": len(changes),
            "confidence": "medium" if real else "low"}


def find_produce(cur, user_id: str, crop: str, good_only: bool = False, near_me: bool = False) -> dict:
    """"Which farmers have good quality rice near me?" Open listings only, without farmers' names."""
    cur.execute("""select p.district, p.state, f.lat, f.lng from profiles p left join farmer_profiles f on f.id = p.id
                    where p.id = %s""", (user_id,))
    me = cur.fetchone() or {}
    lat, lng = me.get("lat"), me.get("lng")
    if lat is None and me.get("district"):
        cur.execute("select lat, lng from markets where lower(district) = lower(%s) and lat is not null limit 1", (me["district"],))
        spot = cur.fetchone() or {}
        lat, lng = spot.get("lat"), spot.get("lng")
    cur.execute(f"""select l.id::text as listing_id, l.quantity, l.unit, l.quality_grade::text as grade, l.expected_price,
                           l.highest_bid, l.district, l.state, l.lat, l.lng, {IS_DEMO} as demo
                      from listings l
                     where l.crop_id = %s and l.status = 'active' and (l.bid_end_at is null or l.bid_end_at > now())
                       and (not %s or l.quality_grade in ('A', 'B')) and {NOT_TEST}
                     order by l.quality_grade, l.expected_price limit 60""", (crop, good_only))
    items = []
    for r in cur.fetchall():
        km = None
        if None not in (lat, lng, r["lat"], r["lng"]):
            km = round(haversine_km(lat, lng, r["lat"], r["lng"]))
        here = bool(me.get("district") and r["district"] and me["district"].lower() == r["district"].lower())
        items.append({"listing_id": r["listing_id"], "quantity": _num(r["quantity"]), "unit": r["unit"], "grade": r["grade"],
                      "price": _num(r["expected_price"]), "highest_bid": _num(r["highest_bid"]), "district": r["district"],
                      "state": r["state"], "distance_km": km, "same_district": here, "demo": r["demo"]})
    total = len(items)
    located = bool(me.get("district") or lat is not None)
    if near_me and located:
        items = [x for x in items if x["same_district"] or (x["distance_km"] is not None and x["distance_km"] <= 100)]
        items.sort(key=lambda x: (not x["same_district"], x["distance_km"] if x["distance_km"] is not None else 9999, x["grade"]))
    return {"type": "find", "crop": _crop_name(cur, crop), "crop_id": crop, "good_only": good_only, "near_me": near_me,
            "my_location_known": located, "radius_km": 100, "found": len(items), "found_anywhere": total,
            "listings": items[:4], "demo_data": any(x["demo"] for x in items[:4]), "trend": "unknown",
            "confidence": "medium" if items else "low"}


# ---------------------------------------------------------------- answers written by the app (no AI needed)
# A Kannada speaker should check the "kn" sentences before real use.
UNITS = {"en": {}, "hi": {"quintal": "क्विंटल", "kg": "किलो", "tonne": "टन", "piece": "नग", "dozen": "दर्जन"},
         "kn": {"quintal": "ಕ್ವಿಂಟಾಲ್", "kg": "ಕೆಜಿ", "tonne": "ಟನ್", "piece": "ಒಂದು", "dozen": "ಡಜನ್"}}

T = {
    "en": {
        "yes": "Yes, this looks like a good bid.",
        "no": "No, it is better to wait for a higher bid.",
        "not_enough_data": "I can't say yes or no yet. I don't have enough similar sales or bids ({n} found, {min} needed).",
        "no_bids": "There are no live bids on your crops right now.",
        "which_listing": "You have bids on more than one listing: {crops}. Tell me the crop and the bid price.",
        "bid": "The bid for {crop} is ₹{bid} per {unit}.",
        "compare": "The average of {n} similar sales and bids is ₹{avg}, so this bid is {pct}% {dir}.",
        "above": "higher", "below": "lower", "highest": "The highest bid on this listing is ₹{p}.",
        "unverified": "This buyer is not verified, so check with them first.",
        "part": "The bid is for {q} of your {total} {unit}.", "hours": "About {h} hours of bidding are left.",
        "ended": "Bidding time is over.", "choice": "The final choice is yours.",
        "range": "A fair price for {crop} is ₹{low} to ₹{high} per {unit}. The average of {n} sales and bids is ₹{avg}.",
        "no_range": "I don't have enough platform sales or bids for {crop} to suggest a price ({n} found, {min} needed).",
        "my_bid": "Your highest bid now is ₹{p}.",
        "mandi": "The latest real mandi average I have is ₹{p} per quintal, from {date}.",
        "old": "That is old, so check today's price before you sell.",
        "no_mandi": "I don't have a real mandi price for it either.",
        "all_grades": "This uses all grades.", "demo": "This uses demo data, not real prices.",
        "trend": {"rising": "{crop} prices are rising.", "falling": "{crop} prices are falling.",
                  "stable": "{crop} prices are steady.", "unknown": "I don't have enough data to say how {crop} prices are moving."},
        "change": "The change over the last 7 days is about {pct}%.",
        "demo_trend": "This trend is from demo prices, not the real market.",
        "found": "I found {n} open {crop} listings{good}{near}.", "good": " of grade A or B", "near": " near you",
        "none": "I found no open {crop} listings{good}{near}.", "elsewhere": "There are {n} in other places.",
        "no_location": "Add your district in Profile so I can find the nearest ones.", "everywhere": "These are from all places.",
        "item": "Grade {grade}: {q} {unit} at ₹{p} per {unit}{place}.",
        "photo": "This looks like {crop}, about grade {grade}.", "photo_unsure": "This looks like {crop}, but I can't judge the grade.",
        "photo_grade": "From the photo, the grade is about {grade}. Tell me the crop name for price information.",
        "photo_none": "I can't see a crop clearly. Take a closer photo in daylight.",
        "defects": "I can see: {d}.", "disease": "It may have {d}. Please ask your agriculture officer to check.",
        "photo_note": "This is only an estimate from a photo.",
    },
    "hi": {
        "yes": "हाँ, यह अच्छी बोली लगती है।",
        "no": "नहीं, इससे ऊँची बोली का इंतज़ार करना बेहतर है।",
        "not_enough_data": "अभी हाँ या नहीं नहीं कह सकते। मिलती-जुलती बिक्री या बोलियाँ कम हैं ({n} मिलीं, {min} चाहिए)।",
        "no_bids": "अभी आपकी फसलों पर कोई बोली नहीं है।",
        "which_listing": "आपकी एक से ज़्यादा लिस्टिंग पर बोलियाँ हैं: {crops}। फसल का नाम और बोली की कीमत बताइए।",
        "bid": "{crop} की बोली ₹{bid} प्रति {unit} है।",
        "compare": "ऐसी {n} बिक्री और बोलियों का औसत ₹{avg} है, यानी यह बोली {pct}% {dir} है।",
        "above": "ज़्यादा", "below": "कम", "highest": "इस लिस्टिंग पर सबसे ऊँची बोली ₹{p} है।",
        "unverified": "यह खरीदार सत्यापित नहीं है, इसलिए पहले उनसे जाँच कर लें।",
        "part": "यह बोली आपके {total} {unit} में से {q} के लिए है।", "hours": "बोली के लिए लगभग {h} घंटे बचे हैं।",
        "ended": "बोली का समय खत्म हो गया है।", "choice": "आखिरी फैसला आपका है।",
        "range": "{crop} का सही दाम ₹{low} से ₹{high} प्रति {unit} है। {n} बिक्री और बोलियों का औसत ₹{avg} है।",
        "no_range": "{crop} का दाम बताने के लिए ऐप पर बिक्री या बोलियाँ कम हैं ({n} मिलीं, {min} चाहिए)।",
        "my_bid": "अभी आपकी सबसे ऊँची बोली ₹{p} है।",
        "mandi": "मेरे पास मंडी का आखिरी असली औसत दाम ₹{p} प्रति क्विंटल है, तारीख {date}।",
        "old": "यह दाम पुराना है, इसलिए बेचने से पहले आज का दाम देख लें।",
        "no_mandi": "इसका असली मंडी दाम भी मेरे पास नहीं है।",
        "all_grades": "इसमें सभी ग्रेड शामिल हैं।", "demo": "यह डेमो जानकारी है, असली दाम नहीं।",
        "trend": {"rising": "{crop} के दाम बढ़ रहे हैं।", "falling": "{crop} के दाम गिर रहे हैं।",
                  "stable": "{crop} के दाम स्थिर हैं।", "unknown": "{crop} के दाम का रुझान बताने के लिए जानकारी कम है।"},
        "change": "पिछले 7 दिनों में लगभग {pct}% बदलाव हुआ है।",
        "demo_trend": "यह रुझान डेमो दामों से है, असली बाज़ार से नहीं।",
        "found": "{crop} की {n} खुली लिस्टिंग मिलीं{good}{near}।", "good": ", ग्रेड A या B", "near": ", आपके पास",
        "none": "{crop} की कोई खुली लिस्टिंग नहीं मिली{good}{near}।", "elsewhere": "दूसरी जगहों पर {n} हैं।",
        "no_location": "पास की लिस्टिंग के लिए प्रोफ़ाइल में अपना ज़िला जोड़ें।", "everywhere": "ये सभी जगहों से हैं।",
        "item": "ग्रेड {grade}: {q} {unit}, ₹{p} प्रति {unit}{place}।",
        "photo": "यह {crop} लगता है, लगभग ग्रेड {grade}।", "photo_unsure": "यह {crop} लगता है, पर ग्रेड बताना मुश्किल है।",
        "photo_grade": "फोटो से ग्रेड लगभग {grade} है। दाम की जानकारी के लिए फसल का नाम बताइए।",
        "photo_none": "फसल साफ नहीं दिख रही। दिन की रोशनी में पास से फोटो लीजिए।",
        "defects": "यह दिख रहा है: {d}।", "disease": "इसमें {d} हो सकता है। कृपया कृषि अधिकारी से जाँच करवाएँ।",
        "photo_note": "यह फोटो से लगाया गया सिर्फ़ अनुमान है।",
    },
    "kn": {
        "yes": "ಹೌದು, ಇದು ಒಳ್ಳೆಯ ಬಿಡ್ ಎನಿಸುತ್ತದೆ.",
        "no": "ಬೇಡ, ಇನ್ನೂ ಹೆಚ್ಚಿನ ಬಿಡ್‌ಗಾಗಿ ಕಾಯುವುದು ಉತ್ತಮ.",
        "not_enough_data": "ಈಗ ಹೌದು ಅಥವಾ ಬೇಡ ಎಂದು ಹೇಳಲು ಆಗುವುದಿಲ್ಲ. ಇದೇ ರೀತಿಯ ಮಾರಾಟ ಅಥವಾ ಬಿಡ್‌ಗಳು ಸಾಕಷ್ಟಿಲ್ಲ ({n} ಸಿಕ್ಕಿವೆ, {min} ಬೇಕು).",
        "no_bids": "ಈಗ ನಿಮ್ಮ ಬೆಳೆಗಳಿಗೆ ಯಾವುದೇ ಬಿಡ್ ಇಲ್ಲ.",
        "which_listing": "ನಿಮ್ಮ ಒಂದಕ್ಕಿಂತ ಹೆಚ್ಚು ಲಿಸ್ಟಿಂಗ್‌ಗಳಿಗೆ ಬಿಡ್ ಬಂದಿದೆ: {crops}. ಬೆಳೆಯ ಹೆಸರು ಮತ್ತು ಬಿಡ್ ಬೆಲೆ ಹೇಳಿ.",
        "bid": "{crop} ಬಿಡ್: ಪ್ರತಿ {unit}ಗೆ ₹{bid}.",
        "compare": "ಇದೇ ರೀತಿಯ {n} ಮಾರಾಟ ಮತ್ತು ಬಿಡ್‌ಗಳ ಸರಾಸರಿ ₹{avg}. ಈ ಬಿಡ್ {pct}% {dir}.",
        "above": "ಹೆಚ್ಚು", "below": "ಕಡಿಮೆ", "highest": "ಈ ಲಿಸ್ಟಿಂಗ್‌ನ ಅತಿ ಹೆಚ್ಚಿನ ಬಿಡ್ ₹{p}.",
        "unverified": "ಈ ಖರೀದಿದಾರರು ಪರಿಶೀಲಿಸಲ್ಪಟ್ಟಿಲ್ಲ, ಮೊದಲು ವಿಚಾರಿಸಿ.",
        "part": "ಈ ಬಿಡ್ ನಿಮ್ಮ {total} {unit}ನಲ್ಲಿ {q}ಕ್ಕೆ ಮಾತ್ರ.", "hours": "ಬಿಡ್ ಮುಗಿಯಲು ಸುಮಾರು {h} ಗಂಟೆ ಉಳಿದಿದೆ.",
        "ended": "ಬಿಡ್ ಸಮಯ ಮುಗಿದಿದೆ.", "choice": "ಕೊನೆಯ ನಿರ್ಧಾರ ನಿಮ್ಮದು.",
        "range": "{crop}ಗೆ ಸರಿಯಾದ ಬೆಲೆ ಪ್ರತಿ {unit}ಗೆ ₹{low} ರಿಂದ ₹{high}. {n} ಮಾರಾಟ ಮತ್ತು ಬಿಡ್‌ಗಳ ಸರಾಸರಿ ₹{avg}.",
        "no_range": "{crop} ಬೆಲೆ ಹೇಳಲು ಆ್ಯಪ್‌ನಲ್ಲಿ ಮಾರಾಟ ಅಥವಾ ಬಿಡ್‌ಗಳು ಸಾಕಷ್ಟಿಲ್ಲ ({n} ಸಿಕ್ಕಿವೆ, {min} ಬೇಕು).",
        "my_bid": "ಈಗ ನಿಮ್ಮ ಅತಿ ಹೆಚ್ಚಿನ ಬಿಡ್ ₹{p}.",
        "mandi": "ನನ್ನ ಬಳಿ ಇರುವ ಕೊನೆಯ ನಿಜವಾದ ಮಾರುಕಟ್ಟೆ ಸರಾಸರಿ ಬೆಲೆ ಪ್ರತಿ ಕ್ವಿಂಟಾಲ್‌ಗೆ ₹{p}, ದಿನಾಂಕ {date}.",
        "old": "ಇದು ಹಳೆಯ ಬೆಲೆ, ಮಾರುವ ಮೊದಲು ಇಂದಿನ ಬೆಲೆ ನೋಡಿ.",
        "no_mandi": "ಇದರ ನಿಜವಾದ ಮಾರುಕಟ್ಟೆ ಬೆಲೆಯೂ ನನ್ನ ಬಳಿ ಇಲ್ಲ.",
        "all_grades": "ಇದರಲ್ಲಿ ಎಲ್ಲಾ ಗ್ರೇಡ್‌ಗಳು ಸೇರಿವೆ.", "demo": "ಇದು ಡೆಮೊ ಮಾಹಿತಿ, ನಿಜವಾದ ಬೆಲೆ ಅಲ್ಲ.",
        "trend": {"rising": "{crop} ಬೆಲೆ ಏರುತ್ತಿದೆ.", "falling": "{crop} ಬೆಲೆ ಇಳಿಯುತ್ತಿದೆ.",
                  "stable": "{crop} ಬೆಲೆ ಸ್ಥಿರವಾಗಿದೆ.", "unknown": "{crop} ಬೆಲೆ ಹೇಗೆ ಬದಲಾಗುತ್ತಿದೆ ಎಂದು ಹೇಳಲು ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಇಲ್ಲ."},
        "change": "ಕಳೆದ 7 ದಿನಗಳಲ್ಲಿ ಸುಮಾರು {pct}% ಬದಲಾವಣೆ ಆಗಿದೆ.",
        "demo_trend": "ಇದು ಡೆಮೊ ಬೆಲೆಗಳಿಂದ ಬಂದ ಮಾಹಿತಿ, ನಿಜವಾದ ಮಾರುಕಟ್ಟೆಯದ್ದಲ್ಲ.",
        "found": "{crop}: {n} ತೆರೆದ ಲಿಸ್ಟಿಂಗ್‌ಗಳು ಸಿಕ್ಕಿವೆ{good}{near}.", "good": ", ಗ್ರೇಡ್ A ಅಥವಾ B", "near": ", ನಿಮ್ಮ ಹತ್ತಿರ",
        "none": "{crop}: ಯಾವುದೇ ತೆರೆದ ಲಿಸ್ಟಿಂಗ್ ಸಿಗಲಿಲ್ಲ{good}{near}.", "elsewhere": "ಬೇರೆ ಸ್ಥಳಗಳಲ್ಲಿ {n} ಇವೆ.",
        "no_location": "ಹತ್ತಿರದವನ್ನು ಹುಡುಕಲು ಪ್ರೊಫೈಲ್‌ನಲ್ಲಿ ನಿಮ್ಮ ಜಿಲ್ಲೆ ಸೇರಿಸಿ.", "everywhere": "ಇವು ಎಲ್ಲಾ ಸ್ಥಳಗಳಿಂದ ಬಂದವು.",
        "item": "ಗ್ರೇಡ್ {grade}: {q} {unit}, ಪ್ರತಿ {unit}ಗೆ ₹{p}{place}.",
        "photo": "ಇದು {crop} ಎನಿಸುತ್ತದೆ, ಸುಮಾರು ಗ್ರೇಡ್ {grade}.", "photo_unsure": "ಇದು {crop} ಎನಿಸುತ್ತದೆ, ಆದರೆ ಗ್ರೇಡ್ ಹೇಳಲು ಆಗುವುದಿಲ್ಲ.",
        "photo_grade": "ಫೋಟೋ ನೋಡಿದರೆ ಸುಮಾರು ಗ್ರೇಡ್ {grade}. ಬೆಲೆ ಮಾಹಿತಿಗೆ ಬೆಳೆಯ ಹೆಸರು ಹೇಳಿ.",
        "photo_none": "ಬೆಳೆ ಸ್ಪಷ್ಟವಾಗಿ ಕಾಣುತ್ತಿಲ್ಲ. ಹಗಲಿನ ಬೆಳಕಿನಲ್ಲಿ ಹತ್ತಿರದಿಂದ ಫೋಟೋ ತೆಗೆಯಿರಿ.",
        "defects": "ಕಾಣುತ್ತಿರುವುದು: {d}.", "disease": "ಇದಕ್ಕೆ {d} ಇರಬಹುದು. ದಯವಿಟ್ಟು ಕೃಷಿ ಅಧಿಕಾರಿಗೆ ತೋರಿಸಿ.",
        "photo_note": "ಇದು ಫೋಟೋದಿಂದ ಮಾಡಿದ ಅಂದಾಜು ಮಾತ್ರ.",
    },
}


def money(x: float) -> str:
    return f"{x:,.2f}".rstrip("0").rstrip(".")


def _plain(x: float) -> str:
    return f"{x:g}"


def _mandi(f: dict, t: dict) -> list[str]:
    ref = f.get("mandi")
    if not ref:
        return []
    return [t["mandi"].format(p=money(ref["price_per_quintal"]), date=ref["date"])] + ([t["old"]] if ref["age_days"] > 7 else [])


def _price_lines(f: dict, t: dict, unit: str, crop: str) -> list[str]:
    if f.get("average") is not None:
        out = [t["range"].format(crop=crop, low=money(f["low"]), high=money(f["high"]), unit=unit, n=f["comparables"],
                                 avg=money(f["average"]))]
        out += [t["all_grades"]] if f["grade"] and not f["same_grade"] else []
    else:
        out = [t["no_range"].format(crop=crop, n=f["comparables"], min=MIN_COMPARABLES)]
        out += [] if f.get("mandi") else [t["no_mandi"]]
    out += [t["my_bid"].format(p=money(f["my_highest_bid"]))] if f.get("my_highest_bid") else []
    return out + _mandi(f, t)


def answer(f: dict, lang: str, crop: str | None = None, brief: bool = False) -> str:
    """The complete, correct answer in English, Hindi or Kannada, straight from the calculated facts.

    brief=True is for speaking: it drops extra details (they stay on the screen) but never a warning.
    """
    t = T.get(lang, T["en"])
    lang = lang if lang in T else "en"
    crop = crop or f.get("crop") or ""
    unit = UNITS[lang].get(f.get("unit") or "", f.get("unit") or "")
    kind, out = f["type"], []
    if kind == "price":
        out = _price_lines(f, t, unit, crop)
    elif kind == "bid":
        v = f["verdict"]
        if v == "no_bids":
            return t["no_bids"]
        if v == "which_listing":
            return t["which_listing"].format(crops=", ".join(f["crops"]))
        out = [t[v].format(n=f["comparables"], min=MIN_COMPARABLES), t["bid"].format(crop=crop, bid=money(f["bid"]), unit=unit)]
        if f.get("average") is not None:
            out.append(t["compare"].format(n=f["comparables"], avg=money(f["average"]), pct=_plain(f["difference_pct"]),
                                           dir=t["above"] if f["above"] else t["below"]))
        if f["highest_bid"] > f["bid"]:          # always said: there is a better bid
            out.append(t["highest"].format(p=money(f["highest_bid"])))
        if f["bid_quantity"] < f["listing_quantity"]:
            out.append(t["part"].format(q=_plain(f["bid_quantity"]), total=_plain(f["listing_quantity"]), unit=unit))
        if not f["buyer_verified"]:
            out.append(t["unverified"])
        if f["bidding_ended"]:
            out.append(t["ended"])
        elif f["hours_left"] is not None and not brief:
            out.append(t["hours"].format(h=f["hours_left"]))
        out.append(t["choice"])
    elif kind == "trend":
        out = [t["trend"][f["trend"]].format(crop=crop)]
        if f["change_pct"] is not None:
            out.append(t["change"].format(pct=_plain(f["change_pct"])))
        if f["source"] == "demo":
            out.append(t["demo_trend"])
        if not brief or f["trend"] == "unknown":
            out += _mandi(f, t)
    elif kind == "find":
        near = f["near_me"] and f["my_location_known"]
        tail = {"crop": crop, "n": f["found"], "good": t["good"] if f["good_only"] else "", "near": t["near"] if near else ""}
        out = [t["found" if f["found"] else "none"].format(**tail)]
        if f["near_me"] and not f["my_location_known"]:
            out += [t["no_location"], *([t["everywhere"]] if f["found"] else [])]
        elif not f["found"] and f["found_anywhere"]:
            out.append(t["elsewhere"].format(n=f["found_anywhere"]))
        for x in f["listings"][:2 if brief else 3]:
            u = UNITS[lang].get(x["unit"], x["unit"])
            place = f", {x['district']}" if x["district"] else ""
            place += f" ({x['distance_km']} km)" if x["distance_km"] is not None else ""
            out.append(t["item"].format(grade=x["grade"], q=_plain(x["quantity"]), unit=u, p=money(x["price"]), place=place))
    elif kind == "photo":
        if not f["crop_seen"]:
            return t["photo_none"]
        if not crop:
            out = [t["photo_grade"].format(grade=f["grade"])]
        else:
            out = [t["photo" if f["grade"] else "photo_unsure"].format(crop=crop, grade=f["grade"])]
        out += [t["defects"].format(d=", ".join(f["defects"]))] if f["defects"] else []
        out += [t["disease"].format(d=f["disease"])] if f["disease"] else []
        out.append(t["photo_note"])
        if f.get("price"):
            p = f["price"]
            out += _price_lines(p, t, UNITS[lang].get(p["unit"], p["unit"]), crop)
            f = {**f, "demo_data": p["demo_data"]}
    if f.get("demo_data"):
        out.append(t["demo"])
    return " ".join(out)
