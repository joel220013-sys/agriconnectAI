-- =====================================================================
-- AgriConnect AI — core schema
-- Modules covered: 1 Profiles, 2 Marketplace, 3 Bidding, 4 AI agent,
-- 6 Rewards, 7 Equipment store, 8 Market intelligence, 9 Buyer wallet
-- =====================================================================

create schema if not exists private;   -- internal helpers, NOT exposed via the API

-- ---------- enums ----------
create type public.user_role           as enum ('farmer', 'buyer', 'admin');
create type public.listing_status      as enum ('active', 'sold', 'cancelled');
create type public.bid_status          as enum ('active', 'accepted', 'rejected', 'withdrawn', 'cancelled');
create type public.txn_status          as enum ('pending_payment', 'paid', 'completed', 'cancelled');
create type public.quality_grade       as enum ('A', 'B', 'C');
create type public.wallet_entry_type   as enum ('topup', 'hold', 'release_to_farmer', 'refund', 'adjustment');
create type public.order_status        as enum ('placed', 'confirmed', 'shipped', 'delivered', 'cancelled');
create type public.verification_status as enum ('unverified', 'pending', 'approved', 'rejected');

-- ---------- reference: languages (22 scheduled + English) ----------
create table public.languages (
  code        text primary key,
  name_en     text not null,
  native_name text not null,
  script      text not null,
  rtl         boolean not null default false,
  scheduled   boolean not null default true,   -- in the 8th Schedule of the Constitution
  sort_order  int not null default 0
);

