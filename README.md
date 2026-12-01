# AgriConnect AI 🌾
**An intelligent farmer-to-market direct trading and bidding platform**

Farmers list produce for free, and verified buyers compete in a **stock-market-style live bidding** order book. The farmer accepts the most suitable bid, the buyer's prepaid wallet pays into **escrow**, and the money is released once the buyer confirms delivery. Farmers earn **reward points** they can spend in a company-sponsored **Agri Store**. **Krishi Mitra**, a multilingual AI agent with voice, explains prices, recommends where to sell and compares bids. It works in all **22 scheduled Indian languages**.

> Domain: Agriculture · Themes: Agentic AI, GenAI, Machine Learning, Multilingual NLP, Digital Agriculture, E-Commerce, FinTech

---

## Features by module

| # | Module | What's implemented |
|---|---|---|
| 1 | Registration & profile | Mobile + OTP login (Supabase Auth), **free** for farmers, role chosen at signup, profile (location/GPS, crops, land, farming type, preferred language), dashboards (including recent/completed transactions) |
| 2 | Direct marketplace | Crop listings with photos, quantity, grade, harvest date, expected and minimum price, delivery options; buyer search by crop, state, district, grade, quantity and price; real-time direct chat (`direct_messages`) between a listing's farmer and **verified** buyers (or the buyer in a deal), enforced by row-level security; post-deal phone contact reveal |
| 3 | Live bidding | Real-time order book over WebSockets, buyers can only **raise** their own bids, minimum-price enforcement, outbid alerts, farmer accepts or rejects, accepting closes the listing and creates a transaction, full `bid_events` history, chart, and platform bid statistics |
| 4 | AI agent | **LangGraph** agent using **Claude** with 12 tools (crop finder, prices, best market, forecast, my listings and bids, compare bids, rewards, offers, wallet, deals, listing draft). Tools run under the user's own database permissions. Without an AI key, a **basic mode** answers from the same tools: prices, best market for crop/quantity/location, which bid to accept, guided listing (pre-filled form), how bidding works, demand and forecast, points, offers, wallet and deals, with keywords in several Indian languages |
| 5 | Multilingual voice | UI in 23 languages: 14 fully translated; Kashmiri and Sindhi show Urdu screens, Maithili/Dogri/Bodo/Santali Hindi, Konkani Marathi and Manipuri Bengali until translated (labelled in the picker). RTL for Urdu, Kashmiri and Sindhi. A **Speak** button on every page lets farmers talk to Krishi Mitra and hear the answer; **Listen** buttons read the dashboard, listings and the sell form aloud; new alerts can be read aloud automatically. Speech via **Bhashini / Sarvam AI**, with the device's own voices as fallback — see [Voice](#voice-23-languages) |
| 6 | Rewards | Points ledger with caps (registration, profile, listing, sale, delivery, accurate info, check-in, assistant use); points are loyalty credits, **not cash** |
| 7 | Agri Store | Seeds, fertilizer, tools, equipment and irrigation products; farmer-exclusive prices; company offers unlocked with points; points at checkout (max 20%); product comparison; crop-based recommendations; cash on delivery or online payment through the sandbox gateway, **verified by the server** (HMAC) before the order is marked paid; unpaid orders cannot ship; cancelled paid orders are marked refunded; order tracking and payment status |
| 8 | Market intelligence | Prices across 18 mandis, 7- and 30-day change, demand signal, **XGBoost** 14-day forecast, net-price market recommendation (transport + commission), platform live bidding stats, OpenStreetMap view. Demo prices are synthetic and labelled; **Live India Prices** shows only real data.gov.in / CEDA prices (needs a free key) and says "Daily Price Not Available" otherwise |
| 9 | Buyer wallet | Prepaid wallet, sandbox payment gateway with **HMAC signature verification**, escrow hold → release / refund, receipts, low-balance and payment notifications |
| 13 | Admin | Stats, buyer verification, suspend users, cancel listings or deals, active bids & live bid feed, order status updates, store products & company offers CRUD |
| + | **AgriCollect** (smart farmer grouping) | Small farmers list produce they can sell (crop, variety, quantity, grade, harvest date, location); bulk buyers post requirements (crop, minimum grade, quantity, price, delivery place, deadline, distance). A transparent rule-based matching engine scores each compatible lot (variety, grade, harvest timing, distance, price) and builds groups that add up to the buyer's quantity, with three strategies to compare (best match, nearest, fewest farmers). Farmers approve or decline; the buyer confirms and the order value is held in the wallet escrow (or waits as payment due); after delivery each farmer's share is released (gross by grade, minus shared transport and packaging). The database prevents promising more than a lot holds; every step is in an audit trail; members see each other only by first name, village and rounded distance, phones only after payment. New `agricollect_*` tables; nothing existing changed |
| + | **AI analysis (NVIDIA)** | Krishi Mitra answers price, "should I accept this bid?", weekly trend and "find produce near me" questions, and checks crop photos. **Python calculates every price and yes/no from platform data; the AI (Nemotron 3 Ultra) only explains it**, and its text is rejected if it contains a number that isn't in the data, the wrong script, or anything that contradicts the decision. With fewer than 3 comparable sales or bids it says there isn't enough data. Photos: Nemotron Omni (estimates only; location data removed; photos are not stored). Voice: Parakeet and Magpie for English and Hindi, with the phone's own speech for Kannada and as a fallback. Without NVIDIA, the calculated answers still work. NVIDIA's service is a trial, so only the test logins use it (`NVIDIA_ALLOWED_PHONES`). Change models in `backend/app/ai_models.py` |
| + | Image check | OpenCV heuristic suggests a quality grade from a produce photo (refuses to grade blurry photos) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React (Vite) frontend"]
    UI[Pages: farmer / buyer / admin] --- I18N[i18next · 23 locales]
    UI --- VOICE[Web Speech API]
  end
  subgraph Supabase
    AUTH[Auth: phone OTP · JWT ES256]
    PG[(PostgreSQL<br/>RLS + RPC functions)]
    RT[Realtime WebSockets]
    ST[Storage: photos]
  end
  subgraph API["FastAPI backend (Python)"]
    AG[LangGraph agent] --> CL[Claude API]
    ML[XGBoost forecasts]
    PAY[Payment sandbox<br/>HMAC verify]
    MK[Market intelligence]
    VO[Bhashini ASR/TTS proxy]
    QC[OpenCV quality check]
  end
  UI -- supabase-js --> AUTH & PG & ST
  RT -- live bids, notifications --> UI
  UI -- Bearer JWT --> API
  AG -- tools as the user (RLS) --> PG
  PAY -- credit_wallet_topup() --> PG
  ML --> PG
