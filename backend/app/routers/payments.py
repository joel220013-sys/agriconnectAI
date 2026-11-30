"""Module 9 — buyer wallet top-ups through a payment gateway sandbox.

Flow (same shape as Razorpay Checkout):
  1. POST /payments/topup/order      -> backend creates a payment order
  2. buyer pays on the gateway        -> sandbox: POST /payments/sandbox/pay
                                         razorpay: Razorpay Checkout in the browser
  3. POST /payments/topup/verify      -> backend checks the HMAC-SHA256 signature
                                         (order_id|payment_id) and only then credits
                                         the wallet via credit_wallet_topup()
The wallet can never be credited from the browser directly (DB function is
service-only), which is the "payment security and transaction verification"
the problem statement asks for.
"""
import hashlib
import hmac
import secrets

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import config
from ..auth import User, current_user, require_role
from ..db import service_tx, user_tx

router = APIRouter(prefix="/payments", tags=["payments"])
buyer = require_role("buyer")
farmer = require_role("farmer")



def _sign(order_id: str, payment_id: str, secret: str) -> str:
    return hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


class TopupIn(BaseModel):
    amount: float = Field(ge=100, le=1_000_000)


@router.post("/topup/order")
def create_order(body: TopupIn, user: User = Depends(buyer)):
    amount = round(body.amount, 2)
    if config.PAYMENT_PROVIDER == "razorpay":
        if not (config.RAZORPAY_KEY_ID and config.RAZORPAY_KEY_SECRET):
            raise HTTPException(500, "Razorpay keys not configured on the server")
        try:
            r = httpx.post("https://api.razorpay.com/v1/orders", timeout=20,
                           auth=(config.RAZORPAY_KEY_ID, config.RAZORPAY_KEY_SECRET),
                           json={"amount": round(amount * 100), "currency": "INR",   # paise
                                 "receipt": f"wallet-{secrets.token_hex(6)}",
                                 "notes": {"purpose": "wallet_topup", "buyer_id": user.id}})
        except httpx.HTTPError as e:
            raise HTTPException(502, f"Could not reach Razorpay: {e}") from e
        if r.status_code == 401:
            raise HTTPException(500, "Razorpay rejected the server's API keys (check RAZORPAY_KEY_ID / SECRET)")
        if r.status_code >= 300:
            msg = r.json().get("error", {}).get("description", r.text) if r.headers.get("content-type", "").startswith("application/json") else r.text
            raise HTTPException(502, f"Razorpay error: {msg}")
        provider_order_id = r.json()["id"]
    else:
        provider_order_id = "order_sbx_" + secrets.token_hex(8)

    with service_tx() as cur:
        cur.execute("""insert into payment_orders (buyer_id, amount, provider, provider_order_id)
                       values (%s, %s, %s, %s) returning id""",
                    (user.id, amount, config.PAYMENT_PROVIDER, provider_order_id))
        po = cur.fetchone()["id"]
    return {"payment_order_id": str(po), "provider": config.PAYMENT_PROVIDER, "provider_order_id": provider_order_id,
            "amount": amount, "currency": "INR",
            "razorpay_key_id": config.RAZORPAY_KEY_ID if config.PAYMENT_PROVIDER == "razorpay" else None}


class SandboxPayIn(BaseModel):
    provider_order_id: str
    method: str = Field(default="upi", pattern="^(upi|card|netbanking)$")
    outcome: str = Field(default="success", pattern="^(success|failure)$")


@router.post("/sandbox/pay")
def sandbox_pay(body: SandboxPayIn, user: User = Depends(current_user)):
    """Simulated gateway: plays the role of the bank/UPI app. Test mode only.
    Serves wallet top-ups (buyers) and Agri Store orders (farmers); the payer must own the payment order."""
    if config.PAYMENT_PROVIDER != "sandbox":
        raise HTTPException(400, "Sandbox gateway disabled")
    with service_tx() as cur:
        cur.execute("select id, status from payment_orders where provider_order_id = %s and buyer_id = %s",
                    (body.provider_order_id, user.id))
        po = cur.fetchone()
        if not po or po["status"] != "created":
            raise HTTPException(404, "Payment order not found or already processed")
        if body.outcome == "failure":
            cur.execute("update payment_orders set status = 'failed' where id = %s", (po["id"],))
            return {"status": "failed", "reason": "Payment declined by bank (simulated)"}
    payment_id = "pay_sbx_" + secrets.token_hex(8)
    return {"status": "success", "provider_order_id": body.provider_order_id, "provider_payment_id": payment_id,
            "signature": _sign(body.provider_order_id, payment_id, config.SANDBOX_GATEWAY_SECRET), "method": body.method}


