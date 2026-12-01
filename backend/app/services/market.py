"""Market intelligence (Module 8): prices across mandis, trends, demand signals,
best-market recommendation (net of transport + mandi deductions) and forecasts."""
import math

from .. import config
from ..db import public_tx


def haversine_km(lat1, lng1, lat2, lng2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _to_quintals(quantity: float, unit: str) -> float:
    return {"kg": quantity / 100, "quintal": quantity, "tonne": quantity * 10}.get(unit, quantity)


def crop_insights(crop: str, state: str | None = None) -> dict:
    """Latest price per mandi with 7/30-day change and a demand signal."""
    with public_tx() as cur:
        cur.execute("select name_en, default_unit from crops where id = %s", (crop,))
        c = cur.fetchone()
        if not c:
            return {"error": f"Unknown crop '{crop}'"}
        cur.execute("""
            with latest as (select max(price_date) d from market_prices where crop_id = %(crop)s),
            agg as (
              select mp.market_id,
                     avg(mp.modal_price) filter (where mp.price_date > (select d from latest) - 3)  as now_p,
                     avg(mp.modal_price) filter (where mp.price_date between (select d from latest) - 10 and (select d from latest) - 7) as wk_p,
                     avg(mp.modal_price) filter (where mp.price_date between (select d from latest) - 33 and (select d from latest) - 27) as mo_p,
                     avg(mp.arrivals_tonnes) filter (where mp.price_date > (select d from latest) - 7)  as arr_now,
                     avg(mp.arrivals_tonnes) filter (where mp.price_date between (select d from latest) - 37 and (select d from latest) - 30) as arr_prev,
                     max(mp.price_date) as last_date
                from market_prices mp
               where mp.crop_id = %(crop)s and mp.price_date > (select d from latest) - 40
               group by mp.market_id)
            select m.id as market_id, m.name as market, m.state, m.district, m.lat, m.lng,
                   round(a.now_p, 0) as modal_price, a.last_date,
                   round(100 * (a.now_p - a.wk_p) / nullif(a.wk_p, 0), 1) as change_7d_pct,
                   round(100 * (a.now_p - a.mo_p) / nullif(a.mo_p, 0), 1) as change_30d_pct,
                   round(100 * (a.arr_now - a.arr_prev) / nullif(a.arr_prev, 0), 1) as arrivals_change_pct
              from agg a join markets m on m.id = a.market_id
             where a.now_p is not null and (%(state)s::text is null or m.state = %(state)s)
             order by a.now_p desc""", {"crop": crop, "state": state})
        rows = cur.fetchall()
        # where these prices come from: generated demo data vs. real Agmarknet (data.gov.in) records
        cur.execute("""select bool_or(source = 'synthetic') as demo, bool_or(source <> 'synthetic') as real
                         from market_prices where crop_id = %s""", (crop,))
        src = cur.fetchone() or {}
    for r in rows:
        r["modal_price"] = float(r["modal_price"])
        r["demand_signal"] = _demand_signal(r["change_30d_pct"], r["arrivals_change_pct"])
    avg = round(sum(r["modal_price"] for r in rows) / len(rows)) if rows else None
    data_source = "real" if src.get("real") and not src.get("demo") else "mixed" if src.get("real") else "simulated"
    return {"crop": crop, "crop_name": c["name_en"], "unit": "quintal", "average_price": avg, "markets": rows,
            "data_source": data_source}


def _demand_signal(price_chg, arr_chg) -> str:
    if price_chg is None or arr_chg is None:
        return "unknown"
    price_chg, arr_chg = float(price_chg), float(arr_chg)
    if price_chg > 5 and arr_chg < 0:
        return "strong"      # prices up while supply falls -> buyers competing
    if price_chg < -5 and arr_chg > 0:
        return "weak"        # glut: more arrivals, falling prices
    return "steady"


def recommend_markets(crop: str, quantity: float = 10, unit: str = "quintal",
                      lat: float | None = None, lng: float | None = None, limit: int = 6) -> dict:
    """Rank mandis by NET price the farmer would actually receive."""
    ins = crop_insights(crop)
    if "error" in ins:
        return ins
    qtl = _to_quintals(quantity, unit)
    out = []
    for m in ins["markets"]:
        dist = haversine_km(lat, lng, m["lat"], m["lng"]) if lat is not None and lng is not None else None
        transport = (dist or 0) * config.TRANSPORT_RS_PER_QUINTAL_KM
        deduction = m["modal_price"] * config.MANDI_DEDUCTION_PCT / 100
        net = m["modal_price"] - deduction - transport
        out.append({**{k: m[k] for k in ("market_id", "market", "state", "district", "modal_price",
                                         "change_7d_pct", "change_30d_pct", "demand_signal")},
                    "distance_km": round(dist) if dist is not None else None,
                    "transport_per_quintal": round(transport),
                    "mandi_deduction_per_quintal": round(deduction),
                    "net_per_quintal": round(net),
                    "net_total": round(net * qtl)})
    out.sort(key=lambda r: r["net_per_quintal"], reverse=True)

    # AgriConnect live demand for comparison: no commission, buyer collects or delivers
    with public_tx() as cur:
        cur.execute("""select count(*) as open_listings, max(highest_bid) as best_bid,
                              round(avg(highest_bid), 0) as avg_top_bid
                         from listings where crop_id = %s and status = 'active' and unit = 'quintal'
                          and coalesce(description, '') not like '[DEMO]%%'
                          and coalesce(description, '') not ilike 'E2E test%%'""", (crop,))       # real bids only
        live = cur.fetchone()
    return {
        "crop": crop, "crop_name": ins["crop_name"], "quantity_quintals": qtl, "data_source": ins.get("data_source"),
        "assumptions": {"transport_rs_per_quintal_km": config.TRANSPORT_RS_PER_QUINTAL_KM,
                        "mandi_deduction_pct": config.MANDI_DEDUCTION_PCT,
                        "location_known": lat is not None},
        "recommendations": out[:limit],
        "agriconnect": {k: (float(v) if v is not None else None) for k, v in live.items()},
    }


def price_history(crop: str, market_id: int | None = None, days: int = 120) -> list[dict]:
    with public_tx() as cur:
        cur.execute("""select price_date, round(avg(modal_price), 0) as modal_price,
                              round(sum(arrivals_tonnes), 0) as arrivals
                         from market_prices
                        where crop_id = %s and (%s::int is null or market_id = %s)
                          and price_date > (select max(price_date) from market_prices where crop_id = %s) - %s
                        group by price_date order by price_date""",
                    (crop, market_id, market_id, crop, days))
        return [{"date": r["price_date"].isoformat(), "price": float(r["modal_price"]),
                 "arrivals": float(r["arrivals"] or 0)} for r in cur.fetchall()]


def forecast(crop: str, market_id: int | None = None) -> dict:
    with public_tx() as cur:
        cur.execute("""select forecast_date, predicted_price, lower_bound, upper_bound, model, generated_at
                         from price_forecasts
                        where crop_id = %s and coalesce(market_id, 0) = coalesce(%s, 0)
                        order by forecast_date""", (crop, market_id))
        rows = cur.fetchall()
    pts = [{"date": r["forecast_date"].isoformat(), "price": float(r["predicted_price"]),
            "low": float(r["lower_bound"]), "high": float(r["upper_bound"])} for r in rows]
    hist = price_history(crop, market_id, days=30)
    trend = None
    if pts and hist:
        last = hist[-1]["price"]
        end = pts[-1]["price"]
        pct = round(100 * (end - last) / last, 1)
        trend = {"current": last, "in_14_days": end, "change_pct": pct,
                 "direction": "up" if pct > 3 else "down" if pct < -3 else "flat"}
    return {"crop": crop, "market_id": market_id, "model": rows[0]["model"] if rows else None,
            "forecast": pts, "trend": trend}
