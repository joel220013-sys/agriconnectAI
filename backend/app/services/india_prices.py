"""Isolated Indian Agricultural Market Price Tracking service.

Sources:
  1. data.gov.in AGMARKNET API (resource 9ef84268-d588-465a-a308-a864a43d0070)
  2. CEDA Ashoka University AGMARKNET API v1 (https://api.ceda.ashoka.edu.in/v1)

Stores deduplicated real price history in `public.india_market_prices` only.
Never modifies `public.crops`, `public.markets`, or `public.market_prices`, and
never serves synthetic or fabricated live prices.
"""
from __future__ import annotations

import datetime as dt
import os
import re
import time
from collections import defaultdict
from statistics import mean

import httpx

from .. import config
from ..db import public_tx, service_tx

DATA_GOV_RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070"
DATA_GOV_URL = f"https://api.data.gov.in/resource/{DATA_GOV_RESOURCE_ID}"
CEDA_BASE = "https://api.ceda.ashoka.edu.in/v1"
UNAVAILABLE_MSG = "Daily Price Not Available"
SYNC_COOLDOWN_SECONDS = 300

_SYNC_CACHE: dict[tuple[str, str, str, str], float] = {}


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower())).strip()


def _parse_date(val: str) -> dt.date | None:
    s = (val or "").strip()
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return dt.datetime.strptime(s[:10], fmt).date()
        except ValueError:
            pass
    return None


def _api_keys() -> tuple[str, str]:
    dgov = config.DATA_GOV_API_KEY or os.environ.get("DATA_GOV_API_KEY", "").strip()
    ceda = os.environ.get("CEDA_API_KEY", "").strip()
    return dgov, ceda


def api_sources_status() -> dict:
    dgov, ceda = _api_keys()
    with public_tx() as cur:
        cur.execute("""
            select count(*) as total_records,
                   count(distinct crop_id) filter (where crop_id is not null) as tracked_crops,
                   count(distinct state) as tracked_states,
                   count(distinct market) as tracked_markets,
                   min(price_date) as earliest_date,
                   max(price_date) as latest_date,
                   max(fetched_at) as last_synced_at
              from public.india_market_prices
        """)
        st = cur.fetchone() or {}
    return {
        "sources_configured": {
            "data_gov_in": bool(dgov),
            "ceda": bool(ceda),
        },
        "any_api_configured": bool(dgov or ceda),
        "total_records": int(st.get("total_records") or 0),
        "tracked_crops": int(st.get("tracked_crops") or 0),
        "tracked_states": int(st.get("tracked_states") or 0),
        "tracked_markets": int(st.get("tracked_markets") or 0),
        "earliest_date": st["earliest_date"].isoformat() if st.get("earliest_date") else None,
        "latest_date": st["latest_date"].isoformat() if st.get("latest_date") else None,
        "last_synced_at": st["last_synced_at"].isoformat() if st.get("last_synced_at") else None,
    }


def _load_crop_matcher() -> dict[str, str]:
    """Map normalized official names and catalogue aliases to existing crops.id (read-only)."""
    idx: dict[str, str] = {}
    with public_tx() as cur:
        cur.execute("select id, name_en, aliases from public.crops order by india_rank nulls last, id")
        for r in cur.fetchall():
            cid = r["id"]
            idx.setdefault(_norm(cid.replace("_", " ")), cid)
            idx.setdefault(_norm(r["name_en"]), cid)
            for alias in r.get("aliases") or []:
                na = _norm(alias)
                if na:
                    idx.setdefault(na, cid)
    return idx


def match_crop_id(commodity_name: str, matcher: dict[str, str] | None = None) -> str | None:
    """Resolve an AGMARKNET/CEDA commodity string to an existing crops.id without modifying the catalogue."""
    if not commodity_name:
        return None
    idx = matcher if matcher is not None else _load_crop_matcher()
    candidates = [_norm(commodity_name)]
    # Handle strings like "Bengal Gram(Gram)(Whole)" or "Bhindi(Ladies Finger)"
    base = re.sub(r"\([^)]*\)", " ", commodity_name)
    candidates.append(_norm(base))
    for part in re.findall(r"\(([^)]+)\)", commodity_name):
        candidates.append(_norm(part))
    for c in candidates:
        if c and c in idx:
            return idx[c]
    # Prefix / word boundary match on base name
    nb = _norm(base)
    if nb:
        first_word = nb.split(" ")[0]
        if len(first_word) >= 4 and first_word in idx:
            return idx[first_word]
    return None


