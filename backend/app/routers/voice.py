"""Module 5 — speech-to-text, text-to-speech and translation for Indian
languages via Bhashini (Govt. of India, ULCA pipeline API).

If Bhashini keys are not configured, /voice/status reports it and the
frontend falls back to the browser's built-in Web Speech API.
"""
import base64

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from .. import config
from ..auth import User, current_user

router = APIRouter(prefix="/voice", tags=["voice"])
CONFIG_URL = "https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline"


def _enabled() -> bool:
    return bool(config.BHASHINI_USER_ID and config.BHASHINI_API_KEY)


def _pipeline(task: str, lang_cfg: dict) -> tuple[str, dict, str]:
    """Ask Bhashini which service handles this task/language. Returns (url, auth header, serviceId)."""
    r = httpx.post(CONFIG_URL, timeout=30,
                   headers={"userID": config.BHASHINI_USER_ID, "ulcaApiKey": config.BHASHINI_API_KEY},
                   json={"pipelineTasks": [{"taskType": task, "config": {"language": lang_cfg}}],
                         "pipelineRequestConfig": {"pipelineId": config.BHASHINI_PIPELINE_ID}})
    if r.status_code >= 300:
        raise HTTPException(502, f"Bhashini config error: {r.text[:200]}")
    data = r.json()
    ep = data["pipelineInferenceAPIEndPoint"]
    services = data["pipelineResponseConfig"][0]["config"]
    if not services:
        raise HTTPException(422, f"Bhashini has no {task} model for {lang_cfg}")
    return ep["callbackUrl"], {ep["inferenceApiKey"]["name"]: ep["inferenceApiKey"]["value"]}, services[0]["serviceId"]


def _compute(url: str, headers: dict, payload: dict) -> dict:
    r = httpx.post(url, headers=headers, json=payload, timeout=60)
    if r.status_code >= 300:
        raise HTTPException(502, f"Bhashini error: {r.text[:200]}")
    return r.json()


@router.get("/status")
def status():
    return {"bhashini": _enabled(),
            "fallback": "browser Web Speech API" if not _enabled() else None}


@router.post("/asr")
async def speech_to_text(language: str = Form(...), audio: UploadFile = File(...), _: User = Depends(current_user)):
    """Audio (16 kHz mono WAV recommended) -> text in the same language."""
    if not _enabled():
        raise HTTPException(503, "Bhashini not configured; use browser speech recognition")
    raw = await audio.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Audio too long")
    url, hdr, sid = _pipeline("asr", {"sourceLanguage": language})
    out = _compute(url, hdr, {
        "pipelineTasks": [{"taskType": "asr", "config": {"language": {"sourceLanguage": language}, "serviceId": sid,
                                                          "audioFormat": "wav", "samplingRate": 16000}}],
        "inputData": {"audio": [{"audioContent": base64.b64encode(raw).decode()}]}})
    return {"text": out["pipelineResponse"][0]["output"][0]["source"], "language": language}


class TTSIn(BaseModel):
    text: str
    language: str
    gender: str = "female"


@router.post("/tts")
def text_to_speech(body: TTSIn, _: User = Depends(current_user)):
    """Text -> base64 WAV audio."""
    if not _enabled():
        raise HTTPException(503, "Bhashini not configured; use browser speech synthesis")
    url, hdr, sid = _pipeline("tts", {"sourceLanguage": body.language})
    out = _compute(url, hdr, {
        "pipelineTasks": [{"taskType": "tts", "config": {"language": {"sourceLanguage": body.language},
                                                          "serviceId": sid, "gender": body.gender}}],
        "inputData": {"input": [{"source": body.text[:1500]}]}})
    return {"audio_base64": out["pipelineResponse"][0]["audio"][0]["audioContent"], "format": "wav"}


class TranslateIn(BaseModel):
    text: str
    source: str
    target: str


@router.post("/translate")
def translate(body: TranslateIn, _: User = Depends(current_user)):
    if not _enabled():
        raise HTTPException(503, "Bhashini not configured")
    lang = {"sourceLanguage": body.source, "targetLanguage": body.target}
    url, hdr, sid = _pipeline("translation", lang)
    out = _compute(url, hdr, {
        "pipelineTasks": [{"taskType": "translation", "config": {"language": lang, "serviceId": sid}}],
        "inputData": {"input": [{"source": body.text}]}})
    return {"text": out["pipelineResponse"][0]["output"][0]["target"]}
