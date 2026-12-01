"""Safety checks on every sentence the AI writes, before anyone sees or hears it.

* numbers : every number must already be in the platform data (or the app guide / the user's question)
* script  : a Hindi answer must really be in Hindi letters, a Kannada one in Kannada letters, and so on
* meaning : the AI may not contradict the yes / no or the trend that Python worked out
When a check fails the AI gets one more try; after that the app's own answer is used on its own.
"""
from __future__ import annotations

import json
import re
import unicodedata

from .offline import DIGITS

# Unicode name prefix of each language's letters (Latin is always allowed: crop names, "A", "kg", "AgriConnect")
SCRIPTS = {"hi": "DEVANAGARI", "mr": "DEVANAGARI", "ne": "DEVANAGARI", "gom": "DEVANAGARI", "mai": "DEVANAGARI",
           "doi": "DEVANAGARI", "brx": "DEVANAGARI", "sa": "DEVANAGARI", "kn": "KANNADA", "ta": "TAMIL", "te": "TELUGU",
           "ml": "MALAYALAM", "gu": "GUJARATI", "pa": "GURMUKHI", "bn": "BENGALI", "as": "BENGALI", "or": "ORIYA",
           "ur": "ARABIC", "ks": "ARABIC", "sd": "ARABIC", "sat": "OL CHIKI", "mni": "BENGALI"}
NUMBER_WORDS = {"hundred", "thousand", "lakh", "lakhs", "crore", "million", "सौ", "हजार", "हज़ार", "लाख", "करोड़",
                "ನೂರು", "ಸಾವಿರ", "ಲಕ್ಷ", "ಕೋಟಿ"}
ENGLISH_WORDS = {"what", "is", "the", "should", "how", "which", "my", "for", "this", "have", "i", "do", "does", "can", "are",
                 "where", "when", "why", "who", "best", "near", "me", "price"}

NEGATIVE = ["not accept", "don't accept", "dont accept", "reject", "wait", "better to hold", "नहीं", "मत करें", "न करें",
            "अस्वीकार", "इंतज़ार", "इंतजार", "ठुकरा", "ಬೇಡ", "ತಿರಸ್ಕರಿಸ", "ಕಾಯಿರಿ", "ಕಾಯುವುದು"]
POSITIVE = ["yes", "can accept", "should accept", "accept this", "accept the", "accept it", "good bid", "good offer",
            "हाँ", "हां", "स्वीकार कर", "मान लें", "मान लीजिए", "अच्छी बोली", "ಹೌದು", "ಒಪ್ಪಿಕೊಳ್ಳಿ", "ಒಪ್ಪಿಕೊಳ್ಳಬಹುದು",
            "ಒಪ್ಪಬಹುದು", "ಸ್ವೀಕರಿಸಿ", "ಒಳ್ಳೆಯ ಬಿಡ್"]
DECIDING = ["accept", "accepting", "reject", "rejecting", "स्वीकार", "अस्वीकार", "ಒಪ್ಪಿ", "ಒಪ್ಪಬ", "ಸ್ವೀಕರಿಸ", "ತಿರಸ್ಕರಿಸ"]
UP = ["rising", "going up", "increasing", "upward", "बढ़ रह", "बढ़ ग", "बढ़त", "बढ़ोत", "ಏರುತ್ತ", "ಏರಿಕೆ", "ಹೆಚ್ಚುತ್ತ"]
DOWN = ["falling", "going down", "decreasing", "dropping", "downward", "गिर रह", "गिर ग", "गिरावट", "घट रह", "ಇಳಿಯುತ್ತ", "ಇಳಿಕೆ", "ಕುಸಿ"]


def _norm(s: str) -> str:
    return unicodedata.normalize("NFC", s).lower()


def numbers(text: str) -> set[float]:
    text = re.sub(r"(?<=\d),(?=\d)", "", str(text).translate(DIGITS))
    return {float(x) for x in re.findall(r"\d+(?:\.\d+)?", text)}


def public(facts):
    """Facts without any ids: the only form that is ever sent to the AI."""
    if isinstance(facts, dict):
        return {k: public(v) for k, v in facts.items() if not k.endswith("_id")}
    if isinstance(facts, list):
        return [public(v) for v in facts]
    return facts