class VerifyIn(BaseModel):
    provider_order_id: str
    provider_payment_id: str
    signature: str


@router.post("/topup/verify")
def verify(body: VerifyIn, user: User = Depends(buyer)):
    with service_tx() as cur:
        cur.execute("""select id, provider from payment_orders
                        where provider_order_id = %s and buyer_id = %s and purpose = 'wallet_topup'""",
                    (body.provider_order_id, user.id))
        po = cur.fetchone()
        if not po:
            raise HTTPException(404, "Payment order not found")
        # verify with the secret of the gateway that created this order
        secret = config.RAZORPAY_KEY_SECRET if po["provider"] == "razorpay" else config.SANDBOX_GATEWAY_SECRET
        expected = _sign(body.provider_order_id, body.provider_payment_id, secret)
        if not secret or not hmac.compare_digest(expected, body.signature):
            raise HTTPException(400, "Payment signature verification failed - wallet NOT credited")
        cur.execute("select * from credit_wallet_topup(%s, %s)", (po["id"], body.provider_payment_id))
        entry = cur.fetchone()
    return {"status": "credited", "receipt_no": entry["receipt_no"], "amount": float(entry["amount"]),
            "balance": float(entry["balance_after"]), "wallet_entry_id": str(entry["id"])}


# ------------------------------------------------------------------ Agri Store orders (Module 7)
class StoreOrderIn(BaseModel):
    order_id: str


@router.post("/store/order")
def create_store_payment(body: StoreOrderIn, user: User = Depends(farmer)):
    """Start an online (sandbox) payment for the farmer's own store order that is awaiting payment."""
    if config.PAYMENT_PROVIDER != "sandbox":
        raise HTTPException(400, "Online store payments are available in sandbox mode only")
    with user_tx(user.id) as cur:     # RLS: a farmer can only see their own orders
        cur.execute("select id, order_no, total, status::text, payment_status from orders where id = %s", (body.order_id,))
        o = cur.fetchone()
    if not o:
        raise HTTPException(404, "Order not found")
    if o["status"] == "cancelled" or o["payment_status"] != "pending":
        raise HTTPException(400, "This order is not awaiting payment")
    provider_order_id = "order_sbx_" + secrets.token_hex(8)
    with service_tx() as cur:
        cur.execute("""insert into payment_orders (buyer_id, amount, provider, provider_order_id, purpose, order_id)
                       values (%s, %s, 'sandbox', %s, 'store_order', %s) returning id""",
                    (user.id, o["total"], provider_order_id, o["id"]))
        po = cur.fetchone()["id"]
    return {"payment_order_id": str(po), "provider": "sandbox", "provider_order_id": provider_order_id,
            "amount": float(o["total"]), "currency": "INR", "order_no": o["order_no"]}


@router.post("/store/verify")
def verify_store_payment(body: VerifyIn, user: User = Depends(farmer)):
    """Check the gateway signature, then mark the order paid (never trusted from the browser)."""
    with service_tx() as cur:
        cur.execute("""select id, provider from payment_orders
                        where provider_order_id = %s and buyer_id = %s and purpose = 'store_order'""",
                    (body.provider_order_id, user.id))
        po = cur.fetchone()
        if not po:
            raise HTTPException(404, "Payment order not found")
        expected = _sign(body.provider_order_id, body.provider_payment_id, config.SANDBOX_GATEWAY_SECRET)
        if not hmac.compare_digest(expected, body.signature):
            raise HTTPException(400, "Payment signature verification failed - order NOT marked paid")
        cur.execute("select * from mark_store_order_paid(%s, %s)", (po["id"], body.provider_payment_id))
        o = cur.fetchone()
    return {"status": "paid", "order_no": o["order_no"], "amount": float(o["total"]), "payment_status": o["payment_status"]}


@router.get("/receipt/{entry_id}")
def receipt(entry_id: str, user: User = Depends(require_role("buyer"))):
    with user_tx(user.id) as cur:
        cur.execute("""select e.*, p.provider, p.provider_payment_id, t.receipt_no as deal_receipt
                         from wallet_entries e
                         left join payment_orders p on p.id = e.payment_order_id
                         left join transactions t on t.id = e.transaction_id
                        where e.id = %s""", (entry_id,))
        row = cur.fetchone()
    if not row:
        raise HTTPException(404, "Receipt not found")
    return row
