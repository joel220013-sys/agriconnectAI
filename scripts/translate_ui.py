"""Machine-translate the UI strings (frontend/src/i18n/locales/en.json) into the
22 scheduled Indian languages using Claude (ANTHROPIC_API_KEY) or Sarvam AI
(SARVAM_API_KEY), validating that every key and every {{placeholder}} survives.
Existing locale files are skipped unless --force.

Usage:
  python scripts/translate_ui.py                 # all missing languages
  python scripts/translate_ui.py kn hi --force   # specific ones
  python scripts/translate_ui.py --engine sarvam

Translations are machine-generated: have a native speaker review them,
especially for low-resource languages.
"""
import argparse
import json
import os
import pathlib
import re
import sys
import time

import anthropic
import httpx
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
LOCALES = ROOT / "frontend" / "src" / "i18n" / "locales"
MODEL = "claude-opus-5-5"
SARVAM_URL = "https://api.sarvam.ai/translate"

LANGS = {
    "hi": "Hindi (Devanagari)", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam",
    "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi (Gurmukhi)", "bn": "Bengali", "or": "Odia",
    "as": "Assamese", "ur": "Urdu (Perso-Arabic)", "ks": "Kashmiri (Perso-Arabic script)",
    "sd": "Sindhi (Perso-Arabic script)", "ne": "Nepali", "gom": "Konkani (Devanagari)",
    "mai": "Maithili (Devanagari)", "doi": "Dogri (Devanagari)", "brx": "Bodo (Devanagari)",
    "sat": "Santali (Ol Chiki script)", "mni": "Manipuri / Meitei (Meetei Mayek script)", "sa": "Sanskrit (Devanagari)",
}
SARVAM_CODE = {code: f"{code}-IN" for code in LANGS} | {"or": "od-IN", "gom": "kok-IN"}

INSTRUCTIONS = """Translate the user-interface strings of an Indian agricultural marketplace app into {lang}.

Audience: farmers, many using a smartphone for the first time, plus crop buyers. Use simple, everyday spoken
words a farmer in that region would use (not formal or literary vocabulary). Keep it short so it fits on buttons.
Well-known loanwords that farmers actually use (OTP, UPI, app, wallet, bid, mandi, quintal, kg, GSTIN, MRP) may stay
as commonly spoken, written in the {lang} script. Keep "AgriConnect AI" and "Krishi Mitra" as brand names,
written in the target script if natural. Crop names: use the local everyday name.

Rules:
- Return ONLY a JSON object with exactly the same nested keys as the input. Translate values only.
- Keep every {{{{placeholder}}}} (e.g. {{{{name}}}}, {{{{count}}}}) exactly as is, untranslated.
- Keep emojis, symbols (₹, %, →, ≥) and numbers unchanged.
"""


def flat(o, p=""):
    out = {}
    for k, v in o.items():
        if isinstance(v, dict):
            out.update(flat(v, f"{p}{k}."))
        else:
            out[p + k] = v
    return out


def unflat(items: dict[str, str], template: dict) -> dict:
    out = {}
    for k, v in template.items():
        if isinstance(v, dict):
            sub_prefix = f"{k}."
            sub_items = {sk[len(sub_prefix):]: sv for sk, sv in items.items() if sk.startswith(sub_prefix)}
            out[k] = unflat(sub_items, v)
        else:
            out[k] = items[k]
    return out


def problems(src: dict, dst: dict) -> list[str]:
    fs, fd = flat(src), flat(dst)
    errs = [f"missing key {k}" for k in fs if k not in fd]
    errs += [f"extra key {k}" for k in fd if k not in fs]
    for k, v in fs.items():
        if k in fd and sorted(re.findall(r"{{\w+}}", v)) != sorted(re.findall(r"{{\w+}}", str(fd[k]))):
            errs.append(f"placeholder mismatch in {k}")
    return errs


def translate_claude(client: anthropic.Anthropic, en: dict, code: str) -> dict:
    lang = LANGS[code]
    messages = [{"role": "user", "content": json.dumps(en, ensure_ascii=False, indent=1)}]
    for attempt in range(3):
        with client.beta.messages.stream(
            model=MODEL, max_tokens=64000,
            system=INSTRUCTIONS.format(lang=lang),
            messages=messages,
            output_config={"effort": "medium"},
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        ) as stream:
            msg = stream.get_final_message()
        if msg.stop_reason in ("refusal", "max_tokens"):
            raise RuntimeError(f"{code}: stopped with {msg.stop_reason}")
        text = "".join(b.text for b in msg.content if b.type == "text").strip()
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
        try:
            out = json.loads(text)
        except json.JSONDecodeError as e:
            errs = [f"invalid JSON: {e}"]
        else:
            errs = problems(en, out)
            if not errs:
                return out
        print(f"  {code}: attempt {attempt + 1} had {len(errs)} problems, retrying")
        messages += [{"role": "assistant", "content": msg.content},
                     {"role": "user", "content": "Fix these problems and return the full corrected JSON only:\n" + "\n".join(errs[:50])}]
    raise RuntimeError(f"{code}: could not produce a valid translation")


