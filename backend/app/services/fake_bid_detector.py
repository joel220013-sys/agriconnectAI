"""AI-Based Fake-Bid Detection Service.

Combines deterministic behavioral rules across 6 bidding anomaly signals with
a scikit-learn IsolationForest anomaly detector over scale-free bidding
features. Reads directly from existing Live Competitive Bidding tables
(`listings`, `bids`, `bid_events`, `transactions`, `profiles`, `buyer_profiles`)
and persists admin review decisions in `public.bid_anomaly_reviews`.

Important Policy:
  Detections are strictly advisory flags for verification (`Normal`, `Suspicious`,
  `Under Review`, `Verified`). Buyers are NEVER automatically blocked, suspended,
  or labeled fraudulent, and a high bid amount alone never classifies a buyer as
  suspicious without corroborating behavioral or anomaly signals.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import json
from typing import Any

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

from ..db import service_tx

REVIEW_STATUSES = ("Normal", "Suspicious", "Under Review", "Verified")

FEATURE_NAMES = [
    "jump_pct_prev",
    "pct_above_expected",
    "pct_above_min",
    "same_listing_events",
    "burst_rate_per_min",
    "buyer_withdraw_rate",
    "buyer_non_completion_rate",
    "multi_account_coord_score",
]

# Calibrated baseline normal mandi bids so IsolationForest learns a clean
# normality manifold even when a fresh environment has few historical rows.
_NORMAL_BASELINE = np.array([
    [0.00, -0.10, 0.05, 1, 0.1, 0.00, 0.00, 0.0],
    [0.03, -0.05, 0.10, 1, 0.2, 0.00, 0.00, 0.0],
    [0.05, 0.00, 0.15, 2, 0.4, 0.00, 0.05, 0.0],
    [0.02, 0.02, 0.18, 2, 0.3, 0.05, 0.00, 0.0],
    [0.08, 0.05, 0.22, 1, 0.1, 0.00, 0.00, 0.0],
    [0.04, 0.08, 0.25, 2, 0.5, 0.00, 0.10, 0.0],
    [0.10, 0.12, 0.28, 3, 0.6, 0.05, 0.05, 0.0],
    [0.06, -0.15, 0.02, 1, 0.2, 0.00, 0.00, 0.0],
    [0.12, 0.15, 0.30, 2, 0.4, 0.00, 0.00, 0.0],
    [0.07, 0.04, 0.20, 2, 0.3, 0.10, 0.00, 0.0],
    [0.09, 0.10, 0.24, 1, 0.1, 0.00, 0.05, 0.0],
    [0.01, -0.02, 0.12, 2, 0.3, 0.00, 0.00, 0.0],
    [0.15, 0.18, 0.32, 2, 0.5, 0.00, 0.00, 0.0],
    [0.04, 0.01, 0.14, 1, 0.2, 0.05, 0.05, 0.0],
    [0.06, 0.06, 0.20, 2, 0.4, 0.00, 0.00, 0.0],
    [0.03, -0.08, 0.08, 1, 0.1, 0.00, 0.00, 0.0],
    [0.11, 0.14, 0.27, 2, 0.5, 0.00, 0.00, 0.0],
    [0.05, 0.03, 0.16, 2, 0.2, 0.00, 0.10, 0.0],
    [0.08, 0.09, 0.21, 1, 0.3, 0.00, 0.00, 0.0],
    [0.02, 0.00, 0.15, 3, 0.5, 0.05, 0.00, 0.0],
    [0.14, 0.20, 0.35, 1, 0.2, 0.00, 0.00, 0.0],
    [0.07, -0.03, 0.11, 2, 0.4, 0.00, 0.00, 0.0],
    [0.05, 0.07, 0.19, 1, 0.2, 0.00, 0.05, 0.0],
    [0.09, 0.11, 0.26, 2, 0.3, 0.00, 0.00, 0.0],
], dtype=float)


def _as_float(val: Any, default: float = 0.0) -> float:
    try:
        return float(val) if val is not None else default
    except (TypeError, ValueError):
        return default


def _as_dt(val: Any) -> datetime | None:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str) and val:
        try:
            dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _iso(val: Any) -> str | None:
    dt = _as_dt(val)
    return dt.isoformat() if dt else (str(val) if val is not None else None)


def _score_isolation_forest(rows: list[dict[str, Any]]) -> list[tuple[float, bool]]:
    """Run StandardScaler + IsolationForest across extracted behavioral feature vectors."""
    if not rows:
        return []
    x_live = np.array([
        [float(r["features"].get(col, 0.0)) for col in FEATURE_NAMES]
        for r in rows
    ], dtype=float)
    x_live = np.nan_to_num(x_live, nan=0.0, posinf=10.0, neginf=0.0)

    train_matrix = np.vstack([_NORMAL_BASELINE, x_live])
    scaler = StandardScaler()
    x_train_scaled = scaler.fit_transform(train_matrix)
    x_live_scaled = x_train_scaled[len(_NORMAL_BASELINE):]

    iso = IsolationForest(
        n_estimators=150,
        contamination=0.10,
        random_state=42,
    )
    iso.fit(x_train_scaled)

    # decision_function > 0 means inlier (normal), < 0 means anomaly (outlier).
    decisions = iso.decision_function(x_live_scaled)
    preds = iso.predict(x_live_scaled)

    results: list[tuple[float, bool]] = []
    for dec, pred in zip(decisions, preds):
        # Convert decision margin (~[-0.35, +0.25]) cleanly to an intuitive 0..100 risk score.
        norm_score = float(np.clip(round((0.18 - dec) / 0.45 * 100.0, 1), 0.0, 100.0))
        results.append((norm_score, bool(pred == -1)))
    return results


def _compute_signals_and_features(
    listings_by_id: dict[str, dict[str, Any]],
    bids: list[dict[str, Any]],
    events: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    reviews_by_pair: dict[tuple[str, str], dict[str, Any]],
    *,
    ignore_e2e_synthetic_tx: bool = True,
) -> list[dict[str, Any]]:
    """Analyze every (listing_id, buyer_id) bid posture cleanly across all 6 parameters."""
    events_by_listing: dict[str, list[dict[str, Any]]] = defaultdict(list)
    events_by_buyer: dict[str, list[dict[str, Any]]] = defaultdict(list)
    bids_by_buyer: dict[str, list[dict[str, Any]]] = defaultdict(list)
    bids_by_listing: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for ev in events:
        lid = str(ev["listing_id"])
        bid_uid = str(ev["buyer_id"]) if ev.get("buyer_id") else None
        events_by_listing[lid].append(ev)
        if bid_uid:
            events_by_buyer[bid_uid].append(ev)

    for lid in events_by_listing:
        events_by_listing[lid].sort(key=lambda e: (_as_dt(e.get("created_at")) or datetime.min.replace(tzinfo=timezone.utc), int(e.get("id") or 0)))

    for b in bids:
        lid = str(b["listing_id"])
        bid_uid = str(b["buyer_id"])
        bids_by_listing[lid].append(b)
        bids_by_buyer[bid_uid].append(b)

    # Buyer-level historical statistics across all auctions
    tx_stats: dict[str, dict[str, int]] = defaultdict(lambda: {"completed": 0, "uncompleted": 0, "total": 0})
    for tx in transactions:
        cancel_reason = (tx.get("cancel_reason") or "").strip()
        if ignore_e2e_synthetic_tx and cancel_reason.lower().startswith("e2e test"):
            continue
        lid = str(tx.get("listing_id") or "")
        listing_desc = (listings_by_id.get(lid, {}).get("description") or "").lower()
        if ignore_e2e_synthetic_tx and "e2e test listing" in listing_desc and tx.get("status") == "cancelled":
            continue
        buyer_uid = str(tx["buyer_id"])
        st = tx.get("status")
        tx_stats[buyer_uid]["total"] += 1
        if st == "completed":
            tx_stats[buyer_uid]["completed"] += 1
        elif st in ("cancelled", "pending_payment"):
            tx_stats[buyer_uid]["uncompleted"] += 1

    # Track buyers who co-appear repeatedly across different listings
    buyer_listings_map: dict[str, set[str]] = defaultdict(set)
    for b in bids:
        buyer_listings_map[str(b["buyer_id"])].add(str(b["listing_id"]))

    buyer_history: dict[str, dict[str, float]] = {}
    for buyer_uid in set(bids_by_buyer.keys()) | set(events_by_buyer.keys()):
        b_list = bids_by_buyer.get(buyer_uid, [])
        e_list = events_by_buyer.get(buyer_uid, [])

        # Withdrawals (count each distinct bid withdrawn or withdrawn events)
        withdrawn_bids = sum(1 for x in b_list if x.get("status") == "withdrawn")
        withdrawn_ev = sum(1 for x in e_list if x.get("event") == "withdrawn")
        withdraw_count = max(withdrawn_bids, withdrawn_ev)
        total_bids_cnt = max(len(b_list), sum(1 for x in e_list if x.get("event") == "placed"), 1)
        withdraw_rate = withdraw_count / total_bids_cnt

        # Non-completion rate
        ts = tx_stats.get(buyer_uid, {"completed": 0, "uncompleted": 0, "total": 0})
        non_comp_rate = (ts["uncompleted"] / ts["total"]) if ts["total"] > 0 else 0.0

        # Parameter 2: Repeated unusually high bids across auctions
        high_auctions: set[str] = set()
        for x in b_list:
            lst = listings_by_id.get(str(x["listing_id"]), {})
            exp_p = _as_float(lst.get("expected_price"), 0.0)
            p_val = _as_float(x.get("price_per_unit"), 0.0)
            if exp_p > 0 and p_val >= exp_p * 1.25:
                high_auctions.add(str(x["listing_id"]))

        buyer_history[buyer_uid] = {
            "total_bids": len(b_list),
            "withdraw_count": withdraw_count,
            "withdraw_rate": round(withdraw_rate, 3),
            "uncompleted_tx": ts["uncompleted"],
            "completed_tx": ts["completed"],
            "total_tx": ts["total"],
            "non_completion_rate": round(non_comp_rate, 3),
            "high_bid_auctions": len(high_auctions),
        }

    # Pre-compute chronological step jumps & multi-account interactions per listing
    listing_timeline_metrics: dict[tuple[str, str], dict[str, Any]] = {}
    for lid, evs in events_by_listing.items():
        lst = listings_by_id.get(lid, {})
        min_p = max(_as_float(lst.get("min_price"), 1.0), 1.0)
        exp_p = max(_as_float(lst.get("expected_price"), min_p), min_p)
        bid_end = _as_dt(lst.get("bid_end_at"))

        active_seq = [e for e in evs if e.get("event") in ("placed", "raised", "withdrawn") and e.get("buyer_id")]
        running_top = 0.0
        first_price = None
        sharp_spike_happened = False
        sharp_spike_price = 0.0
        sharp_spike_buyer = None
        prev_buyer = None
        alternating_switches = 0

        per_buyer_step_jumps: dict[str, float] = defaultdict(float)
        per_buyer_times: dict[str, list[datetime]] = defaultdict(list)
        per_buyer_multi_acct: dict[str, list[str]] = defaultdict(list)
        per_buyer_freq_notes: dict[str, list[str]] = defaultdict(list)
        per_buyer_escalation: dict[str, float] = defaultdict(float)

        for idx, ev in enumerate(active_seq):
            uid = str(ev["buyer_id"])
            ev_type = ev.get("event")
            price = _as_float(ev.get("price_per_unit"), 0.0)
            ts_ev = _as_dt(ev.get("created_at"))
            if ts_ev:
                per_buyer_times[uid].append(ts_ev)

            if prev_buyer and prev_buyer != uid and ev_type in ("placed", "raised"):
                alternating_switches += 1
            if ev_type in ("placed", "raised"):
                prev_buyer = uid

            if ev_type in ("placed", "raised") and price > 0:
                if first_price is None:
                    first_price = price

                ref_price = running_top if running_top > 0 else min_p
                jump_pct = (price - ref_price) / ref_price if ref_price > 0 else 0.0
                if running_top > 0 and jump_pct > per_buyer_step_jumps[uid]:
                    per_buyer_step_jumps[uid] = jump_pct

                # Parameter 5a: Multi-account escalation pattern:
                # Account A establishes baseline, Account B spikes >=30%, Account C nudges slightly above spiked B.
                if running_top > 0 and jump_pct >= 0.30 and (price / max(first_price or min_p, 1.0) >= 1.35 or price >= exp_p * 1.30):
                    sharp_spike_happened = True
                    sharp_spike_price = price
                    sharp_spike_buyer = uid
                    per_buyer_escalation[uid] = max(per_buyer_escalation[uid], 0.75)
                elif sharp_spike_happened and uid != sharp_spike_buyer and price >= sharp_spike_price:
                    follow_gap = (price - sharp_spike_price) / max(sharp_spike_price, 1.0)
                    # Narrow follow-up bid immediately on top of a huge multi-account jump
                    if follow_gap <= 0.15 and (price >= exp_p * 1.25 or price / max(first_price or min_p, 1.0) >= 1.35):
                        per_buyer_escalation[uid] = max(per_buyer_escalation[uid], 0.70)
                        per_buyer_multi_acct[uid].append(
                            f"Rapid follow-up overshoot (+{follow_gap*100:.1f}%) right after an unusually large +30%+ price jump from another buyer account"
                        )
                        if sharp_spike_buyer:
                            msg_spike = (
                                f"Coordinated escalation signature: sharp price surge followed closely by another buyer account (Rs {sharp_spike_price:,.0f} -> Rs {price:,.0f})"
                            )
                            if msg_spike not in per_buyer_multi_acct[sharp_spike_buyer]:
                                per_buyer_multi_acct[sharp_spike_buyer].append(msg_spike)
                            per_buyer_escalation[sharp_spike_buyer] = max(per_buyer_escalation[sharp_spike_buyer], 0.90)

                if price > running_top:
                    running_top = price

        # Evaluate timing / frequency & recurring co-bidders within this listing
        listing_buyers = sorted({str(e["buyer_id"]) for e in active_seq})
        for uid in listing_buyers:
            times = sorted(per_buyer_times.get(uid, []))
            buyer_ev_cnt = len(times)
            burst_rate = 0.0
            min_gap_sec = None
            if len(times) >= 2:
                gaps = [(times[i] - times[i - 1]).total_seconds() for i in range(1, len(times))]
                min_gap_sec = min(gaps)
                span_min = max((times[-1] - times[0]).total_seconds() / 60.0, 0.25)
                burst_rate = buyer_ev_cnt / span_min
                if buyer_ev_cnt >= 3 and span_min <= 2.0:
                    per_buyer_freq_notes[uid].append(
                        f"High bidding velocity: {buyer_ev_cnt} bid actions in {span_min*60:.0f}s on this auction"
                    )
                elif buyer_ev_cnt >= 3 and min_gap_sec is not None and min_gap_sec <= 10.0:
                    per_buyer_freq_notes[uid].append(
                        f"Rapid-fire bid adjustments ({buyer_ev_cnt} actions, min gap {min_gap_sec:.0f}s)"
                    )

            if bid_end and times:
                last_minute = [t for t in times if 0 <= (bid_end - t).total_seconds() <= 300]
                if len(last_minute) >= 2:
                    per_buyer_freq_notes[uid].append(
                        f"Last-minute flurry: {len(last_minute)} bids within 5 minutes of deadline"
                    )

            # Parameter 5b: Ping-pong alternation or frequent shared-auction overlap with another buyer
            co_pair_max = 0
            for other in listing_buyers:
                if other == uid:
                    continue
                shared = len(buyer_listings_map[uid] & buyer_listings_map[other])
                if shared > co_pair_max:
                    co_pair_max = shared
            non_e2e_desc = "e2e test listing" not in (lst.get("description") or "").lower()
            if alternating_switches >= 5 and len(listing_buyers) <= 3 and buyer_ev_cnt >= 2:
                per_buyer_escalation[uid] = max(per_buyer_escalation[uid], 0.80)
                per_buyer_multi_acct[uid].append(
                    f"Tightly alternating ping-pong raises ({alternating_switches} turns across {len(listing_buyers)} accounts)"
                )
            elif non_e2e_desc and co_pair_max >= 3 and len(listing_buyers) >= 2 and buyer_history.get(uid, {}).get("high_bid_auctions", 0) >= 2:
                per_buyer_escalation[uid] = max(per_buyer_escalation[uid], 0.65)
                per_buyer_multi_acct[uid].append(
                    f"Frequent multi-account co-bidding pattern across {co_pair_max} auctions alongside aggressive price pushes"
                )

            listing_timeline_metrics[(lid, uid)] = {
                "jump_pct_prev": round(per_buyer_step_jumps[uid], 4),
                "same_listing_events": buyer_ev_cnt,
                "burst_rate_per_min": round(burst_rate, 3),
                "min_gap_sec": round(min_gap_sec, 1) if min_gap_sec is not None else None,
                "freq_notes": per_buyer_freq_notes[uid],
                "multi_notes": per_buyer_multi_acct[uid],
                "multi_coord_score": round(per_buyer_escalation[uid], 3),
                "peer_count": len(listing_buyers),
            }

    # Build normalized per-(listing_id, buyer_id) assessment candidates (using latest bid row for each pair)
    latest_bid_by_pair: dict[tuple[str, str], dict[str, Any]] = {}
    for b in bids:
        pair = (str(b["listing_id"]), str(b["buyer_id"]))
        prev = latest_bid_by_pair.get(pair)
        if prev is None or (_as_dt(b.get("updated_at")) or datetime.min.replace(tzinfo=timezone.utc)) >= (
            _as_dt(prev.get("updated_at")) or datetime.min.replace(tzinfo=timezone.utc)
        ):
            latest_bid_by_pair[pair] = b

    assessed: list[dict[str, Any]] = []
    for (lid, uid), b in latest_bid_by_pair.items():
        lst = listings_by_id.get(lid, {})
        if not lst:
            continue
        min_p = max(_as_float(lst.get("min_price"), 1.0), 1.0)
        exp_p = max(_as_float(lst.get("expected_price"), min_p), min_p)
        price = _as_float(b.get("price_per_unit"), 0.0)
        pct_above_min = (price - min_p) / min_p
        pct_above_exp = (price - exp_p) / exp_p

        tm = listing_timeline_metrics.get((lid, uid), {
            "jump_pct_prev": 0.0,
            "same_listing_events": 1,
            "burst_rate_per_min": 0.0,
            "min_gap_sec": None,
            "freq_notes": [],
            "multi_notes": [],
            "multi_coord_score": 0.0,
            "peer_count": 1,
        })
        bh = buyer_history.get(uid, {
            "total_bids": 1,
            "withdraw_count": 0,
            "withdraw_rate": 0.0,
            "uncompleted_tx": 0,
            "completed_tx": 0,
            "total_tx": 0,
            "non_completion_rate": 0.0,
            "high_bid_auctions": 0,
        })

        rule_reasons: list[dict[str, str]] = []
        rule_points = 0
        strong_signals = 0

        # Param 1: Unusual bid amount increases
        if tm["jump_pct_prev"] >= 0.35:
            rule_points += 34
            strong_signals += 1
            rule_reasons.append({
                "code": "unusual_price_jump",
                "label": "Unusual Bid Amount Increase",
                "detail": f"Single-step bid surge of +{tm['jump_pct_prev']*100:.1f}% above the prior competing bid (Rs {price:,.0f}/{lst.get('unit', 'unit')}).",
            })
        elif pct_above_exp >= 0.45:
            # High bid alone only adds mild context; never flags by itself!
            rule_points += 18
            rule_reasons.append({
                "code": "high_bid_context",
                "label": "Significantly Above Asking Price",
                "detail": f"Bid is +{pct_above_exp*100:.1f}% above farmer's expected price (Rs {exp_p:,.0f}); monitored with other signals.",
            })

        # Param 2: Repeated unusually high bids
        if bh["high_bid_auctions"] >= 2 or (pct_above_exp >= 0.35 and bh["high_bid_auctions"] >= 1 and tm["same_listing_events"] >= 2):
            rule_points += 24
            strong_signals += 1
            rule_reasons.append({
                "code": "repeated_high_bids",
                "label": "Repeated Unusually High Bids",
                "detail": f"Buyer placed high outlier bids (+25%+ over asking price) across {bh['high_bid_auctions']} auctions.",
            })

        # Param 3: Frequent bid cancellations or withdrawals
        if bh["withdraw_count"] >= 2 or (bh["withdraw_count"] >= 1 and bh["withdraw_rate"] >= 0.35):
            rule_points += 28
            strong_signals += 1
            rule_reasons.append({
                "code": "frequent_withdrawals",
                "label": "Frequent Bid Withdrawals",
                "detail": f"{bh['withdraw_count']} withdrawn bids ({bh['withdraw_rate']*100:.0f}% withdrawal ratio).",
            })

        # Param 4: Repeatedly bids without completing purchases
        if (bh["uncompleted_tx"] >= 2 and bh["non_completion_rate"] >= 0.50) or bh["uncompleted_tx"] >= 3:
            rule_points += 28
            strong_signals += 1
            rule_reasons.append({
                "code": "uncompleted_purchases",
                "label": "Uncompleted Purchase Pattern",
                "detail": f"{bh['uncompleted_tx']} uncompleted/cancelled accepted deals out of {bh['total_tx']} ({bh['non_completion_rate']*100:.0f}% non-completion).",
            })

        # Param 5: Multi-account suspicious bidding patterns
        if tm["multi_notes"]:
            rule_points += 32
            strong_signals += 1
            for detail in tm["multi_notes"]:
                rule_reasons.append({
                    "code": "multi_account_pattern",
                    "label": "Suspicious Multi-Account Pattern",
                    "detail": detail,
                })

        # Param 6: Unusual bidding frequency and timing
        if tm["freq_notes"]:
            rule_points += 24
            strong_signals += 1
            for detail in tm["freq_notes"]:
                rule_reasons.append({
                    "code": "unusual_frequency_timing",
                    "label": "Unusual Bidding Frequency / Timing",
                    "detail": detail,
                })

        assessed.append({
            "listing": lst,
            "bid": b,
            "listing_id": lid,
            "buyer_id": uid,
            "features": {
                "jump_pct_prev": tm["jump_pct_prev"],
                "pct_above_expected": round(pct_above_exp, 4),
                "pct_above_min": round(pct_above_min, 4),
                "same_listing_events": tm["same_listing_events"],
                "burst_rate_per_min": tm["burst_rate_per_min"],
                "buyer_withdraw_rate": bh["withdraw_rate"],
                "buyer_non_completion_rate": bh["non_completion_rate"],
                "multi_account_coord_score": tm["multi_coord_score"],
            },
            "rule_points": min(rule_points, 100),
            "strong_signals": strong_signals,
            "reasons": rule_reasons,
            "metrics": {
                "jump_pct_prev": round(tm["jump_pct_prev"] * 100, 1),
                "pct_above_expected": round(pct_above_exp * 100, 1),
                "pct_above_min": round(pct_above_min * 100, 1),
                "same_listing_events": tm["same_listing_events"],
                "burst_rate_per_min": tm["burst_rate_per_min"],
                "withdraw_count": bh["withdraw_count"],
                "withdraw_rate": round(bh["withdraw_rate"] * 100, 1),
                "uncompleted_tx": bh["uncompleted_tx"],
                "completed_tx": bh["completed_tx"],
                "non_completion_rate": round(bh["non_completion_rate"] * 100, 1),
                "peer_bidders": tm["peer_count"],
            },
            "review": reviews_by_pair.get((lid, uid)),
        })

    # Score batch with IsolationForest ML model
    ml_outputs = _score_isolation_forest(assessed)
    for item, (ml_score, ml_outlier) in zip(assessed, ml_outputs):
        rule_pts = item["rule_points"]
        strong = item["strong_signals"]
        pct_exp = item["features"]["pct_above_expected"]
        jump_prev = item["features"]["jump_pct_prev"]

        # Weighted fusion: 60% Behavioral Rules + 40% IsolationForest Anomaly Score
        combined_risk = int(round(min(100.0, 0.60 * rule_pts + 0.40 * ml_score)))

        # Strictly prevent flagging solely for a single high bid
        high_bid_only = (strong == 0 and jump_prev < 0.35 and pct_exp >= 0.45 and len(item["reasons"]) == 1)
        if high_bid_only:
            detected_status = "Normal"
            combined_risk = min(combined_risk, 32)
        else:
            is_suspicious = (
                (strong >= 2)
                or (strong >= 1 and (combined_risk >= 45 or (ml_outlier and ml_score >= 60)))
                or (jump_prev >= 0.35 and (pct_exp >= 0.30 or ml_outlier))
            )
            detected_status = "Suspicious" if is_suspicious else "Normal"

        if detected_status == "Suspicious" and ml_outlier:
            item["reasons"].append({
                "code": "isolation_forest_outlier",
                "label": "ML Anomaly Outlier (Isolation Forest)",
                "detail": f"Isolation Forest flagged this bid vector as a statistical anomaly (ML anomaly score {ml_score:.0f}/100).",
            })

        review = item["review"]
        final_status = review["review_status"] if review else detected_status
        reason_summary = "; ".join(r["label"] for r in item["reasons"]) if item["reasons"] else "Normal competitive bidding pattern"

        item["ml_anomaly_score"] = ml_score
        item["ml_is_outlier"] = ml_outlier
        item["risk_score"] = combined_risk
        item["detected_status"] = detected_status
        item["status"] = final_status
        item["reason_summary"] = reason_summary

    return assessed


def _fetch_live_snapshot() -> dict[str, Any]:
    with service_tx() as cur:
        cur.execute("""
            select l.*, fp.full_name as farmer_name
              from listings l
              left join profiles fp on fp.id = l.farmer_id
             where coalesce(l.description, '') not like '[DEMO]%'
        """)
        listings = cur.fetchall()

        # sample ([DEMO]) bids are not real behaviour, so they are never scored
        cur.execute("""select b.* from bids b join listings l on l.id = b.listing_id
                        where coalesce(l.description, '') not like '[DEMO]%' order by b.updated_at desc""")
        bids = cur.fetchall()

        cur.execute("select * from bid_events order by created_at asc, id asc")
        events = cur.fetchall()

        cur.execute("select id, listing_id, buyer_id, status, total_amount, cancel_reason, created_at from transactions")
        transactions = cur.fetchall()

        cur.execute("""
            select p.id, p.full_name, p.district, p.state, p.is_suspended,
                   bp.business_name, bp.verification::text as verification
              from profiles p
              left join buyer_profiles bp on bp.id = p.id
             where p.role = 'buyer' or exists (select 1 from bids b where b.buyer_id = p.id)
        """)
        buyers = cur.fetchall()

        cur.execute("select * from bid_anomaly_reviews")
        reviews = cur.fetchall()

    return {
        "listings": listings,
        "bids": bids,
        "events": events,
        "transactions": transactions,
        "buyers": buyers,
        "reviews": reviews,
    }


def _sync_suspicious_alerts(assessed: list[dict[str, Any]]) -> None:
    """Persist newly flagged Suspicious pairs into bid_anomaly_reviews without overwriting admin decisions."""
    to_sync = [a for a in assessed if a["detected_status"] == "Suspicious" and a["review"] is None]
    if not to_sync:
        return
    with service_tx() as cur:
        for item in to_sync:
            cur.execute("""
                insert into bid_anomaly_reviews (
                  listing_id, buyer_id, bid_id, review_status, reason_summary, signals, ml_score, risk_score
                )
                values (%s::uuid, %s::uuid, %s::uuid, 'Suspicious', %s, %s::jsonb, %s, %s)
                on conflict (listing_id, buyer_id) do nothing
            """, (
                item["listing_id"],
                item["buyer_id"],
                str(item["bid"]["id"]),
                item["reason_summary"][:500],
                json.dumps(item["reasons"]),
                item["ml_anomaly_score"],
                item["risk_score"],
            ))


def _serialize_item(item: dict[str, Any], buyers_by_id: dict[str, dict[str, Any]], *, include_admin_note: bool) -> dict[str, Any]:
    lst = item["listing"]
    b = item["bid"]
    buyer = buyers_by_id.get(item["buyer_id"], {})
    rev = item.get("review") or {}
    payload = {
        "listing_id": item["listing_id"],
        "crop_id": lst.get("crop_id"),
        "listing_quantity": _as_float(lst.get("quantity")),
        "listing_unit": lst.get("unit"),
        "min_price": _as_float(lst.get("min_price")),
        "expected_price": _as_float(lst.get("expected_price")),
        "listing_status": lst.get("status"),
        "farmer_name": lst.get("farmer_name"),
        "buyer_id": item["buyer_id"],
        "buyer_name": buyer.get("business_name") or buyer.get("full_name") or "Buyer",
        "buyer_full_name": buyer.get("full_name"),
        "business_name": buyer.get("business_name"),
        "verification": buyer.get("verification"),
        "is_suspended": bool(buyer.get("is_suspended")),
        "bid_id": str(b["id"]),
        "price_per_unit": _as_float(b.get("price_per_unit")),
        "quantity": _as_float(b.get("quantity")),
        "total_amount": _as_float(b.get("total_amount"), _as_float(b.get("price_per_unit")) * _as_float(b.get("quantity"))),
        "bid_status": b.get("status"),
        "bid_updated_at": _iso(b.get("updated_at") or b.get("created_at")),
        "status": item["status"],
        "detected_status": item["detected_status"],
        "risk_score": item["risk_score"],
        "ml_anomaly_score": item["ml_anomaly_score"],
        "ml_is_outlier": item["ml_is_outlier"],
        "reason_summary": item["reason_summary"],
        "reasons": item["reasons"],
        "metrics": item["metrics"],
        "reviewed_at": _iso(rev.get("reviewed_at")),
    }
    if include_admin_note:
        payload["admin_note"] = rev.get("admin_note")
    return payload


def admin_overview() -> dict[str, Any]:
    snap = _fetch_live_snapshot()
    listings_by_id = {str(l["id"]): l for l in snap["listings"]}
    buyers_by_id = {str(u["id"]): u for u in snap["buyers"]}
    reviews_by_pair = {(str(r["listing_id"]), str(r["buyer_id"])): r for r in snap["reviews"]}

    assessed = _compute_signals_and_features(
        listings_by_id, snap["bids"], snap["events"], snap["transactions"], reviews_by_pair,
    )
    _sync_suspicious_alerts(assessed)

    # Re-read synced review rows cleanly if new rows were created
    if any(a["detected_status"] == "Suspicious" and a["review"] is None for a in assessed):
        snap = _fetch_live_snapshot()
        reviews_by_pair = {(str(r["listing_id"]), str(r["buyer_id"])): r for r in snap["reviews"]}
        for a in assessed:
            rev = reviews_by_pair.get((a["listing_id"], a["buyer_id"]))
            if rev:
                a["review"] = rev
                a["status"] = rev["review_status"]

    records = [_serialize_item(a, buyers_by_id, include_admin_note=True) for a in assessed]
    records.sort(key=lambda r: (
        {"Suspicious": 0, "Under Review": 1, "Verified": 2, "Normal": 3}.get(r["status"], 4),
        -r["risk_score"],
        r["bid_updated_at"] or "",
    ))

    normal_cnt = sum(1 for r in records if r["status"] == "Normal")
    susp_cnt = sum(1 for r in records if r["status"] == "Suspicious")
    under_rev_cnt = sum(1 for r in records if r["status"] == "Under Review")
    verified_cnt = sum(1 for r in records if r["status"] == "Verified")

    return {
        "summary": {
            "total_bids_analyzed": len(records),
            "normal_bids": normal_cnt,
            "suspicious_bids": susp_cnt,
            "under_review_count": under_rev_cnt,
            "verified_count": verified_cnt,
            "flagged_auctions": len({r["listing_id"] for r in records if r["status"] in ("Suspicious", "Under Review")}),
            "detection_method": "Hybrid AI/ML (scikit-learn IsolationForest + 6-Parameter Behavioral Rules)",
            "advisory_policy": "Suspicious bids are flagged for verification only. Buyer accounts are never automatically blocked.",
        },
        "alerts": [r for r in records if r["status"] != "Normal" or r["detected_status"] == "Suspicious"],
        "records": records,
    }


def analyze_listing(listing_id: str) -> dict[str, Any]:
    snap = _fetch_live_snapshot()
    listings_by_id = {str(l["id"]): l for l in snap["listings"]}
    if listing_id not in listings_by_id:
        return {
            "listing_id": listing_id,
            "total_bids": 0,
            "normal_bids": 0,
            "suspicious_bids": 0,
            "has_suspicious_activity": False,
            "alerts": [],
            "records": [],
            "detection_method": "Hybrid AI/ML (IsolationForest + 6-Parameter Behavioral Rules)",
        }

    buyers_by_id = {str(u["id"]): u for u in snap["buyers"]}
    reviews_by_pair = {(str(r["listing_id"]), str(r["buyer_id"])): r for r in snap["reviews"]}

    assessed = _compute_signals_and_features(
        listings_by_id, snap["bids"], snap["events"], snap["transactions"], reviews_by_pair,
    )
    _sync_suspicious_alerts(assessed)

    listing_records = [
        _serialize_item(a, buyers_by_id, include_admin_note=False)
        for a in assessed
        if a["listing_id"] == listing_id
    ]
    listing_records.sort(key=lambda r: -r["risk_score"])
    alerts = [r for r in listing_records if r["status"] in ("Suspicious", "Under Review", "Verified")]

    return {
        "listing_id": listing_id,
        "crop_id": listings_by_id[listing_id].get("crop_id"),
        "total_bids": len(listing_records),
        "normal_bids": sum(1 for r in listing_records if r["status"] == "Normal"),
        "suspicious_bids": sum(1 for r in listing_records if r["status"] in ("Suspicious", "Under Review")),
        "has_suspicious_activity": any(r["status"] in ("Suspicious", "Under Review") for r in listing_records),
        "alerts": alerts,
        "records": listing_records,
        "detection_method": "Hybrid AI/ML (IsolationForest + 6-Parameter Behavioral Rules)",
        "advisory_policy": "Flagged for verification only. Buyers remain active and are not automatically blocked.",
    }


def update_review_status(
    listing_id: str,
    buyer_id: str,
    review_status: str,
    admin_note: str | None,
    admin_id: str,
) -> dict[str, Any]:
    if review_status not in REVIEW_STATUSES:
        raise ValueError(f"Invalid status {review_status}")

    # Recompute current snapshot signals so metadata stored in review record stays accurate
    snap = _fetch_live_snapshot()
    listings_by_id = {str(l["id"]): l for l in snap["listings"]}
    reviews_by_pair = {(str(r["listing_id"]), str(r["buyer_id"])): r for r in snap["reviews"]}
    assessed = _compute_signals_and_features(
        listings_by_id, snap["bids"], snap["events"], snap["transactions"], reviews_by_pair,
    )
    match = next((a for a in assessed if a["listing_id"] == listing_id and a["buyer_id"] == buyer_id), None)

    bid_id = str(match["bid"]["id"]) if match else None
    reason_summary = match["reason_summary"][:500] if match else "Admin review"
    signals = json.dumps(match["reasons"]) if match else "[]"
    ml_score = match["ml_anomaly_score"] if match else 0.0
    risk_score = match["risk_score"] if match else 0

    with service_tx() as cur:
        cur.execute("""
            insert into bid_anomaly_reviews (
              listing_id, buyer_id, bid_id, review_status, reason_summary, signals,
              ml_score, risk_score, admin_note, reviewed_by, reviewed_at
            )
            values (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s::jsonb, %s, %s, %s, %s::uuid, now())
            on conflict (listing_id, buyer_id) do update set
              review_status = excluded.review_status,
              admin_note = excluded.admin_note,
              reviewed_by = excluded.reviewed_by,
              reviewed_at = now(),
              reason_summary = coalesce(bid_anomaly_reviews.reason_summary, excluded.reason_summary),
              signals = case when jsonb_array_length(bid_anomaly_reviews.signals) = 0 then excluded.signals else bid_anomaly_reviews.signals end,
              ml_score = coalesce(bid_anomaly_reviews.ml_score, excluded.ml_score),
              risk_score = greatest(bid_anomaly_reviews.risk_score, excluded.risk_score)
            returning *
        """, (
            listing_id, buyer_id, bid_id, review_status, reason_summary, signals,
            ml_score, risk_score, (admin_note or "").strip() or None, admin_id,
        ))
        row = cur.fetchone()
    return {
        "id": str(row["id"]),
        "listing_id": str(row["listing_id"]),
        "buyer_id": str(row["buyer_id"]),
        "status": row["review_status"],
        "admin_note": row["admin_note"],
        "reviewed_at": _iso(row["reviewed_at"]),
    }


def simulate_scenario(
    crop_id: str,
    quantity: float,
    unit: str,
    min_price: float,
    expected_price: float,
    bids_input: list[dict[str, Any]],
) -> dict[str, Any]:
    """Dry-run what-if scenario evaluation (in-memory only, zero DB writes).

    Supports testing scenarios like 100 kg tomatoes (Buyer A 2100, Buyer B 3500, Buyer C 3600)
    or normal incremental bidding without inserting synthetic rows into live auction tables.
    """
    sim_lid = "00000000-0000-0000-0000-000000000999"
    now = datetime.now(timezone.utc)
    sim_listing = {
        "id": sim_lid,
        "crop_id": crop_id,
        "quantity": quantity,
        "unit": unit,
        "min_price": min_price,
        "expected_price": expected_price,
        "status": "active",
        "description": "Simulation dry-run",
        "farmer_name": "Simulated Farmer",
    }

    sim_bids: list[dict[str, Any]] = []
    sim_events: list[dict[str, Any]] = []
    sim_buyers: dict[str, dict[str, Any]] = {}
    sim_tx: list[dict[str, Any]] = []

    by_buyer_seen: set[str] = set()
    for i, b in enumerate(bids_input):
        buyer_name = str(b.get("buyer_name") or f"Buyer {chr(65 + i)}")
        bid_uid = str(b.get("buyer_id") or f"sim-{buyer_name.lower().replace(' ', '-')}")
        ts = _as_dt(b.get("created_at")) or datetime.fromtimestamp(now.timestamp() + i * 20, tz=timezone.utc)
        ev_type = str(b.get("event") or ("raised" if bid_uid in by_buyer_seen else "placed"))
        by_buyer_seen.add(bid_uid)
        price = _as_float(b.get("price"), min_price)
        qty = _as_float(b.get("quantity"), quantity)

        bid_id = f"sim-bid-{bid_uid}"
        sim_buyers[bid_uid] = {"id": bid_uid, "full_name": buyer_name, "business_name": buyer_name, "verification": "approved", "is_suspended": False}

        sim_events.append({
            "id": i + 1,
            "listing_id": sim_lid,
            "bid_id": bid_id,
            "buyer_id": bid_uid,
            "crop_id": crop_id,
            "event": ev_type,
            "price_per_unit": price,
            "quantity": qty,
            "created_at": ts,
        })

        # Track non-withdrawn bid or withdrawn history
        sim_bids.append({
            "id": f"{bid_id}-{i}",
            "listing_id": sim_lid,
            "buyer_id": bid_uid,
            "price_per_unit": price,
            "quantity": qty,
            "total_amount": round(price * qty, 2),
            "status": "withdrawn" if ev_type == "withdrawn" else "active",
            "created_at": ts,
            "updated_at": ts,
        })

        # Optional synthetic history overrides passed in test scenario items
        for j in range(int(b.get("past_cancelled_deals", 0))):
            sim_tx.append({"id": f"sim-tx-c-{bid_uid}-{j}", "listing_id": f"past-{j}", "buyer_id": bid_uid, "status": "cancelled", "cancel_reason": "Buyer backed out"})
        for j in range(int(b.get("past_completed_deals", 0))):
            sim_tx.append({"id": f"sim-tx-ok-{bid_uid}-{j}", "listing_id": f"ok-{j}", "buyer_id": bid_uid, "status": "completed", "cancel_reason": None})

    assessed = _compute_signals_and_features(
        {sim_lid: sim_listing}, sim_bids, sim_events, sim_tx, {}, ignore_e2e_synthetic_tx=False,
    )
    records = [_serialize_item(a, sim_buyers, include_admin_note=False) for a in assessed]
    records.sort(key=lambda r: -r["risk_score"])

    return {
        "listing_id": sim_lid,
        "crop_id": crop_id,
        "total_bids": len(records),
        "normal_bids": sum(1 for r in records if r["status"] == "Normal"),
        "suspicious_bids": sum(1 for r in records if r["status"] == "Suspicious"),
        "has_suspicious_activity": any(r["status"] == "Suspicious" for r in records),
        "alerts": [r for r in records if r["status"] == "Suspicious"],
        "records": records,
        "detection_method": "Hybrid AI/ML (scikit-learn IsolationForest + 6-Parameter Behavioral Rules)",
    }
