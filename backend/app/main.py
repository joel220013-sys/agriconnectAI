"""AgriConnect AI — FastAPI backend.

Run (from project root):  .venv/Scripts/python -m uvicorn backend.app.main:app --reload --port 8000
Docs:                     http://localhost:8000/docs
"""
from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import config
from .db import pool
from .routers import agent, agricollect, agrifinance, agrishield, fake_bid, india_prices, land, machinery, market, payments, quality, voice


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

for r in (agent.router, agricollect.router, agrifinance.router, agrishield.router, market.router, india_prices.router, machinery.router, fake_bid.router, land.router, payments.router, voice.router, quality.router):
    app.include_router(r)


# Business rules live in the database (RAISE in functions/triggers, CHECK constraints, row-level security).
# Return them as clear 4xx messages instead of a bare 500.
@app.exception_handler(psycopg.errors.RaiseException)
@app.exception_handler(psycopg.errors.CheckViolation)
@app.exception_handler(psycopg.errors.InvalidTextRepresentation)
async def db_rule_error(_: Request, exc: psycopg.Error):
    msg = (exc.diag.message_primary or str(exc)).split("\n")[0]
    return JSONResponse(status_code=400, content={"detail": msg})


@app.exception_handler(psycopg.errors.InsufficientPrivilege)
async def db_forbidden(_: Request, exc: psycopg.Error):
    return JSONResponse(status_code=403, content={"detail": "Not allowed"})


@app.get("/", tags=["meta"])
def root():
    return {"service": "AgriConnect AI API", "docs": "/docs", "health": "/health"}


@app.api_route("/health", methods=["GET", "HEAD"], tags=["meta"])
def health():
    with pool.connection() as conn:
        conn.execute("select 1")
    return {"status": "ok", "ai_agent": "claude" if config.ANTHROPIC_API_KEY else "offline-basic",
            "nvidia": bool(config.NVIDIA_API_KEY),
            "payments": config.PAYMENT_PROVIDER,
            "voice": "bhashini" if config.BHASHINI_API_KEY else "sarvam" if config.SARVAM_API_KEY else "browser"}
