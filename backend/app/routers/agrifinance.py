"""AgriFinance – Smart Financial Assistance API (EXCLUSIVELY FOR FARMER PORTAL).

Buyers, Admins, and anonymous users are blocked strictly (403 / 401) on all endpoints.
"""
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from ..auth import User, current_user
from ..services import agrifinance as svc

router = APIRouter(prefix="/agrifinance", tags=["agrifinance"])

ProductCategory = Literal[
    "crop_loan", "kcc", "equipment_loan", "irrigation",
    "infrastructure", "warehouse", "working_capital", "other",
]
LandUnit = Literal["acre", "hectare"]
RepayFrequency = Literal["monthly", "quarterly", "half_yearly", "annual"]
RepayMethod = Literal["reducing_emi", "simple_interest"]
RequestType = Literal["official_link_visit", "callback_request", "partner_referral"]
ReminderType = Literal["document_prep", "repayment_due", "product_update", "institution_followup"]


def _farmer(user: User = Depends(current_user)) -> User:
    if user.role != "farmer":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "AgriFinance is available exclusively in the Farmer Portal.",
        )
    return user


def _run(fn, *args):
    try:
        return fn(*args)
    except PermissionError as exc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc


class EstimatePreviewBody(BaseModel):
    crop_id: str = Field(..., min_length=1, max_length=60)
    farm_area: float = Field(..., gt=0, le=10000)
    land_unit: LandUnit = "acre"
    duration_days: int = Field(default=120, ge=15, le=1825)
    irrigation_method: str = "rainfed"
    farming_method: str = "conventional"
    expected_production_qtl: float | None = Field(default=None, gt=0)
    estimated_expenses: dict[str, float] | None = None


class BudgetSaveBody(EstimatePreviewBody):
    variety: str = Field(default="", max_length=100)
    state: str = Field(default="", max_length=80)
    district: str = Field(default="", max_length=80)
    village: str = Field(default="", max_length=120)
    actual_expenses: dict[str, float] | None = None
    projected_income_inr: float | None = Field(default=None, ge=0)
    actual_income_inr: float | None = Field(default=None, ge=0)
    notes: str = Field(default="", max_length=600)


class RecommendBody(BaseModel):
    purpose: ProductCategory = "kcc"
    required_loan_inr: float | None = Field(default=None, gt=0)
    estimated_cost_inr: float | None = Field(default=None, gt=0)
    crop_id: str | None = None
    farm_area_acres: float | None = Field(default=None, gt=0)
    preferred_repayment_months: int | None = Field(default=None, ge=1, le=360)
    collateral_free_preferred: bool = False


class RepaymentBody(BaseModel):
    product_id: str | None = None
    title: str = Field(default="Loan repayment simulation", max_length=120)
    principal_inr: float = Field(..., gt=0, le=100000000)
    annual_rate_pct: float = Field(..., ge=0, le=50)
    repayment_months: int = Field(..., ge=1, le=360)
    repayment_frequency: RepayFrequency = "monthly"
    repayment_method: RepayMethod = "reducing_emi"
    start_date: date | None = None


class SaveProductBody(BaseModel):
    save: bool = True
    compare_selected: bool | None = None


class ChecklistBody(BaseModel):
    checked_items: dict[str, bool]
    notes: str = Field(default="", max_length=400)


class ConsentConnectBody(BaseModel):
    institution_id: str
    product_id: str | None = None
    request_type: RequestType = "official_link_visit"
    consent_given: bool
    consent_scope: list[str]
    preferred_contact_window: str = Field(default="", max_length=120)
    purpose_note: str = Field(default="", max_length=400)


class ReminderBody(BaseModel):
    reminder_type: ReminderType = "document_prep"
    title: str = Field(..., min_length=2, max_length=160)
    due_date: date | None = None
    notes: str = Field(default="", max_length=400)
    notify_in_app: bool = False


class ReminderPatchBody(BaseModel):
    is_completed: bool


@router.get("/dashboard")
def dashboard(user: User = Depends(_farmer)):
    """Load the farmer's full AgriFinance workspace (budgets, products, simulations, checklists, consents, reminders)."""
    return _run(svc.get_dashboard, user.id)


