"""AgriLand — Agricultural Land Marketplace API routes."""
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..auth import User, current_user, require_role
from ..services import land as svc

router = APIRouter(prefix="/land", tags=["agriland"])


class ListingCreateIn(BaseModel):
    property_id: str | None = None
    listing_type: str = Field(..., pattern="^(sale|rent|lease)$")
    title: str = Field(..., min_length=3, max_length=160)
    state: str = Field(..., min_length=2, max_length=100)
    district: str = Field(..., min_length=2, max_length=100)
    village: str = ""
    landmark: str = ""
    total_area_acres: float = Field(..., gt=0, le=10000)
    soil_type: str = Field(default="unknown", pattern="^(red|black|alluvial|laterite|loamy|clay|sandy|unknown)$")
    water_source: str = Field(default="rainfed", pattern="^(borewell|canal|river|open_well|drip|rainfed|multiple|none)$")
    water_availability: str = Field(default="seasonal", pattern="^(year_round|seasonal|limited|none)$")
    has_borewell: bool = False
    has_electricity: bool = False
    has_road_access: bool = True
    road_type: str = "village_road"
    current_crops: str = ""
    terrain: str = Field(default="flat", pattern="^(flat|gentle_slope|terraced|undulating|wetland)$")
    rainfall_mm: int | None = Field(default=None, ge=0, le=10000)
    description: str = ""
    images: list[str] = Field(default_factory=list, max_length=8)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    exact_location_shared: bool = False

    price_total: float | None = Field(default=None, gt=0)
    price_per_acre: float | None = Field(default=None, gt=0)
    rent_amount: float | None = Field(default=None, gt=0)
    rent_period: str | None = Field(default=None, pattern="^(month|season|year)$")
    rental_duration_text: str = ""
    lease_amount: float | None = Field(default=None, gt=0)
    lease_duration_months: int | None = Field(default=None, ge=6, le=360)
    permitted_crop_use: str = ""
    usage_conditions: str = ""
    available_from: str | None = None
    available_to: str | None = None
    contact_phone: str = ""
    contact_preferred: str = "phone_and_message"


class ListingUpdateIn(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=160)
    state: str | None = None
    district: str | None = None
    village: str | None = None
    landmark: str | None = None
    total_area_acres: float | None = Field(default=None, gt=0, le=10000)
    soil_type: str | None = None
    water_source: str | None = None
    water_availability: str | None = None
    has_borewell: bool | None = None
    has_electricity: bool | None = None
    has_road_access: bool | None = None
    road_type: str | None = None
    current_crops: str | None = None
    description: str | None = None
    images: list[str] | None = None
    exact_location_shared: bool | None = None
    price_total: float | None = Field(default=None, gt=0)
    price_per_acre: float | None = Field(default=None, gt=0)
    rent_amount: float | None = Field(default=None, gt=0)
    rent_period: str | None = None
    rental_duration_text: str | None = None
    lease_amount: float | None = Field(default=None, gt=0)
    lease_duration_months: int | None = Field(default=None, ge=6, le=360)
    permitted_crop_use: str | None = None
    usage_conditions: str | None = None
    available_from: str | None = None
    available_to: str | None = None
    contact_phone: str | None = None
    status: str | None = Field(default=None, pattern="^(active|paused|sold|rented|leased|removed)$")


class DocumentRegisterIn(BaseModel):
    doc_type: str = Field(..., pattern="^(rtc_pahani|mutation_record|survey_sketch|ownership_deed|encumbrance_certificate|other"
                                       "|conversion_order|sale_agreement|lease_agreement|stamp_duty_receipt|registered_deed"
                                       "|mutation_order|payment_proof)$")
    doc_label: str = Field(..., min_length=2, max_length=160)
    storage_path: str = Field(..., min_length=3, max_length=500)
    mime_type: str = ""
    file_size_bytes: int = Field(default=0, ge=0)


class EnquiryCreateIn(BaseModel):
    enquiry_type: str | None = Field(default=None, pattern="^(buy|rent|lease|general)$")
    requester_name: str = ""
    requester_phone: str = ""
    offered_amount: float | None = Field(default=None, gt=0)
    preferred_duration: str = ""
    message: str = Field(..., min_length=2, max_length=1500)


class EnquiryUpdateIn(BaseModel):
    status: str = Field(..., pattern="^(pending|responded|accepted|declined|closed)$")
    owner_reply: str | None = Field(default=None, max_length=1000)


class VisitCreateIn(BaseModel):
    preferred_date: str
    preferred_slot: str = Field(default="morning", pattern="^(morning|afternoon|evening)$")
    visitor_phone: str = ""
    visitor_note: str = ""


