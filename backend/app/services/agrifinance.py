"""AgriFinance – Smart Financial Assistance (EXCLUSIVELY FOR FARMER PORTAL).

Provides:
1. 12-category Cultivation Expense Estimator (estimated vs actual cleanly separated).
2. Verified Indian Financial Product Discovery (missing fields shown as 'Not available').
3. Transparent rule-based Product Recommender (zero credit scoring or auto-approval).
4. Multi-frequency Loan Repayment Calculator (Monthly EMI, Quarterly, Half-Yearly, Annual, Simple Interest).
5. Per-product Document Readiness Checklist (never collects raw Aadhaar/PAN/bank numbers).
6. Explicit-Consent Authorized Institution Directory & Consent Withdrawal tracking.
7. Personal Financial Planning Dashboard & Voluntary Reminders.
"""
from datetime import date, timedelta
import json
import re
from typing import Any

from ..db import service_tx

EXPENSE_CATEGORIES = (
    "seeds",
    "fertilizers",
    "pesticides_protection",
    "labour",
    "machinery_rental",
    "irrigation",
    "electricity_fuel",
    "land_preparation",
    "harvesting",
    "packaging",
    "transportation",
    "other",
)

UPFRONT_WORKING_CAP_KEYS = (
    "seeds",
    "fertilizers",
    "pesticides_protection",
    "land_preparation",
    "irrigation",
    "electricity_fuel",
)

SENSITIVE_ID_RE = re.compile(r"(?:\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b|\b[A-Z]{5}\d{4}[A-Z]\b)")

# Per-acre indicative baseline planning profiles (INR/acre for ~120d crop cycle)
_BASE_COSTS_PER_ACRE: dict[str, dict[str, float]] = {
    "grain": {
        "seeds": 1800, "fertilizers": 3200, "pesticides_protection": 1500, "labour": 6500,
        "machinery_rental": 3500, "irrigation": 1800, "electricity_fuel": 1200,
        "land_preparation": 2200, "harvesting": 3200, "packaging": 900, "transportation": 1400, "other": 800,
    },
    "pulse": {
        "seeds": 2200, "fertilizers": 2200, "pesticides_protection": 1700, "labour": 5200,
        "machinery_rental": 2600, "irrigation": 1200, "electricity_fuel": 900,
        "land_preparation": 1900, "harvesting": 2600, "packaging": 800, "transportation": 1200, "other": 600,
    },
    "oilseed": {
        "seeds": 2400, "fertilizers": 2600, "pesticides_protection": 1600, "labour": 5600,
        "machinery_rental": 2800, "irrigation": 1500, "electricity_fuel": 1000,
        "land_preparation": 2000, "harvesting": 2800, "packaging": 850, "transportation": 1300, "other": 700,
    },
    "vegetable": {
        "seeds": 4500, "fertilizers": 5200, "pesticides_protection": 4200, "labour": 11000,
        "machinery_rental": 3200, "irrigation": 2800, "electricity_fuel": 1800,
        "land_preparation": 3000, "harvesting": 4800, "packaging": 2500, "transportation": 2800, "other": 1200,
    },
    "fruit": {
        "seeds": 6000, "fertilizers": 6800, "pesticides_protection": 5000, "labour": 13500,
        "machinery_rental": 3600, "irrigation": 3500, "electricity_fuel": 2200,
        "land_preparation": 3400, "harvesting": 6200, "packaging": 3600, "transportation": 3800, "other": 1800,
    },
    "spice": {
        "seeds": 5200, "fertilizers": 4500, "pesticides_protection": 3600, "labour": 9800,
        "machinery_rental": 2800, "irrigation": 2400, "electricity_fuel": 1500,
        "land_preparation": 2600, "harvesting": 4500, "packaging": 1800, "transportation": 2200, "other": 1100,
    },
    "cash_crop": {
        "seeds": 4200, "fertilizers": 5800, "pesticides_protection": 3400, "labour": 12000,
        "machinery_rental": 4200, "irrigation": 3200, "electricity_fuel": 2100,
        "land_preparation": 3200, "harvesting": 5200, "packaging": 1200, "transportation": 2600, "other": 1400,
    },
}

_FREQ_STEP_MONTHS = {
    "monthly": 1,
    "quarterly": 3,
    "half_yearly": 6,
    "annual": 12,
}


def _f(v: Any, default: float | None = None) -> float | None:
    if v is None:
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _s(v: Any) -> str | None:
    if v is None:
        return None
    return v.isoformat() if hasattr(v, "isoformat") else str(v)


def _guard_no_sensitive_ids(text: str) -> None:
    if text and SENSITIVE_ID_RE.search(text):
        raise ValueError(
            "Do not enter Aadhaar numbers or PAN card numbers. Use checklist checkboxes only."
        )


def _normalize_expenses(raw: dict[str, Any] | None) -> dict[str, float]:
    out = {}
    src = raw or {}
    for k in EXPENSE_CATEGORIES:
        val = _f(src.get(k), 0.0) or 0.0
        out[k] = round(max(0.0, val), 2)
    return out


