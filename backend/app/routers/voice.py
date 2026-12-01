"""Module 5 — speech-to-text, text-to-speech and translation for the 22 scheduled
Indian languages + English.

Engines, best first (each is optional; set its key to enable it):
* NVIDIA (English and Hindi, for the logins in NVIDIA_ALLOWED_PHONES) — NVIDIA_API_KEY; if a call
  fails, the next engine is tried, and finally the phone's own speech
* Bhashini (Govt. of India, ULCA/Dhruva) — BHASHINI_USER_ID + BHASHINI_API_KEY
* Sarvam AI — SARVAM_API_KEY: speech-to-text and translation for all 22 languages,
  native voices for 11; Devanagari-script languages are read with the Hindi voice and
  Assamese with the Bengali voice (reported as `tts_voice` so the app can say so)
* Claude — translation only (ANTHROPIC_API_KEY)
* The browser's Web Speech API — the frontend's own fallback

/voice/languages reports, per language, what works, so the app never fails silently.
"""
import base64
import json
import re
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .. import config
from ..auth import User, current_user, optional_user_id
from ..services import nvidia_ai

router = APIRouter(prefix="/voice", tags=["voice"])

# The app's 23 languages (22 of the Eighth Schedule + English)
LANGUAGES = ["en", "hi", "kn", "ta", "te", "ml", "mr", "gu", "pa", "bn", "or", "as", "ur", "ks", "sd",
             "ne", "gom", "mai", "doi", "brx", "sat", "mni", "sa"]
LANG_NAMES = {"en": "English", "hi": "Hindi", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam",
              "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi", "bn": "Bengali", "or": "Odia", "as": "Assamese",
              "ur": "Urdu", "ks": "Kashmiri", "sd": "Sindhi", "ne": "Nepali", "gom": "Konkani", "mai": "Maithili",
              "doi": "Dogri", "brx": "Bodo", "sat": "Santali", "mni": "Manipuri (Meitei)", "sa": "Sanskrit"}

# ---------------------------------------------------------------- small caches
_CACHE: dict[tuple, tuple[float, object]] = {}
_TTL_OK, _TTL_MISSING = 6 * 3600, 3600


def _cached(key: tuple):
    hit = _CACHE.get(key)
    return hit[1] if hit and hit[0] > time.time() else ...


class _LRU(OrderedDict):
    """Remembers recent TTS audio and translations: replaying a phrase costs no credits."""
    def __init__(self, size: int):
        super().__init__(); self.size = size

    def get_or(self, key, make):
        if key in self:
            self.move_to_end(key); return self[key]
        val = make()
        self[key] = val
        if len(self) > self.size:
            self.popitem(last=False)
        return val


_tts_memo, _mt_memo = _LRU(300), _LRU(500)

# ---------------------------------------------------------------- Bhashini
BHASHINI_CONFIG_URL = "https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline"


def _bhashini_on() -> bool:
    return bool(config.BHASHINI_USER_ID and config.BHASHINI_API_KEY)


def _pipeline(task: str, lang_cfg: dict) -> tuple[str, dict, str] | None:
    """Ask Bhashini which service handles this task/language (cached). Returns (url, auth header, serviceId) or None."""
    if not _bhashini_on():
        return None
    key = (task, json.dumps(lang_cfg, sort_keys=True))
    hit = _cached(key)
    if hit is not ...:
        return hit
    try:
        r = httpx.post(BHASHINI_CONFIG_URL, timeout=30,
                       headers={"userID": config.BHASHINI_USER_ID, "ulcaApiKey": config.BHASHINI_API_KEY},
                       json={"pipelineTasks": [{"taskType": task, "config": {"language": lang_cfg}}],
                             "pipelineRequestConfig": {"pipelineId": config.BHASHINI_PIPELINE_ID}})
    except httpx.HTTPError:
        return None
    result = None
    if r.status_code < 300:
        data = r.json()
        ep = data.get("pipelineInferenceAPIEndPoint") or {}
        services = (data.get("pipelineResponseConfig") or [{}])[0].get("config") or []
        if services and ep:
            result = (ep["callbackUrl"], {ep["inferenceApiKey"]["name"]: ep["inferenceApiKey"]["value"]},
                      services[0]["serviceId"])
    _CACHE[key] = (time.time() + (_TTL_OK if result else _TTL_MISSING), result)
    return result


