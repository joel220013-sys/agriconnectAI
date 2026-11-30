"""Module 4 — AI agricultural agent chat endpoint."""
import datetime as dt

import anthropic
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import config
from ..agent.offline import offline_reply
from ..auth import User, current_user
from ..db import service_tx, user_tx

router = APIRouter(prefix="/agent", tags=["agent"])


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: str | None = None
    language: str | None = None      # overrides profile language
    voice: bool = False              # reply will be spoken -> plain short text


@router.post("/chat")
def chat(body: ChatIn, user: User = Depends(current_user)):
    language = body.language or user.language or "en"
    with user_tx(user.id) as cur:
        conv = body.conversation_id
        if conv:
            cur.execute("select id from conversations where id = %s", (conv,))
            if not cur.fetchone():
                raise HTTPException(404, "Conversation not found")
        else:
            cur.execute("insert into conversations (user_id, title, language) values (%s, %s, %s) returning id",
                        (user.id, body.message[:60], language))
            conv = str(cur.fetchone()["id"])
        cur.execute("""select role, content from chat_messages where conversation_id = %s and role in ('user','assistant')
                       order by created_at desc limit 12""", (conv,))
        history = [{"role": r["role"], "content": r["content"]} for r in reversed(cur.fetchall())]
        cur.execute("""insert into chat_messages (conversation_id, user_id, role, content, language, metadata)
                       values (%s, %s, 'user', %s, %s, %s)""",
                    (conv, user.id, body.message, language, '{"voice": %s}' % str(body.voice).lower()))

    if config.ANTHROPIC_API_KEY:
        from ..agent.graph import run_agent   # imported lazily so the app starts without the SDK configured
        try:
            result = run_agent(history, body.message, user_id=user.id, role=user.role, name=user.full_name,
                               language=language, voice=body.voice, today=dt.date.today().isoformat())
        except anthropic.RateLimitError:
            raise HTTPException(429, "AI assistant is busy, please try again in a minute")
        except anthropic.APIStatusError as e:
            raise HTTPException(502, f"AI service error ({e.status_code})")
        except anthropic.APIConnectionError:
            result = offline_reply(body.message, user.id, user.role)
    else:
        result = offline_reply(body.message, user.id, user.role)

    # The offline fallback answers in English; translate it so it can be read and spoken in the farmer's language.
    result["reply_language"] = language if result.get("stop_reason") != "offline" else "en"
    if result["reply_language"] != language:
        from .voice import translate_text
        try:
            translated = translate_text(result["reply"], "en", language)
        except Exception:
            translated = None
        if translated:
            result["reply"], result["reply_language"] = translated, language

    with service_tx() as cur:
        cur.execute("""insert into chat_messages (conversation_id, user_id, role, content, language, metadata)
                       values (%s, %s, 'assistant', %s, %s, %s::jsonb)""",
                    (conv, user.id, result["reply"], language,
                     __import__("json").dumps({"tools": result["tools_used"], "actions": result["actions"]})))
        cur.execute("update conversations set updated_at = now() where id = %s", (conv,))
        if user.role == "farmer":
            cur.execute("select private.award_points(%s, 'assistant_used', null, 'Used the AI assistant')", (user.id,))
    return {"conversation_id": conv, "language": language, **result}
