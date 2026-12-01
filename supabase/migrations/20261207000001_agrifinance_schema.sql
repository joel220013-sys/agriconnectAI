-- =====================================================================
-- AgriFinance – Smart Financial Assistance (EXCLUSIVELY FOR FARMER PORTAL)
-- Additive-only migration with strict Farmer-only RLS (`private.is_farmer()`).
-- Reuses `profiles`, `farmer_profiles`, `crops`, `private.notify`.
-- Zero modifications to existing tables or Buyer Portal.
-- Verified Indian institutional catalog seeded with official source attribution.
-- =====================================================================

-- 1. Authorized Financial Institutions Registry
create table if not exists public.agrifinance_institutions (
  id                   text primary key,
  name                 text not null,
  short_name           text not null,
  authority_type       text not null check (authority_type in (
    'public_sector_bank', 'development_bank', 'government_portal', 'statutory_authority'
  )),
  regulator            text not null,
  official_website     text not null,
  contact_info         text not null default 'Not available',
  branch_info          text not null default 'Not available',
  callback_supported   boolean not null default false,
  verified_source_url  text not null,
  last_verified_date   date not null default '2026-12-01',
  active               boolean not null default true,
  created_at           timestamptz not null default now()
);

-- 2. Verified Agricultural Financial Products Catalogue
create table if not exists public.agrifinance_products (
  id                          text primary key,
  institution_id              text not null references public.agrifinance_institutions (id) on delete cascade,
  product_name                text not null,
  category                    text not null check (category in (
    'crop_loan', 'kcc', 'equipment_loan', 'irrigation',
    'infrastructure', 'warehouse', 'working_capital', 'other'
  )),
  loan_purpose                text not null,
  min_amount_inr              numeric(14, 2),
  max_amount_inr              numeric(14, 2),
  amount_display              text not null default 'Not available',
  interest_rate_min_pct       numeric(5, 2),
  interest_rate_max_pct       numeric(5, 2),
  interest_rate_display       text not null default 'Not available',
  repayment_months_min        integer,
  repayment_months_max        integer,
  repayment_period_display    text not null default 'Not available',
  collateral_free_upto_inr    numeric(14, 2),
  min_land_acres              numeric(6, 2),
  eligibility_requirements    jsonb not null default '[]'::jsonb,
  required_documents          jsonb not null default '[]'::jsonb,
  processing_charges          text not null default 'Not available',
  official_application_channel text not null,
  official_apply_url          text not null,
  source_reference            text not null,
  source_url                  text not null,
  last_verified_date          date not null default '2026-12-01',
  notes                       text not null default '',
  active                      boolean not null default true,
  created_at                  timestamptz not null default now()
);

create index if not exists agrifinance_products_cat_idx on public.agrifinance_products (category, active);

