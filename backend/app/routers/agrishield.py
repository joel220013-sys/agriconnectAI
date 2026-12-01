"""AgriShield – Predictive Agricultural Risk Management API (Farmer Portal ONLY).

Access is strictly restricted to authenticated users with role == 'farmer'.
Buyers and anonymous callers receive 403 / 401 on every endpoint.
"""
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from ..auth import User, current_user
from ..services import agrishield as svc

router = APIRouter(prefix="/agrishield", tags=["agrishield"])

SoilType = Literal[
    "red", "black", "alluvial", "laterite",
    "loamy", "clay", "sandy", "unknown",
]
RetentionLevel = Literal["low", "moderate", "high"]
DrainageQuality = Literal["poor", "moderate", "good"]
IrrigationMethod = Literal["rainfed", "canal", "drip", "sprinkler", "borewell", "other"]
GrowthStage = Literal[
    "seedling", "vegetative", "flowering",
    "fruiting_grain_fill", "maturity_harvest", "post_harvest",
]
SurfaceCondition = Literal["dry", "moist", "saturated", "waterlogged", "cracked"]
DrainageStatus = Literal["clear", "normal", "blocked", "standing_water"]


def _farmer(user: User = Depends(current_user)) -> User:
    if user.role != "farmer":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "AgriShield is available exclusively in the Farmer Portal.",
        )
    return user


def _run(fn, *args):
    try:
        return fn(*args)
    except PermissionError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc


class FarmCreateBody(BaseModel):
    farm_name: str = Field(..., min_length=1, max_length=120)
    state: str = Field(..., min_length=1, max_length=80)
    district: str = Field(..., min_length=1, max_length=80)
    village: str = Field(default="", max_length=120)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    gps_permission_granted: bool = False
    soil_type: SoilType = "unknown"
    water_retention: RetentionLevel = "moderate"
    drainage_quality: DrainageQuality = "moderate"
    irrigation_method: IrrigationMethod = "rainfed"
    area_acres: float | None = Field(default=None, ge=0.05, le=10000)
    notes: str = Field(default="", max_length=500)
    is_default: bool = False


class FarmUpdateBody(BaseModel):
    farm_name: str | None = Field(default=None, min_length=1, max_length=120)
    state: str | None = Field(default=None, min_length=1, max_length=80)
    district: str | None = Field(default=None, min_length=1, max_length=80)
    village: str | None = Field(default=None, max_length=120)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    gps_permission_granted: bool | None = None
    soil_type: SoilType | None = None
    water_retention: RetentionLevel | None = None
    drainage_quality: DrainageQuality | None = None
    irrigation_method: IrrigationMethod | None = None
    area_acres: float | None = Field(default=None, ge=0.05, le=10000)
    notes: str | None = Field(default=None, max_length=500)


class CropCreateBody(BaseModel):
    farm_id: str
    crop_id: str = Field(..., min_length=1, max_length=60)
    variety: str = Field(default="", max_length=100)
    sowing_date: date | None = None
    expected_harvest_date: date | None = None
    growth_stage: GrowthStage = "vegetative"
    irrigation_method: str | None = Field(default=None, max_length=40)
    notes: str = Field(default="", max_length=500)


class CropUpdateBody(BaseModel):
    variety: str | None = Field(default=None, max_length=100)
    sowing_date: date | None = None
    expected_harvest_date: date | None = None
    growth_stage: GrowthStage | None = None
    irrigation_method: str | None = Field(default=None, max_length=40)
    notes: str | None = Field(default=None, max_length=500)
    active: bool | None = None


class SoilObsBody(BaseModel):
    farm_id: str
    observed_at: date | None = None
    soil_moisture_pct: float | None = Field(default=None, ge=0, le=100)
    soil_temp_c: float | None = Field(default=None, ge=-10, le=70)
    surface_condition: SurfaceCondition = "moist"
    drainage_status: DrainageStatus = "normal"
    notes: str = Field(default="", max_length=500)


@router.get("/bootstrap")
def bootstrap(user: User = Depends(_farmer)):
    """Load the farmer's registered farms, active crops, profile defaults, and crop catalogue."""
    return _run(svc.get_bootstrap_context, user.id)


@router.get("/intelligence")
def intelligence(
    farm_id: str | None = Query(default=None),
    crop_record_id: str | None = Query(default=None),
    user: User = Depends(_farmer),
):
    """Run AgriShield multi-source weather, soil, satellite, historical & crop-risk intelligence."""
    return _run(svc.farm_intelligence, user.id, farm_id, crop_record_id)


@router.post("/farms", status_code=status.HTTP_201_CREATED)
def create_farm(body: FarmCreateBody, user: User = Depends(_farmer)):
    """Register an additional farm plot for AgriShield monitoring."""
    return _run(svc.create_farm, user.id, body.model_dump())


@router.patch("/farms/{farm_id}")
def update_farm(farm_id: str, body: FarmUpdateBody, user: User = Depends(_farmer)):
    """Update farm location (GPS or manual fallback) or soil/irrigation profile."""
    return _run(svc.update_farm, user.id, farm_id, body.model_dump(exclude_unset=True))


@router.post("/crops", status_code=status.HTTP_201_CREATED)
def create_crop(body: CropCreateBody, user: User = Depends(_farmer)):
    """Register a crop and growth stage for predictive risk monitoring."""
    return _run(svc.add_crop_record, user.id, body.model_dump())


@router.patch("/crops/{record_id}")
def patch_crop(record_id: str, body: CropUpdateBody, user: User = Depends(_farmer)):
    """Update crop growth stage, harvest dates, or active status."""
    return _run(svc.update_crop_record, user.id, record_id, body.model_dump(exclude_unset=True))


@router.post("/soil", status_code=status.HTTP_201_CREATED)
def log_soil(body: SoilObsBody, user: User = Depends(_farmer)):
    """Record a manual field soil observation clearly separated from modelled estimates."""
    return _run(svc.add_soil_observation, user.id, body.model_dump())


@router.post("/alerts/{alert_id}/acknowledge")
def ack_alert(alert_id: str, user: User = Depends(_farmer)):
    """Acknowledge a weather risk alert so it moves into history."""
    return _run(svc.acknowledge_alert, user.id, alert_id)