class VisitUpdateIn(BaseModel):
    status: str = Field(..., pattern="^(requested|confirmed|completed|cancelled)$")
    owner_note: str | None = Field(default=None, max_length=500)


class ReportIn(BaseModel):
    reason: str = Field(..., min_length=3, max_length=240)
    details: str = ""


class SuitabilityIn(BaseModel):
    soil_type: str = "loamy"
    water_availability: str = "seasonal"
    rainfall_mm: int | None = None
    terrain: str = "flat"
    intended_crop: str | None = None


class AdminVerifyIn(BaseModel):
    property_id: str
    verification_status: str = Field(..., pattern="^(not_submitted|documents_submitted|under_review|documents_reviewed|site_inspection_completed|rejected)$")
    admin_note: str | None = Field(default=None, max_length=1000)


class AdminModerateIn(BaseModel):
    listing_id: str
    action: str = Field(..., pattern="^(approve|reject|flag|unflag|suspend_owner)$")
    reason: str | None = Field(default=None, max_length=500)


class AdminReportIn(BaseModel):
    report_id: str
    status: str = Field(..., pattern="^(open|reviewed|dismissed)$")
    admin_note: str | None = Field(default=None, max_length=1000)


@router.get("/listings")
def get_listings(
    listing_type: str | None = None,
    q: str | None = None,
    state: str | None = None,
    district: str | None = None,
    village: str | None = None,
    min_budget: float | None = None,
    max_budget: float | None = None,
    min_acres: float | None = None,
    max_acres: float | None = None,
    soil_type: str | None = None,
    water_availability: str | None = None,
    has_road_access: bool | None = None,
    has_electricity: bool | None = None,
    min_duration_months: int | None = None,
    max_duration_months: int | None = None,
    saved_only: bool = False,
    mine_only: bool = False,
    user: User = Depends(current_user),
) -> list[dict[str, Any]]:
    return svc.list_listings(
        viewer_id=user.id,
        is_admin=user.role == "admin",
        listing_type=listing_type,
        q=q,
        state=state,
        district=district,
        village=village,
        min_budget=min_budget,
        max_budget=max_budget,
        min_acres=min_acres,
        max_acres=max_acres,
        soil_type=soil_type,
        water_availability=water_availability,
        has_road_access=has_road_access,
        has_electricity=has_electricity,
        min_duration_months=min_duration_months,
        max_duration_months=max_duration_months,
        saved_only=saved_only,
        mine_only=mine_only,
    )