def for_ai(facts: dict) -> dict:
    """What the AI gets to explain: no ids, and no real mandi price next to other figures. (Given both, it once called
    the real mandi price "demo data".) The app states that price itself, with its source and date; because it isn't
    in this data, the number check also stops the AI from mentioning it. The farmer's own highest bid is left out of
    price questions for a similar reason: the AI started advising them to accept it, which only analyse_bid may do."""
    return {k: v for k, v in public(facts).items() if k not in ("mandi", "my_highest_bid", "highest", "lowest")}   # explain the fair range, not one extreme sale


def allowed_numbers(*sources) -> set[float]:
    """Every number in the data, also rounded (so 1,916.93 may be said as 1,917)."""
    found: set[float] = set()
    for s in sources:
        found |= numbers(s if isinstance(s, str) else json.dumps(public(s), ensure_ascii=False, default=str))
    return found | {round(x) for x in found} | {round(x, 1) for x in found}


def number_problem(text: str, allowed: set[float]) -> str | None:
    text = re.sub(r"(?m)^\s*\d{1,2}[.)]\s+", "", text)                       # "1. ..." list markers
    extra = sorted(x for x in numbers(text) if not any(abs(x - a) < 0.005 for a in allowed))
    if extra:
        return "number not in the data: " + ", ".join(f"{x:g}" for x in extra)
    words = set(re.split(r"[\s,.;:!?।()/\-]+", _norm(text)))
    if words & {_norm(w) for w in NUMBER_WORDS}:
        return "number written in words: use digits only"
    return None


def script_problem(text: str, lang: str) -> str | None:
    letters = [ch for ch in text if ch.isalpha()]
    want = SCRIPTS.get(lang)
    own = latin = 0
    for ch in letters:
        name = unicodedata.name(ch, "")
        if want and name.startswith(want):
            own += 1
        elif name.startswith("LATIN"):
            latin += 1
        else:
            return "wrong letters: use only the reply language's own script"
    if want and own < latin:
        return "wrong language: write in the reply language's own script"
    return None


def meaning_problem(text: str, facts: dict) -> str | None:
    t = _norm(text)

    def has(words: list[str]) -> bool:
        return any(re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", t) if w.isascii() else w in t for w in map(_norm, words))

    if facts.get("type") == "bid" and has(["your bid", "your offer", "आपकी बोली", "आपने बोली", "ನಿಮ್ಮ ಬಿಡ್"]):
        return "wrong person: the bid is the BUYER's, so say 'this bid'"
    if facts.get("type") in ("price", "trend", "find") and has(DECIDING):
        return "bid advice without a decision: do not mention accepting or rejecting bids"
    verdict, trend = facts.get("verdict"), facts.get("trend")
    if verdict == "yes" and has(NEGATIVE):
        return "contradicts the verdict: the verdict is YES"
    if verdict == "no" and has(POSITIVE):
        return "contradicts the verdict: the verdict is NO"
    if (trend != "rising" and has(UP)) or (trend != "falling" and has(DOWN)):
        return f"contradicts the trend: the trend is {trend}"
    return None


def reply_language(message: str, chosen: str) -> str:
    """Answer in the language the user actually used; the app's language decides when that isn't clear."""
    count: dict[str, int] = {}
    for ch in message:
        if ch.isalpha():
            script = next((s for s in ("DEVANAGARI", "KANNADA", "LATIN") if unicodedata.name(ch, "").startswith(s)), None)
            if script:
                count[script] = count.get(script, 0) + 1
    main = max(count, key=count.get) if count else None
    if main == "KANNADA":
        return "kn"
    if main == "DEVANAGARI":
        return chosen if SCRIPTS.get(chosen) == "DEVANAGARI" else "hi"
    if main == "LATIN" and len(ENGLISH_WORDS & set(re.findall(r"[a-z']+", message.lower()))) >= 2:
        return "en"                       # real English, not Hindi or Kannada typed in English letters
    return chosen


def redact(text: str) -> str:
    """Phone, Aadhaar, card and account numbers never leave the app, even if the user types them."""
    text = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "[email removed]", text.translate(DIGITS))
    return re.sub(r"(?<!\d)\+?\d(?:[\s-]?\d){8,}(?!\d)", "[number removed]", text)
