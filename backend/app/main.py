"""AgriConnect AI — FastAPI backend.

Run (from project root):  .venv/Scripts/python -m uvicorn backend.app.main:app --reload --port 8000
Docs:                     http://localhost:8000/docs
"""
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import config
from .db import pool
from .routers import agent, india_prices, market, payments, quality, voice


@asynccontextmanager
async def lifespan(_: FastAPI):
    pool.open()
    yield
    pool.close()


app = FastAPI(
    title="AgriConnect AI API",
    version="1.0.0",
    description="Farmer-to-market bidding platform: AI agent, market intelligence, payments sandbox, voice.",
    lifespan=lifespan,
)
app.add_middleware(CORSMiddleware, allow_origins=config.FRONTEND_ORIGINS,
                   allow_origin_regex=config.FRONTEND_ORIGIN_REGEX or None,
                   allow_methods=["*"], allow_headers=["*"])

for r in (agent.router, market.router, india_prices.router, payments.router, voice.router, quality.router):
    app.include_router(r)


@app.get("/", tags=["meta"])
def root():
    return {"service": "AgriConnect AI API", "docs": "/docs", "health": "/health"}


@app.api_route("/health", methods=["GET", "HEAD"], tags=["meta"])
def health():
    with pool.connection() as conn:
        conn.execute("select 1")
    return {"status": "ok", "ai_agent": "claude" if config.ANTHROPIC_API_KEY else "offline-basic",
            "payments": config.PAYMENT_PROVIDER, "voice": "bhashini" if config.BHASHINI_API_KEY else "browser"}
