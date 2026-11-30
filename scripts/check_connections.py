"""End-to-end connection check (read-only). Run before a demo:

    python scripts/check_connections.py

Checks: Vercel site -> Supabase (auth OTP, REST + RLS, storage, realtime tables)
-> Render backend (health, DB, market data, ML forecasts, auth, CORS) -> database.
Logs in with the Supabase *test* phone numbers; creates no listings, bids or payments.
"""
import os
import pathlib
import re
import uuid

import httpx
import psycopg
from dotenv import load_dotenv

load_dotenv(pathlib.Path(__file__).resolve().parent.parent / ".env")
SITE = os.environ.get("CHECK_SITE", "https://agriconnect-ai-one.vercel.app")
API = os.environ.get("CHECK_API", "https://agriconnectai-kvuy.onrender.com")
SB = os.environ.get("VITE_SUPABASE_URL", "https://cnxpvdgsjzsgcienvdyj.supabase.co")
KEY = os.environ.get("VITE_SUPABASE_ANON_KEY", "")
FARMER, BUYER, OTP = "919999999991", "919999999992", "123456"
results = []


def check(name, fn):
    try:
        detail = fn()
        results.append(True)
        print(f"  PASS  {name}" + (f"  ({detail})" if detail else ""))
    except Exception as e:  # report and keep going
        results.append(False)
        print(f"  FAIL  {name}  -> {e}")


def login(phone):
    h = {"apikey": KEY, "Content-Type": "application/json"}
    r = httpx.post(f"{SB}/auth/v1/otp", headers=h, json={"phone": phone, "create_user": False}, timeout=30)
    assert r.status_code == 200, f"send OTP {r.status_code}: {r.text[:120]}"
    r = httpx.post(f"{SB}/auth/v1/verify", headers=h, json={"type": "sms", "phone": phone, "token": OTP}, timeout=30)
    assert r.status_code == 200, f"verify OTP {r.status_code}: {r.text[:120]}"
    return r.json()["access_token"]


c = httpx.Client(timeout=90, follow_redirects=True, transport=httpx.HTTPTransport(retries=3))
tokens = {}

print("\n[1] Website (Vercel)")
def site():
    r = c.get(SITE); assert r.status_code == 200, r.status_code
    title = re.search(r"<title>(.*?)</title>", r.text).group(1)
    js = re.search(r'/assets/index-[^"]+\.js', r.text).group(0)
    bundle = c.get(SITE + js).text
    assert SB.split("//")[1] in bundle, "bundle does not point at this Supabase project"
    return title
check("site loads and points at this Supabase project", site)
check("deep links work (/market)", lambda: str(c.get(SITE + "/market").status_code == 200 or (_ for _ in ()).throw(AssertionError("404"))))

print("\n[2] Supabase")
def sb_public():
    r = c.get(f"{SB}/rest/v1/crops?select=id", headers={"apikey": KEY}); r.raise_for_status()
    return f"{len(r.json())} crops readable with public key"
check("database API with publishable key", sb_public)
def auth_settings():
    s = c.get(f"{SB}/auth/v1/settings", headers={"apikey": KEY}).json()
    assert s["external"]["phone"], "phone login disabled"
    return "phone login enabled"
check("phone login enabled", auth_settings)
check("farmer test login (OTP 123456)", lambda: tokens.__setitem__("farmer", login(FARMER)) or "token issued")
check("buyer test login (OTP 123456)", lambda: tokens.__setitem__("buyer", login(BUYER)) or "token issued")
def rls():
    h = {"apikey": KEY, "Authorization": f"Bearer {tokens['buyer']}"}
    me = c.get(f"{SB}/rest/v1/wallets?select=balance", headers=h).json()
    other = c.get(f"{SB}/rest/v1/farmer_profiles?select=reward_points", headers=h).json()
    assert len(me) == 1, f"buyer sees {len(me)} wallets"
    assert other == [], "buyer can read farmer points!"
    return "buyer sees only own wallet, not farmer data"
check("security rules (RLS) as logged-in buyer", rls)
PNG_1PX = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                        "1f15c4890000000d49444154789c6360f8cf000000030101005d0f33a70000000049454e44ae426082")
def storage():
    import base64, json
    tok = tokens["farmer"]
    uid = json.loads(base64.urlsafe_b64decode(tok.split(".")[1] + "==="))["sub"]
    path = f"listing-images/{uid}/connection-check-{uuid.uuid4().hex[:8]}.png"
    h = {"apikey": KEY, "Authorization": f"Bearer {tok}"}
    up = c.post(f"{SB}/storage/v1/object/{path}", headers={**h, "Content-Type": "image/png"}, content=PNG_1PX)
    assert up.status_code == 200, f"upload {up.status_code}: {up.text[:100]}"
    pub = c.get(f"{SB}/storage/v1/object/public/{path}")
    c.request("DELETE", f"{SB}/storage/v1/object/{path}", headers=h)   # clean up
    assert pub.status_code == 200, f"public read {pub.status_code}"
    return "farmer upload + public photo URL work (test image deleted)"
check("crop photo upload & display", storage)

print("\n[3] Backend (Render)")
def health():
    h = c.get(API + "/health").json(); assert h["status"] == "ok", h
    return f"db ok, payments={h['payments']}, ai={h['ai_agent']}"
check("health + database connection", health)
check("market prices", lambda: f"{len(c.get(API + '/market/insights?crop=onion').json()['markets'])} mandis for onion")
check("ML forecast", lambda: c.get(API + "/market/forecast?crop=tomato").json()["model"] or (_ for _ in ()).throw(AssertionError("no forecast")))
def backend_auth():
    rid = uuid.uuid4()
    r = c.get(f"{API}/payments/receipt/{rid}", headers={"Authorization": f"Bearer {tokens['buyer']}"})
    assert r.status_code == 404, f"expected 404 for unknown receipt, got {r.status_code} {r.text[:80]}"
    bad = c.get(f"{API}/payments/receipt/{rid}", headers={"Authorization": "Bearer nonsense"})
    assert bad.status_code == 401, f"bad token got {bad.status_code}"
    return "accepts real login token, rejects fake one"
check("backend verifies Supabase logins", backend_auth)
def cors():
    r = c.options(API + "/market/crops", headers={"Origin": SITE, "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-origin") == SITE, r.headers.get("access-control-allow-origin")
    evil = c.options(API + "/market/crops", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert evil.headers.get("access-control-allow-origin") is None, "CORS open to everyone!"
    return "site allowed, other sites blocked"
check("CORS between site and backend", cors)

print("\n[4] Database")
def db():
    with psycopg.connect(os.environ["DATABASE_URL_SESSION"]) as conn:
        mig = conn.execute("select count(*) from private.schema_migrations").fetchone()[0]
        rt = {r[0] for r in conn.execute("select tablename from pg_publication_tables where pubname='supabase_realtime'")}
        need = {"bids", "listings", "notifications", "transactions", "wallets"}
        assert need <= rt, f"realtime missing {need - rt}"
        rls_off = conn.execute("select count(*) from pg_tables where schemaname='public' and not rowsecurity").fetchone()[0]
        assert rls_off == 0, f"{rls_off} tables without RLS"
        return f"{mig} migrations, live updates on {len(rt)} tables, RLS on every table"
check("migrations, live-update tables, RLS everywhere", db)

print(f"\n{sum(results)}/{len(results)} checks passed")