def _bhashini_compute(url: str, headers: dict, payload: dict) -> dict:
    r = httpx.post(url, headers=headers, json=payload, timeout=60)
    if r.status_code >= 300:
        raise HTTPException(502, f"Bhashini error ({r.status_code})")
    return r.json()


def _bhashini_probe(lang: str) -> dict:
    return {"asr": _pipeline("asr", {"sourceLanguage": lang}) is not None,
            "tts": _pipeline("tts", {"sourceLanguage": lang}) is not None,
            "translation": lang == "en" or _pipeline("translation", {"sourceLanguage": "en", "targetLanguage": lang}) is not None}

# ---------------------------------------------------------------- Sarvam AI
SARVAM_URL = "https://api.sarvam.ai"
SARVAM_CODE = {lang: f"{lang}-IN" for lang in LANGUAGES} | {"or": "od-IN", "gom": "kok-IN"}
SARVAM_TTS = {"en", "hi", "bn", "ta", "te", "gu", "kn", "ml", "mr", "pa", "or"}       # native voices (bulbul:v3)
NEAREST_VOICE = {"ne": "hi", "gom": "hi", "mai": "hi", "doi": "hi", "brx": "hi", "sa": "hi",  # same script
                 "as": "bn"}
# No voice and a different script: translate to Hindi and read that (spoken Urdu ≈ Hindi; the app says so)
SPEAK_TRANSLATED = {"ur": "hi", "ks": "hi", "sd": "hi", "sat": "hi", "mni": "hi"}


_sarvam_down_until = 0.0     # set when Sarvam says the credits are used up


def _sarvam_on() -> bool:
    return bool(config.SARVAM_API_KEY) and time.time() >= _sarvam_down_until


def _sarvam(path: str, **kw) -> dict:
    global _sarvam_down_until
    r = httpx.post(SARVAM_URL + path, headers={"api-subscription-key": config.SARVAM_API_KEY}, timeout=60, **kw)
    if r.status_code == 402:
        # out of credits: stop offering Sarvam for an hour so the app falls back to the device's own voices
        _sarvam_down_until = time.time() + 3600
        _CACHE.pop(("languages",), None)
        raise HTTPException(402, "Voice credits are used up")
    if r.status_code == 429:
        raise HTTPException(429, "Voice service is busy, try again in a minute")
    if r.status_code >= 300:
        raise HTTPException(502, f"Sarvam error ({r.status_code})")
    return r.json()


def _sarvam_translate(text: str, source: str, target: str) -> str:
    """sarvam-translate:v1 covers all 22 scheduled languages; inputs are limited to 2,000 characters."""
    parts, cur = [], ""
    for s in re.findall(r"[^.!?।\n]+[.!?।\n]*", text) or [text]:
        if len(cur) + len(s) > 1800 and cur:
            parts.append(cur); cur = ""
        cur += s
    if cur:
        parts.append(cur)
    out = [_sarvam("/translate", json={"input": p, "source_language_code": SARVAM_CODE[source],
                                       "target_language_code": SARVAM_CODE[target],
                                       "model": "sarvam-translate:v1"})["translated_text"] for p in parts]
    return " ".join(out)

# ---------------------------------------------------------------- endpoints


def _voice_for(lang: str, bhashini: dict) -> str | None:
    """Language whose voice reads `lang` aloud: itself, a same-script neighbour, or None."""
    if bhashini.get("tts") or (_sarvam_on() and lang in SARVAM_TTS):
        return lang
    if _sarvam_on() and lang in NEAREST_VOICE:
        return NEAREST_VOICE[lang]
    if _sarvam_on() and lang in SPEAK_TRANSLATED:
        return SPEAK_TRANSLATED[lang]
    return None


@router.get("/status")
def status():
    return {"bhashini": _bhashini_on(), "sarvam": _sarvam_on(),
            "sarvam_out_of_credits": bool(config.SARVAM_API_KEY) and not _sarvam_on(),
            "claude_translation": bool(config.ANTHROPIC_API_KEY)}


