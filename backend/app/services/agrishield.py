"""AgriShield — Predictive Agricultural Risk Management Service (Farmer Portal Only).

Combines verified free data sources:
  - Open-Meteo Forecast & Historical Archive APIs (CC BY 4.0 attribution)
  - Open-Meteo Geocoding + existing Postgres `markets` fallback when GPS denied
  - NASA POWER Agroclimatology API (surface soil wetness & solar irradiance, public domain)
  - Copernicus Sentinel-2 L2A STAC via Microsoft Planetary Computer (overpass & cloud cover)

Strict Integrity Rules:
  - Never fabricates weather forecasts, satellite metrics, or direct soil sensor readings.
  - Clearly distinguishes Forecast vs Historical Observations vs Modelled Soil Estimates
    vs Satellite Indicators vs Manual Field Observations.
  - Only generates risk alerts when forecast + crop/soil/location data is available;
    alerts represent potential weather risks, never guaranteed disease or crop damage.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import json
import math
from typing import Any

import httpx

from ..db import service_tx

GROWTH_STAGES = (
    "seedling",
    "vegetative",
    "flowering",
    "fruiting_grain_fill",
    "maturity_harvest",
    "post_harvest",
)

SEVERITY_RANK = {"Low": 1, "Moderate": 2, "High": 3, "Critical": 4}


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
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    return str(v)


def _loc_key(lat: float, lng: float) -> str:
    return f"{round(float(lat), 2)}:{round(float(lng), 2)}"


def _resolve_coordinates(cur, state: str, district: str, village: str = "", lat: float | None = None, lng: float | None = None) -> tuple[float | None, float | None, str]:
    """Resolve farm coordinates cleanly when GPS is unavailable or denied."""
    if lat is not None and lng is not None:
        return float(lat), float(lng), "gps"

    # 1. Try existing Postgres markets table for matching district / state centroid
    if district:
        cur.execute("select lat, lng from markets where lower(district) = lower(%s) and lat is not null and lng is not null limit 1", (district.strip(),))
        m = cur.fetchone()
        if m:
            return float(m["lat"]), float(m["lng"]), "geocoded"

    # 2. Try free Open-Meteo Geocoding API
    for query in [x for x in (village, district, state) if x and x.strip()]:
        try:
            r = httpx.get(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={"name": query.strip(), "count": 5, "countryCode": "IN"},
                timeout=8,
            )
            if r.status_code == 200:
                results = r.json().get("results") or []
                match = next((x for x in results if state.lower() in (x.get("admin1") or "").lower()), results[0] if results else None)
                if match:
                    return float(match["latitude"]), float(match["longitude"]), "geocoded"
        except Exception:
            pass

    if state:
        cur.execute("select avg(lat) as lat, avg(lng) as lng from markets where lower(state) = lower(%s) and lat is not null", (state.strip(),))
        s = cur.fetchone()
        if s and s["lat"] is not None:
            return float(s["lat"]), float(s["lng"]), "geocoded"

    return None, None, "manual"


def ensure_default_farm(farmer_id: str) -> list[dict[str, Any]]:
    """Reuse existing profiles + farmer_profiles location automatically on first visit."""
    with service_tx() as cur:
        cur.execute("select * from agrishield_farms where farmer_id = %s::uuid order by is_default desc, created_at asc", (farmer_id,))
        farms = cur.fetchall()
        if not farms:
            cur.execute("""
                select p.full_name, p.state, p.district, p.village,
                       f.lat, f.lng, f.irrigation, f.land_acres, f.crops, f.farming_type
                  from profiles p
                  left join farmer_profiles f on f.id = p.id
                 where p.id = %s::uuid
            """, (farmer_id,))
            prof = cur.fetchone()
            if prof and (prof.get("district") or prof.get("state")):
                st = prof.get("state") or "Karnataka"
                dt_name = prof.get("district") or "Shivamogga"
                vil = prof.get("village") or ""
                lat, lng, loc_src = _resolve_coordinates(cur, st, dt_name, vil, prof.get("lat"), prof.get("lng"))
                loc_src = "gps" if (prof.get("lat") is not None and prof.get("lng") is not None) else ("profile" if loc_src == "geocoded" else "manual")
                irrig = prof.get("irrigation") if prof.get("irrigation") in ("rainfed", "borewell", "canal", "drip", "sprinkler", "other") else "rainfed"
                cur.execute("""
                    insert into agrishield_farms (
                      farmer_id, farm_name, state, district, village, lat, lng,
                      gps_permission_granted, location_source, irrigation_method, area_acres, is_default
                    ) values (
                      %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, true
                    ) returning *
                """, (
                    farmer_id,
                    f"{(vil or dt_name).strip()} Farm",
                    st, dt_name, vil, lat, lng,
                    prof.get("lat") is not None, loc_src, irrig, prof.get("land_acres"),
                ))
                farms = [cur.fetchone()]
        return [_clean_farm(f) for f in farms]


def _clean_farm(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(r["id"]),
        "farmer_id": str(r["farmer_id"]),
        "farm_name": r["farm_name"],
        "state": r["state"],
        "district": r["district"],
        "village": r.get("village") or "",
        "lat": _f(r.get("lat")),
        "lng": _f(r.get("lng")),
        "gps_permission_granted": bool(r.get("gps_permission_granted")),
        "location_source": r.get("location_source") or "manual",
        "soil_type": r.get("soil_type") or "unknown",
        "water_retention": r.get("water_retention") or "moderate",
        "drainage_quality": r.get("drainage_quality") or "moderate",
        "irrigation_method": r.get("irrigation_method") or "rainfed",
        "area_acres": _f(r.get("area_acres")),
        "notes": r.get("notes") or "",
        "is_default": bool(r.get("is_default")),
        "created_at": _s(r.get("created_at")),
        "updated_at": _s(r.get("updated_at")),
    }


def _clean_crop(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(r["id"]),
        "farm_id": str(r["farm_id"]),
        "farmer_id": str(r["farmer_id"]),
        "crop_id": r["crop_id"],
        "crop_name": r.get("crop_name") or r["crop_id"].replace("_", " ").title(),
        "crop_category": r.get("crop_category") or "",
        "variety": r.get("variety") or "",
        "sowing_date": _s(r.get("sowing_date")),
        "expected_harvest_date": _s(r.get("expected_harvest_date")),
        "growth_stage": r["growth_stage"],
        "irrigation_method": r.get("irrigation_method"),
        "notes": r.get("notes") or "",
        "active": bool(r.get("active")),
        "created_at": _s(r.get("created_at")),
        "updated_at": _s(r.get("updated_at")),
    }


def get_bootstrap_context(farmer_id: str) -> dict[str, Any]:
    farms = ensure_default_farm(farmer_id)
    with service_tx() as cur:
        cur.execute("""
            select p.state, p.district, p.village, p.full_name,
                   f.crops, f.irrigation, f.land_acres, f.farming_type, f.lat, f.lng
              from profiles p
              left join farmer_profiles f on f.id = p.id
             where p.id = %s::uuid
        """, (farmer_id,))
        profile_info = cur.fetchone() or {}

        cur.execute("""
            select cr.*, c.name_en as crop_name, c.category as crop_category
              from agrishield_crop_records cr
              join crops c on c.id = cr.crop_id
             where cr.farmer_id = %s::uuid and cr.active = true
             order by cr.created_at desc
        """, (farmer_id,))
        crops = [_clean_crop(r) for r in cur.fetchall()]

        cur.execute("select id, name_en, category from crops where not blocked order by name_en")
        all_crops = [{"id": r["id"], "name_en": r["name_en"], "category": r["category"]} for r in cur.fetchall()]

        cur.execute("""
            select distinct crop_id from listings
             where farmer_id = %s::uuid and status in ('active', 'sold')
               and coalesce(description, '') not like '[DEMO]%%'
        """, (farmer_id,))
        listing_crops = [r["crop_id"] for r in cur.fetchall()]

    suggested_crops = list(dict.fromkeys([*(profile_info.get("crops") or []), *listing_crops]))

    return {
        "farms": farms,
        "crops": crops,
        "profile_defaults": {
            "full_name": profile_info.get("full_name") or "",
            "state": profile_info.get("state") or "",
            "district": profile_info.get("district") or "",
            "village": profile_info.get("village") or "",
            "irrigation": profile_info.get("irrigation") or "rainfed",
            "land_acres": _f(profile_info.get("land_acres")),
            "suggested_crops": suggested_crops,
        },
        "crop_catalogue": all_crops,
    }


def create_farm(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        lat, lng, loc_src = _resolve_coordinates(
            cur,
            data["state"],
            data["district"],
            data.get("village") or "",
            data.get("lat"),
            data.get("lng"),
        )
        cur.execute("""
            insert into agrishield_farms (
              farmer_id, farm_name, state, district, village, lat, lng,
              gps_permission_granted, location_source, soil_type, water_retention,
              drainage_quality, irrigation_method, area_acres, notes, is_default
            ) values (
              %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s
            ) returning *
        """, (
            farmer_id, data["farm_name"].strip(), data["state"].strip(), data["district"].strip(),
            (data.get("village") or "").strip(), lat, lng,
            bool(data.get("gps_permission_granted") and data.get("lat") is not None), loc_src,
            data.get("soil_type") or "unknown", data.get("water_retention") or "moderate",
            data.get("drainage_quality") or "moderate", data.get("irrigation_method") or "rainfed",
            data.get("area_acres"), (data.get("notes") or "").strip(), bool(data.get("is_default", False)),
        ))
        return _clean_farm(cur.fetchone())


def update_farm(farmer_id: str, farm_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select * from agrishield_farms where id = %s::uuid and farmer_id = %s::uuid", (farm_id, farmer_id))
        ex = cur.fetchone()
        if not ex:
            raise ValueError("Farm not found")

        upd = {}
        for k in (
            "farm_name", "state", "district", "village", "lat", "lng",
            "gps_permission_granted", "soil_type", "water_retention",
            "drainage_quality", "irrigation_method", "area_acres", "notes",
        ):
            if k in data and data[k] is not None:
                upd[k] = data[k]

        if ("state" in upd or "district" in upd or "village" in upd) and ("lat" not in upd or "lng" not in upd):
            nlat, nlng, lsrc = _resolve_coordinates(
                cur,
                upd.get("state", ex["state"]),
                upd.get("district", ex["district"]),
                upd.get("village", ex["village"]),
                upd.get("lat"),
                upd.get("lng"),
            )
            upd["lat"], upd["lng"], upd["location_source"] = nlat, nlng, lsrc
        elif "lat" in upd and "lng" in upd and upd["lat"] is not None:
            upd["location_source"] = "gps"

        if upd:
            sets = ", ".join(f"{k} = %s" for k in upd)
            cur.execute(f"update agrishield_farms set {sets} where id = %s::uuid", [*upd.values(), farm_id])
        cur.execute("select * from agrishield_farms where id = %s::uuid", (farm_id,))
        return _clean_farm(cur.fetchone())


def add_crop_record(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id from agrishield_farms where id = %s::uuid and farmer_id = %s::uuid", (data["farm_id"], farmer_id))
        if not cur.fetchone():
            raise PermissionError("Farm not found for your account")
        cur.execute("select id from crops where id = %s and not blocked", (data["crop_id"],))
        if not cur.fetchone():
            raise ValueError("Invalid or unsupported crop")
        cur.execute("""
            insert into agrishield_crop_records (
              farm_id, farmer_id, crop_id, variety, sowing_date, expected_harvest_date,
              growth_stage, irrigation_method, notes
            ) values (%s::uuid, %s::uuid, %s, %s, %s::date, %s::date, %s, %s, %s)
            returning id
        """, (
            data["farm_id"], farmer_id, data["crop_id"], (data.get("variety") or "").strip(),
            data.get("sowing_date") or None, data.get("expected_harvest_date") or None,
            data.get("growth_stage") or "vegetative", data.get("irrigation_method") or None,
            (data.get("notes") or "").strip(),
        ))
        cid = cur.fetchone()["id"]
        cur.execute("""
            select cr.*, c.name_en as crop_name, c.category as crop_category
              from agrishield_crop_records cr join crops c on c.id = cr.crop_id
             where cr.id = %s
        """, (cid,))
        return _clean_crop(cur.fetchone())


def update_crop_record(farmer_id: str, record_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select * from agrishield_crop_records where id = %s::uuid and farmer_id = %s::uuid", (record_id, farmer_id))
        if not cur.fetchone():
            raise PermissionError("Crop record not found for your account")
        upd = {k: data[k] for k in ("variety", "sowing_date", "expected_harvest_date", "growth_stage", "irrigation_method", "notes", "active") if k in data and data[k] is not None}
        if upd:
            sets = ", ".join(f"{k} = %s" for k in upd)
            cur.execute(f"update agrishield_crop_records set {sets} where id = %s::uuid", [*upd.values(), record_id])
        cur.execute("""
            select cr.*, c.name_en as crop_name, c.category as crop_category
              from agrishield_crop_records cr join crops c on c.id = cr.crop_id
             where cr.id = %s::uuid
        """, (record_id,))
        return _clean_crop(cur.fetchone())


def add_soil_observation(farmer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("select id from agrishield_farms where id = %s::uuid and farmer_id = %s::uuid", (data["farm_id"], farmer_id))
        if not cur.fetchone():
            raise PermissionError("Farm not found for your account")
        cur.execute("""
            insert into agrishield_soil_observations (
              farm_id, farmer_id, observed_at, soil_moisture_pct, soil_temp_c,
              surface_condition, drainage_status, source_type, notes
            ) values (%s::uuid, %s::uuid, coalesce(%s::date, current_date), %s, %s, %s, %s, 'manual', %s)
            returning *
        """, (
            data["farm_id"], farmer_id, data.get("observed_at") or None,
            data.get("soil_moisture_pct"), data.get("soil_temp_c"),
            data.get("surface_condition") or "moist", data.get("drainage_status") or "normal",
            (data.get("notes") or "").strip(),
        ))
        r = cur.fetchone()
        return {
            "id": str(r["id"]),
            "farm_id": str(r["farm_id"]),
            "observed_at": _s(r["observed_at"]),
            "soil_moisture_pct": _f(r["soil_moisture_pct"]),
            "soil_temp_c": _f(r["soil_temp_c"]),
            "surface_condition": r["surface_condition"],
            "drainage_status": r["drainage_status"],
            "source_type": r["source_type"],
            "notes": r["notes"],
        }


def _fetch_or_cache_weather(lat: float, lng: float) -> dict[str, Any]:
    """Fetch 14-day forecast + modeled soil moisture from Open-Meteo (with DB fallback)."""
    ckey = f"forecast:{_loc_key(lat, lng)}"
    now = datetime.now(timezone.utc)
    cached = None
    with service_tx() as cur:
        cur.execute("select * from agrishield_weather_cache where cache_key = %s", (ckey,))
        cached = cur.fetchone()
        if cached and cached["fetched_at"] and (now - cached["fetched_at"]).total_seconds() < 3600:
            p = cached["payload"]
            p["from_cache"] = False
            p["source"] = cached["source_name"]
            p["issued_at"] = _s(cached["issued_at"])
            return p

    try:
        resp = httpx.get(
            "https://api.open-meteo.com/v1/forecast",
            params={
                "latitude": lat,
                "longitude": lng,
                "current": "temperature_2m,relative_humidity_2m,rain,cloud_cover,wind_speed_10m,wind_direction_10m,weather_code",
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant",
                "hourly": "soil_moisture_0_to_1cm,soil_temperature_0cm",
                "timezone": "Asia/Kolkata",
                "forecast_days": 14,
            },
            timeout=10,
        )
        resp.raise_for_status()
        raw = resp.json()
        cur_w = raw.get("current") or {}
        daily = raw.get("daily") or {}
        hourly = raw.get("hourly") or {}

        sm_vals = [x for x in (hourly.get("soil_moisture_0_to_1cm") or [])[:6] if x is not None]
        st_vals = [x for x in (hourly.get("soil_temperature_0cm") or [])[:6] if x is not None]

        days = []
        times = daily.get("time") or []
        for i, d_str in enumerate(times):
            days.append({
                "date": d_str,
                "temp_max_c": _f((daily.get("temperature_2m_max") or [None]*15)[i]),
                "temp_min_c": _f((daily.get("temperature_2m_min") or [None]*15)[i]),
                "precipitation_mm": _f((daily.get("precipitation_sum") or [0]*15)[i], 0.0),
                "rain_prob_pct": _f((daily.get("precipitation_probability_max") or [None]*15)[i]),
                "wind_max_kmh": _f((daily.get("wind_speed_10m_max") or [0]*15)[i], 0.0),
                "wind_dir_deg": _f((daily.get("wind_direction_10m_dominant") or [None]*15)[i]),
            })

        payload = {
            "available": True,
            "source": "Open-Meteo Forecast API (CC BY 4.0)",
            "issued_at": cur_w.get("time") or now.isoformat(),
            "forecast_period": f"{times[0]} to {times[-1]}" if times else "14-day window",
            "from_cache": False,
            "current": {
                "temperature_c": _f(cur_w.get("temperature_2m")),
                "humidity_pct": _f(cur_w.get("relative_humidity_2m")),
                "rain_mm": _f(cur_w.get("rain"), 0.0),
                "cloud_cover_pct": _f(cur_w.get("cloud_cover")),
                "wind_speed_kmh": _f(cur_w.get("wind_speed_10m")),
                "wind_direction_deg": _f(cur_w.get("wind_direction_10m")),
                "observed_at": cur_w.get("time"),
            },
            "daily_forecast": days,
            "modelled_soil": {
                "is_estimated_model": True,
                "source": "Open-Meteo Land-Surface Model (estimated surface 0–1 cm, NOT a physical sensor)",
                "moisture_pct": round(sm_vals[0] * 100.0, 1) if sm_vals else None,
                "temp_c": round(st_vals[0], 1) if st_vals else None,
            },
        }
        with service_tx() as cur:
            cur.execute("""
                insert into agrishield_weather_cache (cache_key, cache_kind, source_name, issued_at, fetched_at, payload)
                values (%s, 'forecast', %s, now(), now(), %s::jsonb)
                on conflict (cache_key) do update set
                  source_name = excluded.source_name, issued_at = now(), fetched_at = now(), payload = excluded.payload
            """, (ckey, payload["source"], json.dumps(payload)))
        return payload
    except Exception:
        if cached:
            p = cached["payload"]
            p["from_cache"] = True
            p["source"] = f"{cached['source_name']} (cached fallback)"
            return p
        return {
            "available": False,
            "source": "Open-Meteo Forecast API (unavailable)",
            "issued_at": None,
            "forecast_period": "",
            "from_cache": False,
            "message": "Live weather forecast could not be reached right now.",
            "current": None,
            "daily_forecast": [],
            "modelled_soil": {"is_estimated_model": True, "moisture_pct": None, "temp_c": None},
        }


def _fetch_historical_weather(lat: float, lng: float) -> dict[str, Any]:
    """Fetch past 60 days historical observations from Open-Meteo Archive API (strictly historical)."""
    ckey = f"archive:{_loc_key(lat, lng)}"
    now = datetime.now(timezone.utc)
    with service_tx() as cur:
        cur.execute("select * from agrishield_weather_cache where cache_key = %s", (ckey,))
        cached = cur.fetchone()
        if cached and cached["fetched_at"] and (now - cached["fetched_at"]).total_seconds() < 86400:
            return cached["payload"]

    today = date.today()
    start_d = (today - timedelta(days=65)).isoformat()
    end_d = (today - timedelta(days=5)).isoformat()
    try:
        r = httpx.get(
            "https://archive-api.open-meteo.com/v1/archive",
            params={
                "latitude": lat,
                "longitude": lng,
                "start_date": start_d,
                "end_date": end_d,
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum",
                "timezone": "Asia/Kolkata",
            },
            timeout=10,
        )
        r.raise_for_status()
        d = r.json().get("daily") or {}
        times = d.get("time") or []
        tmax = [x for x in (d.get("temperature_2m_max") or []) if x is not None]
        tmin = [x for x in (d.get("temperature_2m_min") or []) if x is not None]
        rain = [float(x or 0.0) for x in (d.get("precipitation_sum") or [])]

        dry_streak, cur_streak = 0, 0
        for p in rain:
            if p < 1.0:
                cur_streak += 1
                dry_streak = max(dry_streak, cur_streak)
            else:
                cur_streak = 0

        payload = {
            "available": len(times) > 0,
            "is_historical_observation": True,
            "source": "Open-Meteo ERA5 Historical Archive (CC BY 4.0)",
            "period": f"{start_d} to {end_d}",
            "days_analyzed": len(times),
            "avg_max_temp_c": round(sum(tmax) / len(tmax), 1) if tmax else None,
            "avg_min_temp_c": round(sum(tmin) / len(tmin), 1) if tmin else None,
            "total_rainfall_mm": round(sum(rain), 1),
            "avg_daily_rainfall_mm": round(sum(rain) / len(rain), 2) if rain else 0.0,
            "wet_days": sum(1 for p in rain if p >= 2.5),
            "heavy_rain_days": sum(1 for p in rain if p >= 25.0),
            "heat_days_35c": sum(1 for x in tmax if x >= 35.0),
            "longest_dry_spell_days": dry_streak,
            "series": [
                {
                    "date": times[i],
                    "temp_max_c": (d.get("temperature_2m_max") or [None]*len(times))[i],
                    "temp_min_c": (d.get("temperature_2m_min") or [None]*len(times))[i],
                    "rain_mm": rain[i] if i < len(rain) else 0.0,
                }
                for i in range(max(0, len(times) - 21), len(times))
            ],
        }
        with service_tx() as cur:
            cur.execute("""
                insert into agrishield_weather_cache (cache_key, cache_kind, source_name, issued_at, fetched_at, payload)
                values (%s, 'archive', %s, now(), now(), %s::jsonb)
                on conflict (cache_key) do update set
                  source_name = excluded.source_name, issued_at = now(), fetched_at = now(), payload = excluded.payload
            """, (ckey, payload["source"], json.dumps(payload)))
        return payload
    except Exception:
        if cached:
            return cached["payload"]
        return {
            "available": False,
            "is_historical_observation": True,
            "source": "Open-Meteo Historical Archive (unavailable)",
            "period": f"{start_d} to {end_d}",
            "days_analyzed": 0,
            "series": [],
        }


def _fetch_satellite_observations(farm_id: str, farmer_id: str, lat: float, lng: float) -> dict[str, Any]:
    """Fetch public satellite observations (Sentinel-2 L2A STAC + NASA POWER agroclimatology)."""
    today = date.today()
    s_start = (today - timedelta(days=25)).strftime("%Y%m%d")
    s_end = (today - timedelta(days=5)).strftime("%Y%m%d")

    scenes = []
    nasa_metrics = {}

    try:
        r_stac = httpx.post(
            "https://planetarycomputer.microsoft.com/api/stac/v1/search",
            json={
                "collections": ["sentinel-2-l2a"],
                "intersects": {"type": "Point", "coordinates": [lng, lat]},
                "limit": 3,
            },
            timeout=9,
        )
        if r_stac.status_code == 200:
            for feat in (r_stac.json().get("features") or []):
                props = feat.get("properties") or {}
                dt_str = (props.get("datetime") or "")[:10]
                scenes.append({
                    "scene_id": feat.get("id", ""),
                    "observed_date": dt_str,
                    "cloud_cover_pct": _f(props.get("eo:cloud_cover")),
                    "platform": props.get("platform") or "Sentinel-2",
                })
    except Exception:
        pass

    try:
        r_np = httpx.get(
            "https://power.larc.nasa.gov/api/temporal/daily/point",
            params={
                "parameters": "PRECTOTCORR,GWETTOP,ALLSKY_SFC_SW_DWN",
                "community": "AG",
                "longitude": lng,
                "latitude": lat,
                "start": s_start,
                "end": s_end,
                "format": "JSON",
            },
            timeout=10,
        )
        if r_np.status_code == 200:
            params = (r_np.json().get("properties") or {}).get("parameter") or {}
            def latest_valid(d: dict) -> tuple[str | None, float | None]:
                valid = [(k, v) for k, v in (d or {}).items() if v is not None and v > -900]
                if not valid:
                    return None, None
                k, v = valid[-1]
                return f"{k[:4]}-{k[4:6]}-{k[6:8]}", float(v)
            d_w, gwet = latest_valid(params.get("GWETTOP", {}))
            _, sw = latest_valid(params.get("ALLSKY_SFC_SW_DWN", {}))
            _, pr = latest_valid(params.get("PRECTOTCORR", {}))
            nasa_metrics = {
                "observed_date": d_w,
                "surface_wetness_index": round(gwet, 3) if gwet is not None else None,
                "solar_radiation_mj": round(sw, 2) if sw is not None else None,
                "satellite_precip_mm": round(pr, 2) if pr is not None else None,
            }
    except Exception:
        pass

    available = bool(scenes or nasa_metrics.get("observed_date"))
    if available:
        obs_date = (scenes[0]["observed_date"] if scenes and scenes[0].get("observed_date") else None) or nasa_metrics.get("observed_date") or today.isoformat()
        with service_tx() as cur:
            cur.execute("""
                insert into agrishield_satellite_observations (
                  farm_id, farmer_id, scene_id, satellite_source, observed_date,
                  cloud_cover_pct, surface_wetness_index, solar_radiation_mj,
                  precipitation_mm, is_satellite_estimate, summary, raw_meta
                ) values (%s::uuid, %s::uuid, %s, %s, %s::date, %s, %s, %s, %s, true, %s, %s::jsonb)
                on conflict (farm_id, satellite_source, observed_date, scene_id) do nothing
            """, (
                farm_id, farmer_id,
                scenes[0]["scene_id"] if scenes else "NASA-POWER-DAILY",
                "Copernicus Sentinel-2 L2A + NASA POWER",
                obs_date,
                scenes[0]["cloud_cover_pct"] if scenes else None,
                nasa_metrics.get("surface_wetness_index"),
                nasa_metrics.get("solar_radiation_mj"),
                nasa_metrics.get("satellite_precip_mm"),
                "Satellite-derived surface wetness and Sentinel-2 optical overpass indicator.",
                json.dumps({"scenes": scenes, "nasa": nasa_metrics}),
            ))

    return {
        "available": available,
        "is_satellite_estimate": True,
        "sources": [
            "Copernicus Sentinel-2 L2A via Microsoft Planetary Computer (Open/CC0)",
            "NASA/POWER Agroclimatology Daily Grid (Public Domain)",
        ],
        "latest_sentinel_scenes": scenes,
        "nasa_agro": nasa_metrics,
        "disclaimer": "Satellite observations provide environmental indicators (surface wetness index, solar energy, optical cloud cover) and are NOT direct field soil measurements or guaranteed disease detections.",
    }


def _evaluate_crop_risks(
    farm: dict[str, Any],
    crop: dict[str, Any],
    weather: dict[str, Any],
    historical: dict[str, Any],
    latest_manual_soil: dict[str, Any] | None,
    satellite: dict[str, Any] | None,
) -> dict[str, Any]:
    """Evaluate all 11 crop-specific agricultural weather risks with actionable steps."""
    if not weather.get("available") or not weather.get("daily_forecast"):
        return {
            "crop_record_id": crop["id"],
            "crop_id": crop["crop_id"],
            "crop_name": crop["crop_name"],
            "growth_stage": crop["growth_stage"],
            "sufficient_data": False,
            "overall_severity": "Low",
            "risks": [],
            "message": "Risk assessment requires live weather forecast data and farm location coordinates.",
        }

    days = weather["daily_forecast"]
    cur_w = weather.get("current") or {}
    d48_rain = sum(d.get("precipitation_mm") or 0.0 for d in days[:2])
    d7_rain = sum(d.get("precipitation_mm") or 0.0 for d in days[:7])
    d14_rain = sum(d.get("precipitation_mm") or 0.0 for d in days[:14])
    max_daily_rain = max((d.get("precipitation_mm") or 0.0) for d in days[:7])
    max_rain_prob = max((d.get("rain_prob_pct") or 0.0) for d in days[:5])
    max_temp_7 = max((d.get("temp_max_c") or 0.0) for d in days[:7])
    min_temp_7 = min((d.get("temp_min_c") or 99.0) for d in days[:7])
    max_wind_7 = max((d.get("wind_max_kmh") or 0.0) for d in days[:7])
    cur_hum = _f(cur_w.get("humidity_pct"), 55.0) or 55.0

    stage = crop["growth_stage"]
    crop_label = crop["crop_name"]
    crop_id = crop["crop_id"]
    soil_type = farm.get("soil_type") or "unknown"
    drainage = farm.get("drainage_quality") or "moderate"
    irrig = crop.get("irrigation_method") or farm.get("irrigation_method") or "rainfed"
    loc_label = ", ".join(x for x in (farm.get("village"), farm.get("district"), farm.get("state")) if x)

    # Soil moisture basis (explicitly mark manual vs modelled!)
    manual_moist = _f(latest_manual_soil.get("soil_moisture_pct")) if latest_manual_soil else None
    manual_cond = latest_manual_soil.get("surface_condition") if latest_manual_soil else None
    modelled_moist = _f((weather.get("modelled_soil") or {}).get("moisture_pct"))
    eff_moist = manual_moist if manual_moist is not None else modelled_moist
    soil_basis = "measured field observation" if latest_manual_soil else "estimated model surface reading (not measured)"

    harvest_dt = None
    if crop.get("expected_harvest_date"):
        try:
            harvest_dt = date.fromisoformat(str(crop["expected_harvest_date"])[:10])
        except ValueError:
            pass
    near_harvest = stage in ("maturity_harvest", "post_harvest") or (
        harvest_dt is not None and -2 <= (harvest_dt - date.today()).days <= 7
    )

    hist_avg_rain_7 = ((historical.get("avg_daily_rainfall_mm") or 0.0) * 7.0) if historical.get("available") else None
    hist_dry_spell = historical.get("longest_dry_spell_days") or 0

    risks: list[dict[str, Any]] = []

    def add_risk(
        rtype: str,
        title: str,
        severity: str,
        period: str,
        reason: str,
        actions: list[str],
    ) -> None:
        risks.append({
            "risk_type": rtype,
            "title": title,
            "severity": severity,
            "affected_crop": crop_label,
            "farm_location": loc_label,
            "growth_stage": stage,
            "forecast_period": period,
            "reason": reason,
            "recommended_actions": actions,
            "forecast_source": weather["source"],
            "issued_at": weather.get("issued_at"),
        })

    # 1. Heavy Rainfall
    if max_daily_rain >= 25.0 or d48_rain >= 35.0:
        sev = "Critical" if (max_daily_rain >= 65.0 or d48_rain >= 90.0 or (near_harvest and d48_rain >= 45.0)) else "High" if d48_rain >= 45.0 or max_daily_rain >= 35.0 else "Moderate"
        hist_note = f" vs recent 60-day weekly norm {hist_avg_rain_7:.1f} mm" if hist_avg_rain_7 is not None else ""
        add_risk(
            "heavy_rainfall",
            f"Heavy Rainfall Alert — {crop_label}",
            sev,
            "Next 48–72 hours",
            f"Up to {d48_rain:.1f} mm rain forecast over 48 hours (peak {max_daily_rain:.1f} mm/day{hist_note}) while {crop_label} is at {stage.replace('_', ' ')} stage.",
            [
                "Check and clear field drainage bunds and outlet channels before rain begins.",
                "Review harvesting schedule and delay fertilizer/pesticide spraying during wet spells." if not near_harvest else "Consider harvesting mature produce earlier and securing dry storage arrangements.",
            ],
        )

    # 2. Flooding & Waterlogging
    sat_soil = manual_cond in ("saturated", "waterlogged") or (eff_moist is not None and eff_moist >= 42.0) or (satellite and ((satellite.get("nasa_agro") or {}).get("surface_wetness_index") or 0) >= 0.78)
    if (d7_rain >= 60.0 and (drainage == "poor" or soil_type in ("clay", "black"))) or (d48_rain >= 30.0 and sat_soil):
        sev = "Critical" if (drainage == "poor" and d7_rain >= 90.0) else "High"
        add_risk(
            "flooding_waterlogging",
            f"Waterlogging Risk — {crop_label}",
            sev,
            "Next 3–7 days",
            f"{d7_rain:.1f} mm forecast rain combined with {drainage} drainage / {soil_type} soil and current {soil_basis} increases root-zone stagnation risk.",
            [
                "Inspect and deepen perimeter trenches to prevent standing water around roots.",
                "Pause irrigation immediately and monitor root/collar areas after rainfall.",
            ],
        )

    # 3. Drought Conditions
    if d14_rain <= 3.0 and max_rain_prob <= 25.0 and (irrig == "rainfed" or manual_cond in ("dry", "cracked") or (eff_moist is not None and eff_moist <= 14.0)):
        sev = "High" if (irrig == "rainfed" and hist_dry_spell >= 14) else "Moderate"
        add_risk(
            "drought_conditions",
            f"Dry Spell & Moisture Deficit Risk — {crop_label}",
            sev,
            "Next 7–14 days",
            f"Only {d14_rain:.1f} mm rain expected over 14 days (longest recent historical dry streak: {hist_dry_spell} days) with {irrig} setup ({soil_basis}).",
            [
                "Check root-zone moisture manually and review protective irrigation scheduling.",
                "Apply crop residue mulch between rows to reduce surface evaporation.",
            ],
        )

    # 4 & 5. High Temperatures / Heat Stress
    heat_sensitive = stage in ("flowering", "fruiting_grain_fill", "seedling") or crop_id in ("tomato", "wheat", "potato", "onion", "peas", "cabbage")
    if max_temp_7 >= 35.0:
        sev = "Critical" if max_temp_7 >= 42.0 else "High" if (max_temp_7 >= 38.0 or heat_sensitive) else "Moderate"
        add_risk(
            "heat_stress" if heat_sensitive else "high_temperatures",
            f"Heat Stress Alert — {crop_label}" if heat_sensitive else f"High Temperature Advisory — {crop_label}",
            sev,
            "Next 5–7 days",
            f"Maximum temperatures up to {max_temp_7:.1f}°C forecast while {crop_label} is in {stage.replace('_', ' ')} stage ({soil_basis}).",
            [
                "Monitor soil moisture closely and schedule light irrigation during cooler morning/evening hours.",
                "Avoid midday foliar sprays and inspect blossoms/fruit set for heat stress.",
            ],
        )

    # 6 & 7. Cold Wave & Frost Risk
    if min_temp_7 <= 7.0:
        frost = min_temp_7 <= 2.5
        sev = "Critical" if frost else "High" if min_temp_7 <= 4.5 else "Moderate"
        add_risk(
            "frost_risk" if frost else "cold_wave",
            f"{'Frost Risk' if frost else 'Cold Temperature'} Alert — {crop_label}",
            sev,
            "Next 5–7 days",
            f"Minimum night temperature may drop to {min_temp_7:.1f}°C during {stage.replace('_', ' ')} stage.",
            [
                "Consider light evening irrigation or low-tunnel/mulch protection on sensitive seedlings or vegetables.",
                "Monitor morning leaf surfaces before sunrise for chill injury.",
            ],
        )

    # 8. Strong Winds
    tall_or_vine = crop_id in ("banana", "papaya", "tomato", "maize", "sugarcane", "grapes", "brinjal")
    if max_wind_7 >= 32.0 or (tall_or_vine and max_wind_7 >= 25.0):
        sev = "High" if max_wind_7 >= 45.0 or (tall_or_vine and max_wind_7 >= 35.0) else "Moderate"
        add_risk(
            "strong_winds",
            f"Strong Wind Alert — {crop_label}",
            sev,
            "Next 7 days",
            f"Wind gusts/speeds up to {max_wind_7:.1f} km/h forecast; {crop_label} at {stage.replace('_', ' ')} stage is vulnerable to lodging or stem snap.",
            [
                "Inspect stakes, trellises, banana props, or shade nets and tighten loose supports.",
                "Check orchards/tall stands after windy periods for fallen fruit or broken stems.",
            ],
        )

    # 9. Unfavourable Harvesting Weather
    if near_harvest and (d7_rain >= 10.0 or max_rain_prob >= 60.0):
        sev = "High" if d48_rain >= 15.0 or max_rain_prob >= 75.0 else "Moderate"
        add_risk(
            "unfavourable_harvest_weather",
            f"Harvesting Risk Alert — {crop_label}",
            sev,
            "Harvest window (next 7 days)",
            f"Rain ({d7_rain:.1f} mm / up to {max_rain_prob:.0f}% probability) overlaps with planned harvesting or maturity stage of {crop_label}.",
            [
                "Review harvesting schedules and consider harvesting ripe lots ahead of wet weather.",
                "Arrange tarpaulins, covered drying/grading space, and dry AgriMove/mandi transport.",
            ],
        )

    # 10. Potential Crop-Quality Deterioration
    if (d48_rain >= 10.0 or cur_hum >= 82.0) and stage in ("fruiting_grain_fill", "maturity_harvest", "post_harvest"):
        add_risk(
            "crop_quality_deterioration",
            f"Post-Harvest & Quality Risk — {crop_label}",
            "Moderate",
            "Next 3–5 days",
            f"High humidity ({cur_hum:.0f}%) alongside wet harvest-stage weather can elevate cracking, fungal spoilage, or moisture buildup in harvested produce.",
            [
                "Ensure harvested produce is air-dried in ventilated shade before bagging or transport.",
                "Sort out split or wet produce promptly to protect overall lot grade.",
            ],
        )

    # 11. Weather-linked Pest/Disease Favorability (never claims confirmed disease!)
    if cur_hum >= 76.0 and d7_rain >= 12.0 and max_temp_7 >= 20.0:
        add_risk(
            "pest_disease_favorability",
            f"Humid Weather Scouting Advisory — {crop_label}",
            "Moderate",
            "Next 5 days",
            f"Warm, humid conditions ({cur_hum:.0f}% RH, {d7_rain:.1f} mm rain forecast) may favour fungal or foliar pests. Weather data alone does NOT confirm disease presence.",
            [
                "Scout lower leaves and dense canopy spots regularly during dry morning hours.",
                "Improve airflow by clearing weeds and consult an agricultural officer before applying treatments.",
            ],
        )

    # Always return a Low baseline summary if no elevated risk triggers
    if not risks:
        add_risk(
            "favorable_window",
            f"Routine Monitoring — {crop_label}",
            "Low",
            "Next 7 days",
            f"No major extreme weather threshold triggered for {crop_label} ({stage.replace('_', ' ')} stage) based on current forecast ({max_temp_7:.1f}°C max, {d7_rain:.1f} mm 7-day rain).",
            [
                "Continue routine soil moisture checks and stage-appropriate field management.",
            ],
        )

    overall = max(risks, key=lambda r: SEVERITY_RANK.get(r["severity"], 1))["severity"]
    return {
        "crop_record_id": crop["id"],
        "crop_id": crop["crop_id"],
        "crop_name": crop_label,
        "growth_stage": stage,
        "sufficient_data": True,
        "overall_severity": overall,
        "risks": risks,
        "disclaimer": "Risk assessments identify potential weather-related probabilities based on forecast, crop stage, and soil context — never guaranteed crop damage or confirmed disease.",
    }


def _persist_assessment_and_alerts(farmer_id: str, farm: dict[str, Any], crop: dict[str, Any], assessment: dict[str, Any], weather: dict[str, Any]) -> None:
    if not assessment.get("sufficient_data"):
        return
    with service_tx() as cur:
        cur.execute("""
            insert into agrishield_risk_assessments (
              farm_id, crop_record_id, farmer_id, overall_severity, risk_items,
              summary, weather_source, forecast_issued_at, forecast_period, sufficient_data
            ) values (%s::uuid, %s::uuid, %s::uuid, %s, %s::jsonb, %s, %s, now(), %s, true)
        """, (
            farm["id"], crop["id"], farmer_id, assessment["overall_severity"],
            json.dumps(assessment["risks"]),
            assessment["risks"][0]["reason"] if assessment["risks"] else "",
            weather.get("source") or "",
            weather.get("forecast_period") or "",
        ))

        today_tag = date.today().isoformat()
        for r in assessment["risks"]:
            if SEVERITY_RANK.get(r["severity"], 1) < 2:
                continue  # only emit smart alerts for Moderate/High/Critical risks (never noisy Low spam)
            dedup_key = f"{farm['id']}:{crop['id']}:{r['risk_type']}:{today_tag}"
            cur.execute("""
                insert into agrishield_alerts (
                  farm_id, crop_record_id, farmer_id, alert_dedup_key, alert_type,
                  title, affected_crop, farm_location, potential_risk, forecast_period,
                  severity, reason, recommended_actions, forecast_source, issued_at
                ) values (
                  %s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, now()
                )
                on conflict (farmer_id, alert_dedup_key) do nothing
                returning id
            """, (
                farm["id"], crop["id"], farmer_id, dedup_key, r["risk_type"],
                r["title"], r["affected_crop"], r["farm_location"], r["risk_type"].replace("_", " ").title(),
                r["forecast_period"], r["severity"], r["reason"], json.dumps(r["recommended_actions"]),
                r["forecast_source"],
            ))
            inserted = cur.fetchone()
            if inserted:
                # Notify farmer in-app cleanly using existing notification infrastructure without spamming
                cur.execute(
                    "select private.notify(%s::uuid, 'system', %s, %s, %s::jsonb)",
                    (
                        farmer_id,
                        f"[{r['severity']}] {r['title']}",
                        f"{r['reason']} Action: {r['recommended_actions'][0] if r['recommended_actions'] else ''}",
                        json.dumps({"agrishield_alert_id": str(inserted["id"]), "farm_id": farm["id"]}),
                    ),
                )


def farm_intelligence(farmer_id: str, farm_id: str | None = None, crop_record_id: str | None = None) -> dict[str, Any]:
    """Full AgriShield intelligence view for the selected farm and its registered crops."""
    ctx = get_bootstrap_context(farmer_id)
    farms = ctx["farms"]
    if not farms:
        return {
            "needs_farm_setup": True,
            "farms": [],
            "crops": [],
            "profile_defaults": ctx["profile_defaults"],
            "crop_catalogue": ctx["crop_catalogue"],
            "alerts": [],
        }

    farm = next((f for f in farms if f["id"] == farm_id), farms[0])
    farm_crops = [c for c in ctx["crops"] if c["farm_id"] == farm["id"]]

    lat, lng = farm.get("lat"), farm.get("lng")
    if lat is None or lng is None:
        with service_tx() as cur:
            lat, lng, lsrc = _resolve_coordinates(cur, farm["state"], farm["district"], farm.get("village") or "")
            if lat is not None and lng is not None:
                cur.execute("update agrishield_farms set lat = %s, lng = %s, location_source = %s where id = %s::uuid", (lat, lng, lsrc, farm["id"]))
                farm["lat"], farm["lng"], farm["location_source"] = lat, lng, lsrc

    weather = _fetch_or_cache_weather(lat, lng) if (lat is not None and lng is not None) else {
        "available": False, "source": "No coordinates available", "current": None, "daily_forecast": [],
        "modelled_soil": {"is_estimated_model": True, "moisture_pct": None, "temp_c": None},
    }
    historical = _fetch_historical_weather(lat, lng) if (lat is not None and lng is not None) else {
        "available": False, "is_historical_observation": True, "source": "Unavailable", "series": [],
    }
    satellite = _fetch_satellite_observations(farm["id"], farmer_id, lat, lng) if (lat is not None and lng is not None) else {
        "available": False, "is_satellite_estimate": True, "sources": [], "latest_sentinel_scenes": [], "nasa_agro": {},
    }

    with service_tx() as cur:
        cur.execute("""
            select * from agrishield_soil_observations
             where farm_id = %s::uuid and farmer_id = %s::uuid
             order by observed_at desc, created_at desc limit 10
        """, (farm["id"], farmer_id))
        soil_obs = [{
            "id": str(r["id"]),
            "observed_at": _s(r["observed_at"]),
            "soil_moisture_pct": _f(r["soil_moisture_pct"]),
            "soil_temp_c": _f(r["soil_temp_c"]),
            "surface_condition": r["surface_condition"],
            "drainage_status": r["drainage_status"],
            "source_type": r["source_type"],
            "notes": r["notes"],
        } for r in cur.fetchall()]

    latest_manual = next((s for s in soil_obs if s["source_type"] == "manual"), None)

    assessments = []
    target_crops = [c for c in farm_crops if not crop_record_id or c["id"] == crop_record_id]
    for c in target_crops:
        res = _evaluate_crop_risks(farm, c, weather, historical, latest_manual, satellite)
        _persist_assessment_and_alerts(farmer_id, farm, c, res, weather)
        assessments.append(res)

    with service_tx() as cur:
        cur.execute("""
            select * from agrishield_alerts
             where farmer_id = %s::uuid
             order by acknowledged asc, created_at desc limit 50
        """, (farmer_id,))
        alerts = [{
            "id": str(a["id"]),
            "farm_id": str(a["farm_id"]),
            "crop_record_id": str(a["crop_record_id"]) if a["crop_record_id"] else None,
            "alert_type": a["alert_type"],
            "title": a["title"],
            "affected_crop": a["affected_crop"],
            "farm_location": a["farm_location"],
            "potential_risk": a["potential_risk"],
            "forecast_period": a["forecast_period"],
            "severity": a["severity"],
            "reason": a["reason"],
            "recommended_actions": list(a["recommended_actions"] or []),
            "forecast_source": a["forecast_source"],
            "issued_at": _s(a["issued_at"]),
            "acknowledged": bool(a["acknowledged"]),
            "acknowledged_at": _s(a["acknowledged_at"]),
            "created_at": _s(a["created_at"]),
        } for a in cur.fetchall()]

    return {
        "needs_farm_setup": False,
        "selected_farm": farm,
        "farms": farms,
        "crops": farm_crops,
        "all_crops": ctx["crops"],
        "profile_defaults": ctx["profile_defaults"],
        "crop_catalogue": ctx["crop_catalogue"],
        "weather": weather,
        "historical": historical,
        "soil": {
            "farm_soil_type": farm["soil_type"],
            "water_retention": farm["water_retention"],
            "drainage_quality": farm["drainage_quality"],
            "irrigation_method": farm["irrigation_method"],
            "manual_observations": soil_obs,
            "modelled_estimate": weather.get("modelled_soil"),
            "disclaimer": "Manual entries reflect your field checks; weather-model soil numbers are estimated surface projections, not direct in-ground sensors.",
        },
        "satellite": satellite,
        "assessments": assessments,
        "alerts": alerts,
    }


def acknowledge_alert(farmer_id: str, alert_id: str) -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            update agrishield_alerts
               set acknowledged = true, acknowledged_at = now()
             where id = %s::uuid and farmer_id = %s::uuid
             returning id, acknowledged, acknowledged_at
        """, (alert_id, farmer_id))
        r = cur.fetchone()
        if not r:
            raise ValueError("Alert not found")
        return {"id": str(r["id"]), "acknowledged": r["acknowledged"], "acknowledged_at": _s(r["acknowledged_at"])}