-- ---------- Module 1: users & profiles ----------
create table public.profiles (
  id                 uuid primary key references auth.users (id) on delete cascade,
  role               public.user_role not null default 'farmer',
  full_name          text not null default '',
  preferred_language text not null default 'en' references public.languages (code),
  state              text,
  district           text,
  village            text,
  avatar_url         text,
  profile_completed  boolean not null default false,
  is_suspended       boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.farmer_profiles (
  id              uuid primary key references public.profiles (id) on delete cascade,
  land_acres      numeric(8, 2) check (land_acres >= 0),
  crops           text[] not null default '{}',
  farming_type    text check (farming_type in ('organic', 'conventional', 'mixed')),
  irrigation      text check (irrigation in ('rainfed', 'borewell', 'canal', 'drip', 'sprinkler', 'other')),
  lat             double precision,
  lng             double precision,
  reward_points   integer not null default 0 check (reward_points >= 0),
  lifetime_points integer not null default 0,
  updated_at      timestamptz not null default now()
);

create table public.buyer_profiles (
  id            uuid primary key references public.profiles (id) on delete cascade,
  business_name text,
  buyer_type    text check (buyer_type in ('retailer', 'wholesaler', 'company', 'consumer', 'exporter', 'processor')),
  gstin         text,
  verification  public.verification_status not null default 'unverified',
  verified_at   timestamptz,
  updated_at    timestamptz not null default now()
);

-- ---------- Module 2: crops & listings ----------
create table public.crops (
  id           text primary key,                 -- slug, e.g. 'tomato'
  name_en      text not null,
  category     text not null,                    -- cereal, vegetable, pulse, oilseed, cash, fruit, spice, plantation
  default_unit text not null default 'quintal',
  image_url    text
);

create table public.listings (
  id               uuid primary key default gen_random_uuid(),
  farmer_id        uuid not null references public.profiles (id) on delete cascade,
  crop_id          text not null references public.crops (id),
  variety          text,
  description      text,
  quantity         numeric(12, 2) not null check (quantity > 0),
  unit             text not null default 'quintal' check (unit in ('kg', 'quintal', 'tonne')),
  quality_grade    public.quality_grade not null default 'B',
  harvest_date     date,
  expected_price   numeric(12, 2) not null check (expected_price > 0),  -- asking price per unit
  min_price        numeric(12, 2) not null check (min_price > 0),       -- reserve price per unit
  images           text[] not null default '{}',
  state            text,
  district         text,
  village          text,
  lat              double precision,
  lng              double precision,
  delivery_options text[] not null default '{farm_pickup}',
  bid_end_at       timestamptz,                                          -- optional bidding deadline
  status           public.listing_status not null default 'active',
  highest_bid      numeric(12, 2),                                       -- cached
  bid_count        integer not null default 0,                           -- cached
  accepted_bid_id  uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  closed_at        timestamptz,
  constraint min_le_expected check (min_price <= expected_price)
);
create index listings_status_crop_idx on public.listings (status, crop_id);
create index listings_farmer_idx      on public.listings (farmer_id);
create index listings_district_idx    on public.listings (state, district);

-- ---------- Module 3: bidding ----------
create table public.bids (
  id             uuid primary key default gen_random_uuid(),
  listing_id     uuid not null references public.listings (id) on delete cascade,
  buyer_id       uuid not null references public.profiles (id) on delete cascade,
  price_per_unit numeric(12, 2) not null check (price_per_unit > 0),
  quantity       numeric(12, 2) not null check (quantity > 0),
  total_amount   numeric(16, 2) generated always as (round(price_per_unit * quantity, 2)) stored,
  delivery_mode  text not null default 'farm_pickup'
                 check (delivery_mode in ('farm_pickup', 'deliver_to_buyer', 'mandi_handover')),
  delivery_by    date,
  note           text check (char_length(note) <= 500),
  status         public.bid_status not null default 'active',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- a buyer holds at most one live bid per listing (raising updates it)
create unique index bids_one_active_per_buyer on public.bids (listing_id, buyer_id) where status = 'active';
create index bids_listing_idx on public.bids (listing_id, status, price_per_unit desc);
create index bids_buyer_idx   on public.bids (buyer_id);

alter table public.listings
  add constraint listings_accepted_bid_fk foreign key (accepted_bid_id) references public.bids (id) on delete set null;

-- append-only history of every bid action (feeds price analysis / order-book ticker)
create table public.bid_events (
  id             bigint generated always as identity primary key,
  listing_id     uuid not null references public.listings (id) on delete cascade,
  bid_id         uuid references public.bids (id) on delete cascade,
  buyer_id       uuid references public.profiles (id) on delete set null,
  crop_id        text not null references public.crops (id),
  event          text not null check (event in ('placed', 'raised', 'withdrawn', 'accepted', 'rejected', 'closed', 'cancelled')),
  price_per_unit numeric(12, 2),
  quantity       numeric(12, 2),
  created_at     timestamptz not null default now()
);
create index bid_events_listing_idx on public.bid_events (listing_id, created_at desc);
create index bid_events_crop_idx    on public.bid_events (crop_id, created_at desc);

-- ---------- Module 9: buyer wallet (defined before transactions reference it) ----------
create sequence public.receipt_seq;

create table public.wallets (
  buyer_id              uuid primary key references public.profiles (id) on delete cascade,
  balance               numeric(14, 2) not null default 0 check (balance >= 0),   -- spendable
  held                  numeric(14, 2) not null default 0 check (held >= 0),      -- escrow for accepted bids
  low_balance_threshold numeric(14, 2) not null default 5000,
  updated_at            timestamptz not null default now()
);

create table public.payment_orders (
  id                  uuid primary key default gen_random_uuid(),
  buyer_id            uuid not null references public.profiles (id) on delete cascade,
  amount              numeric(14, 2) not null check (amount between 100 and 1000000),
  currency            text not null default 'INR',
  provider            text not null default 'sandbox' check (provider in ('sandbox', 'razorpay')),
  provider_order_id   text unique,
  provider_payment_id text unique,
  status              text not null default 'created' check (status in ('created', 'paid', 'failed', 'expired')),
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);
create index payment_orders_buyer_idx on public.payment_orders (buyer_id, created_at desc);

-- ---------- Module 3: transactions (accepted bids) ----------
create table public.transactions (
  id                uuid primary key default gen_random_uuid(),
  receipt_no        text not null unique
                    default ('TXN-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')),
  listing_id        uuid not null references public.listings (id) on delete cascade,
  bid_id            uuid not null unique references public.bids (id) on delete cascade,
  farmer_id         uuid not null references public.profiles (id),
  buyer_id          uuid not null references public.profiles (id),
  crop_id           text not null references public.crops (id),
  quantity          numeric(12, 2) not null,
  unit              text not null,
  price_per_unit    numeric(12, 2) not null,
  total_amount      numeric(16, 2) not null,
  delivery_mode     text not null,
  status            public.txn_status not null default 'pending_payment',
  payout_status     text not null default 'not_due' check (payout_status in ('not_due', 'held', 'released', 'refunded')),
  quality_confirmed boolean,
  buyer_rating      smallint check (buyer_rating between 1 and 5),
  cancel_reason     text,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz,
  completed_at      timestamptz,
  cancelled_at      timestamptz
);
-- only one live (non-cancelled) transaction per listing
create unique index transactions_one_live_per_listing on public.transactions (listing_id) where status <> 'cancelled';
create index transactions_farmer_idx on public.transactions (farmer_id, created_at desc);
create index transactions_buyer_idx  on public.transactions (buyer_id, created_at desc);

create table public.wallet_entries (
  id               uuid primary key default gen_random_uuid(),
  receipt_no       text not null unique
                   default ('WAL-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')),
  buyer_id         uuid not null references public.wallets (buyer_id) on delete cascade,
  entry_type       public.wallet_entry_type not null,
  amount           numeric(14, 2) not null check (amount > 0),
  balance_after    numeric(14, 2) not null,
  held_after       numeric(14, 2) not null,
  transaction_id   uuid references public.transactions (id) on delete set null,
  payment_order_id uuid references public.payment_orders (id) on delete set null,
  description      text,
  created_at       timestamptz not null default now()
);
create index wallet_entries_buyer_idx on public.wallet_entries (buyer_id, created_at desc);

