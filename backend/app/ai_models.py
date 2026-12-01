"""ALL NVIDIA model settings in one place. Swap a model here (or with the env variable named beside it);
no other file needs to change. Choices below were tested on 1 Dec 2026:

* nvidia/nemotron-3-nano-30b-a3b      -> HTTP 410 (retired by NVIDIA), so it cannot be used
* nvidia/nemotron-3.5-lightning-...   -> fast, but its Hindi answer contradicted the verdict it was given
* nvidia/nemotron-3-ultra-550b-a55b   -> correct in English, Hindi and Kannada in 3-4 s  (chosen)
* hosted nemotron-asr-streaming       -> English only (rejects Hindi), so Parakeet multilingual is used
* whisper-large-v3 in Kannada         -> about 55% of characters right, so Kannada uses the phone's own speech
"""
from .config import _get

BASE_URL = _get("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")

# ---- models
TEXT_MODEL = _get("NVIDIA_TEXT_MODEL", "nvidia/nemotron-3-ultra-550b-a55b")
VISION_MODEL = _get("NVIDIA_VISION_MODEL", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning")

# ---- speech (gRPC; function ids come from NVIDIA's own function list for this API key)
SPEECH_SERVER = _get("NVIDIA_SPEECH_SERVER", "grpc.nvcf.nvidia.com:443")
ASR_MODEL = "parakeet-1.1b-rnnt-multilingual-asr"
ASR_FUNCTION_ID = _get("NVIDIA_ASR_FUNCTION_ID", "71203149-d3b7-4460-8231-1be2543a1fca")
ASR_LANGUAGES = {"en": "en-US", "hi": "hi-IN"}
TTS_MODEL = "magpie-tts-multilingual"
TTS_FUNCTION_ID = _get("NVIDIA_TTS_FUNCTION_ID", "877104f7-e885-42b9-8de8-f6e4c6303969")
TTS_VOICES = {"en": ("en-US", "Magpie-Multilingual.EN-US.Aria"), "hi": ("hi-IN", "Magpie-Multilingual.HI-IN.Aria")}
TTS_SAMPLE_RATE = 22050

# ---- behaviour
# Languages where the AI may word an analysis. Kannada is left out: in testing it was fluent but sometimes wrong
# ("small spots" became "small butterflies"), so Kannada analysis uses the app's own fixed sentences.
EXPLAIN_LANGUAGES = {"en", "hi"}
TEMPERATURE_ANALYSIS = 0.2
TEMPERATURE_CHAT = 0.6
EXTRA_BODY = {"chat_template_kwargs": {"enable_thinking": False}}    # direct answers: quicker, and no reasoning text
CALL_TIMEOUT_S = 15        # each call; retried once
TOTAL_BUDGET_S = 35        # everything needed for one reply
MEMORY_MESSAGES = 6

# ---- who may use NVIDIA. It is a trial service, so only the test logins by default ("*" = everyone).
# Read NVIDIA's terms and get users' consent before opening it to real farmers.
ALLOWED_PHONES = {p.strip().lstrip("+") for p in _get(
    "NVIDIA_ALLOWED_PHONES", ",".join(str(919999999990 + i) for i in range(8))).split(",") if p.strip()}