@router.get("/listings/{listing_id}")
def listing_detail(listing_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    item = svc.get_listing_detail(listing_id, user.id, user.role == "admin")
    if not item:
        raise HTTPException(404, "Property listing not found")
    return item


@router.post("/listings", status_code=201)
def create_listing(body: ListingCreateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.create_property_and_listing(body.model_dump(), user.id)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/listings/{listing_id}")
def patch_listing(listing_id: str, body: ListingUpdateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.update_listing(listing_id, body.model_dump(exclude_unset=True), user.id, user.role == "admin")
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/listings/{listing_id}")
def remove_listing(listing_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.delete_listing(listing_id, user.id, user.role == "admin")
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/saved/{listing_id}")
def toggle_saved(listing_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    return svc.toggle_saved(listing_id, user.id)


@router.post("/properties/{property_id}/documents", status_code=201)
def add_document(property_id: str, body: DocumentRegisterIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.register_document(
            property_id, body.doc_type, body.doc_label, body.storage_path, body.mime_type, body.file_size_bytes, user.id,
        )
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/documents/{doc_id}/signed-url")
def signed_document_url(doc_id: str, user: User = Depends(current_user)) -> dict[str, str]:
    try:
        return svc.get_document_signed_url(doc_id, user.id, user.role == "admin")
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.delete("/documents/{doc_id}")
def remove_document(doc_id: str, user: User = Depends(current_user)) -> dict[str, str]:
    try:
        return svc.delete_document(doc_id, user.id, user.role == "admin")
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/listings/{listing_id}/enquiries", status_code=201)
def submit_enquiry(listing_id: str, body: EnquiryCreateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.create_enquiry(listing_id, user.id, user.full_name, body.model_dump())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/enquiries/{enquiry_id}")
def respond_enquiry(enquiry_id: str, body: EnquiryUpdateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.update_enquiry(enquiry_id, user.id, user.role == "admin", body.status, body.owner_reply)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.post("/listings/{listing_id}/visits", status_code=201)
def schedule_visit(listing_id: str, body: VisitCreateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.create_visit(listing_id, user.id, body.model_dump())
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.patch("/visits/{visit_id}")
def patch_visit(visit_id: str, body: VisitUpdateIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.update_visit(visit_id, user.id, user.role == "admin", body.status, body.owner_note)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/dashboard")
def dashboard(user: User = Depends(current_user)) -> dict[str, Any]:
    return svc.my_dashboard(user.id, user.role == "admin")


@router.post("/suitability")
def suitability(body: SuitabilityIn, _: User = Depends(current_user)) -> dict[str, Any]:
    return svc.evaluate_suitability(body.soil_type, body.water_availability, body.rainfall_mm, body.terrain, body.intended_crop)


@router.get("/price-estimate")
def price_estimate(
    listing_type: str = "sale",
    state: str | None = None,
    district: str | None = None,
    area_acres: float = Query(1.0, gt=0),
    water_availability: str | None = None,
    has_road_access: bool | None = None,
    _: User = Depends(current_user),
) -> dict[str, Any]:
    return svc.estimate_price_from_comparables(listing_type, state, district, area_acres, water_availability, has_road_access)


@router.post("/listings/{listing_id}/report", status_code=201)
def report_listing(listing_id: str, body: ReportIn, user: User = Depends(current_user)) -> dict[str, Any]:
    try:
        return svc.create_report(listing_id, user.id, body.reason, body.details)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/admin/overview")
def get_admin_overview(admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    return svc.admin_overview(admin.id)


@router.post("/admin/verify")
def verify_property(body: AdminVerifyIn, admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    return svc.admin_verify_property(body.property_id, body.verification_status, body.admin_note, admin.id)


@router.post("/admin/moderate")
def moderate_listing(body: AdminModerateIn, admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    try:
        return svc.admin_moderate_listing(body.listing_id, body.action, body.reason, admin.id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/admin/report")
def update_report(body: AdminReportIn, admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    try:
        return svc.admin_update_report(body.report_id, body.status, body.admin_note, admin.id)
    except ValueError as exc:
        raise HTTPException(404, str(r_err := exc)) from exc


# ------------------------------------------------------------------ handover checklist
from datetime import date as _date  # noqa: E402

from ..services import land_handover as ho  # noqa: E402


def _ho_call(fn, *args):
    try:
        return fn(*args)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class HandoverStartIn(BaseModel):
    enquiry_id: str


class HandoverDocIn(BaseModel):
    document_id: str


class HandoverRegistrationIn(BaseModel):
    registration_no: str | None = Field(default=None, max_length=80)
    registered_on: _date | None = None
    sub_registrar_office: str | None = Field(default=None, max_length=120)
    stamp_duty_paid: float | None = Field(default=None, ge=0)
    mutation_no: str | None = Field(default=None, max_length=80)


class HandoverReviewIn(BaseModel):
    status: str = Field(..., pattern="^(verified|rejected|not_applicable)$")
    note: str = Field(default="", max_length=300)


@router.post("/handovers", status_code=201)
def start_handover(body: HandoverStartIn, user: User = Depends(current_user)) -> dict[str, Any]:
    """Owner starts a handover from an ACCEPTED enquiry (records the buyer/tenant and builds the checklist)."""
    return _ho_call(ho.start_handover, body.enquiry_id, user.id)


@router.get("/handovers")
def list_handovers(listing_id: str | None = None, open_only: bool = False, user: User = Depends(current_user)) -> list[dict]:
    return _ho_call(ho.list_handovers, user.id, user.role == "admin", listing_id, open_only)


@router.get("/handovers/{agreement_id}")
def get_handover(agreement_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    return _ho_call(ho.get_handover, agreement_id, user.id, user.role == "admin")


@router.post("/handovers/{agreement_id}/confirm")
def confirm_handover(agreement_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    return _ho_call(ho.confirm, agreement_id, user.id)


@router.post("/handovers/{agreement_id}/items/{item_code}/document")
def attach_handover_document(agreement_id: str, item_code: str, body: HandoverDocIn, user: User = Depends(current_user)) -> dict[str, Any]:
    return _ho_call(ho.attach_document, agreement_id, item_code, body.document_id, user.id)


@router.patch("/handovers/{agreement_id}/registration")
def set_handover_registration(agreement_id: str, body: HandoverRegistrationIn, user: User = Depends(current_user)) -> dict[str, Any]:
    return _ho_call(ho.set_registration, agreement_id, body.model_dump(exclude_unset=True), user.id)


@router.post("/handovers/{agreement_id}/items/{item_code}/review")
def review_handover_item(agreement_id: str, item_code: str, body: HandoverReviewIn,
                         admin: User = Depends(require_role("admin"))) -> dict[str, Any]:
    return _ho_call(ho.review_item, agreement_id, item_code, body.status, body.note, admin.id)


@router.post("/handovers/{agreement_id}/cancel")
def cancel_handover(agreement_id: str, user: User = Depends(current_user)) -> dict[str, Any]:
    return _ho_call(ho.cancel, agreement_id, user.id, user.role == "admin")
