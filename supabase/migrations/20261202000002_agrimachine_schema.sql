-- =====================================================================
-- AgriMachine Sharing Network — FARMER PORTAL ONLY
-- Completely isolated tables, sequence, storage bucket, and strict
-- Farmer-only RLS policies. Zero changes to Buyer Portal or existing tables.
-- =====================================================================

create sequence if not exists public.machinery_seq start 1;

-- Strict Farmer-only predicate: excludes buyers, anonymous users, and suspended users.
create or replace function private.is_farmer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = (select auth.uid())
       and p.role = 'farmer'
       and not p.is_suspended
  );
$$;

grant execute on function private.is_farmer() to authenticated;

-- Dedicated equipment photo bucket (Farmer-only uploads into <farmer_uid>/<file>)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('machinery-images', 'machinery-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "farmer read machinery images" on storage.objects;
create policy "farmer read machinery images" on storage.objects
  for select to authenticated
  using (bucket_id = 'machinery-images' and private.is_farmer());

drop policy if exists "farmer upload machinery images" on storage.objects;
create policy "farmer upload machinery images" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'machinery-images'
    and private.is_farmer()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "farmer manage own machinery images" on storage.objects;
create policy "farmer manage own machinery images" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'machinery-images'
    and private.is_farmer()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- 1. Agricultural Machinery Catalogue (owned & shared by farmers)
create table if not exists public.agri_machines (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null references public.farmer_profiles (id) on delete cascade,
  name                text not null check (char_length(trim(name)) between 2 and 140),
  category            text not null check (category in (
    'tractor', 'harvester', 'rotavator', 'power_tiller', 'seed_drill',
    'irrigation_pump', 'sprayer', 'drone', 'thresher', 'other'
  )),
  brand_model         text not null default '',
  spec_summary        text not null default '',
  description         text not null default '',
  photos              text[] not null default '{}',
  hourly_rate         numeric(12, 2) check (hourly_rate is null or hourly_rate > 0),
  daily_rate          numeric(12, 2) not null check (daily_rate > 0),
  operator_available  boolean not null default false,
  operator_name       text not null default '',
  operator_daily_rate numeric(12, 2) not null default 0 check (operator_daily_rate >= 0),
  village             text not null default '',
  district            text not null check (char_length(trim(district)) >= 2),
  state               text not null check (char_length(trim(state)) >= 2),
  pin_code            text not null default '',
  lat                 double precision,
  lng                 double precision,
  available_from      date not null default current_date,
  available_to        date,
  unavailable_dates   date[] not null default '{}',
  is_available        boolean not null default true,
  active              boolean not null default true,
  rating_avg          numeric(3, 2) not null default 0,
  rating_count        integer not null default 0,
  is_sample           boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (available_to is null or available_to >= available_from)
);

create index if not exists agri_machines_cat_idx on public.agri_machines (category, is_available) where active;
create index if not exists agri_machines_loc_idx on public.agri_machines (state, district, pin_code);
create index if not exists agri_machines_owner_idx on public.agri_machines (owner_id);

-- 2. Machinery Operators Directory
create table if not exists public.agri_operators (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.farmer_profiles (id) on delete cascade,
  full_name        text not null check (char_length(trim(full_name)) between 2 and 120),
  specialty        text not null check (specialty in ('tractor', 'harvester', 'drone', 'sprayer', 'other')),
  experience_years integer not null default 1 check (experience_years >= 0),
  certifications   text not null default '',
  daily_rate       numeric(12, 2) not null check (daily_rate > 0),
  hourly_rate      numeric(12, 2) check (hourly_rate is null or hourly_rate > 0),
  village          text not null default '',
  district         text not null check (char_length(trim(district)) >= 2),
  state            text not null check (char_length(trim(state)) >= 2),
  pin_code         text not null default '',
  lat              double precision,
  lng              double precision,
  phone            text not null default '',
  is_available     boolean not null default true,
  active           boolean not null default true,
  is_sample        boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists agri_operators_spec_idx on public.agri_operators (specialty, is_available) where active;
create index if not exists agri_operators_loc_idx on public.agri_operators (state, district, pin_code);

-- 3. Equipment & Operator Bookings (with atomic double-booking guard)
create table if not exists public.agri_machine_bookings (
  id               uuid primary key default gen_random_uuid(),
  booking_no       text not null unique
                   default ('MCH-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('public.machinery_seq')::text, 6, '0')),
  machine_id       uuid references public.agri_machines (id) on delete cascade,
  operator_id      uuid references public.agri_operators (id) on delete set null,
  renter_id        uuid not null references public.farmer_profiles (id) on delete cascade,
  owner_id         uuid not null references public.farmer_profiles (id) on delete cascade,
  booking_type     text not null default 'equipment' check (booking_type in ('equipment', 'operator')),
  start_date       date not null,
  end_date         date not null,
  duration_mode    text not null default 'daily' check (duration_mode in ('daily', 'hourly')),
  duration_hours   integer check (duration_hours is null or duration_hours > 0),
  farm_village     text not null default '',
  farm_district    text not null check (char_length(trim(farm_district)) >= 2),
  farm_state       text not null default '',
  farm_pin_code    text not null default '',
  farm_lat         double precision,
  farm_lng         double precision,
  include_operator boolean not null default false,
  machine_cost     numeric(12, 2) not null default 0 check (machine_cost >= 0),
  operator_cost    numeric(12, 2) not null default 0 check (operator_cost >= 0),
  total_cost       numeric(12, 2) not null check (total_cost >= 0),
  status           text not null default 'requested' check (status in ('requested', 'confirmed', 'rejected', 'completed', 'cancelled')),
  notes            text not null default '',
  owner_note       text not null default '',
  rating           smallint check (rating is null or rating between 1 and 5),
  review_text      text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_date >= start_date),
  check (machine_id is not null or operator_id is not null)
);

create index if not exists agri_bookings_machine_idx on public.agri_machine_bookings (machine_id, start_date, end_date) where status in ('requested', 'confirmed');
create index if not exists agri_bookings_operator_idx on public.agri_machine_bookings (operator_id, start_date, end_date) where status in ('requested', 'confirmed');
create index if not exists agri_bookings_renter_idx on public.agri_machine_bookings (renter_id, created_at desc);
create index if not exists agri_bookings_owner_idx on public.agri_machine_bookings (owner_id, created_at desc);

-- 4. Servicing & Maintenance Records
create table if not exists public.agri_machine_maintenance (
  id                uuid primary key default gen_random_uuid(),
  machine_id        uuid not null references public.agri_machines (id) on delete cascade,
  owner_id          uuid not null references public.farmer_profiles (id) on delete cascade,
  service_date      date not null,
  service_type      text not null check (char_length(trim(service_type)) >= 2),
  description       text not null default '',
  cost              numeric(12, 2) not null default 0 check (cost >= 0),
  hours_meter       integer check (hours_meter is null or hours_meter >= 0),
  next_service_date date,
  created_at        timestamptz not null default now()
);

create index if not exists agri_maint_machine_idx on public.agri_machine_maintenance (machine_id, service_date desc);

-- Updated-at triggers
drop trigger if exists agri_machines_updated_at on public.agri_machines;
create trigger agri_machines_updated_at before update on public.agri_machines for each row execute function private.tg_set_updated_at();

drop trigger if exists agri_operators_updated_at on public.agri_operators;
create trigger agri_operators_updated_at before update on public.agri_operators for each row execute function private.tg_set_updated_at();

drop trigger if exists agri_machine_bookings_updated_at on public.agri_machine_bookings;
create trigger agri_machine_bookings_updated_at before update on public.agri_machine_bookings for each row execute function private.tg_set_updated_at();

-- Atomic double-booking prevention trigger for both equipment and operators
create or replace function private.tg_check_machinery_overlap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.agri_machines;
  v_d date;
begin
  if new.status not in ('requested', 'confirmed') then
    return new;
  end if;

  if new.machine_id is not null then
    select * into v_m from public.agri_machines where id = new.machine_id for update;
    if not found or not v_m.active or not v_m.is_available then
      raise exception 'Selected equipment is not currently available for booking';
    end if;
    if new.start_date < v_m.available_from or (v_m.available_to is not null and new.end_date > v_m.available_to) then
      raise exception 'Requested dates are outside the owner''s available window';
    end if;
    foreach v_d in array coalesce(v_m.unavailable_dates, '{}') loop
      if v_d between new.start_date and new.end_date then
        raise exception 'Selected equipment is blocked on %', v_d;
      end if;
    end loop;
    if exists (
      select 1 from public.agri_machine_bookings b
       where b.machine_id = new.machine_id
         and b.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
         and b.status in ('requested', 'confirmed')
         and daterange(b.start_date, b.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')
    ) then
      raise exception 'Double booking prevented: equipment is already reserved for overlapping dates' using errcode = '23505';
    end if;
  end if;

  if new.operator_id is not null then
    perform 1 from public.agri_operators where id = new.operator_id and active and is_available for update;
    if not found then
      raise exception 'Selected operator is not currently available';
    end if;
    if exists (
      select 1 from public.agri_machine_bookings b
       where b.operator_id = new.operator_id
         and b.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
         and b.status in ('requested', 'confirmed')
         and daterange(b.start_date, b.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')
    ) then
      raise exception 'Double booking prevented: operator is already reserved for overlapping dates' using errcode = '23505';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists check_machinery_booking_overlap on public.agri_machine_bookings;
create trigger check_machinery_booking_overlap
  before insert or update of start_date, end_date, status, machine_id, operator_id
  on public.agri_machine_bookings
  for each row execute function private.tg_check_machinery_overlap();

-- Maintain machine rating summary when bookings receive reviews
create or replace function private.tg_refresh_machine_rating() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.machine_id is not null and new.rating is not null then
    update public.agri_machines
       set rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.agri_machine_bookings where machine_id = new.machine_id and rating is not null), 0),
           rating_count = (select count(*) from public.agri_machine_bookings where machine_id = new.machine_id and rating is not null)
     where id = new.machine_id;
  end if;
  return new;
end $$;

drop trigger if exists refresh_machine_rating on public.agri_machine_bookings;
create trigger refresh_machine_rating
  after insert or update of rating on public.agri_machine_bookings
  for each row execute function private.tg_refresh_machine_rating();

-- Strict privilege & RLS lockdown: Farmers ONLY (zero anon / zero buyer access)
revoke all on public.agri_machines, public.agri_operators, public.agri_machine_bookings, public.agri_machine_maintenance from public, anon;
grant select, insert, update, delete on public.agri_machines, public.agri_operators, public.agri_machine_maintenance to authenticated;
grant select, insert, update on public.agri_machine_bookings to authenticated;
grant usage, select on sequence public.machinery_seq to authenticated;

alter table public.agri_machines enable row level security;
alter table public.agri_operators enable row level security;
alter table public.agri_machine_bookings enable row level security;
alter table public.agri_machine_maintenance enable row level security;

drop policy if exists "farmers read active machines" on public.agri_machines;
create policy "farmers read active machines" on public.agri_machines
  for select to authenticated
  using (private.is_farmer() and (active or owner_id = (select auth.uid())));

drop policy if exists "farmers manage own machines" on public.agri_machines;
create policy "farmers manage own machines" on public.agri_machines
  for all to authenticated
  using (private.is_farmer() and owner_id = (select auth.uid()))
  with check (private.is_farmer() and owner_id = (select auth.uid()));

drop policy if exists "farmers read operators" on public.agri_operators;
create policy "farmers read operators" on public.agri_operators
  for select to authenticated
  using (private.is_farmer() and (active or owner_id = (select auth.uid())));

drop policy if exists "farmers manage own operators" on public.agri_operators;
create policy "farmers manage own operators" on public.agri_operators
  for all to authenticated
  using (private.is_farmer() and owner_id = (select auth.uid()))
  with check (private.is_farmer() and owner_id = (select auth.uid()));

drop policy if exists "farmers read own bookings" on public.agri_machine_bookings;
create policy "farmers read own bookings" on public.agri_machine_bookings
  for select to authenticated
  using (private.is_farmer() and (renter_id = (select auth.uid()) or owner_id = (select auth.uid())));

drop policy if exists "farmers insert own booking" on public.agri_machine_bookings;
create policy "farmers insert own booking" on public.agri_machine_bookings
  for insert to authenticated
  with check (private.is_farmer() and renter_id = (select auth.uid()));

drop policy if exists "booking parties update" on public.agri_machine_bookings;
create policy "booking parties update" on public.agri_machine_bookings
  for update to authenticated
  using (private.is_farmer() and (renter_id = (select auth.uid()) or owner_id = (select auth.uid())))
  with check (private.is_farmer() and (renter_id = (select auth.uid()) or owner_id = (select auth.uid())));

drop policy if exists "farmers read maintenance" on public.agri_machine_maintenance;
create policy "farmers read maintenance" on public.agri_machine_maintenance
  for select to authenticated
  using (private.is_farmer());

drop policy if exists "owners manage maintenance" on public.agri_machine_maintenance;
create policy "owners manage maintenance" on public.agri_machine_maintenance
  for all to authenticated
  using (private.is_farmer() and owner_id = (select auth.uid()))
  with check (private.is_farmer() and owner_id = (select auth.uid()));

-- Sample realistic Farmer-owned machinery, operators, and maintenance logs (idempotent seed)
do $$
declare
  v_farmer uuid;
  v_m1 uuid;
  v_m2 uuid;
  v_m3 uuid;
begin
  select f.id into v_farmer
    from public.farmer_profiles f
    join public.profiles p on p.id = f.id
   where p.role = 'farmer'
   order by f.updated_at asc
   limit 1;

  if v_farmer is null then
    return;
  end if;

  if not exists (select 1 from public.agri_machines where is_sample = true) then
    insert into public.agri_machines (
      owner_id, name, category, brand_model, spec_summary, description, photos,
      hourly_rate, daily_rate, operator_available, operator_name, operator_daily_rate,
      village, district, state, pin_code, lat, lng, is_available, is_sample
    ) values
      (v_farmer, 'John Deere 5050D Tractor', 'tractor', 'John Deere 5050D', '50 HP · 2WD · Power Steering',
       'Well-maintained multi-purpose tractor suitable for ploughing, haulage, and trailer transport.',
       array['/images/machinery/tractor.svg'], 650, 3200, true, 'Basavaraj Naik', 700,
       'Anaveri', 'Shivamogga', 'Karnataka', '577243', 13.9420, 75.5950, true, true),
      (v_farmer, 'Kubota Combine Harvester DC-68G', 'harvester', 'Kubota DC-68G', '68 HP · Paddy & Wheat Track',
       'High-efficiency track harvester ideal for wet paddy and wheat fields with minimal grain loss.',
       array['/images/machinery/harvester.svg'], 1800, 9500, true, 'Mahesh Gowda', 1200,
       'Harihar', 'Davangere', 'Karnataka', '577601', 14.5130, 75.8060, true, true),
      (v_farmer, 'Shaktiman 6-Feet Rotavator', 'rotavator', 'Shaktiman Regular Plus 6ft', '42 Blades · 45-55 HP Tractor Fit',
       'Heavy-duty rotary tiller for fine seedbed preparation and stubble incorporation.',
       array['/images/machinery/rotavator.svg'], 450, 1800, false, '', 0,
       'Honnali', 'Davanagere', 'Karnataka', '577217', 14.2410, 75.6470, true, true),
      (v_farmer, 'VST Shakti 130DI Power Tiller', 'power_tiller', 'VST Shakti 130DI', '13 HP Diesel · 600 mm Tilling',
       'Compact power tiller perfect for arecanut orchards, inter-row weeding, and small plots.',
       array['/images/machinery/power_tiller.svg'], 350, 1500, true, 'Prakash Shetty', 600,
       'Sagar', 'Shivamogga', 'Karnataka', '577401', 14.1670, 75.0290, true, true),
      (v_farmer, 'Dasmesh Multi-Crop Seed Drill', 'seed_drill', 'Dasmesh 9-Tyne Zero Till', '9 Rows · Fertilizer + Seed Box',
       'Precision row spacing and uniform depth for maize, soybean, groundnut, and chickpea.',
       array['/images/machinery/seed_drill.svg'], 400, 1650, false, '', 0,
       'Ranebennur', 'Haveri', 'Karnataka', '581115', 14.6200, 75.6220, true, true),
      (v_farmer, 'Kirloskar 5 HP Diesel Irrigation Pump', 'irrigation_pump', 'Kirloskar Mega-T 5HP', '5 HP · High Head Centrifugal',
       'Portable diesel pump set with suction pipe for borewell, canal, and pond lifting.',
       array['/images/machinery/irrigation_pump.svg'], 180, 750, false, '', 0,
       'Nanjangud', 'Mysuru', 'Karnataka', '571301', 12.1200, 76.6800, true, true),
      (v_farmer, 'Aspee Boom Power Sprayer 400L', 'sprayer', 'Aspee HT-400', '400L Tank · Tractor Mounted Boom',
       'Wide swath high-pressure orchard and vegetable sprayer.',
       array['/images/machinery/sprayer.svg'], 320, 1400, true, 'Suresh Patil', 550,
       'Malur', 'Kolar', 'Karnataka', '563130', 13.0050, 77.9390, true, true),
      (v_farmer, 'Garuda Agri-Drone Kisan 10L', 'drone', 'Garuda Kisan-10', '10L Payload · GPS RTK Autopilot',
       'DGCA-compliant precision drone covering 1 acre in 7 minutes with uniform misting.',
       array['/images/machinery/drone.svg'], 900, 4800, true, 'Kiran Kulkarni (DGCA Pilot)', 1000,
       'Mandya', 'Mandya', 'Karnataka', '571401', 12.5218, 76.8951, true, true),
      (v_farmer, 'Vishwakarma High-Output Thresher', 'thresher', 'Vishwakarma Multicrop', '35 HP PTO · Wheat, Maize & Pulses',
       'Clean grain separation with blower cleaning for wheat, tur, and maize cobs.',
       array['/images/machinery/thresher.svg'], 550, 2400, true, 'Ramesh Yadav', 650,
       'Channarayapatna', 'Hassan', 'Karnataka', '573116', 12.9050, 76.3890, true, true),
      (v_farmer, 'Laser Land Leveller Scraper Unit', 'other', 'Trimble / Jagjeet 7ft Bucket', 'Hydraulic 2.1 m Blade · Laser Guided',
       'Reduces irrigation water usage up to 25% via precision paddy and sugarcane field levelling.',
       array['/images/machinery/other.svg'], 750, 3600, true, 'Manjunath K', 800,
       'Sindhanur', 'Raichur', 'Karnataka', '584128', 15.7740, 76.7570, true, true);

    select id into v_m1 from public.agri_machines where name like 'John Deere 5050D%' limit 1;
    select id into v_m2 from public.agri_machines where name like 'Kubota Combine%' limit 1;
    select id into v_m3 from public.agri_machines where name like 'Garuda Agri-Drone%' limit 1;

    insert into public.agri_machine_maintenance (machine_id, owner_id, service_date, service_type, description, cost, hours_meter, next_service_date)
    values
      (v_m1, v_farmer, current_date - 24, 'Engine Oil & Filter Service', 'Replaced engine oil (15W40), hydraulic filter, and checked PTO shaft clutch.', 4200, 1420, current_date + 150),
      (v_m1, v_farmer, current_date - 95, 'Tyre & Brake Inspection', 'Adjusted wet disc brakes and verified front axle alignment.', 1850, 1280, null),
      (v_m2, v_farmer, current_date - 18, 'Thresher Drum & Belt Overhaul', 'Replaced cutter bar blades, fan belts, and greased track rollers.', 11500, 860, current_date + 120),
      (v_m3, v_farmer, current_date - 10, 'Nozzle Calibration & Battery Check', 'Replaced 4 XR11002 nozzles and ran full RTK flight diagnostics.', 2400, 185, current_date + 80);
  end if;

  if not exists (select 1 from public.agri_operators where is_sample = true) then
    insert into public.agri_operators (
      owner_id, full_name, specialty, experience_years, certifications,
      daily_rate, hourly_rate, village, district, state, pin_code, lat, lng, phone, is_available, is_sample
    ) values
      (v_farmer, 'Basavaraj Naik', 'tractor', 9, 'Heavy Tractor & Rotavator Specialist · LMV-TR',
       700, 120, 'Anaveri', 'Shivamogga', 'Karnataka', '577243', 13.9420, 75.5950, '+91 98450 11223', true, true),
      (v_farmer, 'Mahesh Gowda', 'harvester', 11, 'Certified Combine & Track Harvester Operator',
       1200, 200, 'Harihar', 'Davangere', 'Karnataka', '577601', 14.5130, 75.8060, '+91 98451 22334', true, true),
      (v_farmer, 'Kiran Kulkarni', 'drone', 4, 'DGCA Remote Pilot Certificate (Small Agri Drone)',
       1000, 250, 'Mandya', 'Mandya', 'Karnataka', '571401', 12.5218, 76.8951, '+91 99001 44556', true, true),
      (v_farmer, 'Suresh Patil', 'sprayer', 7, 'Boom & Orchard Micronutrient Spraying Certified',
       600, 110, 'Malur', 'Kolar', 'Karnataka', '563130', 13.0050, 77.9390, '+91 97400 77889', true, true),
      (v_farmer, 'Manjunath K', 'other', 8, 'Laser Land Leveller & Seed Drill Operator',
       800, 150, 'Sindhanur', 'Raichur', 'Karnataka', '584128', 15.7740, 76.7570, '+91 94480 66778', true, true);
  end if;
end $$;