-- ---------- Module 6: rewards ----------
create table public.reward_rules (
  code         text primary key,
  description  text not null,
  points       integer not null,
  daily_cap    integer,     -- max awards per IST day (null = unlimited)
  lifetime_cap integer,     -- max awards ever (null = unlimited)
  active       boolean not null default true
);

create table public.reward_ledger (
  id           bigint generated always as identity primary key,
  farmer_id    uuid not null references public.farmer_profiles (id) on delete cascade,
  points       integer not null check (points <> 0),
  rule_code    text references public.reward_rules (code),
  reason       text not null,
  reference_id uuid,
  created_at   timestamptz not null default now()
);
-- the same rule can't be awarded twice for the same object (e.g. one sale)
create unique index reward_ledger_once_per_ref on public.reward_ledger (farmer_id, rule_code, reference_id)
  where reference_id is not null and points > 0;
create index reward_ledger_farmer_idx on public.reward_ledger (farmer_id, created_at desc);

-- ---------- Module 7: equipment marketplace ----------
create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text,
  logo_url    text,
  is_sponsor  boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.products (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid references public.companies (id) on delete set null,
  name          text not null,
  category      text not null check (category in ('seeds', 'fertilizer', 'pesticide', 'tools', 'equipment', 'irrigation')),
  description   text,
  unit_label    text,                                        -- e.g. '10 g packet'
  mrp           numeric(12, 2) not null check (mrp > 0),
  farmer_price  numeric(12, 2) not null check (farmer_price > 0),   -- exclusive price for registered farmers
  stock         integer not null default 0 check (stock >= 0),
  image_url     text,
  specs         jsonb not null default '{}',
  suitable_crops text[] not null default '{}',
  rating        numeric(2, 1) check (rating between 0 and 5),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  constraint farmer_price_le_mrp check (farmer_price <= mrp)
);
create index products_category_idx on public.products (category) where active;

create table public.offers (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid references public.companies (id) on delete cascade,
  product_id       uuid references public.products (id) on delete cascade,   -- null = not product-specific
  category         text,                                                       -- null = not category-specific
  title            text not null,
  description      text,
  discount_percent numeric(5, 2) not null check (discount_percent > 0 and discount_percent <= 90),
  max_discount     numeric(12, 2),
  points_cost      integer not null default 0 check (points_cost >= 0),
  valid_from       date not null default current_date,
  valid_to         date,
  max_redemptions  integer,
  redeemed_count   integer not null default 0,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);

