"""Module 4 — AI agricultural agent.

POST /agent/chat : text (typed, or already transcribed by the app)
POST /agent/ask  : text, voice recording or photo; the router picks the model for it
"""
import base64
import datetime as dt
import json

import anthropic
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .. import config
from ..agent import smart
from ..agent.offline import offline_reply
from ..auth import User, current_user
from ..db import service_tx, user_tx
from ..services import nvidia_ai

router = APIRouter(prefix="/agent", tags=["agent"])
MAX_PHOTO, MAX_AUDIO = 8 * 1024 * 1024, 10 * 1024 * 1024


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = None
    language: str | None = None      # overrides profile language
    voice: bool = False              # reply will be spoken -> plain short text


def _start(user: User, conv: str | None, message: str, language: str, meta: dict) -> tuple[str, list[dict]]:
    """Open (or continue) the conversation, return its recent messages, and save the new one."""
    with user_tx(user.id) as cur:
        if conv:
            cur.execute("select id from conversations where id = %s", (conv,))
            if not cur.fetchone():
                raise HTTPException(404, "Conversation not found")
        else:
            cur.execute("insert into conversations (user_id, title, language) values (%s, %s, %s) returning id",
                        (user.id, message[:60], language))
            conv = str(cur.fetchone()["id"])
        cur.execute("""select role, content, metadata from chat_messages where conversation_id = %s and role in ('user','assistant')
                       order by created_at desc limit 12""", (conv,))
        history = list(reversed(cur.fetchall()))
        cur.execute("""insert into chat_messages (conversation_id, user_id, role, content, language, metadata)
                       values (%s, %s, 'user', %s, %s, %s::jsonb)""",
                    (conv, user.id, message, language, json.dumps(meta)))
    return conv, history


def _finish(user: User, conv: str, language: str, result: dict) -> dict:
    """Translate if needed, save the answer, and return it."""
    shareable = bool(result.pop("shareable", False))
    if result["reply_language"] == "en" != language and result.pop("translate", True):
        # answered in English: put it into the farmer's language so it can be read and spoken
        from .voice import translate_text
        try:
            translated = translate_text(result["reply"], "en", language)
        except Exception:
            translated = None
        if translated:
            result["reply"], result["reply_language"] = translated, language
    result.pop("translate", None)

    with service_tx() as cur:
        cur.execute("""insert into chat_messages (conversation_id, user_id, role, content, language, metadata)
                       values (%s, %s, 'assistant', %s, %s, %s::jsonb)""",
                    (conv, user.id, result["reply"], result["reply_language"],
                     json.dumps({"tools": result["tools_used"], "actions": result["actions"], "shareable": shareable})))
        cur.execute("update conversations set updated_at = now() where id = %s", (conv,))
        if user.role == "farmer":
            cur.execute("select private.award_points(%s, 'assistant_used', null, 'Used the AI assistant')", (user.id,))
    return {"conversation_id": conv, "language": language, **result}


def _answer(user: User, message: str, rows: list[dict], language: str, voice: bool, budget: nvidia_ai.Budget) -> dict:
    """Analysis and NVIDIA first; then Claude (when its key is set); then the basic assistant."""
    # Only the user's own words and answers marked shareable (no account data or buyer names) may go to NVIDIA.
    safe_history = [{"role": r["role"], "content": r["content"]} for r in rows
                    if r["role"] == "user" or (r["metadata"] or {}).get("shareable")]
    result = smart.reply(message, safe_history, user_id=user.id, role=user.role, language=language, voice=voice, budget=budget)
    if result:
        # English on purpose (the user wrote English): leave it. Otherwise it is a fallback that should be translated.
        result["translate"] = smart.checks.reply_language(message, language) != "en"
        return result

    result = None
    if config.ANTHROPIC_API_KEY:
        from ..agent.graph import run_agent   # imported lazily so the app starts without the SDK configured
        history = [{"role": r["role"], "content": r["content"]} for r in rows]
        try:
            result = run_agent(history, message, user_id=user.id, role=user.role, name=user.full_name,
                               language=language, voice=voice, today=dt.date.today().isoformat())
        except anthropic.RateLimitError:
            raise HTTPException(429, "AI assistant is busy, please try again in a minute")
        except anthropic.APIStatusError as e:
            raise HTTPException(502, f"AI service error ({e.status_code})")
        except anthropic.APIConnectionError:
            result = None
    if result is None:
        result = offline_reply(message, user.id, user.role)
    # The offline fallback answers in English; _finish translates it.
    result["reply_language"] = language if result.get("stop_reason") != "offline" else "en"
    return {**result, "analysis": None, "engine": "claude" if result["stop_reason"] != "offline" else "app"}


@router.post("/chat")
def chat(body: ChatIn, user: User = Depends(current_user)):
    language = body.language or user.language or "en"
    conv, rows = _start(user, body.conversation_id, body.message, language, {"voice": body.voice})
    return _finish(user, conv, language, _answer(user, body.message, rows, language, body.voice, nvidia_ai.Budget()))


@router.post("/ask")
def ask(message: str = Form("", max_length=2000), language: str | None = Form(None), conversation_id: str | None = Form(None),
        image: UploadFile | None = File(None), audio: UploadFile | None = File(None), user: User = Depends(current_user)):
    """Smart router: photo -> vision; voice -> speech-to-text, answer, text-to-speech; text -> text."""
    language = language or user.language or "en"
    budget = nvidia_ai.Budget()
    kind = smart.route(image=image is not None, audio=audio is not None)
    message = message.strip()

    if kind == "vision":
        raw = image.file.read(MAX_PHOTO + 1)
        if len(raw) > MAX_PHOTO:
            raise HTTPException(413, "Image too large (max 8 MB)")
        try:
            result = smart.photo_reply(raw, message, user_id=user.id, language=language, budget=budget)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        # the photo itself is never stored
        conv, _ = _start(user, conversation_id, message or "[photo]", language, {"photo": True})
        result["translate"] = not message or smart.checks.reply_language(message, language) != "en"
        return {"route": kind, **_finish(user, conv, language, result)}

    if kind == "voice":
        raw = audio.file.read(MAX_AUDIO + 1)
        if len(raw) > MAX_AUDIO:
            raise HTTPException(413, "Audio too long")
        if not (nvidia_ai.can_listen(language) and nvidia_ai.enabled_for(user.id)):
            raise HTTPException(422, "Use your phone's own speech recognition for this language")
        try:
            message = nvidia_ai.transcribe(raw, language, budget)
        except nvidia_ai.AIUnavailable:
            raise HTTPException(503, "Speech recognition is not available right now") from None
    if not message:
        raise HTTPException(422, "Nothing was heard or typed")
    message = message[:2000]

    conv, rows = _start(user, conversation_id, message, language, {"voice": kind == "voice"})
    out = {"route": kind, "heard": message if kind == "voice" else None,
           **_finish(user, conv, language, _answer(user, message, rows, language, kind == "voice", budget))}
    if kind == "voice" and nvidia_ai.can_speak(out["reply_language"]):
        try:
            out |= {"audio_base64": base64.b64encode(nvidia_ai.synthesize(out["reply"], out["reply_language"], budget)).decode(),
                    "audio_format": "wav"}
        except nvidia_ai.AIUnavailable:
            pass          # the text answer is complete; the app reads it with the phone's own voice
    return out
