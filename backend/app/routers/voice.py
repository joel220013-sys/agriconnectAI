"""Module 5 — speech-to-text, text-to-speech and translation for the 22 scheduled
Indian languages + English.

Engines, best first:
* Bhashini (Govt. of India, ULCA/Dhruva pipeline API) — ASR, TTS and translation
  for Indian languages; needs BHASHINI_USER_ID + BHASHINI_API_KEY.
* Claude — translation only (used when Bhashini has no model for a pair).
* The browser's Web Speech API — the frontend's fallback for speech in and out.

/voice/languages reports, per language, which of these are available so the app
can show farmers what works in their language instead of failing silently.
"""
import base64
import json
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .. import config
from ..auth import User, current_user

router = APIRouter(prefix="/voice", tags=["voice"])
CONFIG_URL = "https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline"

# The app's 23 languages (22 of the Eighth Schedule + English); codes are what Bhashini expects.
LANGUAGES = ["en", "hi", "kn", "ta", "te", "ml", "mr", "gu", "pa", "bn", "or", "as", "ur", "ks", "sd",
             "ne", "gom", "mai", "doi", "brx", "sat", "mni", "sa"]
LANG_NAMES = {"en": "English", "hi": "Hindi", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam",
              "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi", "bn": "Bengali", "or": "Odia", "as": "Assamese",
              "ur": "Urdu", "ks": "Kashmiri", "sd": "Sindhi", "ne": "Nepali", "gom": "Konkani", "mai": "Maithili",
              "doi": "Dogri", "brx": "Bodo", "sat": "Santali", "mni": "Manipuri (Meitei)", "sa": "Sanskrit"}

_CACHE: dict[tuple, tuple[float, object]] = {}
_TTL_OK, _TTL_MISSING = 6 * 3600, 3600


def _enabled() -> bool:
    return bool(config.BHASHINI_USER_ID and config.BHASHINI_API_KEY)


def _cached(key: tuple):
    hit = _CACHE.get(key)
    return hit[1] if hit and hit[0] > time.time() else ...


def _pipeline(task: str, lang_cfg: dict) -> tuple[str, dict, str] | None:
    """Ask Bhashini which service handles this task/language (cached). Returns (url, auth header, serviceId) or None."""
    key = (task, json.dumps(lang_cfg, sort_keys=True))
    hit = _cached(key)
    if hit is not ...:
        return hit
    r = httpx.post(CONFIG_URL, timeout=30,
                   headers={"userID": config.BHASHINI_USER_ID, "ulcaApiKey": config.BHASHINI_API_KEY},
                   json={"pipelineTasks": [{"taskType": task, "config": {"language": lang_cfg}}],
                         "pipelineRequestConfig": {"pipelineId": config.BHASHINI_PIPELINE_ID}})
    if r.status_code >= 500:
        raise HTTPException(502, f"Bhashini config error: {r.text[:200]}")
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


def _compute(url: str, headers: dict, payload: dict) -> dict:
    r = httpx.post(url, headers=headers, json=payload, timeout=60)
    if r.status_code >= 300:
        raise HTTPException(502, f"Bhashini error: {r.text[:200]}")
    return r.json()


def _probe(lang: str) -> dict:
    """Which Bhashini tasks exist for one language."""
    try:
        asr = _pipeline("asr", {"sourceLanguage": lang}) is not None
        tts = _pipeline("tts", {"sourceLanguage": lang}) is not None
        mt = lang == "en" or _pipeline("translation", {"sourceLanguage": "en", "targetLanguage": lang}) is not None
        return {"asr": asr, "tts": tts, "translation": mt}
    except Exception:  # network trouble: report unknown as unavailable, retry on next call
        return {"asr": False, "tts": False, "translation": lang == "en"}


@router.get("/status")
def status():
    return {"bhashini": _enabled(), "claude_translation": bool(config.ANTHROPIC_API_KEY),
            "fallback": "browser Web Speech API" if not _enabled() else None}


@router.get("/languages")
def languages():
    """Per-language server-side voice support. The frontend adds what the device itself can do."""
    hit = _cached(("languages",))
    if hit is not ...:
        return hit
    if _enabled():
        with ThreadPoolExecutor(max_workers=8) as pool:
            probes = dict(zip(LANGUAGES, pool.map(_probe, LANGUAGES)))
    else:
        probes = {lang: {"asr": False, "tts": False, "translation": lang == "en"} for lang in LANGUAGES}
    if config.ANTHROPIC_API_KEY:
        for p in probes.values():
            p["translation"] = True
    out = {"engine": "bhashini" if _enabled() else None,
           "languages": {lang: {"name": LANG_NAMES[lang], **probes[lang]} for lang in LANGUAGES}}
    _CACHE[("languages",)] = (time.time() + (_TTL_OK if _enabled() else 300), out)
    return out


@router.post("/asr")
async def speech_to_text(language: str = Form(...), audio: UploadFile = File(...), _: User = Depends(current_user)):
    """Audio (16 kHz mono WAV) -> text in the same language."""
    if not _enabled():
        raise HTTPException(503, "Bhashini not configured; use browser speech recognition")
    raw = await audio.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Audio too long")
    pipe = _pipeline("asr", {"sourceLanguage": language})
    if not pipe:
        raise HTTPException(422, f"No speech recognition model for {LANG_NAMES.get(language, language)} yet")
    url, hdr, sid = pipe
    out = _compute(url, hdr, {
        "pipelineTasks": [{"taskType": "asr", "config": {"language": {"sourceLanguage": language}, "serviceId": sid,
                                                          "audioFormat": "wav", "samplingRate": 16000}}],
        "inputData": {"audio": [{"audioContent": base64.b64encode(raw).decode()}]}})
    return {"text": out["pipelineResponse"][0]["output"][0]["source"], "language": language}


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    language: str
    gender: str = "female"


@router.post("/tts")
def text_to_speech(body: TTSIn, _: User = Depends(current_user)):
    """Text -> base64 WAV audio."""
    if not _enabled():
        raise HTTPException(503, "Bhashini not configured; use browser speech synthesis")
    pipe = _pipeline("tts", {"sourceLanguage": body.language})
    if not pipe:
        raise HTTPException(422, f"No voice model for {LANG_NAMES.get(body.language, body.language)} yet")
    url, hdr, sid = pipe
    out = _compute(url, hdr, {
        "pipelineTasks": [{"taskType": "tts", "config": {"language": {"sourceLanguage": body.language},
                                                          "serviceId": sid, "gender": body.gender}}],
        "inputData": {"input": [{"source": body.text[:1500]}]}})
    return {"audio_base64": out["pipelineResponse"][0]["audio"][0]["audioContent"], "format": "wav"}


def translate_text(text: str, source: str, target: str) -> str | None:
    """Translate with Bhashini, else Claude. Returns None when no engine can do it."""
    if not text.strip() or source == target:
        return text
    if _enabled():
        try:
            lang = {"sourceLanguage": source, "targetLanguage": target}
            pipe = _pipeline("translation", lang)
            if pipe:
                url, hdr, sid = pipe
                out = _compute(url, hdr, {
                    "pipelineTasks": [{"taskType": "translation", "config": {"language": lang, "serviceId": sid}}],
                    "inputData": {"input": [{"source": text}]}})
                return out["pipelineResponse"][0]["output"][0]["target"]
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
    out = translate_text(body.text, body.source, body.target)
    if out is None:
        raise HTTPException(503, "No translation engine configured (add Bhashini or Anthropic keys)")
    return {"text": out}
