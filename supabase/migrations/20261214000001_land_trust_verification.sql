-- AgriLand trust verification: land is checked before buyers can see it, and buyers are checked before
-- they can contact an owner, visit the land or start a deal.
--
-- Land (per property, 4 steps):
--   1. owner uploads the title papers and signs a declaration      -> documents_submitted
--   2. AgriConnect staff check the papers online                    -> under_review -> documents_reviewed
--   3. owner uploads an OFFICIAL survey report (land records office
--      or licensed surveyor) and its reference number               -> survey_submitted
--   4. staff check the survey report                                -> site_inspection_completed ("Verified land")
-- Only verified land is shown to other users.
--
-- Buyer (per user): details + self-declaration + consent -> staff check and phone call -> verified.
-- No full ID numbers or ID photos are stored: only the ID type and its last 4 characters.
-- AgriConnect checks and records papers. It is not a government approval: registration still happens at the
-- Sub-Registrar office and mutation at the Tahsildar office.

-- 1) land verification: new "survey submitted" step + declaration and survey details
alter table public.property_verification drop constraint if exists property_verification_verification_status_check;
alter table public.property_verification add constraint property_verification_verification_status_check
  check (verification_status in (
    'not_submitted', 'documents_submitted', 'under_review', 'documents_reviewed',
    'survey_submitted', 'site_inspection_completed', 'rejected'));

alter table public.property_verification
  add column if not exists owner_declaration jsonb not null default '{}'::jsonb,
  add column if not exists submitted_at      timestamptz,
  add column if not exists survey_reference  text check (survey_reference is null or char_length(survey_reference) <= 80),
  add column if not exists survey_office     text check (survey_office is null or char_length(survey_office) <= 160),
  add column if not exists survey_date       date,
  add column if not exists survey_submitted_at timestamptz;

-- 2) a new paper type: the official survey report
alter table public.property_documents drop constraint if exists property_documents_doc_type_check;
alter table public.property_documents add constraint property_documents_doc_type_check check (doc_type in (
  'rtc_pahani', 'mutation_record', 'survey_sketch', 'ownership_deed', 'encumbrance_certificate', 'other',
  'conversion_order', 'sale_agreement', 'lease_agreement', 'stamp_duty_receipt', 'registered_deed',
  'mutation_order', 'payment_proof', 'survey_report'));

-- 3) other users see a listing only when its land is verified
drop policy if exists "read listings" on public.land_listings;
create policy "read listings" on public.land_listings for select to authenticated
  using (
    owner_id = (select auth.uid())
    or public.is_admin()
    or (status in ('active', 'sold', 'rented', 'leased') and exists (
          select 1 from public.property_verification pv
           where pv.property_id = land_listings.property_id
             and pv.verification_status = 'site_inspection_completed'))
  );

-- 4) buyer verification (one row per user)
create table if not exists public.land_buyer_verifications (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  status         text not null default 'submitted'
                 check (status in ('submitted', 'under_review', 'verified', 'rejected')),
  legal_name     text not null check (char_length(trim(legal_name)) between 2 and 120),
  id_type        text not null check (id_type in ('aadhaar', 'voter_id', 'pan', 'passport', 'driving_licence')),
  id_last4       text not null check (id_last4 ~ '^[0-9A-Za-z]{4}$'),
  home_state     text not null check (char_length(trim(home_state)) >= 2),
  home_district  text not null default '' check (char_length(home_district) <= 100),
  is_agriculturist boolean not null default false,
  purpose        text not null default 'cultivation'
                 check (purpose in ('cultivation', 'investment', 'rent_or_lease', 'other')),
  declarations   jsonb not null default '{}'::jsonb,
  pcc_document_path text check (pcc_document_path is null or char_length(pcc_document_path) <= 500),
  call_done_at   timestamptz,
  call_note      text check (call_note is null or char_length(call_note) <= 300),
  id_check_note  text check (id_check_note is null or char_length(id_check_note) <= 300),
  admin_note     text check (admin_note is null or char_length(admin_note) <= 600),
  reviewed_by    uuid references public.profiles (id) on delete set null,
  reviewed_at    timestamptz,
  submitted_at   timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists land_buyer_verifications_status_idx on public.land_buyer_verifications (status, submitted_at);

drop trigger if exists land_buyer_verifications_updated_at on public.land_buyer_verifications;
create trigger land_buyer_verifications_updated_at before update on public.land_buyer_verifications
  for each row execute function private.tg_set_updated_at();

-- written only by the backend (it enforces the rules); the user and admins can read
alter table public.land_buyer_verifications enable row level security;
revoke all on public.land_buyer_verifications from anon, authenticated;
grant select on public.land_buyer_verifications to authenticated;
drop policy if exists "own or admin read buyer verification" on public.land_buyer_verifications;
create policy "own or admin read buyer verification" on public.land_buyer_verifications for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
