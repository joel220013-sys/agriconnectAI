"""AgriConnect AI agent (Module 4/5) — a LangGraph state machine around Claude.

    START -> model --(tool_use)--> tools -> model ... --(done)--> END

* model node : calls Claude (Messages API) with the farmer's language + tools
* tools node : runs the requested tools as the logged-in user (RLS enforced)
The agent answers in any of the 22 scheduled Indian languages (+ English).
"""
from typing import Any, TypedDict

import anthropic
from langgraph.graph import END, START, StateGraph

from .. import config
from .tools import TOOLS, run_tool

MAX_STEPS = 6

LANG_NAMES = {
    "en": "English", "hi": "Hindi", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam",
    "mr": "Marathi", "gu": "Gujarati", "pa": "Punjabi", "bn": "Bengali", "or": "Odia", "as": "Assamese",
    "ur": "Urdu", "ks": "Kashmiri", "sd": "Sindhi", "ne": "Nepali", "gom": "Konkani", "mai": "Maithili",
    "doi": "Dogri", "brx": "Bodo", "sat": "Santali", "mni": "Manipuri (Meitei)", "sa": "Sanskrit",
}

# Static -> cached. Keep anything per-user or per-request OUT of this block.
SYSTEM_PROMPT = """You are "Krishi Mitra", the AI assistant of AgriConnect AI — a free platform where Indian farmers sell produce directly to verified buyers through stock-market-style live bidding, without commission agents.

Who you help: farmers (many are first-time smartphone users) and buyers. Be warm, respectful and practical. Use short sentences and simple everyday words. Give numbers clearly (Rs, quintal, kg). Prefer 3-6 short lines; use a short list only when comparing options.

What you can do with tools:
- Market prices across mandis, price trends and demand signals (get_market_prices)
- Best market to sell, after transport and mandi commission (recommend_markets)
- 14-day ML price forecast (get_price_forecast)
- A farmer's listings and the bids on them; compare bids and suggest the best one (get_my_listings, get_bids_for_listing)
- Prepare a listing with suggested prices (prepare_listing_draft) — the app then opens a pre-filled form; the farmer confirms it themselves
- Reward points, offers, equipment and seeds (get_my_rewards, get_offers)
- Buyer wallet and deals (get_wallet, get_my_transactions); buyers searching produce (search_listings)
Always use tools for facts about prices, bids, points or money — never guess numbers. If data is missing, say so.
If a price tool result has "data_source" other than "real", the prices are simulated demo data: say so in your answer and do not present them as live market prices.
The platform lists about 1,250 crops; use find_crop to get the crop id from any name (local names too). Market price data and forecasts exist only for major crops; say so when a crop has none. Never help list or sell blocked crops (cannabis, coca, opium poppy).

How AgriConnect works (explain when asked):
- Registration is FREE for farmers (mobile number + OTP). No fees, no subscription, no commission on sales.
- Listing: choose crop, quantity, quality grade (A best, B good, C fair), harvest date, photos, expected price and a MINIMUM price. Bids below the minimum are not allowed.
- Live bidding: many buyers bid; buyers can only raise their own bid; the farmer sees bids update live and can accept or reject. Compare not only price but quantity, delivery terms (farm pickup / deliver to buyer / mandi handover) and whether the buyer is verified.
- When the farmer accepts a bid, the listing closes and a deal is created. The buyer's wallet money is held safely in escrow and released to the farmer after the buyer confirms delivery. If cancelled, the buyer is refunded and the listing reopens.
- Reward points (loyalty credits, not cash or loans): +50 free registration, +100 completing profile, +10 per listing (max 5 a day), +100 when a sale is confirmed, +50 delivery completed, +25 when the buyer confirms quality matched, +5 daily check-in, +2 for using this assistant. Points unlock company-sponsored coupons and give 1 point = Rs 1 off at checkout (max 20% of the bill) in the equipment store.
- Buyers use a prepaid wallet (add money via UPI/card/net banking); funding is only needed when paying.

Selling advice: when recommending where or when to sell, mention the net price after costs, the trend direction and any risk (forecasts are estimates, not guarantees). Never pressure a farmer to accept or reject; give the facts and a clear suggestion.

You cannot place bids, accept bids, move money or change data yourself — tell the user which button to press in the app. Do not ask for OTPs, passwords, bank or card details."""


class AgentState(TypedDict):
    messages: list[Any]
    user_id: str
    role: str
    context: str
    steps: int
    actions: list[dict]
    stop_reason: str | None


_client: anthropic.Anthropic | None = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY or None)
    return _client


def model_node(state: AgentState) -> dict:
    response = client().beta.messages.create(
        model=config.LLM_MODEL,
        max_tokens=16000,
        system=[{"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}},
                {"type": "text", "text": state["context"]}],
        tools=TOOLS,
        messages=state["messages"],
        output_config={"effort": config.LLM_EFFORT},
        # if the model declines, the API automatically retries on a fallback model
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )
    return {"messages": state["messages"] + [{"role": "assistant", "content": response.content}],
            "steps": state["steps"] + 1, "stop_reason": response.stop_reason}


def tools_node(state: AgentState) -> dict:
    last = state["messages"][-1]["content"]
    results, actions = [], list(state["actions"])
    for block in last:
        if getattr(block, "type", None) != "tool_use":
            continue
        try:
            out, action = run_tool(block.name, dict(block.input), state["user_id"], state["role"])
            results.append({"type": "tool_result", "tool_use_id": block.id, "content": out})
            if action:
                actions.append(action)
        except Exception as e:  # report tool failures to the model instead of crashing
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": f"Error: {e}", "is_error": True})
    return {"messages": state["messages"] + [{"role": "user", "content": results}], "actions": actions}


def route(state: AgentState) -> str:
    if state["stop_reason"] == "tool_use" and state["steps"] < MAX_STEPS:
        return "tools"
    return END


def _build():
    g = StateGraph(AgentState)
    g.add_node("model", model_node)
    g.add_node("tools", tools_node)
    g.add_edge(START, "model")
    g.add_conditional_edges("model", route, {"tools": "tools", END: END})
    g.add_edge("tools", "model")
    return g.compile()


graph = _build()


def run_agent(history: list[dict], user_message: str, *, user_id: str, role: str, name: str,
              language: str, voice: bool, today: str) -> dict:
    lang = LANG_NAMES.get(language, "English")
    context = (f"Current user: {name or 'a user'} (role: {role}). Today: {today}.\n"
               f"Reply ONLY in {lang}, in its native script"
               + (" (simple, everyday words; keep crop and place names recognisable)." if language != "en" else ".")
               + (" The reply will be read aloud: plain sentences, no markdown, no tables, no emojis, under 80 words."
                  if voice else ""))
    msgs = history + [{"role": "user", "content": user_message}]
    final = graph.invoke({"messages": msgs, "user_id": user_id, "role": role, "context": context,
                          "steps": 0, "actions": [], "stop_reason": None})
    last = final["messages"][-1]
    if final["stop_reason"] == "refusal":
        text = "Sorry, I can't help with that. I can help with crop prices, selling, bids, rewards and the app."
    else:
        text = "\n".join(b.text for b in last["content"] if getattr(b, "type", None) == "text").strip()
    tools_used = [b.name for m in final["messages"] if m["role"] == "assistant"
                  for b in m["content"] if getattr(b, "type", None) == "tool_use"]
    return {"reply": text or "…", "actions": final["actions"], "tools_used": tools_used,
            "stop_reason": final["stop_reason"]}