create table public.redemptions (
  id           uuid primary key default gen_random_uuid(),
  farmer_id    uuid not null references public.farmer_profiles (id) on delete cascade,
  offer_id     uuid not null references public.offers (id) on delete cascade,
  points_spent integer not null check (points_spent >= 0),
  code         text not null unique,
  status       text not null default 'issued' check (status in ('issued', 'used', 'expired')),
  order_id     uuid,
  created_at   timestamptz not null default now(),
  used_at      timestamptz
);

create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  order_no         text not null unique
                   default ('ORD-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')),
  farmer_id        uuid not null references public.profiles (id) on delete cascade,
  status           public.order_status not null default 'placed',
  subtotal         numeric(14, 2) not null,
  offer_discount   numeric(14, 2) not null default 0,
  points_used      integer not null default 0,
  points_discount  numeric(14, 2) not null default 0,
  total            numeric(14, 2) not null check (total >= 0),
  payment_method   text not null default 'cod' check (payment_method in ('cod', 'sandbox')),
  shipping_address text,
  redemption_id    uuid references public.redemptions (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index orders_farmer_idx on public.orders (farmer_id, created_at desc);

alter table public.redemptions
  add constraint redemptions_order_fk foreign key (order_id) references public.orders (id) on delete set null;

create table public.order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id),
  quantity   integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null,
  line_total numeric(14, 2) not null
);
create index order_items_order_idx on public.order_items (order_id);

create table public.order_events (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders (id) on delete cascade,
  status     public.order_status not null,
  note       text,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, created_at);

-- ---------- Module 8: market intelligence ----------
create table public.markets (
  id       integer generated always as identity primary key,
  name     text not null,
  state    text not null,
  district text not null,
  lat      double precision,
  lng      double precision,
  unique (name, state)
);

create table public.market_prices (
  id              bigint generated always as identity primary key,
  market_id       integer not null references public.markets (id) on delete cascade,
  crop_id         text not null references public.crops (id),
  price_date      date not null,
  min_price       numeric(12, 2),
  max_price       numeric(12, 2),
  modal_price     numeric(12, 2) not null,    -- Rs per quintal
  arrivals_tonnes numeric(12, 2),
  source          text not null default 'agmarknet',
  unique (market_id, crop_id, price_date)
);
create index market_prices_crop_date_idx on public.market_prices (crop_id, price_date desc);

create table public.price_forecasts (
  id             bigint generated always as identity primary key,
  market_id      integer references public.markets (id) on delete cascade,  -- null = all-India aggregate
  crop_id        text not null references public.crops (id),
  forecast_date  date not null,
  predicted_price numeric(12, 2) not null,
  lower_bound    numeric(12, 2),
  upper_bound    numeric(12, 2),
  model          text not null,
  generated_at   timestamptz not null default now()
);
create unique index price_forecasts_uniq on public.price_forecasts (coalesce(market_id, 0), crop_id, forecast_date, model);

-- ---------- Module 4/5: AI agent conversations ----------
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  title      text,
  language   text references public.languages (code),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations (user_id, updated_at desc);

create table public.chat_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant', 'tool')),
  content         text not null,
  language        text,
  audio_url       text,
  metadata        jsonb not null default '{}',
  created_at      timestamptz not null default now()
);
create index chat_messages_conv_idx on public.chat_messages (conversation_id, created_at);

-- ---------- Module 2: direct farmer <-> buyer messages ----------
create table public.direct_messages (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid references public.listings (id) on delete set null,
  sender_id   uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 2000),
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  check (sender_id <> receiver_id)
);
create index direct_messages_pair_idx on public.direct_messages (least(sender_id, receiver_id), greatest(sender_id, receiver_id), created_at);
create index direct_messages_receiver_idx on public.direct_messages (receiver_id, read_at);

-- ---------- notifications (realtime) ----------
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null,       -- bid, outbid, accepted, payment, low_balance, reward, order, message, system
  title      text not null,
  body       text,
  data       jsonb not null default '{}',
  is_read    boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, is_read, created_at desc);