-- 3. Farmer Cultivation Budgets (12 expense categories, Estimated vs Actual clearly separated)
create table if not exists public.agrifinance_cultivation_budgets (
  id                       uuid primary key default gen_random_uuid(),
  farmer_id                uuid not null references public.farmer_profiles (id) on delete cascade,
  crop_id                  text not null references public.crops (id),
  crop_name                text not null,
  variety                  text not null default '' check (char_length(variety) <= 100),
  farm_area                numeric(10, 2) not null check (farm_area > 0),
  land_unit                text not null default 'acre' check (land_unit in ('acre', 'hectare')),
  state                    text not null default '',
  district                 text not null default '',
  village                  text not null default '',
  duration_days            integer not null default 120 check (duration_days between 15 and 1825),
  irrigation_method        text not null default 'rainfed',
  farming_method           text not null default 'conventional',
  expected_production_qtl  numeric(12, 2) check (expected_production_qtl is null or expected_production_qtl > 0),
  estimated_expenses       jsonb not null default '{}'::jsonb,
  actual_expenses          jsonb not null default '{}'::jsonb,
  total_estimated_inr      numeric(14, 2) not null default 0 check (total_estimated_inr >= 0),
  total_actual_inr         numeric(14, 2) not null default 0 check (total_actual_inr >= 0),
  working_capital_inr      numeric(14, 2) not null default 0 check (working_capital_inr >= 0),
  projected_income_inr     numeric(14, 2) check (projected_income_inr is null or projected_income_inr >= 0),
  actual_income_inr        numeric(14, 2) check (actual_income_inr is null or actual_income_inr >= 0),
  notes                    text not null default '' check (char_length(notes) <= 600),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists agrifinance_budgets_farmer_idx on public.agrifinance_cultivation_budgets (farmer_id, created_at desc);

-- 4. Saved & Compared Financial Products per Farmer
create table if not exists public.agrifinance_saved_products (
  id               uuid primary key default gen_random_uuid(),
  farmer_id        uuid not null references public.farmer_profiles (id) on delete cascade,
  product_id       text not null references public.agrifinance_products (id) on delete cascade,
  compare_selected boolean not null default false,
  notes            text not null default '' check (char_length(notes) <= 400),
  created_at       timestamptz not null default now(),
  unique (farmer_id, product_id)
);

-- 5. Saved Loan Repayment Simulations
create table if not exists public.agrifinance_repayment_simulations (
  id                   uuid primary key default gen_random_uuid(),
  farmer_id            uuid not null references public.farmer_profiles (id) on delete cascade,
  product_id           text references public.agrifinance_products (id) on delete set null,
  title                text not null default 'Repayment simulation',
  principal_inr        numeric(14, 2) not null check (principal_inr > 0),
  annual_rate_pct      numeric(6, 3) not null check (annual_rate_pct >= 0 and annual_rate_pct <= 50),
  repayment_months     integer not null check (repayment_months between 1 and 360),
  repayment_frequency  text not null default 'monthly' check (repayment_frequency in (
    'monthly', 'quarterly', 'half_yearly', 'annual'
  )),
  repayment_method     text not null default 'reducing_emi' check (repayment_method in (
    'reducing_emi', 'simple_interest'
  )),
  start_date           date,
  instalment_inr       numeric(14, 2) not null,
  estimated_interest_inr numeric(14, 2) not null,
  total_repayment_inr  numeric(14, 2) not null,
  assumptions_text     text not null,
  schedule_summary     jsonb not null default '[]'::jsonb,
  created_at           timestamptz not null default now()
);

create index if not exists agrifinance_sim_farmer_idx on public.agrifinance_repayment_simulations (farmer_id, created_at desc);

-- 6. Financial Document Preparation Checklists (boolean readiness only, never sensitive doc numbers)
create table if not exists public.agrifinance_document_checklists (
  id            uuid primary key default gen_random_uuid(),
  farmer_id     uuid not null references public.farmer_profiles (id) on delete cascade,
  product_id    text not null references public.agrifinance_products (id) on delete cascade,
  checked_items jsonb not null default '{}'::jsonb,
  notes         text not null default '' check (char_length(notes) <= 400),
  updated_at    timestamptz not null default now(),
  unique (farmer_id, product_id)
);

-- 7. Explicit Consent & Institution Connection / Referral Records
create table if not exists public.agrifinance_consents_and_referrals (
  id                         uuid primary key default gen_random_uuid(),
  farmer_id                  uuid not null references public.farmer_profiles (id) on delete cascade,
  institution_id             text not null references public.agrifinance_institutions (id) on delete restrict,
  product_id                 text references public.agrifinance_products (id) on delete set null,
  request_type               text not null check (request_type in (
    'official_link_visit', 'callback_request', 'partner_referral'
  )),
  consent_given              boolean not null check (consent_given = true),
  consent_scope              jsonb not null default '[]'::jsonb,
  receiving_institution_name text not null,
  consent_recorded_at        timestamptz not null default now(),
  consent_withdrawn          boolean not null default false,
  consent_withdrawn_at       timestamptz,
  preferred_contact_window   text not null default '' check (char_length(preferred_contact_window) <= 120),
  purpose_note               text not null default '' check (char_length(purpose_note) <= 400),
  status                     text not null default 'consent_recorded' check (status in (
    'consent_recorded', 'not_integrated_redirect', 'referral_requested', 'withdrawn'
  )),
  status_note                text not null default '',
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);

create index if not exists agrifinance_consent_farmer_idx on public.agrifinance_consents_and_referrals (farmer_id, created_at desc);

-- 8. Voluntary Farmer Financial & Repayment Reminders
create table if not exists public.agrifinance_reminders (
  id            uuid primary key default gen_random_uuid(),
  farmer_id     uuid not null references public.farmer_profiles (id) on delete cascade,
  reminder_type text not null check (reminder_type in (
    'document_prep', 'repayment_due', 'product_update', 'institution_followup'
  )),
  title         text not null check (char_length(trim(title)) between 2 and 160),
  due_date      date,
  notes         text not null default '' check (char_length(notes) <= 400),
  is_completed  boolean not null default false,
  notify_in_app boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists agrifinance_reminders_farmer_idx on public.agrifinance_reminders (farmer_id, is_completed, due_date asc nulls last);

-- Updated_at triggers
drop trigger if exists agrifinance_budgets_updated_at on public.agrifinance_cultivation_budgets;
create trigger agrifinance_budgets_updated_at before update on public.agrifinance_cultivation_budgets for each row execute function private.tg_set_updated_at();

drop trigger if exists agrifinance_checklists_updated_at on public.agrifinance_document_checklists;
create trigger agrifinance_checklists_updated_at before update on public.agrifinance_document_checklists for each row execute function private.tg_set_updated_at();

drop trigger if exists agrifinance_consents_updated_at on public.agrifinance_consents_and_referrals;
create trigger agrifinance_consents_updated_at before update on public.agrifinance_consents_and_referrals for each row execute function private.tg_set_updated_at();

drop trigger if exists agrifinance_reminders_updated_at on public.agrifinance_reminders;
create trigger agrifinance_reminders_updated_at before update on public.agrifinance_reminders for each row execute function private.tg_set_updated_at();

-- Strict Farmer-Only Row Level Security (anon & buyers blocked completely)
alter table public.agrifinance_institutions enable row level security;
alter table public.agrifinance_products enable row level security;
alter table public.agrifinance_cultivation_budgets enable row level security;
alter table public.agrifinance_saved_products enable row level security;
alter table public.agrifinance_repayment_simulations enable row level security;
alter table public.agrifinance_document_checklists enable row level security;
alter table public.agrifinance_consents_and_referrals enable row level security;
alter table public.agrifinance_reminders enable row level security;

revoke all on public.agrifinance_institutions, public.agrifinance_products,
                 public.agrifinance_cultivation_budgets, public.agrifinance_saved_products,
                 public.agrifinance_repayment_simulations, public.agrifinance_document_checklists,
                 public.agrifinance_consents_and_referrals, public.agrifinance_reminders
  from anon, authenticated;

grant select on public.agrifinance_institutions, public.agrifinance_products to authenticated;
grant select, insert, update, delete on
  public.agrifinance_cultivation_budgets,
  public.agrifinance_saved_products,
  public.agrifinance_repayment_simulations,
  public.agrifinance_document_checklists,
  public.agrifinance_consents_and_referrals,
  public.agrifinance_reminders
  to authenticated;

drop policy if exists "farmers read verified institutions" on public.agrifinance_institutions;
create policy "farmers read verified institutions" on public.agrifinance_institutions
  for select to authenticated using (private.is_farmer());

drop policy if exists "farmers read verified products" on public.agrifinance_products;
create policy "farmers read verified products" on public.agrifinance_products
  for select to authenticated using (private.is_farmer());

drop policy if exists "farmer own budgets" on public.agrifinance_cultivation_budgets;
create policy "farmer own budgets" on public.agrifinance_cultivation_budgets
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own saved products" on public.agrifinance_saved_products;
create policy "farmer own saved products" on public.agrifinance_saved_products
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own repayment simulations" on public.agrifinance_repayment_simulations;
create policy "farmer own repayment simulations" on public.agrifinance_repayment_simulations
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own document checklists" on public.agrifinance_document_checklists;
create policy "farmer own document checklists" on public.agrifinance_document_checklists
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own consents" on public.agrifinance_consents_and_referrals;
create policy "farmer own consents" on public.agrifinance_consents_and_referrals
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

drop policy if exists "farmer own reminders" on public.agrifinance_reminders;
create policy "farmer own reminders" on public.agrifinance_reminders
  for all to authenticated
  using (private.is_farmer() and farmer_id = (select auth.uid()))
  with check (private.is_farmer() and farmer_id = (select auth.uid()));

-- =====================================================================
-- Seed Strictly Verified Financial Institutions & Published Products
-- Missing or bank-branch-specific terms explicitly marked 'Not available'.
-- =====================================================================

insert into public.agrifinance_institutions (
  id, name, short_name, authority_type, regulator, official_website,
  contact_info, branch_info, callback_supported, verified_source_url, last_verified_date
) values
  ('sbi', 'State Bank of India (Agri & Rural Banking)', 'SBI', 'public_sector_bank',
   'Reserve Bank of India (RBI)', 'https://sbi.bank.in',
   'Official portal: https://sbi.bank.in (Rural & Agri section)', 'Visit nearest SBI Rural / Semi-Urban branch or branch locator on sbi.bank.in',
   false, 'https://sbi.bank.in', '2026-12-01'),
  ('bob', 'Bank of Baroda (Rural & Agriculture)', 'Bank of Baroda', 'public_sector_bank',
   'Reserve Bank of India (RBI)', 'https://www.bankofbaroda.in',
   'Official portal: https://www.bankofbaroda.in (Rural & Agriculture)', 'Visit nearest Bank of Baroda rural/agri branch or bob World Kisan',
   false, 'https://www.bankofbaroda.in', '2026-12-01'),
  ('pnb', 'Punjab National Bank (Agricultural Banking)', 'PNB', 'public_sector_bank',
   'Reserve Bank of India (RBI)', 'https://www.pnbindia.in',
   'Official portal: https://www.pnbindia.in / PNB One app', 'Visit nearest PNB rural or semi-urban branch',
   false, 'https://www.pnbindia.in', '2026-12-01'),
  ('canara', 'Canara Bank (Agricultural Credit)', 'Canara Bank', 'public_sector_bank',
   'Reserve Bank of India (RBI)', 'https://canarabank.bank.in',
   'Official portal: https://canarabank.bank.in', 'Visit nearest Canara Bank rural or semi-urban branch',
   false, 'https://canarabank.bank.in', '2026-12-01'),
  ('jansamarth', 'JanSamarth National Portal (Govt of India Credit-Linked Schemes)', 'JanSamarth (GoI)', 'government_portal',
   'Ministry of Finance & Ministry of Agriculture, Govt. of India', 'https://www.jansamarth.in',
   'Official unified government portal: https://www.jansamarth.in', 'Digital bank selection across participating Public/Private/Cooperative banks',
   false, 'https://www.jansamarth.in', '2026-12-01'),
  ('moafw_aif', 'Agriculture Infrastructure Fund (Ministry of Agriculture & Farmers Welfare)', 'MoAFW AIF', 'government_portal',
   'Department of Agriculture & Farmers Welfare, Govt. of India', 'https://agriinfra.dac.gov.in',
   'Official portal: https://agriinfra.dac.gov.in', 'Apply via agriinfra.dac.gov.in / jansamarth.in & participating scheduled banks',
   false, 'https://agriinfra.dac.gov.in', '2026-12-01'),
  ('mnre_kusum', 'PM-KUSUM Portal (Ministry of New & Renewable Energy)', 'MNRE PM-KUSUM', 'government_portal',
   'Ministry of New & Renewable Energy, Govt. of India', 'https://pmkusum.mnre.gov.in',
   'Official portal: https://pmkusum.mnre.gov.in', 'Processed through designated State Nodal Agencies (SNAs) and participating banks',
   false, 'https://pmkusum.mnre.gov.in', '2026-12-01'),
  ('nabard', 'National Bank for Agriculture and Rural Development (NABARD)', 'NABARD', 'development_bank',
   'Reserve Bank of India / Govt. of India', 'https://www.nabard.org',
   'Official website: https://www.nabard.org', 'Refinance/subsidy channelized through regional NABARD offices and commercial/RRB/cooperative banks',
   false, 'https://www.nabard.org', '2026-12-01')
on conflict (id) do nothing;

insert into public.agrifinance_products (
  id, institution_id, product_name, category, loan_purpose,
  min_amount_inr, max_amount_inr, amount_display,
  interest_rate_min_pct, interest_rate_max_pct, interest_rate_display,
  repayment_months_min, repayment_months_max, repayment_period_display,
  collateral_free_upto_inr, min_land_acres,
  eligibility_requirements, required_documents, processing_charges,
  official_application_channel, official_apply_url, source_reference, source_url,
  last_verified_date, notes
) values
  ('sbi-kcc-crop', 'sbi', 'SBI Kisan Credit Card (KCC) — Crop & Working Capital', 'kcc',
   'Short-term crop cultivation expenses, post-harvest handling, and allied working capital',
   null, 300000, 'Scale-of-finance based; concessional interest subvention up to ₹3,00,000 (higher limits bank-assessed)',
   4.0, 7.0, '7.0% p.a. up to ₹3,00,000 (effective 4.0% p.a. with 3% Prompt Repayment Incentive under MISS); above ₹3L MCLR-linked (exact bank rate: Not available)',
   12, 60, 'Annual crop-cycle review; card valid up to 5 years (12–60 months)',
   200000, null,
   '["Individual or joint farmers (owner cultivators)", "Tenant farmers, oral lessees, and sharecroppers per bank/RBI KCC norms", "Collateral-free up to ₹2,00,000 per RBI guidelines; security required for higher limits"]'::jsonb,
   '["Duly filled SBI KCC Application Form & 2 passport photographs", "Proof of Identity (Aadhaar Card / PAN / Voter ID / Driving License / Passport)", "Proof of Address (Aadhaar / utility bill / passport)", "Revenue landholding records (Khata / Khasra / Patra / record of cultivation)", "Cropping pattern & acreage statement", "Security/mortgage documents only for limits above ₹2,00,000"]'::jsonb,
   'Not available (subject to prevailing bank tariff by limit)',
   'Apply via SBI Rural/Agri branch or JanSamarth KCC portal',
   'https://www.jansamarth.in',
   'RBI MISS Circular & SBI Rural/Agri Portal',
   'https://sbi.bank.in',
   '2026-12-01',
   'Collateral-free limit enhanced by RBI from ₹1.6 lakh to ₹2 lakh; concessional 7% / effective 4% rate applies per active RBI/GoI MISS operational guidelines.'),

  ('jansamarth-kcc', 'jansamarth', 'JanSamarth Agri Loan — Kisan Credit Card (Crop Loan)', 'crop_loan',
   'Short-term crop inputs (seeds, fertilizers, labour) & allied working capital across participating banks',
   null, 300000, 'Subject to crop Scale of Finance; MISS concessional ceiling ₹3,00,000',
   4.0, 7.0, '7.0% p.a. base MISS rate; effective 4.0% p.a. on prompt repayment within 1 year (loans up to ₹3,00,000)',
   12, 60, 'Crop harvest cycle / annual review (5-year KCC validity)',
   200000, null,
   '["Farmers engaged in cultivation or allied activities (dairy/fisheries)", "Digital eligibility check via JanSamarth before bank selection", "Collateral-free waiver up to ₹2,00,000 per RBI circular"]'::jsonb,
   '["Identity proof (Aadhaar / PAN / Voter ID)", "Address proof", "Land ownership or cultivation proof", "Crop & acreage details", "Bank account details"]'::jsonb,
   'Not available (depends on selected lending bank)',
   'Digital application via JanSamarth Portal',
   'https://www.jansamarth.in',
   'JanSamarth National Portal (GoI)',
   'https://www.jansamarth.in',
   '2026-12-01',
   'Digital eligibility checker routes farmers to participating Public/Private/Cooperative banks.'),

  ('bob-bkcc', 'bob', 'Bank of Baroda — Baroda Kisan Credit Card (BKCC)', 'crop_loan',
   'Single-window crop cultivation, produce marketing & farm asset maintenance credit',
   null, null, 'Based on landholding, cropping pattern, and bank Scale of Finance (exact limit: Not available upfront)',
   null, null, 'Not available upfront (Concessional MISS 7%/4% applies up to ₹3,00,000 where eligible; higher slabs bank-rate linked)',
   12, 60, 'Crop-cycle linked annual review within 5-year BKCC validity',
   200000, null,
   '["Owner-cultivators, tenant farmers, SHGs/JLGs eligible per BKCC guidelines", "Collateral-free up to ₹2,00,000 per RBI agricultural credit circular"]'::jsonb,
   '["BKCC Application Form", "Identity proof (Aadhaar / PAN / Voter ID)", "Address proof", "Certified landholding / tenancy cultivation records", "Bank account details"]'::jsonb,
   'Not available',
   'Apply via Bank of Baroda rural/agri branch or bob World Kisan',
   'https://www.bankofbaroda.in',
   'Bank of Baroda Official Rural & Agriculture Portal',
   'https://www.bankofbaroda.in',
   '2026-12-01',
   'Covers crop production, post-harvest expenses, and minor working capital requirements.'),

  ('bob-tatkal', 'bob', 'Baroda Kisan Tatkal Loan Scheme', 'working_capital',
   'Emergent agricultural, off-season liquidity, minor equipment repair, or operational shortfalls',
   null, 100000, 'Up to ₹1,00,000',
   null, null, 'Not available (published bank MCLR/rate table varies by branch/scheme update)',
   12, null, 'Not available (consult Bank of Baroda branch for exact schedule)',
   null, null,
   '["Existing Baroda Kisan Credit Card (BKCC) holder for at least 2 years", "Satisfactory & regular repayment track record on existing BKCC"]'::jsonb,
   '["Existing BKCC card & repayment history verification", "Identity & Address KYC documents", "Bank application form"]'::jsonb,
   'Not available',
   'Apply at home Bank of Baroda BKCC branch',
   'https://www.bankofbaroda.in',
   'Bank of Baroda Official Rural & Agriculture Portal',
   'https://www.bankofbaroda.in',
   '2026-12-01',
   'Specifically meant for existing ≥2-year BKCC holders needing emergency bridge working capital.'),

  ('sbi-tractor-loan', 'sbi', 'SBI New Tractor Loan Scheme', 'equipment_loan',
   'Purchase of new tractor and matching agricultural implements/accessories',
   null, null, 'Based on dealer proforma invoice minus margin (exact max cap: Not available)',
   null, null, 'Floating: 1-Year MCLR + 3.60% to 4.35% p.a. depending on collateral coverage (exact current % varies with SBI MCLR)',
   null, 60, 'Up to 5 years (60 months), half-yearly instalments',
   null, 2.0,
   '["Minimum 2 acres of cultivable agricultural landholding typically required", "Acceptable credit history (CIBIL/CRIF) where applicable", "Collateral margin tiered (no collateral, 50-100%, or >100% collateral tiers)"]'::jsonb,
   '["SBI Tractor Loan Application Form with photograph", "Quotation / Proforma invoice from authorized tractor dealer", "Proof of agricultural land ownership (>= 2 acres)", "Identity & Address proof (Aadhaar / PAN / Voter ID / DL)", "Credit history report where requested by branch"]'::jsonb,
   '1.50% of loan amount (upfront/processing tariff subject to SBI schedule)',
   'Apply via SBI Rural & Agriculture branch',
   'https://sbi.bank.in',
   'SBI Agriculture & Rural Segment Portal',
   'https://sbi.bank.in',
   '2026-12-01',
   'Repayment is structured in half-yearly instalments matching harvest cycles.'),

  ('pnb-kcc-irrigation', 'pnb', 'PNB KCC Investment Credit — Pumpsets & Minor Irrigation', 'irrigation',
   'Pumpsets, minor irrigation infrastructure, sprayers, and farm asset investment',
   null, 2500000, 'Based on project cost; published margin tiers up to ₹25,00,000+',
   null, null, 'Not available (PNB agricultural investment term rate applies per bank circular)',
   null, null, 'Not available (term repayment period aligned to asset cashflow at branch)',
   200000, null,
   '["Farmers undertaking pumpset installation or minor irrigation improvements", "Margin norms: Nil up to ₹2L; 10% for ₹2L–₹10L; 15% for ₹10L–₹25L", "Security: hypothecation of asset up to ₹2L; land mortgage above margin threshold"]'::jsonb,
   '["PNB KCC / Investment Credit application", "Identity proof (Aadhaar / PAN)", "Land ownership records (Khasra / Khatauni)", "Authorized dealer quotation for pumpset / irrigation system", "Passport photographs"]'::jsonb,
   'Not available',
   'Apply via Punjab National Bank branch or PNB One',
   'https://www.pnbindia.in',
   'Punjab National Bank Official Agricultural Credit Guidelines',
   'https://www.pnbindia.in',
   '2026-12-01',
   'Long-term investment credit component under PNB KCC.'),

  ('canara-irrigation', 'canara', 'Canara Bank — Pumpset, Drip/Sprinkler & Solar Irrigation Loans', 'irrigation',
   'Electric/diesel pumpsets, tube wells, drip & sprinkler irrigation, or solar irrigation setups',
   null, null, 'Based on approved equipment/irrigation quotation (exact cap: Not available)',
   null, null, 'Not available (subject to Canara Bank agriculture term-loan card rate)',
   null, null, 'Not available (term loan schedule determined by project life at branch)',
   200000, null,
   '["Farmers owning/cultivating land requiring irrigation infrastructure", "Nil/minimal margin and asset hypothecation typically up to ₹2,00,000; 15–25% margin above"]'::jsonb,
   '["Canara Bank agricultural loan application", "Identity & Address KYC proofs", "Revenue land ownership/cultivation records", "Irrigation equipment cost estimate / dealer invoice"]'::jsonb,
   'Not available',
   'Apply via Canara Bank rural/semi-urban branch',
   'https://canarabank.bank.in',
   'Canara Bank Official Agricultural Credit Portal',
   'https://canarabank.bank.in',
   '2026-12-01',
   'May also converge with State Government / PM-KUSUM / PDMC subsidies where applicable.'),

  ('sbi-pmkusum', 'mnre_kusum', 'PM-KUSUM Solar Pump & Grid Pump Solarisation (via SBI / SNAs)', 'irrigation',
   'Standalone solar irrigation pumps (Comp B), grid-pump solarisation (Comp C), or barren-land solar plants',
   null, null, 'Term financing up to 85% of borrower project cost (after applicable 30% Central + 30% State subsidy)',
   null, null, 'Not available (applicable bank green/agri term loan rate minus CFA subsidies)',
   12, 240, 'Up to 20 years door-to-door tenor (including up to 12-month moratorium post-COD)',
   null, null,
   '["Farmers eligible under State Nodal Agency (SNA) PM-KUSUM notifications", "15% borrower margin contribution on bank-financed portion", "CAUTION: Apply ONLY on official .gov.in portals or scheduled banks"]'::jsonb,
   '["State Nodal Agency / PM-KUSUM sanction or application reference", "Aadhaar, Identity & Address KYC", "Agricultural land ownership records", "Approved vendor solar pump quotation", "Bank account details"]'::jsonb,
   'Not available',
   'Apply via official State PM-KUSUM portal (pmkusum.mnre.gov.in) & SBI Agri/Green branch',
   'https://pmkusum.mnre.gov.in',
   'MNRE PM-KUSUM Portal & SBI Green Agri Guidelines',
   'https://pmkusum.mnre.gov.in',
   '2026-12-01',
   'Always avoid unofficial websites impersonating PM-KUSUM; use .gov.in SNA portals or bank branches only.'),

  ('moafw-aif', 'moafw_aif', 'Agriculture Infrastructure Fund (AIF) — Post-Harvest & Cold/Storage', 'infrastructure',
   'Warehouses, cold storage, silos, grading/sorting units, custom hiring & community farming assets',
   null, 20000000, 'Interest subvention & CGTMSE guarantee support up to ₹2,00,00,000 (₹2 Crore) per project',
   null, null, '3.0% p.a. interest subvention on bank lending rate (final bank base rate varies; capped per AIF norms)',
   12, 84, 'Interest subvention available up to maximum 7 years (84 months)',
   null, null,
   '["Farmers, FPOs, PACS, SHGs, JLGs, Agri-entrepreneurs, Startups & Marketing Cooperatives", "Viable post-harvest management or community farming infrastructure Detailed Project Report (DPR)"]'::jsonb,
   '["Project Report (DPR) & cost estimates", "KYC Identity & Address documents", "Land lease/ownership & site clearance documents", "Bank account & entity/FPO registration papers (if applicable)"]'::jsonb,
   'Not available (varies by participating bank)',
   'Register & apply digitally on agriinfra.dac.gov.in or JanSamarth AIF',
   'https://agriinfra.dac.gov.in',
   'MoAFW Agriculture Infrastructure Fund & JanSamarth',
   'https://agriinfra.dac.gov.in',
   '2026-12-01',
   'Includes CGTMSE credit guarantee coverage on eligible loans up to ₹2 Crore.'),

  ('sbi-enwr-warehouse', 'sbi', 'SBI Produce Marketing Loan / e-NWR Warehouse Receipt Finance', 'warehouse',
   'Short-term post-harvest liquidity against pledged produce in WDRA warehouses to avoid distress sales',
   null, 20000000, 'Up to 75% of pledged crop value (max ₹2 Crore for individuals/SHGs/JLGs; ₹10 Crore for FPOs)',
   null, null, 'Not available (concessional WDRA-linked bank pricing varies with MCLR/schedule)',
   1, 12, 'Demand loan up to 12 months (or 1 month prior to crop shelf-life/expiry)',
   null, null,
   '["Individual farmers, FPOs, SHGs, JLGs & PACS", "Agricultural produce stored in WDRA-registered warehouses or collaterally managed godowns with e-NWR"]'::jsonb,
   '["Electronic Negotiable Warehouse Receipt (e-NWR) / WHR issued by WDRA warehouse", "Identity & Address KYC documents", "Landholding/farmer status proof", "Application via SBI branch or e-Kisan Upaj Nidhi gateway"]'::jsonb,
   'Not available (minimal/discounted processing under WDRA pacts where applicable)',
   'Apply via SBI Agri branch / WDRA e-Kisan Upaj Nidhi',
   'https://sbi.bank.in',
   'SBI Rural Portal & PIB/WDRA e-NWR Framework',
   'https://sbi.bank.in',
   '2026-12-01',
   'Allows farmers to hold harvest cleanly for better market timing without distress selling.'),

  ('nabard-ami', 'nabard', 'Agricultural Marketing Infrastructure (AMI) — Rural Godown Subsidy', 'other',
   'Credit-linked capital subsidy (25% general; 33.33% NE/hilly/women/SC-ST/FPOs) for storage/marketing infra',
   null, null, 'Capacity-linked project loan + 25% to 33.33% back-ended capital subsidy (check active circular)',
   null, null, 'Not available (underlying term-loan interest determined by financing commercial/RRB/coop bank)',
   null, null, 'Not available (subject to bank term-loan sanction & scheme circular)',
   null, null,
   '["Individuals, farmers, groups of growers, FPOs, Cooperatives, SHGs & Agri-preneurs", "Note: New AMI subsidy sanctions are subject to active MoAFW/NABARD budgetary circulars"]'::jsonb,
   '["Term loan sanction letter from financing bank", "Detailed Project Report (DPR) for godown/cold storage/grading unit", "Land records & statutory local approvals", "Category certificate (if claiming 33.33% special subsidy)"]'::jsonb,
   'Not available',
   'Apply via lending bank linked with NABARD / DMI AMI portal',
   'https://www.nabard.org',
   'NABARD & MoAFW ISAM-AMI Official Guidelines',
   'https://www.nabard.org',
   '2026-12-01',
   'Note: MoAFW periodically pauses or reopens new AMI subsidy intakes depending on annual allocation; always check current circular before project commitment.')
on conflict (id) do nothing;