def estimate_cultivation_expenses(
    crop_category: str,
    farm_area: float,
    land_unit: str = "acre",
    duration_days: int = 120,
    irrigation_method: str = "rainfed",
    farming_method: str = "conventional",
    expected_production_qtl: float | None = None,
    custom_estimated: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build editable 12-category indicative expense estimates & working capital metrics."""
    area_acres = float(farm_area) * (2.47105 if land_unit == "hectare" else 1.0)
    area_hectares = area_acres / 2.47105
    base = _BASE_COSTS_PER_ACRE.get(crop_category, _BASE_COSTS_PER_ACRE["grain"])

    dur_factor = max(0.65, min(2.2, float(duration_days or 120) / 120.0))
    irrig_map = {"rainfed": 0.45, "canal": 0.85, "drip": 1.15, "sprinkler": 1.10, "borewell": 1.25}
    irrig_mult = irrig_map.get((irrigation_method or "rainfed").lower(), 1.0)
    is_organic = (farming_method or "").lower() == "organic"

    computed: dict[str, float] = {}
    for k, per_acre in base.items():
        val = per_acre * area_acres
        if k in ("labour", "irrigation", "electricity_fuel"):
            val *= dur_factor
        if k in ("irrigation", "electricity_fuel"):
            val *= irrig_mult
        if is_organic and k == "fertilizers":
            val *= 0.85
        elif is_organic and k == "pesticides_protection":
            val *= 0.65
        elif is_organic and k == "labour":
            val *= 1.12
        computed[k] = round(val, 2)

    if custom_estimated:
        for k in EXPENSE_CATEGORIES:
            if k in custom_estimated and custom_estimated[k] is not None:
                computed[k] = round(max(0.0, float(custom_estimated[k])), 2)

    total_est = round(sum(computed.values()), 2)
    working_cap = round(
        sum(computed[k] for k in UPFRONT_WORKING_CAP_KEYS)
        + 0.6 * (computed["labour"] + computed["machinery_rental"]),
        2,
    )

    return {
        "estimated_expenses": computed,
        "total_estimated_inr": total_est,
        "working_capital_inr": min(total_est, working_cap),
        "area_acres": round(area_acres, 2),
        "area_hectares": round(area_hectares, 2),
        "cost_per_acre_inr": round(total_est / area_acres, 2) if area_acres > 0 else None,
        "cost_per_hectare_inr": round(total_est / area_hectares, 2) if area_hectares > 0 else None,
        "cost_per_expected_quintal_inr": (
            round(total_est / float(expected_production_qtl), 2)
            if expected_production_qtl and float(expected_production_qtl) > 0
            else None
        ),
        "disclaimer": (
            "Planning estimate only — derived from crop category, acreage, duration, and irrigation/farming inputs. "
            "Edit any line item to match local input quotes. Generated figures are NOT guaranteed market prices."
        ),
    }


def compute_repayment(
    principal_inr: float,
    annual_rate_pct: float,
    repayment_months: int,
    repayment_frequency: str = "monthly",
    repayment_method: str = "reducing_emi",
    start_date: date | None = None,
) -> dict[str, Any]:
    """Calculate multi-frequency EMI or Simple Interest schedules with explicit assumptions."""
    p = round(float(principal_inr), 2)
    if p <= 0:
        raise ValueError("Loan amount must be positive")
    if annual_rate_pct < 0 or annual_rate_pct > 50:
        raise ValueError("Annual interest rate must be between 0% and 50%")
    if repayment_months < 1 or repayment_months > 360:
        raise ValueError("Repayment period must be between 1 and 360 months")
    if repayment_frequency not in _FREQ_STEP_MONTHS:
        raise ValueError("Invalid repayment frequency")
    if repayment_method not in ("reducing_emi", "simple_interest"):
        raise ValueError("Invalid repayment method")

    step = _FREQ_STEP_MONTHS[repayment_frequency]
    n_periods = max(1, (repayment_months + step - 1) // step)
    effective_months = n_periods * step
    periodic_rate = (float(annual_rate_pct) / 100.0) * (step / 12.0)

    schedule: list[dict[str, Any]] = []
    balance = p
    base_dt = start_date or date.today()
    total_interest = 0.0

    if repayment_method == "simple_interest":
        total_interest = round(p * (float(annual_rate_pct) / 100.0) * (repayment_months / 12.0), 2)
        base_principal_part = round(p / n_periods, 2)
        base_int_part = round(total_interest / n_periods, 2)
        instalment = round(base_principal_part + base_int_part, 2)

        for idx in range(1, n_periods + 1):
            p_part = round(balance, 2) if idx == n_periods else base_principal_part
            i_part = (
                round(total_interest - sum(row["interest_inr"] for row in schedule), 2)
                if idx == n_periods
                else base_int_part
            )
            pay = round(p_part + i_part, 2)
            closing = round(max(0.0, balance - p_part), 2)
            due = base_dt + timedelta(days=30 * step * idx)
            schedule.append({
                "period": idx,
                "due_date": due.isoformat(),
                "opening_balance_inr": round(balance, 2),
                "instalment_inr": pay,
                "principal_inr": p_part,
                "interest_inr": i_part,
                "closing_balance_inr": closing,
            })
            balance = closing
    else:
        if periodic_rate == 0:
            instalment = round(p / n_periods, 2)
        else:
            factor = (1.0 + periodic_rate) ** n_periods
            instalment = round(p * periodic_rate * factor / (factor - 1.0), 2)

        for idx in range(1, n_periods + 1):
            i_part = round(balance * periodic_rate, 2)
            p_part = round(balance, 2) if idx == n_periods else round(instalment - i_part, 2)
            pay = round(p_part + i_part, 2)
            closing = round(max(0.0, balance - p_part), 2)
            total_interest += i_part
            due = base_dt + timedelta(days=30 * step * idx)
            schedule.append({
                "period": idx,
                "due_date": due.isoformat(),
                "opening_balance_inr": round(balance, 2),
                "instalment_inr": pay,
                "principal_inr": p_part,
                "interest_inr": i_part,
                "closing_balance_inr": closing,
            })
            balance = closing

    total_interest = round(total_interest, 2)
    total_repayment = round(p + total_interest, 2)
    assumptions = (
        f"Calculated for ₹{p:,.0f} at {annual_rate_pct:.2f}% p.a. over {repayment_months} months "
        f"({n_periods} {repayment_frequency.replace('_', '-')} instalments using "
        f"{'flat simple interest over stated months' if repayment_method == 'simple_interest' else 'reducing-balance annuity formula'}; "
        f"{effective_months} effective schedule months). Excludes bank processing fees, penal interest, or subsidy timing lags. "
        "Indicative calculation only — NOT an official bank repayment schedule."
    )

    return {
        "principal_inr": p,
        "annual_rate_pct": round(float(annual_rate_pct), 3),
        "repayment_months": repayment_months,
        "repayment_frequency": repayment_frequency,
        "repayment_method": repayment_method,
        "start_date": base_dt.isoformat(),
        "number_of_instalments": n_periods,
        "instalment_inr": instalment,
        "estimated_interest_inr": total_interest,
        "total_repayment_inr": total_repayment,
        "assumptions_text": assumptions,
        "schedule": schedule,
        "disclaimer": "Calculator outputs are indicative illustrations only and do not constitute final loan terms offered by any financial institution.",
    }


def _clean_product(row: dict[str, Any], saved_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    pid = row["id"]
    sv = saved_map.get(pid)
    return {
        "id": pid,
        "institution_id": row["institution_id"],
        "institution_name": row.get("institution_name") or "",
        "institution_short_name": row.get("institution_short_name") or "",
        "authority_type": row.get("authority_type") or "",
        "regulator": row.get("regulator") or "",
        "official_website": row.get("official_website") or "",
        "contact_info": row.get("contact_info") or "Not available",
        "branch_info": row.get("branch_info") or "Not available",
        "callback_supported": bool(row.get("callback_supported")),
        "product_name": row["product_name"],
        "category": row["category"],
        "loan_purpose": row["loan_purpose"],
        "min_amount_inr": _f(row.get("min_amount_inr")),
        "max_amount_inr": _f(row.get("max_amount_inr")),
        "amount_display": row.get("amount_display") or "Not available",
        "interest_rate_min_pct": _f(row.get("interest_rate_min_pct")),
        "interest_rate_max_pct": _f(row.get("interest_rate_max_pct")),
        "interest_rate_display": row.get("interest_rate_display") or "Not available",
        "repayment_months_min": row.get("repayment_months_min"),
        "repayment_months_max": row.get("repayment_months_max"),
        "repayment_period_display": row.get("repayment_period_display") or "Not available",
        "collateral_free_upto_inr": _f(row.get("collateral_free_upto_inr")),
        "min_land_acres": _f(row.get("min_land_acres")),
        "eligibility_requirements": list(row.get("eligibility_requirements") or []),
        "required_documents": list(row.get("required_documents") or []),
        "processing_charges": row.get("processing_charges") or "Not available",
        "official_application_channel": row.get("official_application_channel") or "Not available",
        "official_apply_url": row.get("official_apply_url") or row.get("official_website") or "",
        "source_reference": row.get("source_reference") or "Not available",
        "source_url": row.get("source_url") or "",
        "last_verified_date": _s(row.get("last_verified_date")),
        "notes": row.get("notes") or "",
        "is_saved": bool(sv),
        "compare_selected": bool(sv and sv.get("compare_selected")),
    }


def _clean_budget(r: dict[str, Any]) -> dict[str, Any]:
    area = _f(r["farm_area"], 1.0) or 1.0
    unit = r["land_unit"]
    acres = area * (2.47105 if unit == "hectare" else 1.0)
    hectares = acres / 2.47105
    total_est = _f(r.get("total_estimated_inr"), 0.0) or 0.0
    total_act = _f(r.get("total_actual_inr"), 0.0) or 0.0
    exp_qtl = _f(r.get("expected_production_qtl"))
    proj_inc = _f(r.get("projected_income_inr"))
    act_inc = _f(r.get("actual_income_inr"))
    return {
        "id": str(r["id"]),
        "crop_id": r["crop_id"],
        "crop_name": r["crop_name"],
        "variety": r.get("variety") or "",
        "farm_area": area,
        "land_unit": unit,
        "state": r.get("state") or "",
        "district": r.get("district") or "",
        "village": r.get("village") or "",
        "duration_days": r.get("duration_days") or 120,
        "irrigation_method": r.get("irrigation_method") or "rainfed",
        "farming_method": r.get("farming_method") or "conventional",
        "expected_production_qtl": exp_qtl,
        "estimated_expenses": _normalize_expenses(r.get("estimated_expenses")),
        "actual_expenses": _normalize_expenses(r.get("actual_expenses")),
        "total_estimated_inr": total_est,
        "total_actual_inr": total_act,
        "working_capital_inr": _f(r.get("working_capital_inr"), 0.0) or 0.0,
        "cost_per_acre_inr": round(total_est / acres, 2) if acres > 0 else None,
        "cost_per_hectare_inr": round(total_est / hectares, 2) if hectares > 0 else None,
        "cost_per_expected_quintal_inr": round(total_est / exp_qtl, 2) if exp_qtl and exp_qtl > 0 else None,
        "projected_income_inr": proj_inc,
        "actual_income_inr": act_inc,
        "projected_net_margin_inr": round(proj_inc - total_est, 2) if proj_inc is not None else None,
        "actual_net_margin_inr": round(act_inc - total_act, 2) if act_inc is not None else None,
        "notes": r.get("notes") or "",
        "created_at": _s(r.get("created_at")),
        "updated_at": _s(r.get("updated_at")),
    }


def _fetch_catalog(cur, farmer_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    cur.execute("select * from agrifinance_institutions where active = true order by name")
    insts = [{
        "id": i["id"],
        "name": i["name"],
        "short_name": i["short_name"],
        "authority_type": i["authority_type"],
        "regulator": i["regulator"],
        "official_website": i["official_website"],
        "contact_info": i["contact_info"],
        "branch_info": i["branch_info"],
        "callback_supported": bool(i["callback_supported"]),
        "verified_source_url": i["verified_source_url"],
        "last_verified_date": _s(i["last_verified_date"]),
    } for i in cur.fetchall()]

    cur.execute(
        "select product_id, compare_selected from agrifinance_saved_products where farmer_id = %s::uuid",
        (farmer_id,),
    )
    saved_map = {r["product_id"]: r for r in cur.fetchall()}

    cur.execute("""
        select p.*, i.name as institution_name, i.short_name as institution_short_name,
               i.authority_type, i.regulator, i.official_website, i.contact_info,
               i.branch_info, i.callback_supported
          from agrifinance_products p
          join agrifinance_institutions i on i.id = p.institution_id
         where p.active = true and i.active = true
         order by p.category, p.product_name
    """)
    products = [_clean_product(r, saved_map) for r in cur.fetchall()]
    return insts, products


def list_products(
    farmer_id: str,
    category: str | None = None,
    institution_id: str | None = None,
    loan_amount: float | None = None,
    repayment_months: int | None = None,
    collateral_free_only: bool = False,
    eligibility_q: str | None = None,
) -> list[dict[str, Any]]:
    with service_tx() as cur:
        _, products = _fetch_catalog(cur, farmer_id)

    res = []
    eq = (eligibility_q or "").strip().lower()
    for p in products:
        if category and p["category"] != category:
            continue
        if institution_id and p["institution_id"] != institution_id:
            continue
        if collateral_free_only and not p["collateral_free_upto_inr"]:
            continue
        if loan_amount is not None:
            if p["min_amount_inr"] is not None and loan_amount < p["min_amount_inr"]:
                continue
            if p["max_amount_inr"] is not None and loan_amount > p["max_amount_inr"]:
                continue
        if repayment_months is not None and p["repayment_months_max"] is not None:
            if repayment_months > p["repayment_months_max"]:
                continue
        if eq:
            blob = " ".join(p["eligibility_requirements"] + [p["loan_purpose"], p["product_name"], p["notes"]]).lower()
            if eq not in blob:
                continue
        res.append(p)
    return res


def recommend_products(
    farmer_id: str,
    purpose: str = "kcc",
    required_loan_inr: float | None = None,
    estimated_cost_inr: float | None = None,
    crop_id: str | None = None,
    farm_area_acres: float | None = None,
    preferred_repayment_months: int | None = None,
    collateral_free_preferred: bool = False,
) -> dict[str, Any]:
    """Explainable informational product matches (never approves/rejects loans or computes credit scores)."""
    with service_tx() as cur:
        _, products = _fetch_catalog(cur, farmer_id)

    target_amt = required_loan_inr or estimated_cost_inr
    scored: list[tuple[int, dict[str, Any]]] = []

    for p in products:
        score = 0
        why: list[str] = []
        matched: list[str] = []
        verify: list[str] = []

        # Purpose match
        if p["category"] == purpose:
            score += 45
            why.append(f"Directly listed under the '{purpose.replace('_', ' ')}' financing category.")
            matched.append(f"Purpose matches: {p['loan_purpose']}")
        elif purpose in ("crop_loan", "kcc", "working_capital") and p["category"] in ("crop_loan", "kcc", "working_capital"):
            score += 32
            why.append("Covers short-term crop cultivation or working capital liquidity.")
            matched.append("Short-term seasonal credit / working capital fit")
        elif purpose == "warehouse" and p["category"] in ("warehouse", "infrastructure"):
            score += 28
            why.append("Supports post-harvest storage / warehouse financing.")
        elif purpose == "irrigation" and p["category"] in ("irrigation", "kcc"):
            score += 22

        if score == 0:
            continue

        # Loan amount & RBI collateral-free rule
        if target_amt is not None and target_amt > 0:
            if p["max_amount_inr"] is None:
                score += 8
                verify.append("Maximum sanctioned limit is based on bank Scale of Finance or project quotation — confirm exact limit at branch.")
            elif target_amt <= p["max_amount_inr"]:
                score += 18
                matched.append(f"Published scheme ceiling covers your ₹{target_amt:,.0f} target requirement.")
            else:
                score -= 10
                verify.append(f"Requested ₹{target_amt:,.0f} exceeds the concessional/published ₹{p['max_amount_inr']:,.0f} cap; check standard bank slabs.")

            if p["collateral_free_upto_inr"] and target_amt <= p["collateral_free_upto_inr"]:
                score += 15
                matched.append(f"Within the RBI ₹{p['collateral_free_upto_inr']:,.0f} collateral-free agricultural loan threshold.")
            elif collateral_free_preferred:
                verify.append("Collateral or security margin may apply above institutional thresholds — verify security terms with the lender.")
        elif collateral_free_preferred and p["collateral_free_upto_inr"]:
            score += 12
            matched.append(f"Offers collateral-free facility up to ₹{p['collateral_free_upto_inr']:,.0f} per RBI guidelines.")

        # Landholding threshold
        if p["min_land_acres"] is not None:
            if farm_area_acres is not None and farm_area_acres >= p["min_land_acres"]:
                score += 10
                matched.append(f"Farm area ({farm_area_acres:.2f} acres) meets minimum {p['min_land_acres']:.1f}-acre benchmark.")
            else:
                verify.append(f"Minimum {p['min_land_acres']:.1f} acres of cultivable land is typically required by institution guidelines.")

        # Repayment tenure alignment
        if preferred_repayment_months is not None:
            rmax = p["repayment_months_max"]
            if rmax is not None and preferred_repayment_months <= rmax:
                score += 10
                matched.append(f"Preferred {preferred_repayment_months}-month tenure fits published repayment window ({p['repayment_period_display']}).")
            elif rmax is None:
                verify.append("Exact repayment period varies by bank schedule — verify at official channel.")

        if p["interest_rate_display"] == "Not available" or "Not available" in p["interest_rate_display"]:
            verify.append("Official branch/MCLR-linked interest rate not uniformly published — confirm current card rate directly with the institution.")

        verify.append("Final eligibility depends on valid KYC, land/cultivation verification, and lender credit checks.")

        scored.append((score, {
            "product": p,
            "why_relevant": why,
            "matched_requirements": matched,
            "needs_verification": verify,
            "required_documents": p["required_documents"],
            "institution_contact": {
                "name": p["institution_name"],
                "official_channel": p["official_application_channel"],
                "official_website": p["official_website"],
                "contact_info": p["contact_info"],
                "branch_info": p["branch_info"],
            },
        }))

    scored.sort(key=lambda x: x[0], reverse=True)
    return {
        "matches": [item for _, item in scored[:6]],
        "inputs_considered": {
            "purpose": purpose,
            "required_loan_inr": target_amt,
            "crop_id": crop_id,
            "farm_area_acres": farm_area_acres,
            "preferred_repayment_months": preferred_repayment_months,
            "collateral_free_preferred": collateral_free_preferred,
        },
        "disclaimer": (
            "Informational matches only — NOT a loan eligibility decision, pre-approval, credit score, or offer. "
            "No personal or demographic characteristics are used. Final approval rests solely with the authorized financial institution."
        ),
    }


def save_budget(farmer_id: str, data: dict[str, Any], budget_id: str | None = None) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id, name_en, category from crops where id = %s and not blocked", (data["crop_id"],))
        crop = cur.fetchone()
        if not crop:
            raise ValueError("Invalid or unsupported crop")

        est_calc = estimate_cultivation_expenses(
            crop_category=crop["category"],
            farm_area=float(data["farm_area"]),
            land_unit=data.get("land_unit") or "acre",
            duration_days=int(data.get("duration_days") or 120),
            irrigation_method=data.get("irrigation_method") or "rainfed",
            farming_method=data.get("farming_method") or "conventional",
            expected_production_qtl=_f(data.get("expected_production_qtl")),
            custom_estimated=data.get("estimated_expenses"),
        )
        est_map = est_calc["estimated_expenses"]
        act_map = _normalize_expenses(data.get("actual_expenses"))
        total_est = round(sum(est_map.values()), 2)
        total_act = round(sum(act_map.values()), 2)
        wc_req = min(
            total_est,
            round(
                sum(est_map[k] for k in UPFRONT_WORKING_CAP_KEYS)
                + 0.6 * (est_map["labour"] + est_map["machinery_rental"]),
                2,
            ),
        )

        if budget_id:
            cur.execute("select id from agrifinance_cultivation_budgets where id = %s::uuid and farmer_id = %s::uuid", (budget_id, farmer_id))
            if not cur.fetchone():
                raise PermissionError("Budget record not found for your account")
            cur.execute("""
                update agrifinance_cultivation_budgets set
                  crop_id = %s, crop_name = %s, variety = %s, farm_area = %s, land_unit = %s,
                  state = %s, district = %s, village = %s, duration_days = %s,
                  irrigation_method = %s, farming_method = %s, expected_production_qtl = %s,
                  estimated_expenses = %s::jsonb, actual_expenses = %s::jsonb,
                  total_estimated_inr = %s, total_actual_inr = %s, working_capital_inr = %s,
                  projected_income_inr = %s, actual_income_inr = %s, notes = %s
                where id = %s::uuid and farmer_id = %s::uuid
                returning *
            """, (
                crop["id"], crop["name_en"], (data.get("variety") or "").strip(),
                data["farm_area"], data.get("land_unit") or "acre",
                (data.get("state") or "").strip(), (data.get("district") or "").strip(), (data.get("village") or "").strip(),
                int(data.get("duration_days") or 120),
                data.get("irrigation_method") or "rainfed", data.get("farming_method") or "conventional",
                data.get("expected_production_qtl"),
                json.dumps(est_map), json.dumps(act_map),
                total_est, total_act, wc_req,
                data.get("projected_income_inr"), data.get("actual_income_inr"),
                (data.get("notes") or "").strip(), budget_id, farmer_id,
            ))
        else:
            cur.execute("""
                insert into agrifinance_cultivation_budgets (
                  farmer_id, crop_id, crop_name, variety, farm_area, land_unit,
                  state, district, village, duration_days, irrigation_method, farming_method,
                  expected_production_qtl, estimated_expenses, actual_expenses,
                  total_estimated_inr, total_actual_inr, working_capital_inr,
                  projected_income_inr, actual_income_inr, notes
                ) values (
                  %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                  %s::jsonb, %s::jsonb, %s, %s, %s, %s, %s, %s
                ) returning *
            """, (
                farmer_id, crop["id"], crop["name_en"], (data.get("variety") or "").strip(),
                data["farm_area"], data.get("land_unit") or "acre",
                (data.get("state") or "").strip(), (data.get("district") or "").strip(), (data.get("village") or "").strip(),
                int(data.get("duration_days") or 120),
                data.get("irrigation_method") or "rainfed", data.get("farming_method") or "conventional",
                data.get("expected_production_qtl"),
                json.dumps(est_map), json.dumps(act_map),
                total_est, total_act, wc_req,
                data.get("projected_income_inr"), data.get("actual_income_inr"),
                (data.get("notes") or "").strip(),
            ))
        return _clean_budget(cur.fetchone())


def toggle_saved_product(farmer_id: str, product_id: str, save: bool = True, compare_selected: bool | None = None) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id from agrifinance_products where id = %s and active = true", (product_id,))
        if not cur.fetchone():
            raise ValueError("Financial product not found")
        if not save:
            cur.execute("delete from agrifinance_saved_products where farmer_id = %s::uuid and product_id = %s", (farmer_id, product_id))
            return {"product_id": product_id, "is_saved": False, "compare_selected": False}
        cur.execute("""
            insert into agrifinance_saved_products (farmer_id, product_id, compare_selected)
            values (%s::uuid, %s, %s)
            on conflict (farmer_id, product_id) do update set
              compare_selected = coalesce(%s, agrifinance_saved_products.compare_selected)
            returning product_id, compare_selected
        """, (farmer_id, product_id, bool(compare_selected), compare_selected))
        r = cur.fetchone()
        return {"product_id": r["product_id"], "is_saved": True, "compare_selected": bool(r["compare_selected"])}


def save_repayment_simulation(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    calc = compute_repayment(
        principal_inr=float(data["principal_inr"]),
        annual_rate_pct=float(data["annual_rate_pct"]),
        repayment_months=int(data["repayment_months"]),
        repayment_frequency=data.get("repayment_frequency") or "monthly",
        repayment_method=data.get("repayment_method") or "reducing_emi",
        start_date=data.get("start_date"),
    )
    with service_tx() as cur:
        cur.execute("""
            insert into agrifinance_repayment_simulations (
              farmer_id, product_id, title, principal_inr, annual_rate_pct,
              repayment_months, repayment_frequency, repayment_method, start_date,
              instalment_inr, estimated_interest_inr, total_repayment_inr,
              assumptions_text, schedule_summary
            ) values (
              %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s::date, %s, %s, %s, %s, %s::jsonb
            ) returning *
        """, (
            farmer_id,
            data.get("product_id") or None,
            (data.get("title") or "Loan repayment simulation").strip()[:120],
            calc["principal_inr"], calc["annual_rate_pct"], calc["repayment_months"],
            calc["repayment_frequency"], calc["repayment_method"], calc["start_date"],
            calc["instalment_inr"], calc["estimated_interest_inr"], calc["total_repayment_inr"],
            calc["assumptions_text"], json.dumps(calc["schedule"][:24]),
        ))
        r = cur.fetchone()
        return {
            "id": str(r["id"]),
            "product_id": r["product_id"],
            "title": r["title"],
            "principal_inr": _f(r["principal_inr"]),
            "annual_rate_pct": _f(r["annual_rate_pct"]),
            "repayment_months": r["repayment_months"],
            "repayment_frequency": r["repayment_frequency"],
            "repayment_method": r["repayment_method"],
            "start_date": _s(r["start_date"]),
            "instalment_inr": _f(r["instalment_inr"]),
            "estimated_interest_inr": _f(r["estimated_interest_inr"]),
            "total_repayment_inr": _f(r["total_repayment_inr"]),
            "assumptions_text": r["assumptions_text"],
            "schedule": list(r["schedule_summary"] or []),
            "created_at": _s(r["created_at"]),
        }


def upsert_document_checklist(farmer_id: str, product_id: str, checked_items: dict[str, bool], notes: str = "") -> dict[str, Any]:
    _guard_no_sensitive_ids(notes)
    clean_checks = {str(k)[:180]: bool(v) for k, v in (checked_items or {}).items()}
    with service_tx() as cur:
        cur.execute("select id from agrifinance_products where id = %s", (product_id,))
        if not cur.fetchone():
            raise ValueError("Financial product not found")
        cur.execute("""
            insert into agrifinance_document_checklists (farmer_id, product_id, checked_items, notes)
            values (%s::uuid, %s, %s::jsonb, %s)
            on conflict (farmer_id, product_id) do update set
              checked_items = excluded.checked_items,
              notes = excluded.notes
            returning *
        """, (farmer_id, product_id, json.dumps(clean_checks), notes.strip()))
        r = cur.fetchone()
        return {
            "id": str(r["id"]),
            "product_id": r["product_id"],
            "checked_items": dict(r["checked_items"] or {}),
            "notes": r["notes"],
            "updated_at": _s(r["updated_at"]),
        }


def record_consent_or_referral(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    if not data.get("consent_given"):
        raise ValueError("Explicit farmer consent is required before recording or sharing any information.")
    scope = [str(x).strip() for x in (data.get("consent_scope") or []) if str(x).strip()]
    if not scope:
        raise ValueError("Specify what information may be shared under consent.")
    _guard_no_sensitive_ids(data.get("purpose_note") or "")

    with service_tx() as cur:
        cur.execute("select * from agrifinance_institutions where id = %s and active = true", (data["institution_id"],))
        inst = cur.fetchone()
        if not inst:
            raise ValueError("Verified financial institution not found")

        req_type = data.get("request_type") or "official_link_visit"
        if req_type == "official_link_visit" or not inst["callback_supported"]:
            status_val = "not_integrated_redirect" if req_type == "official_link_visit" else "consent_recorded"
            note = (
                f"Consent recorded for {inst['name']}. Complete your inquiry or official application directly on {inst['official_website']} "
                "or at an authorized branch. AgriConnect AI does NOT auto-submit or approve loans."
            )
        else:
            status_val = "referral_requested"
            note = f"Consent & referral request recorded for authorized partner {inst['name']}."

        cur.execute("""
            insert into agrifinance_consents_and_referrals (
              farmer_id, institution_id, product_id, request_type, consent_given,
              consent_scope, receiving_institution_name, preferred_contact_window,
              purpose_note, status, status_note
            ) values (
              %s::uuid, %s, %s, %s, true, %s::jsonb, %s, %s, %s, %s, %s
            ) returning *
        """, (
            farmer_id, inst["id"], data.get("product_id") or None, req_type,
            json.dumps(scope), inst["name"],
            (data.get("preferred_contact_window") or "").strip(),
            (data.get("purpose_note") or "").strip(),
            status_val, note,
        ))
        r = cur.fetchone()
        return {
            "id": str(r["id"]),
            "institution_id": r["institution_id"],
            "product_id": r["product_id"],
            "request_type": r["request_type"],
            "consent_given": bool(r["consent_given"]),
            "consent_scope": list(r["consent_scope"] or []),
            "receiving_institution_name": r["receiving_institution_name"],
            "consent_recorded_at": _s(r["consent_recorded_at"]),
            "consent_withdrawn": bool(r["consent_withdrawn"]),
            "consent_withdrawn_at": _s(r["consent_withdrawn_at"]),
            "preferred_contact_window": r["preferred_contact_window"],
            "purpose_note": r["purpose_note"],
            "status": r["status"],
            "status_note": r["status_note"],
            "official_website": inst["official_website"],
        }


def withdraw_consent(farmer_id: str, record_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            update agrifinance_consents_and_referrals
               set consent_withdrawn = true,
                   consent_withdrawn_at = now(),
                   status = 'withdrawn',
                   status_note = 'Consent withdrawn by farmer. Information sharing stopped.'
             where id = %s::uuid and farmer_id = %s::uuid
             returning *
        """, (record_id, farmer_id))
        r = cur.fetchone()
        if not r:
            raise PermissionError("Consent record not found for your account")
        return {
            "id": str(r["id"]),
            "consent_withdrawn": True,
            "consent_withdrawn_at": _s(r["consent_withdrawn_at"]),
            "status": r["status"],
            "status_note": r["status_note"],
        }


