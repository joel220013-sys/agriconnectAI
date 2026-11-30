"""AgriMachine Sharing Network router — STRICTLY FARMER PORTAL ONLY.

Refuses Buyers, Admins without farmer role, and unauthenticated callers (401/403).
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from ..auth import User, current_user
from ..services import machinery

router = APIRouter(prefix="/machinery", tags=["machinery-farmer-only"])


def require_farmer(user: User = Depends(current_user)) -> User:
    """Enforce strictly Farmer-only role access across every machinery endpoint."""
    if user.role != "farmer":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Access denied: AgriMachine Sharing Network is strictly for Farmer accounts.",
        )
    return user


class EquipmentCreateBody(BaseModel):
    name: str
    category: str
    brand_model: str = ""
    spec_summary: str = ""
    description: str = ""
    photos: list[str] = Field(default_factory=list)
    hourly_rate: float | None = None
    daily_rate: float
    operator_available: bool = False
    operator_name: str = ""
    operator_daily_rate: float = 0
    village: str = ""
    district: str
    state: str = "Karnataka"
    pin_code: str = ""
    lat: float | None = None
    lng: float | None = None
    available_from: str | None = None
    available_to: str | None = None
    is_available: bool = True


class EquipmentUpdateBody(BaseModel):
    name: str | None = None
    brand_model: str | None = None
    spec_summary: str | None = None
    description: str | None = None
    hourly_rate: float | None = None
    daily_rate: float | None = None
    operator_available: bool | None = None
    operator_name: str | None = None
    operator_daily_rate: float | None = None
    village: str | None = None
    district: str | None = None
    state: str | None = None
    pin_code: str | None = None
    lat: float | None = None
    lng: float | None = None
    available_from: str | None = None
    available_to: str | None = None
    unavailable_dates: list[str] | None = None
    is_available: bool | None = None
    photos: list[str] | None = None


class OperatorCreateBody(BaseModel):
    full_name: str
    specialty: str
    experience_years: int = 1
    certifications: str = ""
    daily_rate: float
    hourly_rate: float | None = None
    village: str = ""
    district: str
    state: str = "Karnataka"
    pin_code: str = ""
    lat: float | None = None
    lng: float | None = None
    phone: str = ""


class BookingCreateBody(BaseModel):
    machine_id: str | None = None
    operator_id: str | None = None
    start_date: str
    end_date: str | None = None
    duration_mode: Literal["daily", "hourly"] = "daily"
    duration_hours: int | None = None
    farm_village: str = ""
    farm_district: str
    farm_state: str = "Karnataka"
    farm_pin_code: str = ""
    farm_lat: float | None = None
    farm_lng: float | None = None
    include_operator: bool = False
    notes: str = ""


class BookingStatusBody(BaseModel):
    status: Literal["confirmed", "rejected", "completed", "cancelled"]
    owner_note: str = ""


class ReviewBody(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    review_text: str = ""


class MaintenanceBody(BaseModel):
    machine_id: str
    service_date: str
    service_type: str
    description: str = ""
    cost: float = 0
    hours_meter: int | None = None
    next_service_date: str | None = None


@router.get("/equipment")
def list_equipment(
    q: str = "",
    category: str = "",
    village: str = "",
    district: str = "",
    pin_code: str = "",
    lat: float | None = None,
    lng: float | None = None,
    max_km: float | None = None,
    available_only: bool = False,
    max_daily_rate: float | None = None,
    owner_only: bool = False,
    user: User = Depends(require_farmer),
):
    return machinery.search_equipment(
        user.id,
        q=q,
        category=category,
        village=village,
        district=district,
        pin_code=pin_code,
        lat=lat,
        lng=lng,
        max_km=max_km,
        available_only=available_only,
        max_daily_rate=max_daily_rate,
        owner_only=owner_only,
    )


@router.get("/equipment/{machine_id}")
def equipment_detail(machine_id: str, user: User = Depends(require_farmer)):
    return machinery.get_equipment_detail(user.id, machine_id)


@router.post("/equipment", status_code=201)
def create_equipment(body: EquipmentCreateBody, user: User = Depends(require_farmer)):
    return machinery.create_equipment(user.id, body.model_dump())


@router.patch("/equipment/{machine_id}")
def update_equipment(machine_id: str, body: EquipmentUpdateBody, user: User = Depends(require_farmer)):
    return machinery.update_equipment(user.id, machine_id, body.model_dump(exclude_none=True))


@router.get("/operators")
def list_operators(
    specialty: str = "",
    q: str = "",
    district: str = "",
    pin_code: str = "",
    lat: float | None = None,
    lng: float | None = None,
    available_only: bool = False,
    user: User = Depends(require_farmer),
):
    return machinery.search_operators(
        user.id,
        specialty=specialty,
        q=q,
        district=district,
        pin_code=pin_code,
        lat=lat,
        lng=lng,
        available_only=available_only,
    )


@router.post("/operators", status_code=201)
def create_operator(body: OperatorCreateBody, user: User = Depends(require_farmer)):
    return machinery.create_operator(user.id, body.model_dump())


@router.get("/bookings")
def list_bookings(mode: Literal["renter", "owner"] = "renter", user: User = Depends(require_farmer)):
    return machinery.list_bookings(user.id, mode=mode)


@router.post("/bookings", status_code=201)
def create_booking(body: BookingCreateBody, user: User = Depends(require_farmer)):
    return machinery.create_booking(user.id, body.model_dump())


@router.post("/bookings/{booking_id}/status")
def set_booking_status(booking_id: str, body: BookingStatusBody, user: User = Depends(require_farmer)):
    return machinery.update_booking_status(user.id, booking_id, body.status, body.owner_note)


@router.post("/bookings/{booking_id}/review")
def review_booking(booking_id: str, body: ReviewBody, user: User = Depends(require_farmer)):
    return machinery.add_booking_review(user.id, booking_id, body.rating, body.review_text)


@router.get("/maintenance")
def get_maintenance(machine_id: str = "", user: User = Depends(require_farmer)):
    if machine_id:
        return machinery.list_maintenance(user.id, machine_id)
    return machinery.list_owner_maintenance(user.id)


@router.post("/maintenance", status_code=201)
def add_maintenance(body: MaintenanceBody, user: User = Depends(require_farmer)):
    return machinery.add_maintenance(user.id, body.model_dump())


@router.get("/earnings")
def owner_earnings(user: User = Depends(require_farmer)):
    return machinery.owner_earnings_summary(user.id)


@router.get("/recommend")
def recommend(
    category: str = "",
    max_daily_rate: float | None = None,
    lat: float | None = None,
    lng: float | None = None,
    user: User = Depends(require_farmer),
):
    return machinery.recommend_machinery(user.id, category=category, max_daily_rate=max_daily_rate, lat=lat, lng=lng)


@router.get("/predict")
def predict(
    category: str = Query("tractor"),
    district: str = "",
    user: User = Depends(require_farmer),
):
    return machinery.predict_availability(user.id, category=category, district=district)
