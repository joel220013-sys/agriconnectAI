"""Isolated API router for Indian Agricultural Market Price Tracking."""
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from ..auth import User, current_user
from ..services import india_prices

router = APIRouter(prefix="/india-prices", tags=["india-prices"])

# Refreshing calls data.gov.in / CEDA and writes to the database: logged-in users only, one refresh at a
# time server-wide, at most one every 20 s, and only admins may skip the per-filter 5-minute cooldown.
_SYNC_LOCK = threading.Lock()
_SYNC_MIN_GAP_S = 20
_last_sync = 0.0


class SyncBody(BaseModel):
    state: str = ""
    district: str = ""
    commodity: str = ""
    limit: int = 500
    force: bool = False


@router.get("/status")
def status():
    return india_prices.api_sources_status()


@router.get("/catalogue")
def catalogue(
    q: str = "",
    category: str = "",
    only_with_prices: bool = False,
    limit: int = Query(60, ge=1, le=250),
):
    return india_prices.catalogue_search(q=q, category=category, only_with_prices=only_with_prices, limit=limit)


@router.get("/tracker")
def tracker(
    crop_id: str,
    state: str = "",
    district: str = "",
    market: str = "",
    period: str = Query("daily", pattern="^(daily|weekly|monthly)$"),
    days: int = Query(180, ge=7, le=730),
):
    return india_prices.build_tracker_payload(
        crop_id=crop_id,
        state=state,
        district=district,
        market=market,
        period=period,
        days=days,
    )


@router.post("/sync")
def sync(body: SyncBody, user: User = Depends(current_user)):
    global _last_sync
    if not _SYNC_LOCK.acquire(blocking=False):
        raise HTTPException(429, "Prices are already being refreshed. Please try again in a moment.")
    try:
        if time.time() - _last_sync < _SYNC_MIN_GAP_S:
            raise HTTPException(429, "Prices were refreshed a few seconds ago. Please try again shortly.")
        _last_sync = time.time()
        return india_prices.sync_live_prices(
            state=body.state,
            district=body.district,
            commodity=body.commodity,
            limit=max(1, min(body.limit, 1000)),
            force=body.force and user.role == "admin",
        )
    finally:
        _SYNC_LOCK.release()