@router.post("/budgets/preview")
def preview_budget(body: EstimatePreviewBody, user: User = Depends(_farmer)):
    """Calculate editable 12-category cultivation estimates without saving yet."""
    with svc.service_tx() as cur:
        cur.execute("select category from crops where id = %s and not blocked", (body.crop_id,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or unsupported crop")
    return _run(
        svc.estimate_cultivation_expenses,
        row["category"],
        body.farm_area,
        body.land_unit,
        body.duration_days,
        body.irrigation_method,
        body.farming_method,
        body.expected_production_qtl,
        body.estimated_expenses,
    )


@router.post("/budgets", status_code=status.HTTP_201_CREATED)
def create_budget(body: BudgetSaveBody, user: User = Depends(_farmer)):
    """Save a cultivation expense budget with separate estimated and actual amounts."""
    return _run(svc.save_budget, user.id, body.model_dump())


@router.put("/budgets/{budget_id}")
def update_budget(budget_id: str, body: BudgetSaveBody, user: User = Depends(_farmer)):
    """Update estimated or actual cultivation expenses and projected/actual income."""
    return _run(svc.save_budget, user.id, body.model_dump(), budget_id)


@router.get("/products")
def discover_products(
    category: ProductCategory | None = Query(default=None),
    institution_id: str | None = Query(default=None),
    loan_amount: float | None = Query(default=None, gt=0),
    repayment_months: int | None = Query(default=None, ge=1),
    collateral_free_only: bool = Query(default=False),
    eligibility_q: str | None = Query(default=None),
    user: User = Depends(_farmer),
):
    """Filter verified financial products from authorized institutions."""
    return _run(
        svc.list_products,
        user.id,
        category,
        institution_id,
        loan_amount,
        repayment_months,
        collateral_free_only,
        eligibility_q,
    )


@router.post("/recommendations")
def recommendations(body: RecommendBody, user: User = Depends(_farmer)):
    """Informational rule-based matches (no credit scoring or automatic loan decisions)."""
    return _run(
        svc.recommend_products,
        user.id,
        body.purpose,
        body.required_loan_inr,
        body.estimated_cost_inr,
        body.crop_id,
        body.farm_area_acres,
        body.preferred_repayment_months,
        body.collateral_free_preferred,
    )


@router.post("/products/{product_id}/save")
def save_product(product_id: str, body: SaveProductBody, user: User = Depends(_farmer)):
    """Bookmark or toggle product comparison selection for the farmer."""
    return _run(svc.toggle_saved_product, user.id, product_id, body.save, body.compare_selected)


@router.post("/repayment/preview")
def repayment_preview(body: RepaymentBody, user: User = Depends(_farmer)):
    """Compute an indicative repayment schedule across EMI or Simple Interest frequencies."""
    return _run(
        svc.compute_repayment,
        body.principal_inr,
        body.annual_rate_pct,
        body.repayment_months,
        body.repayment_frequency,
        body.repayment_method,
        body.start_date,
    )


@router.post("/repayment/simulations", status_code=status.HTTP_201_CREATED)
def save_simulation(body: RepaymentBody, user: User = Depends(_farmer)):
    """Save a repayment calculation scenario for side-by-side planning comparison."""
    return _run(svc.save_repayment_simulation, user.id, body.model_dump())


@router.put("/checklists/{product_id}")
def save_checklist(product_id: str, body: ChecklistBody, user: User = Depends(_farmer)):
    """Save non-sensitive document preparation checklist state for a product."""
    return _run(svc.upsert_document_checklist, user.id, product_id, body.checked_items, body.notes)


@router.post("/connect", status_code=status.HTTP_201_CREATED)
def connect_institution(body: ConsentConnectBody, user: User = Depends(_farmer)):
    """Record explicit farmer consent before directing to an authorized institution or partner."""
    return _run(svc.record_consent_or_referral, user.id, body.model_dump())


@router.post("/connect/{record_id}/withdraw")
def withdraw(record_id: str, user: User = Depends(_farmer)):
    """Withdraw previously recorded consent and halt any referral sharing."""
    return _run(svc.withdraw_consent, user.id, record_id)


@router.post("/reminders", status_code=status.HTTP_201_CREATED)
def add_reminder(body: ReminderBody, user: User = Depends(_farmer)):
    """Create a voluntary document/repayment reminder (opt-in notification)."""
    return _run(svc.create_reminder, user.id, body.model_dump())


@router.patch("/reminders/{reminder_id}")
def patch_reminder(reminder_id: str, body: ReminderPatchBody, user: User = Depends(_farmer)):
    """Mark a farmer reminder completed or active."""
    return _run(svc.update_reminder, user.id, reminder_id, body.is_completed)
