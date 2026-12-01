-- =====================================================================
-- AgriShield — Predictive Agricultural Risk Management (FARMER PORTAL ONLY)
-- Additive-only schema with strict Farmer-only RLS (`private.is_farmer()`).
-- Reuses existing `profiles`, `farmer_profiles`, `crops`, `private.notify`.
-- Zero modifications to existing tables or Buyer Portal.
-- =====================================================================

-- 1. Registered Farms (seeded/synced lazily from existing farmer_profiles without duplication)
create table if not exists public.agrishield_farms (
  id                     uuid primary key default gen_random_uuid(),
  farmer_id              uuid not null references public.farmer_profiles (id) on delete cascade,
  farm_name              text not null default 'Primary Farm' check (char_length(trim(farm_name)) between 2 and 140),
  state                  text not null check (char_length(trim(state)) >= 2),
  district               text not null check (char_length(trim(district)) >= 2),
  village                text not null default '',
  lat                    double precision check (lat is null or lat between -90 and 90),
  lng                    double precision check (lng is null or lng between -180 and 180),
  gps_permission_granted boolean not null default false,
  location_source        text not null default 'manual' check (location_source in ('gps', 'profile', 'geocoded', 'manual')),
  soil_type              text not null default 'unknown' check (soil_type in (
    'red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy', 'unknown'
  )),
  water_retention        text not null default 'moderate' check (water_retention in ('high', 'moderate', 'low')),
  drainage_quality       text not null default 'moderate' check (drainage_quality in ('good', 'moderate', 'poor')),
  irrigation_method      text not null default 'rainfed' check (irrigation_method in (
    'rainfed', 'borewell', 'canal', 'drip', 'sprinkler', 'other'
  )),
  area_acres             numeric(8, 2) check (area_acres is null or area_acres > 0),
  notes                  text not null default '' check (char_length(notes) <= 500),
  is_default             boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists agrishield_farms_farmer_idx on public.agrishield_farms (farmer_id, created_at desc);

-- 2. Crop Growth Stage Records per Farm
create table if not exists public.agrishield_crop_records (
  id                    uuid primary key default gen_random_uuid(),
  farm_id               uuid not null references public.agrishield_farms (id) on delete cascade,
  farmer_id             uuid not null references public.farmer_profiles (id) on delete cascade,
  crop_id               text not null references public.crops (id),
  variety               text not null default '' check (char_length(variety) <= 100),
  sowing_date           date,
  expected_harvest_date date,
  growth_stage          text not null default 'vegetative' check (growth_stage in (
    'seedling', 'vegetative', 'flowering', 'fruiting_grain_fill', 'maturity_harvest', 'post_harvest'
  )),
  irrigation_method     text check (irrigation_method is null or irrigation_method in (
    'rainfed', 'borewell', 'canal', 'drip', 'sprinkler', 'other'
  )),
  notes                 text not null default '' check (char_length(notes) <= 500),
  active                boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (expected_harvest_date is null or sowing_date is null or expected_harvest_date >= sowing_date)
);

create index if not exists agrishield_crops_farmer_idx on public.agrishield_crop_records (farmer_id, active, farm_id);

-- 3. Soil Observations (explicitly tags 'manual' field observation vs 'modelled_estimate')
create table if not exists public.agrishield_soil_observations (
  id                uuid primary key default gen_random_uuid(),
  farm_id           uuid not null references public.agrishield_farms (id) on delete cascade,
  farmer_id         uuid not null references public.farmer_profiles (id) on delete cascade,
  observed_at       date not null default current_date,
  soil_moisture_pct numeric(5, 2) check (soil_moisture_pct is null or (soil_moisture_pct >= 0 and soil_moisture_pct <= 100)),
  soil_temp_c       numeric(5, 2) check (soil_temp_c is null or (soil_temp_c >= -20 and soil_temp_c <= 80)),
  surface_condition text not null default 'moist' check (surface_condition in (
    'dry', 'moist', 'saturated', 'waterlogged', 'cracked'
  )),
  drainage_status   text not null default 'normal' check (drainage_status in ('clear', 'normal', 'blocked', 'standing_water')),
  source_type       text not null default 'manual' check (source_type in ('manual', 'modelled_estimate')),
  notes             text not null default '' check (char_length(notes) <= 500),
  created_at        timestamptz not null default now()
);

create index if not exists agrishield_soil_farm_idx on public.agrishield_soil_observations (farm_id, observed_at desc, created_at desc);

-- 4. External Weather & Archive Cache (resilience fallback + audit trail of source/issue time)
create table if not exists public.agrishield_weather_cache (
  cache_key   text primary key,
  cache_kind  text not null check (cache_kind in ('forecast', 'archive', 'satellite')),
  source_name text not null,
  issued_at   timestamptz not null default now(),
  fetched_at  timestamptz not null default now(),
  payload     jsonb not null
);

-- 5. Satellite Observation Snapshots (Sentinel-2 STAC metadata + NASA POWER surface wetness)
create table if not exists public.agrishield_satellite_observations (
  id                    uuid primary key default gen_random_uuid(),
  farm_id               uuid not null references public.agrishield_farms (id) on delete cascade,
  farmer_id             uuid not null references public.farmer_profiles (id) on delete cascade,
  scene_id              text not null default '',
  satellite_source      text not null,
  observed_date         date not null,
  cloud_cover_pct       numeric(5, 2),
  surface_wetness_index numeric(5, 3),
  solar_radiation_mj    numeric(6, 2),
  precipitation_mm      numeric(7, 2),
  is_satellite_estimate boolean not null default true,
  summary               text not null default '',
  raw_meta              jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  unique (farm_id, satellite_source, observed_date, scene_id)
);

-- 6. Crop-Specific Risk Assessments History
create table if not exists public.agrishield_risk_assessments (
  id                 uuid primary key default gen_random_uuid(),
  farm_id            uuid not null references public.agrishield_farms (id) on delete cascade,
  crop_record_id     uuid not null references public.agrishield_crop_records (id) on delete cascade,
  farmer_id          uuid not null references public.farmer_profiles (id) on delete cascade,
  overall_severity   text not null check (overall_severity in ('Low', 'Moderate', 'High', 'Critical')),
  risk_items         jsonb not null default '[]'::jsonb,
  summary            text not null default '',
  weather_source     text not null default '',
  forecast_issued_at timestamptz,
  forecast_period    text not null default '',
  sufficient_data    boolean not null default true,
  assessed_at        timestamptz not null default now()
);

create index if not exists agrishield_risk_crop_idx on public.agrishield_risk_assessments (crop_record_id, assessed_at desc);

-- 7. Smart Actionable Farmer Alerts (deduplicated + acknowledgment tracking)
create table if not exists public.agrishield_alerts (
  id                  uuid primary key default gen_random_uuid(),
  farm_id             uuid not null references public.agrishield_farms (id) on delete cascade,
  crop_record_id      uuid references public.agrishield_crop_records (id) on delete set null,
  farmer_id           uuid not null references public.farmer_profiles (id) on delete cascade,
  alert_dedup_key     text not null,
  alert_type          text not null,
  title               text not null,
  affected_crop       text not null,
  farm_location       text not null,
  potential_risk      text not null,
  forecast_period     text not null,
  severity            text not null check (severity in ('Low', 'Moderate', 'High', 'Critical')),
  reason              text not null,
  recommended_actions jsonb not null default '[]'::jsonb,
  forecast_source     text not null,
  issued_at           timestamptz not null default now(),
  acknowledged        boolean not null default false,
  acknowledged_at     timestamptz,
  created_at          timestamptz not null default now(),
  unique (farmer_id, alert_dedup_key)
);

create index if not exists agrishield_alerts_farmer_idx on public.agrishield_alerts (farmer_id, acknowledged, created_at desc);

-- Triggers
drop trigger if exists agrishield_farms_updated_at on public.agrishield_farms;
create trigger agrishield_farms_updated_at before update on public.agrishield_farms for each row execute function private.tg_set_updated_at();

drop trigger if exists agrishield_crop_records_updated_at on public.agrishield_crop_records;
create trigger agrishield_crop_records_updated_at before update on public.agrishield_crop_records for each row execute function private.tg_set_updated_at();

-- Strict Farmer-only Row Level Security (buyers & anon blocked completely)
alter table public.agrishield_farms enable row level security;
alter table public.agrishield_crop_records enable row level security;
alter table public.agrishield_soil_observations enable row level security;
alter table public.agrishield_weather_cache enable row level security;
alter table public.agrishield_satellite_observations enable row level security;
alter table public.agrishield_risk_assessments enable row level security;
alter table public.agrishield_alerts enable row level security;

revoke all on public.agrishield_farms, public.agrishield_crop_records,
                 public.agrishield_soil_observations, public.agrishield_weather_cache,
                 public.agrishield_satellite_observations, public.agrishield_risk_assessments,
                 public.agrishield_alerts
  from anon, authenticated;

grant select, insert, update, delete on public.agrishield_farms, public.agrishield_crop_records,
                                        public.agrishield_soil_observations, public.agrishield_alerts
  to authenticated;

grant select on public.agrishield_satellite_observations, public.agrishield_risk_assessments to authenticated;

drop policy if exists "farmer own farms" on public.agrishield_farms;
create policy "farmer own farms" on public.agrishield_farms for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own crop records" on public.agrishield_crop_records;
create policy "farmer own crop records" on public.agrishield_crop_records for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own soil observations" on public.agrishield_soil_observations;
create policy "farmer own soil observations" on public.agrishield_soil_observations for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own satellite obs" on public.agrishield_satellite_observations;
create policy "farmer own satellite obs" on public.agrishield_satellite_observations for select to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own risk assessments" on public.agrishield_risk_assessments;
create policy "farmer own risk assessments" on public.agrishield_risk_assessments for select to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own alerts" on public.agrishield_alerts;
create policy "farmer own alerts" on public.agrishield_alerts for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));