def catalogue_search(q: str = "", category: str = "", only_with_prices: bool = False, limit: int = 60) -> list[dict]:
    """Search existing 1,253-crop catalogue cleanly with live availability indicator (read-only)."""
    qn = f"%{q.strip()}%" if q.strip() else None
    cat = category.strip() or None
    with public_tx() as cur:
        cur.execute("""
            with latest_dates as (
              select crop_id, max(price_date) as latest_date, count(distinct market) as market_count
                from public.india_market_prices
               where crop_id is not null
               group by crop_id
            ),
            real_latest as (
              select ld.crop_id, ld.latest_date, ld.market_count,
                     round(avg(imp.modal_price), 2) as latest_modal_price
                from latest_dates ld
                join public.india_market_prices imp
                  on imp.crop_id = ld.crop_id and imp.price_date = ld.latest_date
               group by ld.crop_id, ld.latest_date, ld.market_count
            )
            select c.id, c.name_en, c.category, c.default_unit, c.units, c.aliases, c.india_rank, c.blocked,
                   rl.latest_date, rl.latest_modal_price, coalesce(rl.market_count, 0) as market_count
              from public.crops c
              left join real_latest rl on rl.crop_id = c.id
             where not c.blocked
               and (%(cat)s::text is null or c.category = %(cat)s)
               and (%(q)s::text is null
                    or c.name_en ilike %(q)s
                    or c.id ilike %(q)s
                    or exists (select 1 from unnest(c.aliases) a where a ilike %(q)s))
               and (not %(only)s or rl.latest_date is not null)
             order by (rl.latest_date is not null) desc, c.india_rank asc nulls last, c.name_en asc
             limit %(lim)s
        """, {"q": qn, "cat": cat, "only": only_with_prices, "lim": max(1, min(limit, 250))})
        rows = cur.fetchall()
    return [{
        "id": r["id"],
        "name_en": r["name_en"],
        "category": r["category"],
        "default_unit": r["default_unit"],
        "units": r["units"] or [],
        "aliases": r["aliases"] or [],
        "india_rank": r["india_rank"],
        "has_real_price": r["latest_date"] is not None,
        "latest_date": r["latest_date"].isoformat() if r["latest_date"] else None,
        "latest_modal_price": float(r["latest_modal_price"]) if r["latest_modal_price"] is not None else None,
        "market_count": int(r["market_count"] or 0),
        "status_label": None if r["latest_date"] else UNAVAILABLE_MSG,
    } for r in rows]


def _upsert_price_rows(rows: list[dict]) -> int:
    """Insert verified API rows into public.india_market_prices avoiding duplicate records."""
    if not rows:
        return 0
    matcher = _load_crop_matcher()
    params = []
    for r in rows:
        cid = r.get("crop_id") or match_crop_id(r["commodity_name"], matcher)
        params.append((
            cid, r["commodity_name"][:120], (r.get("variety") or "")[:120], (r.get("grade") or "")[:60],
            r["state"][:100], r["district"][:100], r["market"][:120], r["price_date"],
            r.get("min_price"), r.get("max_price"), r["modal_price"], r.get("arrivals_tonnes"), r["source"]))
    # de-duplicate within the batch (same key twice in one statement would conflict with itself)
    params = list({(p[1], p[2], p[4], p[5], p[6], p[7], p[12]): p for p in params}.values())
    with service_tx() as cur:
        # one round-trip batch instead of one per row (thousands of rows per import)
        cur.executemany("""
                insert into public.india_market_prices
                  (crop_id, commodity_name, variety, grade, state, district, market,
                   price_date, min_price, max_price, modal_price, arrivals_tonnes, source)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (commodity_name, variety, state, district, market, price_date, source)
                do update set
                  crop_id = coalesce(excluded.crop_id, public.india_market_prices.crop_id),
                  grade = excluded.grade,
                  min_price = excluded.min_price,
                  max_price = excluded.max_price,
                  modal_price = excluded.modal_price,
                  arrivals_tonnes = coalesce(excluded.arrivals_tonnes, public.india_market_prices.arrivals_tonnes),
                  fetched_at = now()
            """, params)
    return len(params)