@router.get("/languages")
def languages(user_id: str | None = Depends(optional_user_id)):
    """Per-language server-side voice support. The frontend adds what the device itself can do."""
    base = _shared_languages()
    if not nvidia_ai.enabled_for(user_id):
        return base
    langs = {code: {**v, **({"asr": True} if nvidia_ai.can_listen(code) else {}),
                    **({"tts": True, "tts_voice": code, "tts_translated": False} if nvidia_ai.can_speak(code) else {})}
             for code, v in base["languages"].items()}
    return {"engine": "nvidia", "engines": ["nvidia", *base["engines"]], "languages": langs}


def _shared_languages() -> dict:
    """What every user gets (cached)."""
    hit = _cached(("languages",))
    if hit is not ...:
        return hit
    if _sarvam_on():   # a 2-character request: answers 402 at once (free) when the credits are used up
        try:
            _sarvam("/translate", json={"input": "ok", "source_language_code": "en-IN", "target_language_code": "hi-IN",
                                        "model": "sarvam-translate:v1"})
        except HTTPException:
            pass
    if _bhashini_on():
        with ThreadPoolExecutor(max_workers=8) as pool:
            bh = dict(zip(LANGUAGES, pool.map(_bhashini_probe, LANGUAGES)))
    else:
        bh = {lang: {} for lang in LANGUAGES}
    langs = {}
    for lang in LANGUAGES:
        voice = _voice_for(lang, bh[lang])
        langs[lang] = {"name": LANG_NAMES[lang],
                       "asr": bool(bh[lang].get("asr") or _sarvam_on()),
                       "tts": voice is not None,
                       "tts_voice": voice,
                       "tts_translated": voice is not None and voice != lang and lang in SPEAK_TRANSLATED,
                       "translation": bool(lang == "en" or bh[lang].get("translation") or _sarvam_on()
                                           or config.ANTHROPIC_API_KEY)}
    engines = [name for name, on in (("bhashini", _bhashini_on()), ("sarvam", _sarvam_on())) if on]
    out = {"engine": engines[0] if engines else None, "engines": engines, "languages": langs}
    _CACHE[("languages",)] = (time.time() + (_TTL_OK if engines else 300), out)
    return out


@router.post("/asr")
def speech_to_text(language: str = Form(...), audio: UploadFile = File(...), user: User = Depends(current_user)):
    """Audio (16 kHz mono WAV, up to ~30 s) -> text in the same language."""
    if language not in LANGUAGES:
        raise HTTPException(422, "Unknown language")
    raw = audio.file.read(10 * 1024 * 1024 + 1)
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Audio too long")
    if nvidia_ai.can_listen(language) and nvidia_ai.enabled_for(user.id):
        try:
            return {"text": nvidia_ai.transcribe(raw, language), "language": language, "engine": "nvidia"}
        except nvidia_ai.AIUnavailable:
            pass      # try the next engine; the app then uses the phone's own speech recognition
    pipe = _pipeline("asr", {"sourceLanguage": language})
    if pipe:
        url, hdr, sid = pipe
        out = _bhashini_compute(url, hdr, {
            "pipelineTasks": [{"taskType": "asr", "config": {"language": {"sourceLanguage": language}, "serviceId": sid,
                                                              "audioFormat": "wav", "samplingRate": 16000}}],
            "inputData": {"audio": [{"audioContent": base64.b64encode(raw).decode()}]}})
        return {"text": out["pipelineResponse"][0]["output"][0]["source"], "language": language, "engine": "bhashini"}
    if _sarvam_on():
        out = _sarvam("/speech-to-text", files={"file": ("speech.wav", raw, "audio/wav")},
                      data={"model": "saaras:v4", "language_code": SARVAM_CODE[language]})
        return {"text": out.get("transcript", ""), "language": language, "engine": "sarvam"}
    raise HTTPException(503, "No speech recognition engine configured; use browser speech recognition")


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    language: str
    gender: str = "female"