```

**Design principles**
- **Business rules live in the database.** Bidding, acceptance, escrow, refunds, points and orders are atomic Postgres functions (`supabase/migrations/…_functions.sql`). The browser cannot change balances, points or bid status directly: column-level grants and Row Level Security block it, and `supabase/tests/demo_flow_test.py` proves it.
- **Only the backend can credit a wallet**, and only after verifying the payment signature (`credit_wallet_topup` is executable by the service role only).
- **The AI agent cannot see more than its user.** Every tool query runs with the caller's JWT claims, so RLS applies.

## Tech stack (as suggested in the problem statement)

| Layer | Used |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS, react-router, react-i18next, Chart.js, Leaflet + OpenStreetMap |
| Backend | Python FastAPI, psycopg 3 |
| Database / Auth / Realtime / Storage | Supabase (PostgreSQL 17, phone OTP, JWT, WebSockets) |
| AI agent | LangGraph + Claude (`claude-opus-5-5`, Anthropic SDK) |
| ML | XGBoost, scikit-learn, pandas |
| NLP / speech | Bhashini (ULCA) ASR, TTS, translation; browser Web Speech fallback |
| Payments | Sandbox gateway (Razorpay-compatible signature flow); Razorpay test mode supported |
| Image processing | OpenCV |

## Repository layout

```
backend/app/          FastAPI app
  agent/              LangGraph graph, tools, offline fallback
  ml/                 XGBoost training -> price_forecasts (+ metrics.json)
  routers/            agent, market, payments, voice, quality
  services/market.py  insights, recommendation, forecast queries
