"""Settings loaded from the project-root .env file."""
import os
import pathlib

from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")


def _get(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


SUPABASE_URL = _get("SUPABASE_URL").rstrip("/")
SUPABASE_ANON_KEY = _get("SUPABASE_ANON_KEY")
DATABASE_URL = _get("DATABASE_URL")  # transaction pooler (6543)

# CORS
FRONTEND_ORIGINS = [o.strip() for o in _get("FRONTEND_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
# also allow Vercel deployments/previews and v0 previews (API auth is a bearer token, not cookies)
FRONTEND_ORIGIN_REGEX = _get("FRONTEND_ORIGIN_REGEX", r"https://([a-z0-9-]+\.)*(vercel\.app|vercel\.run|vusercontent\.net|v0\.build)")

# AI agent (Claude)
ANTHROPIC_API_KEY = _get("ANTHROPIC_API_KEY")
LLM_MODEL = _get("LLM_MODEL", "claude-opus-5-5")
LLM_EFFORT = _get("LLM_EFFORT", "medium")

# NVIDIA (text, vision and speech). Model names and limits live in ai_models.py
NVIDIA_API_KEY = _get("NVIDIA_API_KEY")

# Payments: 'sandbox' (built-in simulated gateway) or 'razorpay' (test mode)
PAYMENT_PROVIDER = _get("PAYMENT_PROVIDER", "sandbox")
SANDBOX_GATEWAY_SECRET = _get("SANDBOX_GATEWAY_SECRET", "dev-sandbox-secret-change-me")
RAZORPAY_KEY_ID = _get("RAZORPAY_KEY_ID")
RAZORPAY_KEY_SECRET = _get("RAZORPAY_KEY_SECRET")

# Bhashini (speech + translation for Indian languages)
BHASHINI_USER_ID = _get("BHASHINI_USER_ID")
BHASHINI_API_KEY = _get("BHASHINI_API_KEY")
BHASHINI_PIPELINE_ID = _get("BHASHINI_PIPELINE_ID", "64392f96daac500b55c543cd")

# Sarvam AI (speech-to-text for 22 languages, text-to-speech for 11, translation for 22)
SARVAM_API_KEY = _get("SARVAM_API_KEY")

# data.gov.in (Agmarknet daily prices)
DATA_GOV_API_KEY = _get("DATA_GOV_API_KEY")

# market recommendation assumptions
TRANSPORT_RS_PER_QUINTAL_KM = float(_get("TRANSPORT_RS_PER_QUINTAL_KM", "0.35"))
MANDI_DEDUCTION_PCT = float(_get("MANDI_DEDUCTION_PCT", "6"))  # commission + market fee + handling
