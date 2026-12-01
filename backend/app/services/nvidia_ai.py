"""The one place that talks to NVIDIA: text, vision, speech-to-text and text-to-speech.

* every call: 15 s timeout, one retry, and an overall time budget shared by all calls for a reply
* JSON answers are validated in code and asked for once more when invalid
* logs hold the task, model, time and error type only: never prompts, answers, audio, photos or the key
"""
from __future__ import annotations

import base64
import concurrent.futures
import io
import json
import logging
import re
import sys
import time
import wave
from typing import Callable

from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAI
from pydantic import BaseModel, ValidationError

from .. import ai_models as m
from .. import config
from ..db import service_tx

log = logging.getLogger("agri.ai")
if not log.handlers:                       # uvicorn does not configure app loggers: print to the console ourselves
    _h = logging.StreamHandler(sys.stdout)
    _h.setFormatter(logging.Formatter("%(asctime)s [AI] %(message)s", "%H:%M:%S"))
    log.addHandler(_h)
    log.setLevel(logging.INFO)
    log.propagate = False


class AIUnavailable(Exception):
    """NVIDIA could not answer (no key, not allowed, timeout, error or invalid output). Callers fall back."""


class Budget:
    """Time left for one whole reply, shared by every AI call it needs."""

    def __init__(self, seconds: float = m.TOTAL_BUDGET_S):
        self._end = time.monotonic() + seconds

    def left(self) -> float:
        return self._end - time.monotonic()


# ---------------------------------------------------------------- access
_access: dict[str, tuple[float, bool]] = {}


def configured() -> bool:
    return bool(config.NVIDIA_API_KEY)


def enabled_for(user_id: str | None) -> bool:
    """NVIDIA is a trial service: only the logins listed in NVIDIA_ALLOWED_PHONES use it ("*" = everyone)."""
    if not configured() or not user_id:
        return False
    if "*" in m.ALLOWED_PHONES:
        return True
    hit = _access.get(user_id)
    if hit and hit[0] > time.time():
        return hit[1]
    with service_tx() as cur:
        cur.execute("select phone from auth.users where id = %s", (user_id,))
        row = cur.fetchone()
    ok = bool(row and (row["phone"] or "").lstrip("+") in m.ALLOWED_PHONES)
    if len(_access) > 5000:
        _access.clear()
    _access[user_id] = (time.time() + 600, ok)
    return ok


# ---------------------------------------------------------------- calling with timeout, retry and logging
_client: OpenAI | None = None


def client() -> OpenAI:
    global _client
    if _client is None:
        _client = OpenAI(base_url=m.BASE_URL, api_key=config.NVIDIA_API_KEY, max_retries=0)   # we retry ourselves
    return _client


