-- AgriLand: a real handover process for land sale / rent / lease.
--
-- Before this, an owner could simply mark a listing "sold" and a "completed" agreement was created
-- with no buyer recorded and no papers checked. Now a handover starts from an ACCEPTED enquiry
-- (so the buyer/tenant is recorded), the buyer confirms it, every required paper is uploaded and
-- checked by an admin, and the listing is closed only when the checklist is complete.
-- Legal transfer still happens at the Sub-Registrar office (registration) and Tahsildar (mutation);
-- the app records and checks the papers. Aadhaar numbers/images are never stored.

-- 1) agreements: who, which enquiry, buyer confirmation, registration and mutation details
alter table public.land_agreements
  add column if not exists enquiry_id           uuid references public.land_enquiries (id) on delete set null,
  add column if not exists buyer_confirmed_at   timestamptz,
  add column if not exists registration_no      text check (registration_no is null or char_length(registration_no) <= 80),
  add column if not exists registered_on        date,
  add column if not exists sub_registrar_office text check (sub_registrar_office is null or char_length(sub_registrar_office) <= 120),
  add column if not exists stamp_duty_paid      numeric(14, 2) check (stamp_duty_paid is null or stamp_duty_paid >= 0),
  add column if not exists mutation_no          text check (mutation_no is null or char_length(mutation_no) <= 80),
  add column if not exists completed_at         timestamptz,
  add column if not exists updated_at           timestamptz not null default now();

alter table public.land_agreements drop constraint if exists land_agreements_status_check;
alter table public.land_agreements add constraint land_agreements_status_check
  check (status in ('draft', 'awaiting_buyer', 'signed', 'registered', 'completed', 'cancelled'));

-- at most one handover in progress per listing
create unique index if not exists land_agreements_one_open_per_listing
  on public.land_agreements (listing_id) where status in ('awaiting_buyer', 'signed', 'registered');

-- agreements are written only by the backend (it enforces the checklist); parties and admin can read
drop policy if exists "owner manage agreements" on public.land_agreements;
revoke insert, update, delete on public.land_agreements from authenticated;

-- 2) more kinds of papers for the handover
alter table public.property_documents drop constraint if exists property_documents_doc_type_check;
alter table public.property_documents add constraint property_documents_doc_type_check check (doc_type in (
  'rtc_pahani', 'mutation_record', 'survey_sketch', 'ownership_deed', 'encumbrance_certificate', 'other',
  'conversion_order', 'sale_agreement', 'lease_agreement', 'stamp_duty_receipt', 'registered_deed',
  'mutation_order', 'payment_proof'));

-- 3) the checklist: one row per required/optional paper or check
create table if not exists public.handover_checklist_items (
  id           uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.land_agreements (id) on delete cascade,
  item_code    text not null,
  required     boolean not null default true,
  status       text not null default 'pending'
               check (status in ('pending', 'uploaded', 'verified', 'rejected', 'not_applicable')),
  document_id  uuid references public.property_documents (id) on delete set null,
  note         text not null default '' check (char_length(note) <= 300),
  verified_by  uuid references public.profiles (id) on delete set null,
  verified_at  timestamptz,
  updated_at   timestamptz not null default now(),
  unique (agreement_id, item_code)
);
create index if not exists handover_items_agreement_idx on public.handover_checklist_items (agreement_id);

alter table public.handover_checklist_items enable row level security;
revoke all on public.handover_checklist_items from anon, authenticated;
grant select on public.handover_checklist_items to authenticated;
drop policy if exists "parties read checklist" on public.handover_checklist_items;
create policy "parties read checklist" on public.handover_checklist_items for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.land_agreements a
     where a.id = handover_checklist_items.agreement_id
       and (a.owner_id = (select auth.uid()) or a.party_id = (select auth.uid()))));
