"""Basic-mode assistant: used when no LLM API key is configured, so the agent never breaks.

Keyword intent detection over English + common Indian-language words, answering ONLY from the
same tools (real platform data) the LLM agent uses. Covers every Module 4 duty in the problem
statement: platform questions, market prices, how bidding works, best market for a crop /
quantity / location, the best bid to accept, demand and price trends, guided listing, and reward
points with equipment discounts. Replies are short and plain so they read well aloud.
"""
import json
import re
import time

from ..db import public_tx
from .tools import run_tool

# Native-script names for common crops (the catalogue's aliases are mostly in Latin letters)
CROP_WORDS = {
    "tomato": ["tomato", "tamatar", "ಟೊಮೆಟೊ", "टमाटर", "தக்காளி", "టమాటా", "টমেটো", "ટામેટા", "ടൊമാറ്റോ", "ਟਮਾਟਰ"],
    "onion": ["onion", "pyaz", "pyaaz", "ಈರುಳ್ಳಿ", "प्याज", "कांदा", "வெங்காயம்", "ఉల్లి", "পেঁয়াজ", "ડુંગળી", "ഉള്ളി", "ਪਿਆਜ਼"],
    "potato": ["potato", "aloo", "ಆಲೂಗಡ್ಡೆ", "आलू", "बटाटा", "உருளை", "బంగాళ", "আলু", "બટાકા", "ਆਲੂ"],
    "rice": ["rice", "paddy", "dhan", "ಭತ್ತ", "ಅಕ್ಕಿ", "धान", "चावल", "तांदूळ", "நெல்", "அரிசி", "వరి", "ধান", "ચોખા", "നെല്ല്", "ਝੋਨਾ"],
    "wheat": ["wheat", "gehu", "gehun", "गेहूं", "गेहूँ", "गहू", "ಗೋಧಿ", "கோதுமை", "గోధుమ", "গম", "ઘઉં", "ਕਣਕ"],
    "maize": ["maize", "corn", "makka", "ಮೆಕ್ಕೆಜೋಳ", "मक्का", "मका", "மக்காச்சோளம்", "మొక్కజొన్న", "ভুট্টা", "મકાઈ", "ਮੱਕੀ"],
    "arecanut": ["arecanut", "areca", "supari", "adike", "ಅಡಿಕೆ", "सुपारी", "பாக்கு", "వక్క"],
    "cotton": ["cotton", "kapas", "ಹತ್ತಿ", "कपास", "कापूस", "பருத்தி", "పత్తి", "কার্পাস", "કપાસ", "ਕਪਾਹ"],
    "ragi": ["ragi", "ರಾಗಿ", "रागी", "நாச்சினி", "రాగి"],
    "groundnut": ["groundnut", "peanut", "moongphali", "ಶೇಂಗಾ", "ಕಡಲೆಕಾಯಿ", "मूंगफली", "शेंगदाणे", "நிலக்கடலை", "వేరుశనగ", "મગફળી"],
    "turmeric": ["turmeric", "haldi", "ಅರಿಶಿನ", "हल्दी", "हळद", "மஞ்சள்", "పసుపు", "হলুদ", "હળદર"],
    "banana": ["banana", "kela", "ಬಾಳೆ", "केला", "केळी", "வாழை", "అరటి", "কলা", "કેળા", "ਕੇਲਾ"],
    "sugarcane": ["sugarcane", "ganna", "ಕಬ್ಬು", "गन्ना", "ऊस", "கரும்பு", "చెరకు", "আখ", "શેરડી", "ਗੰਨਾ"],
}

