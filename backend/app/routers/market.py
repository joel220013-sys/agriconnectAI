"""Module 8 — AI market intelligence API (public)."""
from fastapi import APIRouter, Query

from ..db import public_tx
from ..services import market

router = APIRouter(prefix="/market", tags=["market"])


@router.get("/crops")
def crops_with_data():
    with public_tx() as cur:
        cur.execute("""select c.id, c.name_en, c.category, count(distinct mp.market_id) as markets
                         from crops c join market_prices mp on mp.crop_id = c.id
                        group by c.id order by c.name_en""")
        return cur.fetchall()


@router.get("/insights")
def insights(crop: str, state: str | None = None):
    return market.crop_insights(crop, state)


@router.get("/recommend")
def recommend(crop: str, quantity: float = 10, unit: str = "quintal",
              lat: float | None = None, lng: float | None = None, limit: int = Query(6, le=20)):
    return market.recommend_markets(crop, quantity, unit, lat, lng, limit)


@router.get("/history")
def history(crop: str, market_id: int | None = None, days: int = Query(120, le=400)):
    return market.price_history(crop, market_id, days)


@router.get("/forecast")
def forecast(crop: str, market_id: int | None = None):
    return market.forecast(crop, market_id)
