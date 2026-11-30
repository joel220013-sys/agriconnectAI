-- =====================================================================
-- AgriLand — Agricultural Land Marketplace Schema (Additive Only)
-- Completely separate tables, storage buckets, and strict RLS policies.
-- Zero modifications to existing AgriConnect tables, columns, or RPCs.
-- =====================================================================

-- 1. Storage Buckets
-- Public bucket for land listing photos (owner upload/delete into <uid>/<file>)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('land-images', 'land-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Strictly PRIVATE bucket for sensitive ownership documents (RTC/Pahani, Mutation, EC, Deed)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('land-documents', 'land-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Storage policies for land-images
drop policy if exists "auth read land images" on storage.objects;
create policy "auth read land images" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'land-images');

drop policy if exists "owner upload land images" on storage.objects;
create policy "owner upload land images" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'land-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "owner delete land images" on storage.objects;
create policy "owner delete land images" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'land-images'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin())
  );

-- Storage policies for PRIVATE land-documents (Owner + Admin ONLY — never public)
drop policy if exists "owner or admin read land documents" on storage.objects;
create policy "owner or admin read land documents" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'land-documents'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin())
  );

drop policy if exists "owner upload land documents" on storage.objects;
create policy "owner upload land documents" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'land-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "owner or admin delete land documents" on storage.objects;
create policy "owner or admin delete land documents" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'land-documents'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_admin())
  );