# Checked in this order: the first intent whose words appear wins
INTENTS = [
    ("best_bid", ["best bid", "which bid", "compare bid", "accept bid", "should i accept", "highest bid",
                  "सबसे अच्छी बोली", "कौन सी बोली", "बोली स्वीकार", "ಉತ್ತಮ ಬಿಡ್", "சிறந்த ஏலம்", "ఉత్తమ బిడ్"]),
    ("recommend", ["where to sell", "where should i sell", "where can i sell", "which market", "which mandi",
                   "best market", "best mandi", "recommend", "suggest market", "kahan bechu", "kahan bechun", "kaha beche",
                   "कहाँ बेचूं", "कहां बेचूं", "कहाँ बेचें", "कौन सी मंडी", "ಎಲ್ಲಿ ಮಾರಾಟ", "ಯಾವ ಮಾರುಕಟ್ಟೆ",
                   "எங்கே விற்க", "எந்த சந்தை", "ఎక్కడ అమ్మ", "ఏ మార్కెట్"]),
    ("how_bid", ["how does bidding", "how bidding", "bidding work", "how to bid", "bidding process", "what is bidding",
                 "बोली कैसे", "ಬಿಡ್ ಹೇಗೆ", "ஏலம் எப்படி", "బిడ్ ఎలా"]),
    ("sell", ["sell my", "i want to sell", "want to sell", "list my", "how to sell", "how do i sell", "how to list",
              "create listing", "बेचना है", "बेचना चाहता", "बेचना चाहती", "कैसे बेचें", "ಮಾರಾಟ ಮಾಡಬೇಕು",
              "ಮಾರಬೇಕು", "விற்க வேண்டும்", "అమ్మాలి"]),
    ("forecast", ["forecast", "future", "next week", "next month", "predict", "will price", "trend",
                  "ಮುಂದಿನ", "अगले", "भविष्य", "எதிர்கால", "రాబోయే"]),
    ("demand", ["demand", "मांग", "ಬೇಡಿಕೆ", "தேவை", "డిమాండ్"]),
    ("offers", ["offer", "discount", "coupon", "seed", "fertilizer", "fertiliser", "pesticide", "tractor", "sprayer",
                "equipment", "tool", "store", "shop", "बीज", "खाद", "छूट", "ಬೀಜ", "ಗೊಬ್ಬರ", "ರಿಯಾಯಿತಿ",
                "விதை", "உரம்", "தள்ளுபடி", "విత్తన", "ఎరువు", "తగ్గింపు"]),
    ("points", ["point", "reward", "ಅಂಕ", "अंक", "पॉइंट", "इनाम", "புள்ளி", "పాయింట్"]),
    ("deals", ["my deal", "my order", "transaction", "payment status", "delivery status", "sauda", "सौदा", "ಡೀಲ್", "ஒப்பந்த"]),
    ("wallet", ["wallet", "balance", "add money", "ವಾಲೆಟ್", "बटुआ", "वॉलेट", "பணப்பை", "వాలెట్"]),
    ("bids", ["bid", "offer on my", "my listing", "ಬಿಡ್", "बोली", "ஏலம்", "బిడ్"]),
    ("fees", ["fee", "charge", "commission", "free", "cost to register", "subscription", "शुल्क", "कमीशन", "मुफ्त",
              "ಶುಲ್ಕ", "ಉಚಿತ", "கட்டணம்", "இலவச", "రుసుము", "ఉచిత"]),
    ("escrow", ["escrow", "safe", "payment", "paid", "money", "पैसा", "भुगतान", "ಹಣ", "பணம்", "డబ్బు"]),
    ("price", ["price", "rate", "bhav", "daam", "ಬೆಲೆ", "ದರ", "भाव", "दाम", "कीमत", "விலை", "ధర", "দাম", "ભાવ",
               "market", "mandi", "मंडी"]),
]

UNIT_WORDS = {"quintal": ["quintal", "qtl", "क्विंटल", "ಕ್ವಿಂಟಲ್", "ಕ್ವಿಂಟಾಲ್", "குவிண்டால்", "క్వింటాల్"],
              "tonne": ["tonne", "ton", "टन", "ಟನ್", "டன்", "టన్ను"],
              "kg": ["kg", "kilo", "किलो", "ಕೆಜಿ", "கிலோ", "కిలో"]}
# Devanagari, Kannada, Tamil, Telugu and Bengali digits -> 0-9
DIGITS = str.maketrans("०१२३४५६७८९೦೧೨೩೪೫೬೭೮೯௦௧௨௩௪௫௬௭௮௯౦౧౨౩౪౫౬౭౮౯০১২৩৪৫৬৭৮৯", "0123456789" * 5)

_catalogue: tuple[float, list[tuple[str, str]]] = (0.0, [])


