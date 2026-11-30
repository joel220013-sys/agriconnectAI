"""Isolated API router for Indian Agricultural Market Price Tracking."""
from fastapi import APIRouter, Query
from pydantic import BaseModel

from ..services import india_prices

router = APIRouter(prefix="/india-prices", tags=["india-prices"])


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
def sync(body: SyncBody):
    return india_prices.sync_live_prices(
        state=body.state,
        district=body.district,
        commodity=body.commodity,
        limit=body.limit,
        force=body.force,
    )