def create_reminder(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            insert into agrifinance_reminders (
              farmer_id, reminder_type, title, due_date, notes, notify_in_app
            ) values (%s::uuid, %s, %s, %s::date, %s, %s)
            returning *
        """, (
            farmer_id, data["reminder_type"], data["title"].strip(),
            data.get("due_date") or None, (data.get("notes") or "").strip(),
            bool(data.get("notify_in_app")),
        ))
        r = cur.fetchone()
        if r["notify_in_app"]:
            cur.execute(
                "select private.notify(%s::uuid, 'system', %s, %s, %s::jsonb)",
                (
                    farmer_id,
                    f"AgriFinance Reminder: {r['title']}",
                    r["notes"] or f"Scheduled reminder ({r['reminder_type'].replace('_', ' ')})",
                    json.dumps({"reminder_id": str(r["id"]), "due_date": _s(r["due_date"])}),
                ),
            )
        return {
            "id": str(r["id"]),
            "reminder_type": r["reminder_type"],
            "title": r["title"],
            "due_date": _s(r["due_date"]),
            "notes": r["notes"],
            "is_completed": bool(r["is_completed"]),
            "notify_in_app": bool(r["notify_in_app"]),
            "created_at": _s(r["created_at"]),
        }


def update_reminder(farmer_id: str, reminder_id: str, is_completed: bool) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            update agrifinance_reminders
               set is_completed = %s
             where id = %s::uuid and farmer_id = %s::uuid
             returning *
        """, (is_completed, reminder_id, farmer_id))
        r = cur.fetchone()
        if not r:
            raise PermissionError("Reminder not found for your account")
        return {"id": str(r["id"]), "is_completed": bool(r["is_completed"])}