-- 2. Physical Land Properties (separated from commercial listings)
create table if not exists public.land_properties (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              uuid not null references public.profiles (id) on delete cascade,
  title                 text not null check (char_length(trim(title)) between 3 and 160),
  state                 text not null check (char_length(trim(state)) >= 2),
  district              text not null check (char_length(trim(district)) >= 2),
  village               text not null default '',
  landmark              text not null default '',
  total_area_acres      numeric(10, 2) not null check (total_area_acres > 0),
  soil_type             text not null default 'unknown' check (soil_type in (
    'red', 'black', 'alluvial', 'laterite', 'loamy', 'clay', 'sandy', 'unknown'
  )),
  water_source          text not null default 'rainfed' check (water_source in (
    'borewell', 'canal', 'river', 'open_well', 'drip', 'rainfed', 'multiple', 'none'
  )),
  water_availability    text not null default 'seasonal' check (water_availability in (
    'year_round', 'seasonal', 'limited', 'none'
  )),
  has_borewell          boolean not null default false,
  has_electricity       boolean not null default false,
  has_road_access       boolean not null default true,
  road_type             text not null default 'village_road',
  current_crops         text not null default '',
  terrain               text not null default 'flat' check (terrain in (
    'flat', 'gentle_slope', 'terraced', 'undulating', 'wetland'
  )),
  rainfall_mm           integer check (rainfall_mm is null or (rainfall_mm >= 0 and rainfall_mm <= 10000)),
  description           text not null default '',
  images                text[] not null default '{}',
  lat                   double precision,
  lng                   double precision,
  exact_location_shared boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists land_properties_owner_idx on public.land_properties (owner_id);
create index if not exists land_properties_loc_idx on public.land_properties (state, district, village);

-- 3. Commercial Land Listings (Buy / Rent / Lease arrangements on one property)
create table if not exists public.land_listings (
  id                   uuid primary key default gen_random_uuid(),
  property_id          uuid not null references public.land_properties (id) on delete cascade,
  owner_id             uuid not null references public.profiles (id) on delete cascade,
  listing_type         text not null check (listing_type in ('sale', 'rent', 'lease')),
  title                text not null check (char_length(trim(title)) between 3 and 160),
  price_total          numeric(16, 2) check (price_total is null or price_total > 0),
  price_per_acre       numeric(14, 2) check (price_per_acre is null or price_per_acre > 0),
  rent_amount          numeric(14, 2) check (rent_amount is null or rent_amount > 0),
  rent_period          text check (rent_period is null or rent_period in ('month', 'season', 'year')),
  rental_duration_text text not null default '',
  lease_amount         numeric(14, 2) check (lease_amount is null or lease_amount > 0),
  lease_duration_months integer check (lease_duration_months is null or (lease_duration_months >= 6 and lease_duration_months <= 360)),
  permitted_crop_use   text not null default '',
  usage_conditions     text not null default '',
  available_from       date not null default current_date,
  available_to         date,
  contact_phone        text not null default '',
  contact_preferred    text not null default 'phone_and_message',
  status               text not null default 'active' check (status in (
    'active', 'paused', 'sold', 'rented', 'leased', 'rejected', 'removed'
  )),
  is_flagged           boolean not null default false,
  flag_reason          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (available_to is null or available_to >= available_from)
);

create index if not exists land_listings_type_status_idx on public.land_listings (listing_type, status, created_at desc);
create index if not exists land_listings_prop_idx on public.land_listings (property_id);
create index if not exists land_listings_owner_idx on public.land_listings (owner_id);

-- 4. Property Images metadata table
create table if not exists public.property_images (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.land_properties (id) on delete cascade,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  image_url   text not null,
  caption     text not null default '',
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists property_images_prop_idx on public.property_images (property_id, sort_order);

-- 5. Private Property Documents (RTC/Pahani, Mutation, Survey Sketch, Deed, EC)
create table if not exists public.property_documents (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references public.land_properties (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  doc_type        text not null check (doc_type in (
    'rtc_pahani', 'mutation_record', 'survey_sketch', 'ownership_deed', 'encumbrance_certificate', 'other'
  )),
  doc_label       text not null check (char_length(trim(doc_label)) between 2 and 160),
  storage_path    text not null,
  mime_type       text not null default '',
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  created_at      timestamptz not null default now()
);

create index if not exists property_documents_prop_idx on public.property_documents (property_id, created_at desc);

-- 6. Property Verification Status (explicitly distinguishes submission vs admin review vs legal verification)
create table if not exists public.property_verification (
  id                  uuid primary key default gen_random_uuid(),
  property_id         uuid not null unique references public.land_properties (id) on delete cascade,
  verification_status text not null default 'not_submitted' check (verification_status in (
    'not_submitted', 'documents_submitted', 'under_review', 'documents_reviewed', 'site_inspection_completed', 'rejected'
  )),
  admin_note          text check (char_length(admin_note) <= 1000),
  reviewed_by         uuid references public.profiles (id) on delete set null,
  reviewed_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- 7. Land Enquiries (Buy / Rent / Lease inquiries & owner responses)
create table if not exists public.land_enquiries (
  id                 uuid primary key default gen_random_uuid(),
  listing_id         uuid not null references public.land_listings (id) on delete cascade,
  property_id        uuid not null references public.land_properties (id) on delete cascade,
  owner_id           uuid not null references public.profiles (id) on delete cascade,
  requester_id       uuid not null references public.profiles (id) on delete cascade,
  enquiry_type       text not null check (enquiry_type in ('buy', 'rent', 'lease', 'general')),
  requester_name     text not null default '',
  requester_phone    text not null default '',
  offered_amount     numeric(16, 2) check (offered_amount is null or offered_amount > 0),
  preferred_duration text not null default '',
  message            text not null check (char_length(trim(message)) between 2 and 1500),
  owner_reply        text check (char_length(owner_reply) <= 1000),
  status             text not null default 'pending' check (status in ('pending', 'responded', 'accepted', 'declined', 'closed')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists land_enquiries_owner_idx on public.land_enquiries (owner_id, created_at desc);
create index if not exists land_enquiries_req_idx on public.land_enquiries (requester_id, created_at desc);

-- 8. Scheduled Site Visits
create table if not exists public.site_visits (
  id             uuid primary key default gen_random_uuid(),
  listing_id     uuid not null references public.land_listings (id) on delete cascade,
  property_id    uuid not null references public.land_properties (id) on delete cascade,
  owner_id       uuid not null references public.profiles (id) on delete cascade,
  visitor_id     uuid not null references public.profiles (id) on delete cascade,
  preferred_date date not null,
  preferred_slot text not null default 'morning' check (preferred_slot in ('morning', 'afternoon', 'evening')),
  visitor_phone  text not null default '',
  visitor_note   text not null default '',
  owner_note     text not null default '',
  status         text not null default 'requested' check (status in ('requested', 'confirmed', 'completed', 'cancelled')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists site_visits_owner_idx on public.site_visits (owner_id, preferred_date desc);
create index if not exists site_visits_visitor_idx on public.site_visits (visitor_id, preferred_date desc);

-- 9. Completed Land Agreements (Sale / Rent / Lease arrangements)
create table if not exists public.land_agreements (
  id              uuid primary key default gen_random_uuid(),
  listing_id      uuid not null references public.land_listings (id) on delete cascade,
  property_id     uuid not null references public.land_properties (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  party_id        uuid references public.profiles (id) on delete set null,
  agreement_type  text not null check (agreement_type in ('sale', 'rent', 'lease')),
  agreed_amount   numeric(16, 2) check (agreed_amount is null or agreed_amount >= 0),
  duration_months integer check (duration_months is null or duration_months >= 0),
  start_date      date,
  end_date        date,
  terms_summary   text not null default '',
  status          text not null default 'completed' check (status in ('draft', 'completed', 'cancelled')),
  created_at      timestamptz not null default now()
);

create index if not exists land_agreements_owner_idx on public.land_agreements (owner_id, created_at desc);

-- 10. Saved Favourites
create table if not exists public.saved_properties (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  listing_id uuid not null references public.land_listings (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, listing_id)
);

-- 11. Reported Suspicious Listings (Admin moderation queue)
create table if not exists public.land_reports (
  id          uuid primary key default gen_random_uuid(),
  listing_id  uuid not null references public.land_listings (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reason      text not null check (char_length(trim(reason)) between 3 and 240),
  details     text not null default '',
  status      text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  admin_note  text check (char_length(admin_note) <= 1000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Updated-at triggers
drop trigger if exists land_properties_updated_at on public.land_properties;
create trigger land_properties_updated_at before update on public.land_properties for each row execute function private.tg_set_updated_at();

drop trigger if exists land_listings_updated_at on public.land_listings;
create trigger land_listings_updated_at before update on public.land_listings for each row execute function private.tg_set_updated_at();

drop trigger if exists property_verification_updated_at on public.property_verification;
create trigger property_verification_updated_at before update on public.property_verification for each row execute function private.tg_set_updated_at();

drop trigger if exists land_enquiries_updated_at on public.land_enquiries;
create trigger land_enquiries_updated_at before update on public.land_enquiries for each row execute function private.tg_set_updated_at();

drop trigger if exists site_visits_updated_at on public.site_visits;
create trigger site_visits_updated_at before update on public.site_visits for each row execute function private.tg_set_updated_at();

drop trigger if exists land_reports_updated_at on public.land_reports;
create trigger land_reports_updated_at before update on public.land_reports for each row execute function private.tg_set_updated_at();

-- Enable RLS & start with strict privileges on all 10 tables
alter table public.land_properties enable row level security;
alter table public.land_listings enable row level security;
alter table public.property_images enable row level security;
alter table public.property_documents enable row level security;
alter table public.property_verification enable row level security;
alter table public.land_enquiries enable row level security;
alter table public.site_visits enable row level security;
alter table public.land_agreements enable row level security;
alter table public.saved_properties enable row level security;
alter table public.land_reports enable row level security;

revoke all on public.land_properties, public.land_listings, public.property_images,
                 public.property_documents, public.property_verification, public.land_enquiries,
                 public.site_visits, public.land_agreements, public.saved_properties, public.land_reports
  from anon, authenticated;

grant select on public.land_properties, public.land_listings, public.property_images, public.property_verification
  to authenticated;

grant select, insert, update, delete on public.land_properties, public.land_listings, public.property_images,
                                        public.property_documents, public.land_enquiries, public.site_visits,
                                        public.land_agreements, public.saved_properties, public.land_reports
  to authenticated;

grant select, insert, update, delete on public.property_verification to authenticated;

-- RLS Policies
-- Land properties & listings: authenticated browse active / own / admin
drop policy if exists "read properties" on public.land_properties;
create policy "read properties" on public.land_properties for select to authenticated using (true);
drop policy if exists "owner insert properties" on public.land_properties;
create policy "owner insert properties" on public.land_properties for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists "owner update properties" on public.land_properties;
create policy "owner update properties" on public.land_properties for update to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owner delete properties" on public.land_properties;
create policy "owner delete properties" on public.land_properties for delete to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin());

drop policy if exists "read listings" on public.land_listings;
create policy "read listings" on public.land_listings for select to authenticated
  using (status in ('active', 'sold', 'rented', 'leased') or owner_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owner insert listings" on public.land_listings;
create policy "owner insert listings" on public.land_listings for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists "owner update listings" on public.land_listings;
create policy "owner update listings" on public.land_listings for update to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owner delete listings" on public.land_listings;
create policy "owner delete listings" on public.land_listings for delete to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin());

drop policy if exists "read images" on public.property_images;
create policy "read images" on public.property_images for select to authenticated using (true);
drop policy if exists "owner manage images" on public.property_images;
create policy "owner manage images" on public.property_images for all to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or public.is_admin());

-- Documents: STRICTLY private to Owner and Admin ONLY
drop policy if exists "owner admin read docs" on public.property_documents;
create policy "owner admin read docs" on public.property_documents for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owner insert docs" on public.property_documents;
create policy "owner insert docs" on public.property_documents for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists "owner admin delete docs" on public.property_documents;
create policy "owner admin delete docs" on public.property_documents for delete to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin());

-- Verification status: public status readable by logged-in users; modified via backend/admin
drop policy if exists "read verification" on public.property_verification;
create policy "read verification" on public.property_verification for select to authenticated using (true);
drop policy if exists "admin manage verification" on public.property_verification;
create policy "admin manage verification" on public.property_verification for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Enquiries: visible only to owner, requester, or admin
drop policy if exists "parties read enquiries" on public.land_enquiries;
create policy "parties read enquiries" on public.land_enquiries for select to authenticated
  using (owner_id = (select auth.uid()) or requester_id = (select auth.uid()) or public.is_admin());
drop policy if exists "requester insert enquiry" on public.land_enquiries;
create policy "requester insert enquiry" on public.land_enquiries for insert to authenticated
  with check (requester_id = (select auth.uid()));
drop policy if exists "parties update enquiry" on public.land_enquiries;
create policy "parties update enquiry" on public.land_enquiries for update to authenticated
  using (owner_id = (select auth.uid()) or requester_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or requester_id = (select auth.uid()) or public.is_admin());

-- Site Visits: visible only to owner, visitor, or admin
drop policy if exists "parties read visits" on public.site_visits;
create policy "parties read visits" on public.site_visits for select to authenticated
  using (owner_id = (select auth.uid()) or visitor_id = (select auth.uid()) or public.is_admin());
drop policy if exists "visitor insert visit" on public.site_visits;
create policy "visitor insert visit" on public.site_visits for insert to authenticated
  with check (visitor_id = (select auth.uid()));
drop policy if exists "parties update visit" on public.site_visits;
create policy "parties update visit" on public.site_visits for update to authenticated
  using (owner_id = (select auth.uid()) or visitor_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or visitor_id = (select auth.uid()) or public.is_admin());

-- Land Agreements: visible only to owner, counterparty, or admin
drop policy if exists "parties read agreements" on public.land_agreements;
create policy "parties read agreements" on public.land_agreements for select to authenticated
  using (owner_id = (select auth.uid()) or party_id = (select auth.uid()) or public.is_admin());
drop policy if exists "owner manage agreements" on public.land_agreements;
create policy "owner manage agreements" on public.land_agreements for all to authenticated
  using (owner_id = (select auth.uid()) or public.is_admin())
  with check (owner_id = (select auth.uid()) or public.is_admin());

-- Saved Properties: user private
drop policy if exists "own saved properties" on public.saved_properties;
create policy "own saved properties" on public.saved_properties for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Reported listings: reporter can create & read own; admin manages all
drop policy if exists "read reports" on public.land_reports;
create policy "read reports" on public.land_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or public.is_admin());
drop policy if exists "insert reports" on public.land_reports;
create policy "insert reports" on public.land_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));
drop policy if exists "admin update reports" on public.land_reports;
create policy "admin update reports" on public.land_reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