def _fetch_data_gov_in(api_key: str, state: str = "", district: str = "", commodity: str = "", limit: int = 500,
                      offset: int = 0, timeout: float = 45) -> list[dict]:
    params: dict[str, str | int] = {
        "api-key": api_key,
        "format": "json",
        "limit": max(1, min(limit, 2000)),
        "offset": max(0, offset),
    }
    if state.strip():
        params["filters[state]"] = state.strip()
    if district.strip():
        params["filters[district]"] = district.strip()
    if commodity.strip():
        params["filters[commodity]"] = commodity.strip()
    resp = httpx.get(DATA_GOV_URL, params=params, timeout=timeout)
    resp.raise_for_status()
    records = resp.json().get("records") or []
    out = []
    for rec in records:
        pdate = _parse_date(rec.get("arrival_date", ""))
        if not pdate:
            continue
        cname = (rec.get("commodity") or "").strip()
        st = (rec.get("state") or "").strip()
        dist = (rec.get("district") or st).strip()
        mkt = (rec.get("market") or "").strip()
        if not (cname and st and mkt):
            continue
        try:
            modal = float(rec["modal_price"])
            pmin = float(rec["min_price"]) if rec.get("min_price") not in (None, "") else modal
            pmax = float(rec["max_price"]) if rec.get("max_price") not in (None, "") else modal
        except (KeyError, TypeError, ValueError):
            continue
        if modal <= 0:
            continue
        out.append({
            "commodity_name": cname,
            "variety": (rec.get("variety") or "").strip(),
            "grade": (rec.get("grade") or "").strip(),
            "state": st,
            "district": dist,
            "market": mkt,
            "price_date": pdate,
            "min_price": round(min(pmin, modal, pmax), 2) if pmin > 0 else modal,
            "max_price": round(max(pmin, modal, pmax), 2) if pmax > 0 else modal,
            "modal_price": round(modal, 2),
            "arrivals_tonnes": None,
            "source": "data_gov_in",
        })
    return out


def _explain_data_gov_error(exc: Exception) -> str:
    """Plain-language reason, so nobody is left staring at '[Errno 111]'."""
    if isinstance(exc, httpx.ConnectError):
        return ("data.gov.in refused the connection from this server: it does not accept requests from foreign cloud "
                "servers. Refresh prices from a computer in India with: python scripts/sync_india_prices.py")
    if isinstance(exc, httpx.TimeoutException):
        return "data.gov.in did not answer in time (their service is slow or down). Please try again later."
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code in (401, 403):
            return "data.gov.in rejected the API key. Check DATA_GOV_API_KEY."
        return f"data.gov.in returned an error ({code}). Their service may be down; try again later."
    return f"data.gov.in: {exc}"