def _catalogue_names() -> list[tuple[str, str]]:
    """(name, crop_id) pairs for every tradable crop's English name and aliases, longest first (cached 1 h)."""
    global _catalogue
    if time.time() - _catalogue[0] < 3600 and _catalogue[1]:
        return _catalogue[1]
    pairs = []
    try:
        with public_tx() as cur:
            cur.execute("select id, name_en, aliases from crops where not blocked")
            for r in cur.fetchall():
                for n in [r["name_en"], *(r["aliases"] or [])]:
                    n = (n or "").strip().lower()
                    if len(n) >= 4:
                        pairs.append((n, r["id"]))
    except Exception:
        return _catalogue[1]
    pairs.sort(key=lambda p: -len(p[0]))
    _catalogue = (time.time(), pairs)
    return pairs


def _has_word(t: str, w: str) -> bool:
    """Latin words must match whole words ('rice' is not in 'price'); Indian scripts match as substrings."""
    w = w.lower()
    if re.fullmatch(r"[a-z ]+", w):
        return re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", t) is not None
    return w in t


def _find_crop(text: str) -> str | None:
    t = text.lower()
    for name, cid in _catalogue_names():       # any of the ~1,250 catalogue crops, incl. local names; longest first
        if _has_word(t, name):
            return cid
    for crop, words in CROP_WORDS.items():     # native-script names of common crops
        if any(_has_word(t, w) for w in words):
            return crop
    return None


def _intent(text: str) -> str | None:
    t = text.lower()
    for key, words in INTENTS:
        # English stems (seed, offer, bid, point...) may carry a plural/verb ending
        if any(_has_word(t, w) or (re.fullmatch(r"[a-z]+", w) and re.search(rf"(?<![a-z]){w}(s|es|ed|ing)(?![a-z])", t))
               for w in words):
            return key
    return None


def _quantity(text: str) -> tuple[float, str] | None:
    t = text.lower().translate(DIGITS)
    for unit, words in UNIT_WORDS.items():
        for w in words:
            m = re.search(rf"(\d+(?:\.\d+)?)\s*{re.escape(w)}", t)
            if m:
                return float(m.group(1)), unit
    m = re.search(r"(\d+(?:\.\d+)?)", t)
    return (float(m.group(1)), "quintal") if m else None


def _grade(text: str) -> str:
    m = re.search(r"grade\s*([abc])\b", text.lower())
    return m.group(1).upper() if m else "B"


DEMO_NOTE = " (Note: these are demo prices for testing, not live market data.)"


def _demo(d: dict) -> str:
    return DEMO_NOTE if d.get("data_source") and d.get("data_source") != "real" else ""


def _rs(x) -> str:
    return f"Rs {float(x or 0):,.0f}"


def _tool(name, args, uid, role, used):
    out, action = run_tool(name, args, uid, role)
    used.append(name)
    return json.loads(out), action


HELP = ("I can help you with: today's mandi prices ('tomato price'), where to sell for the best net price "
        "('where to sell 20 quintal onion'), price forecasts, how bidding works, which bid to accept, "
        "listing your crop ('I want to sell 10 quintal tomato grade A'), reward points and equipment discounts. "
        "Registration and selling on AgriConnect are free — no commission.")


