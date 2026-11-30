"""AI-Based Fake-Bid Detection API routes."""
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..auth import User, current_user, require_role
from ..services import fake_bid_detector as svc

router = APIRouter(prefix="/fake-bid", tags=["fake-bid-detection"])


class ReviewUpdateIn(BaseModel):
    listing_id: str
    buyer_id: str
    status: str = Field(..., pattern="^(Normal|Suspicious|Under Review|Verified)$")
    admin_note: str | None = Field(default=None, max_length=1000)


class SimBidIn(BaseModel):
    buyer_id: str | None = None
    buyer_name: str | None = None
    price: float = Field(..., gt=0)
    quantity: float | None = Field(default=None, gt=0)
    event: str | None = Field(default=None, pattern="^(placed|raised|withdrawn)$")
    created_at: str | None = None
    past_cancelled_deals: int = Field(default=0, ge=0, le=50)
    past_completed_deals: int = Field(default=0, ge=0, le=50)


class ScenarioIn(BaseModel):
    crop_id: str = "tomato"
    quantity: float = Field(default=100, gt=0)
    unit: str = Field(default="kg", pattern="^(kg|quintal|tonne)$")
    min_price: float = Field(default=1800, gt=0)
    expected_price: float = Field(default=2200, gt=0)
    bids: list[SimBidIn] = Field(..., min_length=1, max_length=30)


@router.get("/overview")
def overview(_: User = Depends(require_role("admin"))) -> dict[str, Any]:
    """Full platform fake-bid detection summary & reviewable alerts for Admin Dashboard."""
    return svc.admin_overview()


@router.get("/listing/{listing_id}")
def listing_analysis(listing_id: str, _: User = Depends(current_user)) -> dict[str, Any]:
    """Analyze bids on one auction listing for live suspicious-bid alerts."""
    return svc.analyze_listing(listing_id)


@router.post("/review")
def update_review(body: ReviewUpdateIn, admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    """Update admin verification status (Normal / Suspicious / Under Review / Verified)."""
    try:
        return svc.update_review_status(body.listing_id, body.buyer_id, body.status, body.admin_note, admin.id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/simulate")
def simulate_scenario(body: ScenarioIn, _: User = Depends(require_role("admin"))) -> dict[str, Any]:
    """Dry-run what-if scenario evaluation using the live IsolationForest + rules engine."""
    return svc.simulate_scenario(
        crop_id=body.crop_id,
        quantity=body.quantity,
        unit=body.unit,
        min_price=body.min_price,
        expected_price=body.expected_price,
        bids_input=[b.model_dump() for b in body.bids],
    )