frontend/src/         React app (pages/, components/, i18n/locales/)
supabase/migrations/  schema, business logic, security (RLS), reference data
supabase/tests/       end-to-end DB test of the demo flow
scripts/              migrate, seed prices, import Agmarknet, seed demo marketplace, translate UI, make admin
```

## Run it locally

**Prerequisites:** Python 3.11+, Node 20+, and a Supabase project.

1. **Configure.** Copy `.env.example` to `.env` and fill in the Supabase URL, anon key and database URLs (Supabase → Project Settings). `.env` is git-ignored.
2. **Supabase dashboard → Authentication → Providers → Phone:** enable it. For demos, add *test phone numbers* with fixed OTPs (e.g. `919999999991=123456`) so no SMS provider is needed.
3. **Backend and database**
   ```bash
   python -m venv .venv && .venv/Scripts/activate        # Windows (Linux/macOS: source .venv/bin/activate)
   pip install -r backend/requirements.txt
   python scripts/db_migrate.py                           # schema, functions, RLS, reference data
   python scripts/seed_market_prices.py                   # 1 year of mandi prices
   python -m backend.app.ml.train_price_model             # train XGBoost, write forecasts
   python scripts/seed_demo_marketplace.py                # optional demo listings & bids
   python supabase/tests/demo_flow_test.py                # optional: verify the demo flow (rolled back)
   python -m uvicorn backend.app.main:app --reload --port 8000
   ```
   API docs: <http://localhost:8000/docs>
4. **Frontend**
   ```bash
   cd frontend && npm install && npm run dev               # http://localhost:5173
   ```
5. **Admin:** log in once with a number, then run `python scripts/make_admin.py 9999999990`.
6. **Optional:**
   - `ANTHROPIC_API_KEY` enables the full AI agent (without it, a keyword-based basic mode answers).
   - `python scripts/translate_ui.py` generates the 22 UI translations (uses `ANTHROPIC_API_KEY` or `SARVAM_API_KEY`).
   - `python scripts/import_agmarknet.py` imports live daily mandi prices when `DATA_GOV_API_KEY` is set.
   - `BHASHINI_*` keys enable server-side Indian-language speech.
   - `PAYMENT_PROVIDER=razorpay` plus test keys switches to Razorpay test mode.

## Tests

| Suite | What it proves | Run |
|---|---|---|
| `supabase/tests/demo_flow_test.py` | Database rules for the whole flow (registration, profile, listing, bids, escrow, delivery, points, coupons, RLS). Rolled back. | `python supabase/tests/demo_flow_test.py` |
| `backend/tests/e2e_workflow_test.py` | The mandatory workflow end to end on the running system, with a real browser: live bid updates, accept and auto-close, transaction, points, wallet history and receipts, sandbox top-up clicked through in the UI, plus invalid input, duplicate rewards, insufficient balance, refunds, unauthorized actions, tampered payment signatures, store payments and backend outage. 71 checks. Creates records marked "E2E test". | `pip install -r backend/requirements-dev.txt`, then start backend and frontend and run `python backend/tests/e2e_workflow_test.py` |
| `backend/tests/test_india_prices.py` | India Prices endpoints, honest "not available" state, price maths, de-duplication, sync requires login. Cleans up after itself. | `python backend/tests/test_india_prices.py` |
| `backend/tests/agricollect_test.py` | AgriCollect: role access, matching excludes wrong grade / late harvest / too far / other variety, three strategies, payment split adds up, one active group per requirement, database refuses over-allocation, payment due on low balance, escrow hold, delivery pays once, refund on cancel, privacy before payment, audit trail. 49 checks. Cleans up its rows. | start the backend, then `python backend/tests/agricollect_test.py` |
| `backend/tests/ai_analysis_test.py` | Assistant maths, safety checks on AI text, routing in three languages, photo rules, timeouts and retries, and that demo listings can't affect real trading. 93 checks; no AI calls; database part is rolled back. | `python backend/tests/ai_analysis_test.py` |
| `backend/tests/nvidia_live_test.py` | Each NVIDIA model, then voice → analysis → voice, photos and memory. 25 checks; needs `NVIDIA_API_KEY`; deletes its chats. | start the backend, then `python backend/tests/nvidia_live_test.py` |
| `scripts/check_connections.py` | The deployed site, Supabase, Render and the database are wired correctly (14 checks). | `python scripts/check_connections.py` |

**Sample data for a demo:** `python scripts/demo_data.py add` (or `status` / `remove`) creates listings labelled **Demo**. Nobody can bid on them, and they don't count in real figures.

## Demo script (matches the problem statement)
1. **Farmer** registers with phone + OTP (free, +50 points), completes the profile (+100) and lists *Tomato, 20 quintal, grade A*. "Suggest price with AI" fills in market-based prices (+10 points).
2. **Buyer A** and **Buyer B** (two other browser windows) open the listing and bid. The farmer's order book updates live, and Buyer B gets an "outbid" alert when A raises.
3. **Buyer A wallet:** *Add money* → sandbox UPI → signature verified → balance and history update, receipt shown.
4. **Farmer** accepts the best bid. The listing closes, a transaction (`TXN-…`) is created, the buyer's money moves to escrow, the farmer gets +100 points, and other bidders are notified.
5. **Buyer** confirms delivery. Escrow is released to the farmer, who gets +50 and +25 points.
6. **Farmer** unlocks a company coupon with points and buys seeds in the Agri Store using coupon + points. The admin moves the order to *shipped* and the farmer sees the tracking update.
7. **Krishi Mitra**: tap 🎤 and ask in Kannada, *"ಈರುಳ್ಳಿ ಎಲ್ಲಿ ಮಾರಿದರೆ ಹೆಚ್ಚು ಬೆಲೆ?"* ("Where will onions fetch a better price?"). The answer comes back in Kannada with net prices per mandi.

## API documentation

**FastAPI** (interactive docs at `/docs`, OpenAPI at `/openapi.json`):

| Method | Path | Purpose |
|---|---|---|
| POST | `/agent/chat` | AI agent: `{message, conversation_id?, language?, voice?}` → `{reply, actions, tools_used}` |
| GET | `/market/crops`, `/market/insights?crop=`, `/market/history?crop=`, `/market/forecast?crop=` | Market intelligence |
| GET | `/market/recommend?crop=&quantity=&unit=&lat=&lng=` | Best mandis by net price |
| POST | `/payments/topup/order` → `/payments/sandbox/pay` → `/payments/topup/verify` | Wallet top-up with signature verification |
| GET | `/payments/receipt/{entry_id}` | Wallet receipt |
| GET | `/voice/languages` | Per-language support: `{engine, languages: {code: {name, asr, tts, translation}}}` |
| GET/POST | `/voice/status`, `/voice/asr`, `/voice/tts`, `/voice/translate` | Bhashini speech; translation via Bhashini, else Claude |
| POST | `/quality/grade` | Produce photo → suggested grade |

**Database RPC** (called from the browser with `supabase.rpc`; every function checks the caller):
`place_bid`, `withdraw_bid`, `reject_bid`, `accept_bid`, `pay_transaction`, `confirm_delivery`, `cancel_transaction`, `cancel_listing`, `redeem_offer`, `place_order`, `cancel_order`, `claim_daily_checkin`, `request_buyer_verification`, `get_counterparty_contact`, `platform_trade_stats`, and for admins `admin_stats`, `admin_set_buyer_verification`, `admin_set_suspended`, `admin_update_order_status`.

## ML model
`backend/app/ml/train_price_model.py` trains one gradient-boosted model per forecast horizon (1–14 trading days) across all mandi/crop series. It uses scale-free features (returns over 1/7/14/28 days, moving-average gaps, volatility, arrivals, seasonality) and is evaluated on the last 30 trading days against a naive "price stays the same" baseline (`models/metrics.json`). On the current demo data it is **3% better than naive at 7 days and 5% better at 14 days**. Forecasts are shown with a 95% band and labelled as estimates.

## Voice (23 languages)

Built for farmers who find reading and typing hard:

- **Speak button (every page):** tap once, speak in your language. Krishi Mitra answers on screen and aloud, and can open the right screen (for example "sell 10 quintal tomato" opens a pre-filled sell form).
- **Listen buttons:** dashboard summary, each listing, and the sell-form preview.
- **Read alerts aloud:** optional; new bids and other alerts are spoken as they arrive.
- **Language picker** shows, per language, whether this device can read aloud and hear you.

Engines, best first (`backend/app/routers/voice.py`, `frontend/src/lib/voice.js`); each is enabled by setting its key:

| | Bhashini (`BHASHINI_USER_ID`, `BHASHINI_API_KEY`) | Sarvam AI (`SARVAM_API_KEY`) | Device (no key) |
|---|---|---|---|
| Speech → text | per available model | **all 22 + English** (`saaras:v4`) | browser recogniser: en, hi, bn, gu, kn, ml, mr, ta, te, ur, ne, pa |
| Text → speech | per available model | own voice for 11 (en, hi, bn, ta, te, gu, kn, ml, mr, pa, or) | installed voices |
| Translation | per available model | **all 22 + English** (`sarvam-translate:v1`) | — (Claude if `ANTHROPIC_API_KEY`) |

With Sarvam, every language can be read aloud, and the app labels anything that is not the language's own voice:

| Languages | How they are read aloud |
|---|---|
| English, Hindi, Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi, Odia | own voice |
| Nepali, Konkani, Maithili, Dogri, Bodo, Sanskrit (Devanagari) | Hindi voice reading the text ("Read with the Hindi voice…") |
| Assamese | Bengali voice reading the text |
| Urdu, Kashmiri, Sindhi, Santali, Manipuri | translated to Hindi and read in Hindi ("There is no … voice yet, so this was read aloud in Hindi.") |

Screen text is still English until the UI translations exist, so it is translated just before it is spoken. Krishi Mitra's basic mode (no `ANTHROPIC_API_KEY`) answers from real data, and its answers are translated into the farmer's language. Recent audio and translations are cached, so replaying a phrase costs no credits.

## Crop catalogue
About **1,250 crops** are built from the *World Agricultural Master Catalogue* (30 categories, 1,691 entries) by `scripts/build_crop_catalogue.py`:
- **Cleaning:** synonyms are merged (pigeon pea = red gram = tur), and other names, including Indian names (arhar, bhindi, adike…), are kept for search. The app's original 25 crop IDs are unchanged.
- **Blocked:** cannabis, coca and opium poppy can't be listed (NDPS Act).
- **Warnings:** crops needing a permit (tobacco, sandalwood, agarwood…), poisonous plants and invasive species show a warning.
- **Units:** each crop has its own selling units (kg/quintal/tonne, plus piece, dozen, bunch, stem, pot, cubic ft). The database enforces them.
- **Ordering:** 149 crops commonly traded in India are shown first.
- **Photos:** one photo per crop from Wikimedia Commons, matched by name and checked against the Wikipedia description. Only verified matches (about 1,030) are shown; the rest show a placeholder. Corrections are in `PHOTO_OVERRIDES`.

Output: `supabase/data/crops.json` and the migration `supabase/migrations/20261201000007_crop_catalogue_data.sql`.

## Datasets & attribution
- **Mandi prices:** the repository ships **synthetic** data (`source='synthetic'`) shaped like **Agmarknet** (Directorate of Marketing & Inspection, Govt. of India) daily prices, so it runs without keys. Real data: the *Current Daily Price of Various Commodities from Various Markets (Mandi)* dataset on **data.gov.in**, published under the Government Open Data License – India.
- **Live India Prices (real):** official Agmarknet prices from **data.gov.in** (`scripts/sync_india_prices.py`; data.gov.in blocks foreign cloud servers, so run it from a computer in India) and from **CEDA, Ashoka University** (`scripts/import_ceda_prices.py`). *Source: CEDA, Ashoka University — Agmarknet data*, used under CEDA's terms (free for non-commercial use with attribution). CEDA publishes with a delay; the page always shows each price's real date.
- **Mandi locations:** approximate public coordinates of APMC markets.
- **Map tiles:** © OpenStreetMap contributors (ODbL).
- **Crop list:** *World Agricultural Master Catalogue* (provided reference document), cleaned as described above.
- **Machine photos (AgriMachine):** one real photo per machine type from Wikimedia Commons (CC BY / CC BY-SA / public domain); authors, licences and file pages are listed in `frontend/src/lib/machinePhotos.js` and shown on hover. They are labelled "Sample photo" until an owner uploads photos of their own machine.
- **Crop photos:** Wikimedia Commons contributors. Each photo is freely licensed (CC BY / CC BY-SA / public domain), and its author and licence are on the file page stored in `crops.image_page`. Hovering a photo in the app shows the credit.
- **Speech/translation:** Bhashini (MeitY, Govt. of India), optional.
- **Sponsor companies and products** in the store are **fictional** demo data.
- **UI translations** are machine-generated with Claude (`scripts/translate_ui.py`) and should be reviewed by native speakers.

## Security notes
- No secrets in the repository: `.env` is git-ignored, and `.env.example` documents every variable.
- Row Level Security is on for every table, and writes to money, points and bid state go only through checked RPC functions.
- Admin cannot be self-assigned at signup. Payments are verified with HMAC-SHA256 and credited idempotently.
- Phone numbers are never stored in public profile tables. They are revealed only to the two parties of a deal.

## Screenshots
Captured from the live site with the test accounts (personal names replaced by "Test User").

| | |
|---|---|
| ![Landing page](docs/screenshots/01-landing.png)<br>Landing page | ![Mobile number + OTP login, role and language at signup](docs/screenshots/02-login-otp.png)<br>Mobile number + OTP login, role and language at signup |
| ![Market intelligence: mandi prices, trend, XGBoost forecast, best market](docs/screenshots/03-market-intelligence.png)<br>Market intelligence: mandi prices, trend, XGBoost forecast, best market | ![Live India Prices (real data.gov.in / CEDA data only)](docs/screenshots/04-live-india-prices.png)<br>Live India Prices (real data.gov.in / CEDA data only) |
| ![Sell crop: 1,250-crop picker with photos and live listing preview](docs/screenshots/05-sell-crop.png)<br>Sell crop: 1,250-crop picker with photos and live listing preview | ![Accepted bid: listing closed, transaction recorded, final bids, verified-buyer chat, bid history](docs/screenshots/06-bidding-closed-transaction.png)<br>Accepted bid: listing closed, transaction recorded, final bids, verified-buyer chat, bid history |
| ![Deals: escrow, delivery, payout and refunds](docs/screenshots/07-deals.png)<br>Deals: escrow, delivery, payout and refunds | ![Reward points and company-sponsored offers](docs/screenshots/08-rewards.png)<br>Reward points and company-sponsored offers |
| ![Agri Store with farmer prices, comparison and recommendations](docs/screenshots/09-agri-store.png)<br>Agri Store with farmer prices, comparison and recommendations | ![Krishi Mitra AI agent answering from real data](docs/screenshots/10-krishi-mitra-agent.png)<br>Krishi Mitra AI agent answering from real data |
| ![Voice: tap Speak on any page and talk in your language](docs/screenshots/11-voice-panel.png)<br>Voice: tap Speak on any page and talk in your language | ![Buyer prepaid wallet: balance, escrow, history and receipts](docs/screenshots/12-buyer-wallet.png)<br>Buyer prepaid wallet: balance, escrow, history and receipts |
| ![Buyer dashboard](docs/screenshots/13-buyer-dashboard.png)<br>Buyer dashboard | ![The interface in Kannada (one of 23 languages)](docs/screenshots/14-kannada-ui.png)<br>The interface in Kannada (one of 23 languages) |