def _ceda_headers(ceda_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {ceda_key}", "x-api-key": ceda_key}


def _fetch_ceda(ceda_key: str, commodity: str = "", state: str = "", district: str = "", days: int = 30) -> list[dict]:
    """Fetch AGMARKNET daily records from CEDA API v1 when CEDA_API_KEY is configured."""
    if not commodity.strip():
        return []
    hdrs = _ceda_headers(ceda_key)
    comm_resp = httpx.get(f"{CEDA_BASE}/agmarknet/commodities", headers=hdrs, timeout=20)
    comm_resp.raise_for_status()
    comm_json = comm_resp.json()
    comm_items = comm_json if isinstance(comm_json, list) else (comm_json.get("output") or comm_json.get("data") or comm_json.get("commodities") or [])
    target = _norm(commodity)
    matched_comm = next(
        (c for c in comm_items if target == _norm(c.get("commodity_name") or c.get("name") or "") or target in _norm(c.get("commodity_name") or c.get("name") or "")),
        None,
    )
    if not matched_comm:
        return []
    cid_num = matched_comm.get("commodity_id") or matched_comm.get("id")
    cname = (matched_comm.get("commodity_name") or matched_comm.get("name") or commodity).strip()

    geo_resp = httpx.get(f"{CEDA_BASE}/agmarknet/geographies", headers=hdrs, timeout=20)
    geo_resp.raise_for_status()
    geo_json = geo_resp.json()
    geos = geo_json if isinstance(geo_json, list) else (geo_json.get("output") or geo_json.get("data") or geo_json.get("geographies") or [])
    payload: dict = {
        "commodity_id": cid_num,
        "from_date": (dt.date.today() - dt.timedelta(days=min(days, 90))).isoformat(),
        "to_date": dt.date.today().isoformat(),
    }
    if state.strip():
        st_match = next((g for g in geos if _norm(g.get("census_state_name") or g.get("state_name") or "") == _norm(state)), None)
        if st_match and (st_match.get("census_state_id") or st_match.get("state_id")):
            payload["state_id"] = st_match.get("census_state_id") or st_match.get("state_id")
    if district.strip():
        d_match = next((g for g in geos if _norm(g.get("census_district_name") or g.get("district_name") or "") == _norm(district)), None)
        if d_match and (d_match.get("census_district_id") or d_match.get("district_id")):
            payload["district_id"] = d_match.get("census_district_id") or d_match.get("district_id")

    pr = httpx.post(f"{CEDA_BASE}/agmarknet/prices", headers=hdrs, json=payload, timeout=30)
    pr.raise_for_status()
    pjson = pr.json()
    recs = pjson if isinstance(pjson, list) else (pjson.get("output") or pjson.get("data") or [])
    out = []
    for r in recs:
        pdate = _parse_date(str(r.get("date") or r.get("t_date") or ""))
        if not pdate:
            continue
        try:
            modal = float(r.get("modal_price") or r.get("p_modal") or 0)
            pmin = float(r.get("min_price") or r.get("p_min") or modal)
            pmax = float(r.get("max_price") or r.get("p_max") or modal)
        except (TypeError, ValueError):
            continue
        if modal <= 0:
            continue
        out.append({
            "commodity_name": cname,
            "variety": (r.get("variety") or "").strip(),
            "grade": (r.get("grade") or "").strip(),
            "state": (r.get("state_name") or r.get("census_state_name") or state or "India").strip(),
            "district": (r.get("district_name") or r.get("census_district_name") or district or state or "All").strip(),
            "market": (r.get("market_name") or "District Aggregate").strip(),
            "price_date": pdate,
            "min_price": round(pmin, 2),
            "max_price": round(pmax, 2),
            "modal_price": round(modal, 2),
            "arrivals_tonnes": float(r["arrivals"]) if r.get("arrivals") is not None else None,
            "source": "ceda",
        })
    return out


def sync_live_prices(state: str = "", district: str = "", commodity: str = "", limit: int = 500, force: bool = False) -> dict:
    """Sync live mandi data from configured free Indian APIs into public.india_market_prices."""
    dgov_key, ceda_key = _api_keys()
    if not dgov_key and not ceda_key:
        return {
            "status": "api_key_missing",
            "synced": 0,
            "sources_configured": {"data_gov_in": False, "ceda": False},
            "message": "No free API key configured in .env (DATA_GOV_API_KEY or CEDA_API_KEY). Add a free key to fetch live market prices.",
        }

    cache_key = (_norm(state), _norm(district), _norm(commodity), str(limit))
    now = time.monotonic()
    if not force and cache_key in _SYNC_CACHE and (now - _SYNC_CACHE[cache_key]) < SYNC_COOLDOWN_SECONDS:
        return {
            "status": "cached",
            "synced": 0,
            "sources_configured": {"data_gov_in": bool(dgov_key), "ceda": bool(ceda_key)},
            "message": "Recently synced. Showing saved database records.",
        }

    rows: list[dict] = []
    errors: list[str] = []
    used_sources: list[str] = []

    if dgov_key:
        try:
            drows = _fetch_data_gov_in(dgov_key, state=state, district=district, commodity=commodity, limit=limit)
            rows.extend(drows)
            used_sources.append("data_gov_in")
        except Exception as exc:
            errors.append(_explain_data_gov_error(exc))

    if ceda_key and (not rows or commodity.strip()):
        try:
            crows = _fetch_ceda(ceda_key, commodity=commodity, state=state, district=district)
            rows.extend(crows)
            if crows:
                used_sources.append("ceda")
        except Exception as exc:
            errors.append(f"CEDA: {exc}")

    inserted = _upsert_price_rows(rows)
    if inserted > 0 or not errors:
        _SYNC_CACHE[cache_key] = now

    return {
        "status": "synced" if inserted > 0 else ("error" if errors else "no_records"),
        "synced": inserted,
        "fetched": len(rows),
        "used_sources": used_sources,
        "sources_configured": {"data_gov_in": bool(dgov_key), "ceda": bool(ceda_key)},
        "errors": errors,
        "message": f"Synced {inserted} verified mandi price records." if inserted else ("; ".join(errors) or UNAVAILABLE_MSG),
    }


def _resolve_crop(crop_id: str) -> dict | None:
    with public_tx() as cur:
        cur.execute("select id, name_en, category, default_unit, aliases from public.crops where id = %s", (crop_id,))
        row = cur.fetchone()
    if not row:
        return None
    return {
        "id": row["id"],
        "name_en": row["name_en"],
        "category": row["category"],
        "default_unit": row["default_unit"],
        "aliases": row["aliases"] or [],
    }


def _query_saved_rows(crop: dict, state: str = "", district: str = "", market: str = "", days: int = 365) -> list[dict]:
    """The history window ends at the newest REAL price available for these filters (not today):
    sources such as CEDA publish with a delay, and a window anchored to today would hide them.
    Every row keeps its real date, which the page shows."""
    params = {"cid": crop["id"], "name": crop["name_en"], "st": state.strip() or None,
              "dist": district.strip() or None, "mkt": market.strip() or None}
    with public_tx() as cur:
        cur.execute("""
            select max(price_date) as d from public.india_market_prices
             where (crop_id = %(cid)s or lower(commodity_name) = lower(%(name)s))
               and (%(st)s::text is null or state = %(st)s)
               and (%(dist)s::text is null or district = %(dist)s)
               and (%(mkt)s::text is null or market = %(mkt)s)""", params)
        newest = (cur.fetchone() or {}).get("d") or dt.date.today()
    cutoff = newest - dt.timedelta(days=max(7, min(days, 730)))
    with public_tx() as cur:
        cur.execute("""
            select id, crop_id, commodity_name, variety, grade, state, district, market,
                   price_date, min_price, max_price, modal_price, arrivals_tonnes, source, fetched_at
              from public.india_market_prices
             where (crop_id = %(cid)s or lower(commodity_name) = lower(%(name)s))
               and price_date >= %(cutoff)s
               and (%(st)s::text is null or state = %(st)s)
               and (%(dist)s::text is null or district = %(dist)s)
               and (%(mkt)s::text is null or market = %(mkt)s)
             order by price_date asc, state asc, district asc, market asc
        """, {**params, "cutoff": cutoff})
        return cur.fetchall()


def _cascade_filters(crop: dict, state: str = "", district: str = "") -> dict:
    with public_tx() as cur:
        cur.execute("""
            select distinct state from public.india_market_prices
             where crop_id = %(cid)s or lower(commodity_name) = lower(%(name)s)
             order by state
        """, {"cid": crop["id"], "name": crop["name_en"]})
        states = [r["state"] for r in cur.fetchall()]

        cur.execute("""
            select distinct district from public.india_market_prices
             where (crop_id = %(cid)s or lower(commodity_name) = lower(%(name)s))
               and (%(st)s::text is null or state = %(st)s)
             order by district
        """, {"cid": crop["id"], "name": crop["name_en"], "st": state.strip() or None})
        districts = [r["district"] for r in cur.fetchall()]

        cur.execute("""
            select distinct market from public.india_market_prices
             where (crop_id = %(cid)s or lower(commodity_name) = lower(%(name)s))
               and (%(st)s::text is null or state = %(st)s)
               and (%(dist)s::text is null or district = %(dist)s)
             order by market
        """, {"cid": crop["id"], "name": crop["name_en"], "st": state.strip() or None, "dist": district.strip() or None})
        markets = [r["market"] for r in cur.fetchall()]

    return {"states": states, "districts": districts, "markets": markets}


def compute_price_delta(current: float | None, previous: float | None) -> tuple[float | None, float | None]:
    """Compute exact absolute change and percentage change between current and previous prices."""
    if current is None or previous is None or previous <= 0:
        return None, None
    diff = round(float(current) - float(previous), 2)
    pct = round(100.0 * diff / float(previous), 2)
    return diff, pct


def _aggregate_series(rows: list[dict], period: str) -> list[dict]:
    """Build daily, weekly, or monthly series strictly from saved observations."""
    buckets: dict[str, dict] = {}
    for r in rows:
        d: dt.date = r["price_date"]
        modal = float(r["modal_price"])
        pmin = float(r["min_price"]) if r.get("min_price") is not None else modal
        pmax = float(r.get("max_price")) if r.get("max_price") is not None else modal
        if period == "weekly":
            week_start = d - dt.timedelta(days=d.weekday())
            key = week_start.isoformat()
            label = f"{week_start.isoformat()}"
        elif period == "monthly":
            key = d.strftime("%Y-%m")
            label = key
        else:
            key = d.isoformat()
            label = key
        b = buckets.setdefault(key, {"key": key, "label": label, "modals": [], "mins": [], "maxs": [], "markets": set()})
        b["modals"].append(modal)
        b["mins"].append(pmin)
        b["maxs"].append(pmax)
        b["markets"].add((r["state"], r["market"]))

    series = []
    for k in sorted(buckets):
        b = buckets[k]
        series.append({
            "period": k,
            "label": b["label"],
            "modal_price": round(mean(b["modals"]), 2),
            "min_price": round(min(b["mins"]), 2),
            "max_price": round(max(b["maxs"]), 2),
            "observations": len(b["modals"]),
            "market_count": len(b["markets"]),
        })
    return series


def build_tracker_payload(
    crop_id: str,
    state: str = "",
    district: str = "",
    market: str = "",
    period: str = "daily",
    days: int = 180,
) -> dict:
    """Assemble current metrics, historical series, and mandi comparisons from real records."""
    crop = _resolve_crop(crop_id)
    dgov, ceda = _api_keys()
    src_cfg = {"data_gov_in": bool(dgov), "ceda": bool(ceda)}
    if not crop:
        return {
            "available": False,
            "unavailable_label": UNAVAILABLE_MSG,
            "error": f"Crop '{crop_id}' not found in agricultural catalogue.",
            "crop": None,
            "filters": {"states": [], "districts": [], "markets": []},
            "summary": None,
            "series": [],
            "records": [],
            "comparison": [],
            "sources_configured": src_cfg,
            "attributions": [],
        }

    period_norm = period if period in ("daily", "weekly", "monthly") else "daily"
    filters = _cascade_filters(crop, state=state, district=district)
    rows = _query_saved_rows(crop, state=state, district=district, market=market, days=days)

    if not rows:
        return {
            "available": False,
            "unavailable_label": UNAVAILABLE_MSG,
            "crop": crop,
            "filters": filters,
            "period": period_norm,
            "summary": None,
            "series": [],
            "records": [],
            "comparison": [],
            "sources_configured": src_cfg,
            "attributions": [],
        }

    dates = sorted({r["price_date"] for r in rows})
    latest_date = dates[-1]
    prev_date = dates[-2] if len(dates) >= 2 else None

    latest_rows = [r for r in rows if r["price_date"] == latest_date]
    prev_rows = [r for r in rows if prev_date and r["price_date"] == prev_date]

    cur_modal = round(mean(float(r["modal_price"]) for r in latest_rows), 2)
    cur_min = round(min(float(r["min_price"] if r.get("min_price") is not None else r["modal_price"]) for r in latest_rows), 2)
    cur_max = round(max(float(r["max_price"] if r.get("max_price") is not None else r["modal_price"]) for r in latest_rows), 2)
    prev_modal = round(mean(float(r["modal_price"]) for r in prev_rows), 2) if prev_rows else None
    diff, pct = compute_price_delta(cur_modal, prev_modal)

    # Previous price per individual mandi+variety so each row shows its exact prior delta
    by_mandi_dates: dict[tuple[str, str, str, str], dict[dt.date, float]] = defaultdict(dict)
    for r in rows:
        key = (r["state"], r["district"], r["market"], r.get("variety") or "")
        by_mandi_dates[key][r["price_date"]] = float(r["modal_price"])

    table_rows = []
    for r in latest_rows:
        key = (r["state"], r["district"], r["market"], r.get("variety") or "")
        mandi_dates = sorted(d for d in by_mandi_dates[key] if d < latest_date)
        m_prev_date = mandi_dates[-1] if mandi_dates else None
        m_prev_price = by_mandi_dates[key][m_prev_date] if m_prev_date else None
        m_diff, m_pct = compute_price_delta(float(r["modal_price"]), m_prev_price)
        table_rows.append({
            "commodity_name": r["commodity_name"],
            "variety": r.get("variety") or "",
            "grade": r.get("grade") or "",
            "state": r["state"],
            "district": r["district"],
            "market": r["market"],
            "price_date": r["price_date"].isoformat(),
            "min_price": float(r["min_price"]) if r.get("min_price") is not None else float(r["modal_price"]),
            "max_price": float(r["max_price"]) if r.get("max_price") is not None else float(r["modal_price"]),
            "modal_price": float(r["modal_price"]),
            "previous_price": m_prev_price,
            "previous_date": m_prev_date.isoformat() if m_prev_date else None,
            "price_change": m_diff,
            "pct_change": m_pct,
            "source": r["source"],
        })
    table_rows.sort(key=lambda x: x["modal_price"], reverse=True)

    # Market-to-market comparison across mandis matching crop (+ optional state/district)
    comp_source = _query_saved_rows(crop, state=state, district=district, market="", days=days)
    latest_per_market: dict[tuple[str, str, str], dict] = {}
    for r in comp_source:
        mkey = (r["state"], r["district"], r["market"])
        prev_entry = latest_per_market.get(mkey)
        if not prev_entry or r["price_date"] >= prev_entry["price_date"]:
            latest_per_market[mkey] = r
    comparison = sorted(
        [{
            "market": r["market"],
            "district": r["district"],
            "state": r["state"],
            "price_date": r["price_date"].isoformat(),
            "min_price": float(r["min_price"]) if r.get("min_price") is not None else float(r["modal_price"]),
            "max_price": float(r["max_price"]) if r.get("max_price") is not None else float(r["modal_price"]),
            "modal_price": float(r["modal_price"]),
            "source": r["source"],
        } for r in latest_per_market.values()],
        key=lambda x: x["modal_price"],
        reverse=True,
    )[:15]

    sources_seen = sorted({r["source"] for r in rows})
    attributions = []
    if "data_gov_in" in sources_seen:
        attributions.append("AGMARKNET Daily Market Prices via Open Government Data Platform India (data.gov.in)")
    if "ceda" in sources_seen:
        attributions.append("CEDA Agri Market Data (CEDA-AMD), Centre for Economic Data & Analysis, Ashoka University")

    return {
        "available": True,
        "unavailable_label": None,
        "crop": crop,
        "filters": filters,
        "period": period_norm,
        "summary": {
            "latest_date": latest_date.isoformat(),
            "previous_date": prev_date.isoformat() if prev_date else None,
            "modal_price": cur_modal,
            "min_price": cur_min,
            "max_price": cur_max,
            "previous_price": prev_modal,
            "price_change": diff,
            "pct_change": pct,
            "unit": "Rs / quintal",
            "records_on_latest_date": len(latest_rows),
            "markets_count": len({(r["state"], r["market"]) for r in rows}),
        },
        "series": _aggregate_series(rows, period_norm),
        "records": table_rows,
        "comparison": comparison,
        "sources_configured": src_cfg,
        "attributions": attributions,
    }
