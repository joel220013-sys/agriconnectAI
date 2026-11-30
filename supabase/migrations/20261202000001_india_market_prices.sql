-- =====================================================================
-- Isolated table for verified real Indian agricultural market prices
-- (data.gov.in AGMARKNET / CEDA). Leaves all existing tables untouched.
-- =====================================================================

create table if not exists public.india_market_prices (
  id              bigint generated always as identity primary key,
  crop_id         text references public.crops (id) on delete set null,
  commodity_name  text not null,
  variety         text not null default '',
  grade           text not null default '',
  state           text not null,
  district        text not null,
  market          text not null,
  price_date      date not null,
  min_price       numeric(12, 2),
  max_price       numeric(12, 2),
  modal_price     numeric(12, 2) not null check (modal_price > 0),
  arrivals_tonnes numeric(12, 2),
  source          text not null check (source in ('data_gov_in', 'ceda')),
  fetched_at      timestamptz not null default now(),
  unique (commodity_name, variety, state, district, market, price_date, source)
);

create index if not exists india_market_prices_crop_date_idx
  on public.india_market_prices (crop_id, price_date desc);

create index if not exists india_market_prices_loc_date_idx
  on public.india_market_prices (state, district, market, price_date desc);

create index if not exists india_market_prices_comm_date_idx
  on public.india_market_prices (commodity_name, price_date desc);

grant select on public.india_market_prices to anon, authenticated;

alter table public.india_market_prices enable row level security;

drop policy if exists "read all" on public.india_market_prices;
create policy "read all" on public.india_market_prices
  for select to anon, authenticated using (true);