def get_dashboard(farmer_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            select p.full_name, p.state, p.district, p.village,
                   f.crops, f.irrigation, f.land_acres, f.farming_type
              from profiles p
              left join farmer_profiles f on f.id = p.id
             where p.id = %s::uuid
        """, (farmer_id,))
        prof = cur.fetchone() or {}

        cur.execute("select id, name_en, category from crops where not blocked order by name_en")
        crop_catalogue = [{"id": r["id"], "name_en": r["name_en"], "category": r["category"]} for r in cur.fetchall()]

        insts, products = _fetch_catalog(cur, farmer_id)

        cur.execute(
            "select * from agrifinance_cultivation_budgets where farmer_id = %s::uuid order by created_at desc",
            (farmer_id,),
        )
        budgets = [_clean_budget(r) for r in cur.fetchall()]

        cur.execute(
            "select * from agrifinance_repayment_simulations where farmer_id = %s::uuid order by created_at desc limit 20",
            (farmer_id,),
        )
        sims = [{
            "id": str(r["id"]),
            "product_id": r["product_id"],
            "title": r["title"],
            "principal_inr": _f(r["principal_inr"]),
            "annual_rate_pct": _f(r["annual_rate_pct"]),
            "repayment_months": r["repayment_months"],
            "repayment_frequency": r["repayment_frequency"],
            "repayment_method": r["repayment_method"],
            "start_date": _s(r["start_date"]),
            "instalment_inr": _f(r["instalment_inr"]),
            "estimated_interest_inr": _f(r["estimated_interest_inr"]),
            "total_repayment_inr": _f(r["total_repayment_inr"]),
            "assumptions_text": r["assumptions_text"],
            "schedule": list(r["schedule_summary"] or []),
            "created_at": _s(r["created_at"]),
        } for r in cur.fetchall()]

        cur.execute(
            "select * from agrifinance_document_checklists where farmer_id = %s::uuid",
            (farmer_id,),
        )
        checklists = {
            r["product_id"]: {
                "id": str(r["id"]),
                "product_id": r["product_id"],
                "checked_items": dict(r["checked_items"] or {}),
                "notes": r["notes"],
                "updated_at": _s(r["updated_at"]),
            }
            for r in cur.fetchall()
        }

        cur.execute("""
            select c.*, i.official_website
              from agrifinance_consents_and_referrals c
              join agrifinance_institutions i on i.id = c.institution_id
             where c.farmer_id = %s::uuid
             order by c.created_at desc limit 30
        """, (farmer_id,))
        consents = [{
            "id": str(r["id"]),
            "institution_id": r["institution_id"],
            "product_id": r["product_id"],
            "request_type": r["request_type"],
            "consent_given": bool(r["consent_given"]),
            "consent_scope": list(r["consent_scope"] or []),
            "receiving_institution_name": r["receiving_institution_name"],
            "consent_recorded_at": _s(r["consent_recorded_at"]),
            "consent_withdrawn": bool(r["consent_withdrawn"]),
            "consent_withdrawn_at": _s(r["consent_withdrawn_at"]),
            "preferred_contact_window": r["preferred_contact_window"],
            "purpose_note": r["purpose_note"],
            "status": r["status"],
            "status_note": r["status_note"],
            "official_website": r["official_website"],
        } for r in cur.fetchall()]

        cur.execute(
            "select * from agrifinance_reminders where farmer_id = %s::uuid order by is_completed asc, due_date asc nulls last, created_at desc",
            (farmer_id,),
        )
        reminders = [{
            "id": str(r["id"]),
            "reminder_type": r["reminder_type"],
            "title": r["title"],
            "due_date": _s(r["due_date"]),
            "notes": r["notes"],
            "is_completed": bool(r["is_completed"]),
            "notify_in_app": bool(r["notify_in_app"]),
            "created_at": _s(r["created_at"]),
        } for r in cur.fetchall()]

    saved_products = [p for p in products if p["is_saved"]]
    compare_products = [p for p in saved_products if p["compare_selected"]]

    return {
        "profile_defaults": {
            "full_name": prof.get("full_name") or "",
            "state": prof.get("state") or "",
            "district": prof.get("district") or "",
            "village": prof.get("village") or "",
            "irrigation": prof.get("irrigation") or "rainfed",
            "farming_type": prof.get("farming_type") or "conventional",
            "land_acres": _f(prof.get("land_acres"), 2.0),
            "suggested_crops": list(prof.get("crops") or []),
        },
        "crop_catalogue": crop_catalogue,
        "institutions": insts,
        "products": products,
        "budgets": budgets,
        "saved_products": saved_products,
        "compare_products": compare_products,
        "simulations": sims,
        "checklists": checklists,
        "consents": consents,
        "reminders": reminders,
        "summary": {
            "total_estimated_inr": round(sum(b["total_estimated_inr"] for b in budgets), 2),
            "total_actual_inr": round(sum(b["total_actual_inr"] for b in budgets), 2),
            "total_working_capital_inr": round(sum(b["working_capital_inr"] for b in budgets), 2),
            "total_projected_income_inr": round(sum((b["projected_income_inr"] or 0.0) for b in budgets), 2),
            "total_actual_income_inr": round(sum((b["actual_income_inr"] or 0.0) for b in budgets), 2),
            "saved_products_count": len(saved_products),
            "simulations_count": len(sims),
            "pending_reminders_count": sum(1 for rm in reminders if not rm["is_completed"]),
        },
    }