def _describe(exc: Exception) -> tuple[str, bool]:
    """(short error name safe to log, worth retrying?)"""
    if isinstance(exc, APIStatusError):
        return f"HTTP {exc.status_code}", exc.status_code in (408, 409, 429) or exc.status_code >= 500
    if isinstance(exc, (APITimeoutError, concurrent.futures.TimeoutError, TimeoutError)):
        return "timeout", True
    if isinstance(exc, APIConnectionError):
        return "connection error", True
    code = getattr(exc, "code", None)      # gRPC errors (speech)
    if callable(code):
        name = getattr(code(), "name", str(code()))
        return f"gRPC {name}", name in ("UNAVAILABLE", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED", "INTERNAL")
    return type(exc).__name__, False


def _call(task: str, model: str, fn: Callable[[float], object], budget: Budget):
    if not configured():
        raise AIUnavailable("NVIDIA_API_KEY is not set")
    for attempt in (1, 2):
        timeout = min(m.CALL_TIMEOUT_S, budget.left())
        if timeout < 1:
            log.warning("%s model=%s skipped: no time left for this reply", task, model)
            raise AIUnavailable("time budget used up")
        start = time.monotonic()
        try:
            out = fn(timeout)
        except Exception as exc:  # noqa: BLE001 - every failure becomes a logged fallback
            name, retry = _describe(exc)
            log.warning("%s model=%s attempt=%d time=%.1fs error=%s", task, model, attempt, time.monotonic() - start, name)
            if not retry or attempt == 2:
                raise AIUnavailable(name) from None
            time.sleep(min(0.8, max(0.0, budget.left())))
        else:
            log.info("%s model=%s attempt=%d time=%.1fs ok", task, model, attempt, time.monotonic() - start)
            return out
    raise AIUnavailable("no answer")


# ---------------------------------------------------------------- text and vision
def _complete(task: str, model: str, messages: list[dict], temperature: float, max_tokens: int, budget: Budget) -> str:
    def run(timeout: float) -> str:
        r = client().chat.completions.create(model=model, messages=messages, temperature=temperature,
                                             max_tokens=max_tokens, extra_body=m.EXTRA_BODY, timeout=timeout)
        return (r.choices[0].message.content or "") if r.choices else ""

    text = re.sub(r"<think>.*?</think>", "", str(_call(task, model, run, budget)), flags=re.S).strip()
    if not text:
        log.warning("%s model=%s error=empty answer", task, model)
        raise AIUnavailable("empty answer")
    return text


def chat_text(messages: list[dict], budget: Budget, *, temperature: float = m.TEMPERATURE_CHAT, max_tokens: int = 500) -> str:
    return _complete("chat", m.TEXT_MODEL, messages, temperature, max_tokens, budget)


def parse_json(text: str, schema: type[BaseModel]) -> BaseModel:
    """The first JSON object in `text`, checked against `schema`. Raises ValueError when there isn't a valid one."""
    start = text.find("{")
    if start < 0:
        raise ValueError("no JSON object")
    data, _ = json.JSONDecoder().raw_decode(text[start:])
    try:
        return schema.model_validate(data)
    except ValidationError as exc:
        raise ValueError("wrong fields: " + ", ".join(str(e["loc"][0]) if e["loc"] else "?" for e in exc.errors())) from None


def _json(task: str, model: str, messages: list[dict], schema: type[BaseModel], budget: Budget, max_tokens: int,
          check: Callable[[BaseModel], str | None] | None) -> BaseModel:
    """Ask for JSON; validate shape and meaning; on failure tell the model what was wrong and retry once."""
    convo = list(messages)
    for attempt in (1, 2):
        text = _complete(task, model, convo, m.TEMPERATURE_ANALYSIS, max_tokens, budget)
        try:
            out = parse_json(text, schema)
            problem = check(out) if check else None
        except ValueError as exc:
            out, problem = None, f"invalid JSON ({exc})"
        if out is not None and not problem:
            return out
        log.warning("%s model=%s attempt=%d rejected=%s", task, model, attempt, (problem or "").split(":")[0])
        convo = list(messages) + [{"role": "assistant", "content": text},
                                  {"role": "user", "content": f"That answer was rejected: {problem}. Send only the corrected JSON object."}]
    raise AIUnavailable("invalid answer")


def chat_json(messages: list[dict], schema: type[BaseModel], budget: Budget, *, task: str = "analysis",
              max_tokens: int = 500, check: Callable[[BaseModel], str | None] | None = None) -> BaseModel:
    return _json(task, m.TEXT_MODEL, messages, schema, budget, max_tokens, check)


def vision_json(prompt: str, jpeg: bytes, schema: type[BaseModel], budget: Budget) -> BaseModel:
    """`jpeg` must already be re-encoded by us, so it carries no location or other camera data."""
    url = "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()
    return _json("vision", m.VISION_MODEL,
                 [{"role": "user", "content": [{"type": "text", "text": prompt}, {"type": "image_url", "image_url": {"url": url}}]}],
                 schema, budget, 600, None)


# ---------------------------------------------------------------- speech
_speech: dict[str, object] = {}


def _speech_service(kind: str):
    """Reused gRPC connections. Imported on first use, so the app still starts without the speech package."""
    if kind not in _speech:
        try:
            import riva.client
        except ImportError:
            raise AIUnavailable("speech package not installed") from None
        fid = m.ASR_FUNCTION_ID if kind == "asr" else m.TTS_FUNCTION_ID
        auth = riva.client.Auth(None, True, m.SPEECH_SERVER,
                                [["function-id", fid], ["authorization", f"Bearer {config.NVIDIA_API_KEY}"]])
        _speech[kind] = riva.client.ASRService(auth) if kind == "asr" else riva.client.SpeechSynthesisService(auth)
    return _speech[kind]


def can_listen(lang: str) -> bool:
    return configured() and lang in m.ASR_LANGUAGES


def can_speak(lang: str) -> bool:
    return configured() and lang in m.TTS_VOICES


def transcribe(wav: bytes, lang: str, budget: Budget | None = None) -> str:
    """16-bit mono WAV -> text."""
    if not can_listen(lang):
        raise AIUnavailable("language not supported")
    try:
        with wave.open(io.BytesIO(wav)) as w:
            rate, channels = w.getframerate(), w.getnchannels()
    except (wave.Error, EOFError):
        raise AIUnavailable("not a WAV file") from None
    svc = _speech_service("asr")
    import riva.client
    cfg = riva.client.RecognitionConfig(
        encoding=riva.client.AudioEncoding.LINEAR_PCM, sample_rate_hertz=rate, language_code=m.ASR_LANGUAGES[lang],
        max_alternatives=1, audio_channel_count=channels, enable_automatic_punctuation=True)
    res = _call("speech-to-text", m.ASR_MODEL,
                lambda timeout: svc.offline_recognize(wav, cfg, future=True).result(timeout=timeout), budget or Budget())
    return " ".join(r.alternatives[0].transcript.strip() for r in res.results if r.alternatives).strip()


_RUPEES = {"en": "rupees", "hi": "रुपये"}


def speakable(text: str, lang: str) -> str:
    """'₹2,100' -> '2100 rupees': the voice reads digits and words, not currency symbols."""
    text = re.sub(r"(?<=\d),(?=\d)", "", text)
    text = re.sub(r"(?:₹|\bRs\.?)\s*(\d+(?:\.\d+)?)", rf"\1 {_RUPEES[lang]}", text)
    return re.sub(r"[*_#`>|•]", " ", text).strip()


def _pieces(text: str, limit: int = 180) -> list[str]:
    out, cur = [], ""
    for s in re.findall(r"(?:[^.!?।\n]|\.(?=\d))+[.!?।\n]*", text) or [text]:
        while len(s) > limit:                                   # one very long sentence: cut at a space
            cut = s.rfind(" ", 0, limit)
            cut = cut if cut > 0 else limit
            if cur.strip():
                out.append(cur.strip()); cur = ""
            out.append(s[:cut].strip()); s = s[cut:]
        if len(cur) + len(s) > limit and cur:
            out.append(cur.strip()); cur = ""
        cur += s
    return [p for p in [*out, cur.strip()] if p]


def synthesize(text: str, lang: str, budget: Budget | None = None) -> bytes:
    """Text -> WAV. Long answers are spoken in short pieces (the model handles about 30 s at a time) and joined."""
    if not can_speak(lang):
        raise AIUnavailable("language not supported")
    code, voice = m.TTS_VOICES[lang]
    budget = budget or Budget()
    svc = _speech_service("tts")
    import riva.client

    def one(piece: str) -> bytes:
        return _call("text-to-speech", m.TTS_MODEL, lambda timeout: svc.synthesize(
            piece, voice_name=voice, language_code=code, sample_rate_hz=m.TTS_SAMPLE_RATE,
            encoding=riva.client.AudioEncoding.LINEAR_PCM, future=True).result(timeout=timeout), budget).audio

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        pcm = b"".join(pool.map(one, _pieces(speakable(text, lang))))
    if not pcm:
        raise AIUnavailable("no audio")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(m.TTS_SAMPLE_RATE); w.writeframes(pcm)
    return buf.getvalue()
