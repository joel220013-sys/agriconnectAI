"""Fallback assistant used when no LLM API key is configured, so the demo
never breaks. Keyword-based intent detection over English + common Indian-
language words, answering from the same tools the LLM agent uses."""
import json
import re

from .tools import run_tool

CROP_WORDS = {
    "tomato": ["tomato", "tamatar", "ಟೊಮೆಟೊ", "टमाटर", "தக்காளி", "టమాటా"],
    "onion": ["onion", "pyaz", "ಈರುಳ್ಳಿ", "प्याज", "வெங்காயம்", "ఉల్లి"],
    "potato": ["potato", "aloo", "ಆಲೂಗಡ್ಡೆ", "आलू", "உருளை", "బంగాళ"],
    "rice": ["rice", "paddy", "dhan", "ಭತ್ತ", "अक्की", "धान", "चावल", "நெல்", "వరి"],
    "wheat": ["wheat", "gehu", "गेहूं", "ಗೋಧಿ"],
    "maize": ["maize", "corn", "makka", "ಮೆಕ್ಕೆಜೋಳ", "मक्का"],
    "arecanut": ["arecanut", "areca", "supari", "ಅಡಿಕೆ", "सुपारी"],
    "cotton": ["cotton", "kapas", "ಹತ್ತಿ", "कपास"],
    "ragi": ["ragi", "ರಾಗಿ", "रागी"],
    "groundnut": ["groundnut", "peanut", "ಶೇಂಗಾ", "मूंगफली"],
    "turmeric": ["turmeric", "haldi", "ಅರಿಶಿನ", "हल्दी"],
    "banana": ["banana", "kela", "ಬಾಳೆ", "केला"],
}
INTENTS = {
    "price": ["price", "rate", "bhav", "daam", "ಬೆಲೆ", "ದರ", "भाव", "दाम", "कीमत", "விலை", "ధర", "market", "mandi"],
    "forecast": ["forecast", "future", "next week", "predict", "ಮುಂದಿನ", "अगले"],
    "bids": ["bid", "offer", "ಬಿಡ್", "बोली"],
    "points": ["point", "reward", "ಅಂಕ", "अंक", "पॉइंट", "coupon"],
    "wallet": ["wallet", "balance", "ವಾಲೆಟ್", "बटुआ"],
}


def _find(text: str, table: dict) -> str | None:
    t = text.lower()
    for key, words in table.items():
        if any(w.lower() in t for w in words):
            return key
    return None


def offline_reply(message: str, user_id: str, role: str) -> dict:
    crop = _find(message, CROP_WORDS)
    intent = _find(message, INTENTS)
    tools, actions = [], []
    if intent == "forecast" and crop:
        out, _ = run_tool("get_price_forecast", {"crop": crop}, user_id, role); tools.append("get_price_forecast")
        t = json.loads(out).get("trend") or {}
        reply = (f"{crop.title()} price forecast (next 14 days): about Rs {t.get('in_14_days'):,.0f}/quintal, "
                 f"{t.get('direction')} ({t.get('change_pct')}%) from Rs {t.get('current'):,.0f} now."
                 if t else "No forecast available yet.")
    elif crop and (intent in (None, "price")):
        out, _ = run_tool("get_market_prices", {"crop": crop}, user_id, role); tools.append("get_market_prices")
        d = json.loads(out)
        top = d.get("markets", [])[:3]
        lines = [f"- {m['market']}: Rs {m['modal_price']:,.0f}/quintal (30 days {m['change_30d_pct']:+}%)" for m in top]
        reply = f"{d.get('crop_name', crop)} best mandi prices today:\n" + "\n".join(lines)
    elif intent == "bids" and role == "farmer":
        out, _ = run_tool("get_my_listings", {}, user_id, role); tools.append("get_my_listings")
        ls = [l for l in json.loads(out)["listings"] if l["status"] == "active"]
        reply = ("Your active listings:\n" + "\n".join(
            f"- {l['crop']} {l['quantity']} {l['unit']}: {l['bid_count']} bids, highest Rs {l['highest_bid'] or 0}" for l in ls)
                 if ls else "You have no active listings. Tap 'Sell crop' to list your produce for free.")
    elif intent == "points" and role == "farmer":
        out, _ = run_tool("get_my_rewards", {}, user_id, role); tools.append("get_my_rewards")
        b = json.loads(out)["balance"]
        reply = f"You have {b['reward_points']} reward points. Use them for coupons and up to 20% off in the Agri Store."
    elif intent == "wallet" and role == "buyer":
        out, _ = run_tool("get_wallet", {}, user_id, role); tools.append("get_wallet")
        w = json.loads(out).get("wallet") or {}
        reply = f"Wallet balance Rs {w.get('balance', 0):,.0f}; held in escrow Rs {w.get('held', 0):,.0f}."
    else:
        reply = ("I can tell you mandi prices (e.g. 'tomato price'), price forecasts, your bids, reward points "
                 "and wallet. Registration and selling on AgriConnect are free — no commission.")
    # stop_reason "offline" tells the app this came from basic mode; farmers never see a setup note
    return {"reply": reply, "actions": actions, "tools_used": tools, "stop_reason": "offline"}