def _mask(text: str) -> tuple[str, list[str]]:
    phs = []
    def repl(m):
        idx = len(phs)
        phs.append(m.group(0))
        return f"__{idx}__"
    return re.sub(r"{{\w+}}", repl, text), phs


def _unmask(text: str, phs: list[str]) -> str | None:
    out = text
    for i, ph in enumerate(phs):
        pat = re.compile(rf"__\s*{i}\s*__")
        if not pat.search(out):
            return None
        out = pat.sub(lambda _: ph, out, count=1)
    return out


def _sarvam_call(http: httpx.Client, api_key: str, text: str, target_code: str) -> str:
    for attempt in range(4):
        r = http.post(
            SARVAM_URL,
            headers={"api-subscription-key": api_key},
            json={"input": text, "source_language_code": "en-IN",
                  "target_language_code": target_code, "model": "sarvam-translate:v1"},
            timeout=45,
        )
        if r.status_code == 429 and attempt < 3:
            time.sleep(2 ** (attempt + 1))
            continue
        if r.status_code >= 300:
            raise RuntimeError(f"Sarvam HTTP {r.status_code}: {r.text[:160]}")
        return r.json()["translated_text"]
    raise RuntimeError("Sarvam HTTP 429: rate limit exceeded")


def translate_sarvam(api_key: str, en: dict, code: str) -> dict:
    items = list(flat(en).items())
    target_code = SARVAM_CODE[code]
    masked = []
    for k, v in items:
        m, phs = _mask(v)
        masked.append((k, v, m, phs))

    # Pack into batches <= 1300 chars and <= 25 lines
    batches, cur, cur_len = [], [], 0
    for idx, entry in enumerate(masked):
        line = f"{idx}) {entry[2]}"
        if cur and (cur_len + len(line) + 1 > 1300 or len(cur) >= 25):
            batches.append(cur)
            cur, cur_len = [], 0
        cur.append((idx, entry, line))
        cur_len += len(line) + 1
    if cur:
        batches.append(cur)

    translated = {}
    with httpx.Client(transport=httpx.HTTPTransport(retries=3)) as http:
        for batch in batches:
            payload = "\n".join(x[2] for x in batch)
            raw = _sarvam_call(http, api_key, payload, target_code)
            parsed = {}
            for line in raw.splitlines():
                m = re.match(r"^\s*(\d+)\)\s*(.+)$", line)
                if m:
                    parsed[int(m.group(1))] = m.group(2).strip()
            for idx, (k, orig, m_txt, phs), _ in batch:
                cand = parsed.get(idx)
                restored = _unmask(cand, phs) if cand else None
                if restored is None:
                    # Retry single entry if batch line or placeholder was altered
                    try:
                        single = _sarvam_call(http, api_key, m_txt, target_code).strip()
                        restored = _unmask(single, phs)
                    except RuntimeError:
                        restored = None
                translated[k] = restored if restored is not None else orig

    out = unflat(translated, en)
    errs = problems(en, out)
    if errs:
        raise RuntimeError(f"{code}: validation errors: {errs[:5]}")
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--engine", choices=["auto", "claude", "sarvam"], default="auto")
    args = ap.parse_args()

    has_claude = bool(os.environ.get("ANTHROPIC_API_KEY", "").strip())
    has_sarvam = bool(os.environ.get("SARVAM_API_KEY", "").strip())
    engine = args.engine
    if engine == "auto":
        engine = "claude" if has_claude else "sarvam" if has_sarvam else ""
    if not engine:
        sys.exit("Set ANTHROPIC_API_KEY or SARVAM_API_KEY in .env")

    en = json.loads((LOCALES / "en.json").read_text(encoding="utf-8"))
    todo = args.langs or list(LANGS)
    failed = []
    client = anthropic.Anthropic() if engine == "claude" else None
    sarvam_key = os.environ.get("SARVAM_API_KEY", "").strip()

    def run_one(code: str):
        path = LOCALES / f"{code}.json"
        if path.exists() and not args.force:
            print(f"skip {code} (exists)", flush=True)
            return
        print(f"translating {code} ({LANGS[code]}) via {engine} ...", flush=True)
        out = translate_claude(client, en, code) if engine == "claude" else translate_sarvam(sarvam_key, en, code)
        path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  wrote {path.name}", flush=True)

    for code in todo:
        try:
            run_one(code)
            if engine == "sarvam":
                time.sleep(0.5)
        except (RuntimeError, anthropic.APIError) as e:
            print(f"  FAILED {code}: {e}")
            failed.append(code)
            if "402" in str(e):
                break

    if failed:
        sys.exit(f"failed: {', '.join(failed)}")


if __name__ == "__main__":
    main()