@router.post("/tts")
def text_to_speech(body: TTSIn, user: User = Depends(current_user)):
    """Text -> base64 audio. `voice_language` says which language's voice was used."""
    if body.language not in LANGUAGES:
        raise HTTPException(422, "Unknown language")
    text = body.text.strip()[:1500]
    if nvidia_ai.can_speak(body.language) and nvidia_ai.enabled_for(user.id):
        try:
            audio = _tts_memo.get_or(("nvidia", body.language, text),
                                     lambda: base64.b64encode(nvidia_ai.synthesize(text, body.language)).decode())
            return {"audio_base64": audio, "format": "wav", "voice_language": body.language, "translated": False, "engine": "nvidia"}
        except nvidia_ai.AIUnavailable:
            pass      # try the next engine; the app then uses the phone's own voice
    pipe = _pipeline("tts", {"sourceLanguage": body.language})
    if pipe:
        url, hdr, sid = pipe
        out = _bhashini_compute(url, hdr, {
            "pipelineTasks": [{"taskType": "tts", "config": {"language": {"sourceLanguage": body.language},
                                                              "serviceId": sid, "gender": body.gender}}],
            "inputData": {"input": [{"source": text}]}})
        return {"audio_base64": out["pipelineResponse"][0]["audio"][0]["audioContent"], "format": "wav",
                "voice_language": body.language, "engine": "bhashini"}
    voice = _voice_for(body.language, {})
    if not voice:
        raise HTTPException(422, f"No voice for {LANG_NAMES[body.language]} yet")
    translated = body.language in SPEAK_TRANSLATED and voice != body.language
    if translated:   # different script: put the words into the voice's language first
        text = _mt_memo.get_or((body.language, voice, text), lambda: _sarvam_translate(text, body.language, voice))
    audio = _tts_memo.get_or((voice, text), lambda: _sarvam("/text-to-speech", json={
        "text": text, "language_code": SARVAM_CODE[voice], "model": "bulbul:v3",
        "output_audio_codec": "mp3", "pace": 0.95})["audios"][0])
    return {"audio_base64": audio, "format": "mp3", "voice_language": voice, "translated": translated, "engine": "sarvam"}


def translate_text(text: str, source: str, target: str) -> str | None:
    """Translate with Bhashini, else Sarvam, else Claude. Returns None when no engine can do it."""
    if not text.strip() or source == target:
        return text
    pipe = _pipeline("translation", {"sourceLanguage": source, "targetLanguage": target})
    if pipe:
        try:
            url, hdr, sid = pipe
            lang = {"sourceLanguage": source, "targetLanguage": target}
            out = _bhashini_compute(url, hdr, {
                "pipelineTasks": [{"taskType": "translation", "config": {"language": lang, "serviceId": sid}}],
                "inputData": {"input": [{"source": text}]}})
            return out["pipelineResponse"][0]["output"][0]["target"]
        except HTTPException:
            pass
    if _sarvam_on() and source in SARVAM_CODE and target in SARVAM_CODE:
        try:
            return _mt_memo.get_or((source, target, text), lambda: _sarvam_translate(text, source, target))
        except HTTPException:
            pass
    if config.ANTHROPIC_API_KEY:
        from ..agent.graph import client
        msg = client().messages.create(
            model=config.LLM_MODEL, max_tokens=2000,
            system=("You translate short app texts for Indian farmers. Reply with the translation only, in the "
                    "target language's native script, using simple everyday words. Keep numbers, Rs amounts, "
                    "units, crop and place names recognisable."),
            messages=[{"role": "user", "content": f"Translate from {LANG_NAMES.get(source, source)} to "
                                                  f"{LANG_NAMES.get(target, target)}:\n\n{text}"}])
        return "".join(b.text for b in msg.content if b.type == "text").strip() or None
    return None


class TranslateIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    source: str = "en"
    target: str


@router.post("/translate")
def translate(body: TranslateIn, _: User = Depends(current_user)):
    if body.source not in LANGUAGES or body.target not in LANGUAGES:
        raise HTTPException(422, "Unknown language")
    out = translate_text(body.text, body.source, body.target)
    if out is None:
        raise HTTPException(503, "No translation engine configured")
    return {"text": out}
