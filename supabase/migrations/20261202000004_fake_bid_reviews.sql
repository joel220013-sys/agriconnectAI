-- =====================================================================
-- AgriConnect AI — Isolated Fake-Bid Detection Review Log
-- Additive-only table to track Admin reviews (Normal / Suspicious /
-- Under Review / Verified) without modifying existing bidding tables.
-- =====================================================================

create table if not exists public.bid_anomaly_reviews (
  id             uuid primary key default gen_random_uuid(),
  listing_id     uuid not null references public.listings (id) on delete cascade,
  buyer_id       uuid not null references public.profiles (id) on delete cascade,
  bid_id         uuid references public.bids (id) on delete set null,
  review_status  text not null default 'Suspicious'
                 check (review_status in ('Normal', 'Suspicious', 'Under Review', 'Verified')),
  reason_summary text,
  signals        jsonb not null default '[]'::jsonb,
  ml_score       double precision,
  risk_score     integer not null default 0 check (risk_score >= 0 and risk_score <= 100),
  admin_note     text check (char_length(admin_note) <= 1000),
  reviewed_by    uuid references public.profiles (id) on delete set null,
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (listing_id, buyer_id)
);

create index if not exists bid_anomaly_reviews_status_idx
  on public.bid_anomaly_reviews (review_status, updated_at desc);

create index if not exists bid_anomaly_reviews_listing_idx
  on public.bid_anomaly_reviews (listing_id);

drop trigger if exists bid_anomaly_reviews_updated_at on public.bid_anomaly_reviews;
create trigger bid_anomaly_reviews_updated_at
  before update on public.bid_anomaly_reviews
  for each row execute function private.tg_set_updated_at();

alter table public.bid_anomaly_reviews enable row level security;

revoke all on public.bid_anomaly_reviews from anon, authenticated;
grant select, insert, update, delete on public.bid_anomaly_reviews to authenticated;

drop policy if exists "admin manages bid reviews" on public.bid_anomaly_reviews;
create policy "admin manages bid reviews" on public.bid_anomaly_reviews
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
