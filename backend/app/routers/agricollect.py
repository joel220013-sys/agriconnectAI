"""AgriCollect – AI Smart Farmer Grouping. Farmers pool produce; bulk buyers post requirements.

Role rules: produce / invitations / nearby / buyer-demand = farmers; requirements / grouping / confirm /
delivery = buyers; group details = the buyer, the farmers in the group, and admins.
"""
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from ..auth import User, current_user, require_role
from ..services import agricollect as ac

router = APIRouter(prefix="/agricollect", tags=["agricollect"])
Grade = Literal["A", "B", "C"]


def _run(fn, *args):
    try:
        return fn(*args)
    except PermissionError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc


def _farmer(user: User = Depends(current_user)) -> User:
    if user.role != "farmer":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only for farmers")
    return user


def _buyer(user: User = Depends(current_user)) -> User:
    if user.role != "buyer":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only for buyers")
    return user


class ProduceBody(BaseModel):
    crop_id: str = Field(min_length=1, max_length=80)
    variety: str = Field("", max_length=80)
    quantity_qtl: float = Field(gt=0, le=100000)
    quality_grade: Grade = "B"
    harvest_date: date
    village: str = Field("", max_length=120)
    district: str = Field(min_length=2, max_length=120)
    state: str = Field(min_length=2, max_length=120)
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    expected_price: float | None = Field(None, gt=0)
    notes: str = Field("", max_length=500)


class ProduceUpdate(BaseModel):
    variety: str | None = Field(None, max_length=80)
    quantity_qtl: float | None = Field(None, gt=0, le=100000)
    quality_grade: Grade | None = None
    harvest_date: date | None = None
    expected_price: float | None = Field(None, gt=0)
    notes: str | None = Field(None, max_length=500)


class RequirementBody(BaseModel):
    crop_id: str = Field(min_length=1, max_length=80)
    variety: str = Field("", max_length=80)
    min_grade: Grade = "B"
    quantity_qtl: float = Field(gt=0, le=1000000)
    target_price: float = Field(gt=0)
    delivery_place: str = Field(min_length=2, max_length=160)
    delivery_district: str = Field("", max_length=120)
    delivery_state: str = Field("", max_length=120)
    delivery_lat: float | None = Field(None, ge=-90, le=90)
    delivery_lng: float | None = Field(None, ge=-180, le=180)
    max_distance_km: float = Field(150, gt=0, le=2000)
    deadline: date
    notes: str = Field("", max_length=500)


class ProposeBody(BaseModel):
    strategy: Literal["best_match", "nearest", "fewest_farmers"] = "best_match"
    packaging_cost_per_qtl: float = Field(15, ge=0, le=1000)


class RespondBody(BaseModel):
    approve: bool


# ---------------- farmer
@router.get("/farmer/dashboard")
def farmer_dashboard(user: User = Depends(_farmer)):
    return {**_run(ac.farmer_dashboard, user.id), "location": ac.my_location(user.id)}


@router.get("/produce")
def list_produce(user: User = Depends(_farmer)):
    return _run(ac.my_produce, user.id)


@router.post("/produce", status_code=201)
def add_produce(body: ProduceBody, user: User = Depends(_farmer)):
    return _run(ac.add_produce, user.id, body.model_dump(mode="json"))


@router.patch("/produce/{produce_id}")
def update_produce(produce_id: str, body: ProduceUpdate, user: User = Depends(_farmer)):
    return _run(ac.update_produce, user.id, produce_id, body.model_dump(mode="json", exclude_unset=True))


@router.post("/produce/{produce_id}/withdraw")
def withdraw_produce(produce_id: str, user: User = Depends(_farmer)):
    return _run(ac.withdraw_produce, user.id, produce_id)


@router.get("/nearby")
def nearby(crop_id: str, radius_km: float = Query(50, gt=0, le=500), user: User = Depends(_farmer)):
    return _run(ac.nearby_farmers, user.id, crop_id, radius_km)


@router.get("/demand")
def demand_for_me(user: User = Depends(_farmer)):
    return _run(ac.buyer_demand_for_me, user.id)


@router.post("/groups/{group_id}/respond")
def respond(group_id: str, body: RespondBody, user: User = Depends(_farmer)):
    return _run(ac.respond, user.id, group_id, body.approve)


# ---------------- buyer
@router.get("/requirements")
def list_requirements(user: User = Depends(_buyer)):
    return _run(ac.my_requirements, user.id)


@router.post("/requirements", status_code=201)
def add_requirement(body: RequirementBody, user: User = Depends(_buyer)):
    return _run(ac.add_requirement, user.id, body.model_dump(mode="json"))


@router.post("/requirements/{requirement_id}/cancel")
def cancel_requirement(requirement_id: str, user: User = Depends(_buyer)):
    return _run(ac.cancel_requirement, user.id, requirement_id)


@router.get("/requirements/{requirement_id}/preview")
def preview(requirement_id: str, user: User = Depends(_buyer)):
    return _run(ac.preview_groups, user.id, requirement_id)


@router.post("/requirements/{requirement_id}/propose", status_code=201)
def propose(requirement_id: str, body: ProposeBody, user: User = Depends(_buyer)):
    return _run(ac.propose_group, user.id, requirement_id, body.strategy, body.packaging_cost_per_qtl)


@router.post("/groups/{group_id}/confirm")
def confirm(group_id: str, user: User = Depends(_buyer)):
    return _run(ac.buyer_confirm, user.id, group_id)


@router.post("/groups/{group_id}/pay")
def pay(group_id: str, user: User = Depends(_buyer)):
    return _run(ac.pay_due, user.id, group_id)


@router.post("/groups/{group_id}/delivered")
def delivered(group_id: str, user: User = Depends(_buyer)):
    return _run(ac.buyer_delivered, user.id, group_id)


# ---------------- shared
@router.get("/groups")
def my_groups(user: User = Depends(require_role("farmer", "buyer"))):
    return _run(ac.my_groups, user.id, user.role)


@router.get("/groups/{group_id}")
def group(group_id: str, user: User = Depends(current_user)):
    return _run(ac.get_group, user.id, group_id, user.role == "admin")


@router.post("/groups/{group_id}/cancel")
def cancel_group(group_id: str, user: User = Depends(require_role("buyer"))):
    return _run(ac.cancel_group, user.id, group_id, user.role == "admin")