def offline_reply(message: str, user_id: str, role: str) -> dict:
    crop = _find_crop(message)
    intent = _intent(message)
    qty = _quantity(message)
    used, actions = [], []
    farmer, buyer = role == "farmer", role == "buyer"

    if intent == "how_bid":
        reply = ("How bidding works: 1) The farmer lists the crop with a minimum price. 2) Buyers bid; each buyer can "
                 "only raise their own bid, never below the minimum. 3) Bids update live on the farmer's screen. "
                 "4) The farmer compares price, quantity, delivery and whether the buyer is verified, then accepts or "
                 "rejects. 5) Accepting closes the listing and creates a deal; the buyer's money is held safely and "
                 "paid to the farmer after delivery is confirmed.")

    elif intent == "fees":
        reply = ("AgriConnect is free for farmers: no registration fee, no subscription and no commission on sales. "
                 "Buyers add money to a prepaid wallet only when they want to pay for a deal.")

    elif intent == "escrow":
        reply = ("When a farmer accepts a bid, the buyer's wallet money is held safely (escrow). It is paid to the "
                 "farmer after the buyer confirms delivery. If the deal is cancelled, the buyer is refunded and the "
                 "listing reopens.")

    elif intent == "recommend" and crop:
        q, unit = qty or (10.0, "quintal")
        d, _ = _tool("recommend_markets", {"crop": crop, "quantity": q, "unit": unit}, user_id, role, used)
        recs = d.get("recommendations") or []
        if not recs:
            reply = f"No market data for {crop} yet."
        else:
            lines = [f"- {r['market']} ({r['state']}): you get about {_rs(r['net_per_quintal'])}/quintal after costs"
                     + (f", {r['distance_km']:.0f} km away" if r.get("distance_km") is not None else "")
                     for r in recs[:3]]
            loc = "" if d.get("assumptions", {}).get("location_known") else (
                " (add your village or GPS in Profile for distance-based advice)")
            reply = (f"Best places to sell {q:g} {unit} of {d.get('crop_name', crop)} after transport and mandi "
                     f"charges{loc}:\n" + "\n".join(lines))
            reply += _demo(d)
            live = d.get("agriconnect") or {}
            if live.get("best_bid"):
                reply += (f"\nOn AgriConnect, buyers are bidding up to {_rs(live['best_bid'])}/quintal with no "
                          "commission — list here to get bids.")

    elif intent == "best_bid" or (intent == "bids" and farmer):
        if not farmer:
            reply = "Only farmers receive bids. As a buyer, open a listing to see the live bids and raise yours."
        else:
            d, _ = _tool("get_my_listings", {}, user_id, role, used)
            live = [l for l in d.get("listings", []) if l["status"] == "active" and l["bid_count"]]
            if not live:
                reply = "You have no bids yet on your open listings. Buyers are notified when you list a crop."
            else:
                parts = []
                for l in live[:3]:
                    bd, _ = _tool("get_bids_for_listing", {"listing_id": l["id"]}, user_id, role, used)
                    bids = bd.get("bids", [])
                    if not bids:
                        continue
                    top = bids[0]
                    verified = next((b for b in bids if b.get("verification") == "approved"), None)
                    line = (f"{l['crop']} ({l['quantity']:g} {l['unit']}): best bid {_rs(top['price_per_unit'])}/{l['unit']} "
                            f"for {top['quantity']:g} {l['unit']} from {top['business'] or top['buyer']}"
                            f"{' (verified)' if top.get('verification') == 'approved' else ' (not verified)'}.")
                    if verified and verified is not top:
                        line += (f" Safer choice: verified buyer {verified['business'] or verified['buyer']} at "
                                 f"{_rs(verified['price_per_unit'])}.")
                    parts.append(line)
                reply = ("\n".join(parts) + "\nCompare quantity and delivery terms too, then tap Accept on the listing. "
                         "Accepting is your choice — you can also wait for more bids.") if parts else \
                    "No active bids on your listings right now."

    elif intent == "sell" and farmer:
        if crop and qty:
            q, unit = qty
            d, action = _tool("prepare_listing_draft", {"crop": crop, "quantity": q, "unit": unit,
                                                        "quality_grade": _grade(message)}, user_id, role, used)
            if action:
                actions.append(action)
                dr = d["draft"]
                reply = (f"I prepared your listing: {q:g} {unit} of {crop}, grade {dr['quality_grade']}. Suggested expected "
                         f"price {_rs(dr['expected_price'])} per {unit} and minimum {_rs(dr['min_price'])} per {unit}, "
                         f"based on today's mandi prices. Tap 'Open the filled form', add photos and publish." + _demo(d))
            else:
                reply = (f"There is no market price data for {crop} yet, so I cannot suggest a price. "
                         "Tap 'Sell crop' and enter your own expected and minimum price.")
        else:
            reply = ("To sell: tap 'Sell crop', choose your crop, enter quantity, grade, harvest date and photos, set an "
                     "expected price and a minimum price, then Publish. Buyers start bidding right away. Tip: tell me "
                     "the crop and quantity, like 'I want to sell 10 quintal tomato', and I will fill the form for you.")

    elif intent in ("forecast", "demand") and crop:
        d, _ = _tool("get_price_forecast", {"crop": crop}, user_id, role, used)
        t = d.get("trend") or {}
        reply = (f"{crop.title()} price forecast for the next 14 days: about {_rs(t.get('in_14_days'))}/quintal, "
                 f"{t.get('direction')} ({t.get('change_pct')}%) from {_rs(t.get('current'))} now. "
                 "Forecasts are estimates, not guarantees." if t else f"No forecast available for {crop} yet.")
        m0, _ = _tool("get_market_prices", {"crop": crop}, user_id, role, used)
        reply += _demo(m0)
        if intent == "demand":
            sig = [x for x in m0.get("markets", []) if x.get("demand_signal")][:3]
            if sig:
                reply += " Demand: " + "; ".join(f"{x['market']} {x['demand_signal']}" for x in sig) + "."

    elif intent == "offers":
        d, _ = _tool("get_offers", {}, user_id, role, used)
        offers = d.get("offers", [])[:3]
        prods = d.get("products", [])[:3]
        reply = ("Company offers: " + "; ".join(f"{o['title']} ({o['discount_percent']:g}% off, {o['points_cost']} points)"
                                                for o in offers) + "." if offers else "No company offers right now.")
        if prods:
            reply += " Farmer prices: " + "; ".join(f"{p['name']} {_rs(p['farmer_price'])} (MRP {_rs(p['mrp'])})"
                                                    for p in prods) + "."
        reply += " Open Agri Store to buy; you can also pay up to 20% of the bill with reward points."

    elif intent == "points" and farmer:
        d, _ = _tool("get_my_rewards", {}, user_id, role, used)
        b = d["balance"]["reward_points"]
        afford = d.get("offers_you_can_unlock") or []
        reply = f"You have {b} reward points. 1 point = Rs 1 off in the Agri Store (up to 20% of the bill)."
        if afford:
            reply += " You can unlock: " + "; ".join(f"{o['title']} for {o['points_cost']} points" for o in afford[:3]) + "."
        reply += " Earn more by listing crops, completing sales, confirming delivery and the daily check-in."

    elif intent == "deals":
        d, _ = _tool("get_my_transactions", {}, user_id, role, used)
        tx = d.get("transactions", [])[:4]
        reply = ("Your recent deals:\n" + "\n".join(
            f"- {t['crop']} {t['quantity']:g} {t['unit']}: {_rs(t['total_amount'])}, {t['status'].replace('_', ' ')}"
            for t in tx)) if tx else "You have no deals yet."

    elif intent == "wallet" and buyer:
        d, _ = _tool("get_wallet", {}, user_id, role, used)
        w = d.get("wallet") or {}
        reply = f"Wallet balance {_rs(w.get('balance'))}; held for your deals {_rs(w.get('held'))}."
        if d.get("payments_due"):
            reply += f" Payments due: {len(d['payments_due'])} — open Deals and tap Pay now."

    elif intent == "bids" and buyer:
        d, _ = _tool("search_listings", {"crop": crop} if crop else {}, user_id, role, used)
        ls = d.get("listings", [])[:4]
        reply = ("Open listings:\n" + "\n".join(
            f"- {l['crop']} {l['quantity']:g} {l['unit']} in {l['district'] or l['state'] or '-'}: min {_rs(l['min_price'])}, "
            f"highest bid {_rs(l['highest_bid']) if l['highest_bid'] else 'none yet'}" for l in ls)) if ls else \
            "No open listings match right now."

    elif crop and intent in (None, "price", "recommend", "forecast", "demand"):
        d, _ = _tool("get_market_prices", {"crop": crop}, user_id, role, used)
        top = d.get("markets", [])[:3]
        if not top:
            reply = f"No market price data for {d.get('crop_name', crop)} yet."
        else:
            lines = [f"- {m['market']}: {_rs(m['modal_price'])}/quintal (30 days {m['change_30d_pct']:+}%)" for m in top]
            reply = f"{d.get('crop_name', crop)} best mandi prices today:\n" + "\n".join(lines) + _demo(d)
            if intent == "recommend":
                reply += "\nTell me your quantity (e.g. 'where to sell 20 quintal') for net-price advice."

    elif intent in ("recommend", "forecast", "demand", "price"):
        reply = "Which crop? For example: 'onion price', 'where to sell 20 quintal tomato' or 'rice forecast'."

    else:
        reply = HELP
    # stop_reason "offline" tells the app this came from basic mode; farmers never see a setup note
    return {"reply": reply, "actions": actions, "tools_used": used, "stop_reason": "offline"}
