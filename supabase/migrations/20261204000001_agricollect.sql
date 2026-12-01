-- AgriCollect – AI Smart Farmer Grouping (Phase 1). ADDITIVE ONLY: new agricollect_* tables;
-- no existing table, function or record is changed.
--
-- Small farmers list produce they can supply; bulk buyers post requirements; the backend matching
-- engine (backend/app/services/agricollect.py) proposes a group of compatible nearby farmers whose
-- quantities add up to the requirement; each farmer approves; the buyer confirms and the order value
-- is held from the buyer's wallet (sandbox escrow) and released farmer-wise after delivery.
--
-- Privacy: all access goes through the backend, which checks who may see what. Browsers get no
-- direct table access (RLS on, no policies), so farmers' details are never exposed by accident.

create table if not exists public.agricollect_produce (
  id              uuid primary key default gen_random_uuid(),
  farmer_id       uuid not null references public.profiles (id) on delete cascade,
  crop_id         text not null references public.crops (id),
  variety         text not null default '' check (char_length(variety) <= 80),
  quantity_qtl    numeric(12, 2) not null check (quantity_qtl > 0 and quantity_qtl <= 100000),
  committed_qtl   numeric(12, 2) not null default 0 check (committed_qtl >= 0),   -- promised to active groups
  sold_qtl        numeric(12, 2) not null default 0 check (sold_qtl >= 0),        -- delivered and paid
  quality_grade   public.quality_grade not null default 'B',
  harvest_date    date not null,
  village         text not null default '',
  district        text not null check (char_length(trim(district)) >= 2),
  state           text not null check (char_length(trim(state)) >= 2),
  lat             double precision check (lat is null or lat between -90 and 90),
  lng             double precision check (lng is null or lng between -180 and 180),
  expected_price  numeric(12, 2) check (expected_price is null or expected_price > 0),   -- Rs per quintal
  notes           text not null default '' check (char_length(notes) <= 500),
  status          text not null default 'open' check (status in ('open', 'withdrawn', 'sold')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (committed_qtl + sold_qtl <= quantity_qtl)
);
create index if not exists agricollect_produce_match_idx on public.agricollect_produce (crop_id, status, harvest_date);
create index if not exists agricollect_produce_farmer_idx on public.agricollect_produce (farmer_id, created_at desc);

create table if not exists public.agricollect_requirements (
  id                uuid primary key default gen_random_uuid(),
  buyer_id          uuid not null references public.profiles (id) on delete cascade,
  crop_id           text not null references public.crops (id),
  variety           text not null default '' check (char_length(variety) <= 80),
  min_grade         public.quality_grade not null default 'B',
  quantity_qtl      numeric(12, 2) not null check (quantity_qtl > 0 and quantity_qtl <= 1000000),
  target_price      numeric(12, 2) not null check (target_price > 0),                     -- Rs per quintal
  delivery_place    text not null check (char_length(trim(delivery_place)) >= 2),
  delivery_district text not null default '',
  delivery_state    text not null default '',
  delivery_lat      double precision,
  delivery_lng      double precision,
  max_distance_km   numeric(7, 1) not null default 150 check (max_distance_km > 0 and max_distance_km <= 2000),
  deadline          date not null,
  notes             text not null default '' check (char_length(notes) <= 500),
  status            text not null default 'open' check (status in ('open', 'grouped', 'fulfilled', 'cancelled')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists agricollect_req_buyer_idx on public.agricollect_requirements (buyer_id, created_at desc);
create index if not exists agricollect_req_open_idx on public.agricollect_requirements (crop_id, status, deadline);

create table if not exists public.agricollect_groups (
  id                     uuid primary key default gen_random_uuid(),
  order_no               text not null unique
                         default ('AC-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')),
  requirement_id         uuid not null references public.agricollect_requirements (id) on delete cascade,
  buyer_id               uuid not null references public.profiles (id) on delete cascade,
  crop_id                text not null references public.crops (id),
  price_per_qtl          numeric(12, 2) not null check (price_per_qtl > 0),
  packaging_cost_per_qtl numeric(10, 2) not null default 15 check (packaging_cost_per_qtl >= 0),
  transport_rate_per_qtl_km numeric(8, 3) not null default 0.35 check (transport_rate_per_qtl_km >= 0),
  strategy               text not null default 'best_match',
  match_score            numeric(5, 1),
  status                 text not null default 'proposed' check (status in (
                           'proposed', 'farmers_approved', 'payment_due', 'confirmed', 'completed', 'cancelled')),
  held_amount            numeric(14, 2) not null default 0 check (held_amount >= 0),
  confirmed_at           timestamptz,
  completed_at           timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists agricollect_groups_req_idx on public.agricollect_groups (requirement_id, created_at desc);
-- one active group per requirement
create unique index if not exists agricollect_groups_one_active on public.agricollect_groups (requirement_id)
  where status in ('proposed', 'farmers_approved', 'payment_due', 'confirmed');

create table if not exists public.agricollect_members (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.agricollect_groups (id) on delete cascade,
  produce_id      uuid not null references public.agricollect_produce (id) on delete cascade,
  farmer_id       uuid not null references public.profiles (id) on delete cascade,
  committed_qtl   numeric(12, 2) not null check (committed_qtl > 0),
  quality_grade   public.quality_grade not null,
  distance_km     numeric(8, 1),
  score           numeric(5, 1),
  status          text not null default 'invited' check (status in ('invited', 'approved', 'declined', 'removed')),
  gross_amount    numeric(14, 2),
  transport_share numeric(14, 2),
  packaging_share numeric(14, 2),
  net_amount      numeric(14, 2),
  paid_at         timestamptz,
  responded_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (group_id, produce_id)
);
create index if not exists agricollect_members_farmer_idx on public.agricollect_members (farmer_id, created_at desc);

create table if not exists public.agricollect_events (
  id             bigint generated always as identity primary key,
  group_id       uuid references public.agricollect_groups (id) on delete cascade,
  requirement_id uuid references public.agricollect_requirements (id) on delete cascade,
  produce_id     uuid references public.agricollect_produce (id) on delete cascade,
  actor_id       uuid references public.profiles (id) on delete set null,
  action         text not null,
  detail         jsonb not null default '{}',
  created_at     timestamptz not null default now()
);
create index if not exists agricollect_events_group_idx on public.agricollect_events (group_id, created_at);

-- No double booking: a produce entry can never be promised beyond its quantity. committed_qtl is kept
-- equal to the sum of its active memberships (invited or approved in a group that is not cancelled/completed).
create or replace function private.tg_agricollect_allocation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_pid uuid := coalesce(new.produce_id, old.produce_id); v_sum numeric; v_qty numeric;
begin
  select quantity_qtl - sold_qtl into v_qty from public.agricollect_produce where id = v_pid for update;
  select coalesce(sum(m.committed_qtl), 0) into v_sum
    from public.agricollect_members m join public.agricollect_groups g on g.id = m.group_id
   where m.produce_id = v_pid and m.status in ('invited', 'approved')
     and g.status in ('proposed', 'farmers_approved', 'payment_due', 'confirmed');
  if v_sum > v_qty then
    raise exception 'Over-allocation: % qtl promised but only % qtl available', v_sum, v_qty;
  end if;
  update public.agricollect_produce set committed_qtl = v_sum, updated_at = now() where id = v_pid;
  return null;
end $$;
drop trigger if exists agricollect_members_allocation on public.agricollect_members;
create trigger agricollect_members_allocation after insert or update of committed_qtl, status or delete
  on public.agricollect_members for each row execute function private.tg_agricollect_allocation();

-- when a group closes (cancelled/completed), recompute the allocations of its produce entries
create or replace function private.tg_agricollect_group_closed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('cancelled', 'completed') and old.status <> new.status then
    update public.agricollect_produce p set committed_qtl = coalesce((
        select sum(m.committed_qtl) from public.agricollect_members m join public.agricollect_groups g on g.id = m.group_id
         where m.produce_id = p.id and m.status in ('invited', 'approved')
           and g.status in ('proposed', 'farmers_approved', 'payment_due', 'confirmed')), 0), updated_at = now()
     where p.id in (select produce_id from public.agricollect_members where group_id = new.id);
  end if;
  return null;
end $$;
drop trigger if exists agricollect_group_closed on public.agricollect_groups;
create trigger agricollect_group_closed after update of status on public.agricollect_groups
  for each row execute function private.tg_agricollect_group_closed();

-- Privacy: browsers have no direct access; the backend (service connection) enforces who sees what.
alter table public.agricollect_produce enable row level security;
alter table public.agricollect_requirements enable row level security;
alter table public.agricollect_groups enable row level security;
alter table public.agricollect_members enable row level security;
alter table public.agricollect_events enable row level security;
revoke all on public.agricollect_produce, public.agricollect_requirements, public.agricollect_groups,
              public.agricollect_members, public.agricollect_events from anon, authenticated;
