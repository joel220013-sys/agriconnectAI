"""Machine-translate the UI strings (frontend/src/i18n/locales/en.json) into the
22 scheduled Indian languages using Claude, validating that every key and every
{{placeholder}} survives. Existing locale files are skipped unless --force.

Usage:
  python scripts/translate_ui.py                 # all missing languages
  python scripts/translate_ui.py kn hi --force   # specific ones

Needs ANTHROPIC_API_KEY in .env. Translations are machine-generated: have a
native speaker review them, especially for low-resource languages.
"""
import argparse
import json
import pathlib
import re
import sys

import anthropic
from dotenv import load_dotenv

ROOT = pathlib.Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
LOCALES = ROOT / "frontend" / "src" / "i18n" / "locales"
MODEL = "claude-opus-5-5"

LANGS = {
    "hi": "Hindi (Devanagari)", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam",
    "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi (Gurmukhi)", "bn": "Bengali", "or": "Odia",
    "as": "Assamese", "ur": "Urdu (Perso-Arabic)", "ks": "Kashmiri (Perso-Arabic script)",
    "sd": "Sindhi (Perso-Arabic script)", "ne": "Nepali", "gom": "Konkani (Devanagari)",
    "mai": "Maithili (Devanagari)", "doi": "Dogri (Devanagari)", "brx": "Bodo (Devanagari)",
    "sat": "Santali (Ol Chiki script)", "mni": "Manipuri / Meitei (Meetei Mayek script)", "sa": "Sanskrit (Devanagari)",
}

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


def problems(src: dict, dst: dict) -> list[str]:
    fs, fd = flat(src), flat(dst)
    errs = [f"missing key {k}" for k in fs if k not in fd]
    errs += [f"extra key {k}" for k in fd if k not in fs]
    for k, v in fs.items():
        if k in fd and sorted(re.findall(r"{{\w+}}", v)) != sorted(re.findall(r"{{\w+}}", str(fd[k]))):
            errs.append(f"placeholder mismatch in {k}")
    return errs


def translate(client: anthropic.Anthropic, en: dict, code: str) -> dict:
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


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    en = json.loads((LOCALES / "en.json").read_text(encoding="utf-8"))
    client = anthropic.Anthropic()
    todo = args.langs or list(LANGS)
    failed = []
    for code in todo:
        path = LOCALES / f"{code}.json"
        if path.exists() and not args.force:
            print(f"skip {code} (exists)")
            continue
        print(f"translating {code} ({LANGS[code]}) ...", flush=True)
        try:
            out = translate(client, en, code)
        except (RuntimeError, anthropic.APIError) as e:
            print(f"  FAILED: {e}")
            failed.append(code)
            continue
        path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  wrote {path.name}")
    if failed:
        sys.exit(f"failed: {', '.join(failed)}")


if __name__ == "__main__":
    main()
