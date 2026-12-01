-- Sample ("[DEMO]") listings for the judges' demo: clearly separate from real trading.
-- A listing is a demo when its description starts with "[DEMO]". Only scripts/demo_data.py creates them.
--   * app users cannot add or remove the label
--   * nobody using the app can place, change or accept a bid on a demo listing
--   * demo listings earn no reward points and do not count in the admin totals
-- No existing rows are changed.

create or replace function private.is_demo(p_description text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_description, '') like '[DEMO]%';
$$;

-- auth.uid() is set for every request from the app, and empty for the backend's own scripts
create or replace function private.tg_listing_demo_label() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_before boolean := false;
begin
  if tg_op = 'UPDATE' then v_before := private.is_demo(old.description); end if;
  if auth.uid() is not null and private.is_demo(new.description) <> v_before then
    raise exception 'The [DEMO] label is only for sample data';
  end if;
  return new;
end $$;
drop trigger if exists listings_demo_label on public.listings;
create trigger listings_demo_label before insert or update of description on public.listings
  for each row execute function private.tg_listing_demo_label();

create or replace function private.tg_bid_demo_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.listings l where l.id = new.listing_id and private.is_demo(l.description)) then
    raise exception 'This is a sample (demo) listing, so bidding is turned off';
  end if;
  return new;
end $$;
drop trigger if exists bids_demo_guard on public.bids;
create trigger bids_demo_guard before insert or update on public.bids
  for each row execute function private.tg_bid_demo_guard();

-- same as before, except that demo listings earn no points
create or replace function private.tg_listing_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_demo(new.description) then
    perform private.award_points(new.farmer_id, 'listing_created', new.id, 'Listed produce for sale');
  end if;
  return new;
end $$;

-- same as before, except that demo listings and their bids are left out
create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'farmers',            (select count(*) from public.profiles where role = 'farmer'),
    'buyers',             (select count(*) from public.profiles where role = 'buyer'),
    'pending_verifications', (select count(*) from public.buyer_profiles where verification = 'pending'),
    'active_listings',    (select count(*) from public.listings where status = 'active' and not private.is_demo(description)),
    'sold_listings',      (select count(*) from public.listings where status = 'sold' and not private.is_demo(description)),
    'bids_total',         (select count(*) from public.bids b join public.listings l on l.id = b.listing_id
                            where not private.is_demo(l.description)),
    'transactions',       (select count(*) from public.transactions where status <> 'cancelled'),
    'trade_value',        (select coalesce(sum(total_amount), 0) from public.transactions where status in ('paid', 'completed')),
    'escrow_held',        (select coalesce(sum(held), 0) from public.wallets),
    'wallet_balances',    (select coalesce(sum(balance), 0) from public.wallets),
    'points_issued',      (select coalesce(sum(points), 0) from public.reward_ledger where points > 0),
    'orders',             (select count(*) from public.orders where status <> 'cancelled')
  );
end $$;

-- The Market page's trade statistics read bid_events only. The demo script writes none, so they are unaffected.
