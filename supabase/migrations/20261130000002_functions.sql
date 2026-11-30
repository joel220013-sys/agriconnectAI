-- =====================================================================
-- AgriConnect AI — business logic (triggers + RPC functions)
-- All money/points changes happen here, atomically, never from the client.
-- =====================================================================

-- ---------- generic helpers ----------
create or replace function private.tg_set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger profiles_updated_at        before update on public.profiles        for each row execute function private.tg_set_updated_at();
create trigger farmer_profiles_updated_at before update on public.farmer_profiles for each row execute function private.tg_set_updated_at();
create trigger buyer_profiles_updated_at  before update on public.buyer_profiles  for each row execute function private.tg_set_updated_at();
create trigger listings_updated_at        before update on public.listings        for each row execute function private.tg_set_updated_at();
create trigger bids_updated_at            before update on public.bids            for each row execute function private.tg_set_updated_at();
create trigger wallets_updated_at         before update on public.wallets         for each row execute function private.tg_set_updated_at();
create trigger orders_updated_at          before update on public.orders          for each row execute function private.tg_set_updated_at();
create trigger conversations_updated_at   before update on public.conversations   for each row execute function private.tg_set_updated_at();

-- used inside RLS policies, so it lives in public (read-only, harmless)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;

create or replace function private.notify(p_user uuid, p_type text, p_title text, p_body text, p_data jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, data)
  values (p_user, p_type, p_title, p_body, coalesce(p_data, '{}'::jsonb));
$$;

create or replace function private.require_user(p_role public.user_role default null) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_role public.user_role; v_susp boolean;
begin
  if v_uid is null then raise exception 'Please log in first' using errcode = '28000'; end if;
  select role, is_suspended into v_role, v_susp from public.profiles where id = v_uid;
  if not found then raise exception 'Profile not found'; end if;
  if v_susp then raise exception 'Your account is suspended. Contact support.'; end if;
  if p_role is not null and v_role <> p_role and v_role <> 'admin' then
    raise exception 'This action is only for % accounts', p_role;
  end if;
  return v_uid;
end $$;

-- ---------- Module 6: reward points ----------
create or replace function private.award_points(p_farmer uuid, p_rule text, p_ref uuid default null, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare r public.reward_rules; v_count int; v_id bigint;
begin
  select * into r from public.reward_rules where code = p_rule and active;
  if not found or not exists (select 1 from public.farmer_profiles where id = p_farmer) then return 0; end if;
  if r.lifetime_cap is not null then
    select count(*) into v_count from public.reward_ledger where farmer_id = p_farmer and rule_code = p_rule and points > 0;
    if v_count >= r.lifetime_cap then return 0; end if;
  end if;
  if r.daily_cap is not null then
    select count(*) into v_count from public.reward_ledger
     where farmer_id = p_farmer and rule_code = p_rule and points > 0
       and created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
    if v_count >= r.daily_cap then return 0; end if;
  end if;
  insert into public.reward_ledger (farmer_id, points, rule_code, reason, reference_id)
  values (p_farmer, r.points, p_rule, coalesce(p_reason, r.description), p_ref)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then return 0; end if;
  perform private.notify(p_farmer, 'reward', '+' || r.points || ' reward points', coalesce(p_reason, r.description),
                         jsonb_build_object('rule', p_rule, 'points', r.points));
  return r.points;
end $$;

-- deduct (or reverse) points; never lets the balance go negative
create or replace function private.deduct_points(p_farmer uuid, p_points int, p_reason text, p_ref uuid default null, p_strict boolean default true)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_bal int; v_take int;
begin
  select reward_points into v_bal from public.farmer_profiles where id = p_farmer for update;
  if p_strict and v_bal < p_points then
    raise exception 'Not enough reward points (you have %, need %)', v_bal, p_points;
  end if;
  v_take := least(p_points, v_bal);
  if v_take > 0 then
    insert into public.reward_ledger (farmer_id, points, rule_code, reason, reference_id)
    values (p_farmer, -v_take, null, p_reason, p_ref);
  end if;
  return v_take;
end $$;

create or replace function private.tg_reward_ledger_apply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.farmer_profiles
     set reward_points   = reward_points + new.points,
         lifetime_points = lifetime_points + greatest(new.points, 0)
   where id = new.farmer_id;
  return new;
end $$;
create trigger reward_ledger_apply after insert on public.reward_ledger
  for each row execute function private.tg_reward_ledger_apply();

create or replace function public.claim_daily_checkin() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('farmer');
begin
  return private.award_points(v_uid, 'daily_checkin', null, 'Daily check-in');
end $$;

-- ---------- Module 1: signup & profile completion ----------
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role public.user_role := case when v_meta ->> 'role' = 'buyer' then 'buyer' else 'farmer' end;  -- never admin
  v_lang text := coalesce(nullif(v_meta ->> 'preferred_language', ''), 'en');
  v_btype text := v_meta ->> 'buyer_type';
begin
  if not exists (select 1 from public.languages where code = v_lang) then v_lang := 'en'; end if;
  if v_btype not in ('retailer', 'wholesaler', 'company', 'consumer', 'exporter', 'processor') then v_btype := null; end if;

  insert into public.profiles (id, role, full_name, preferred_language, state, district, village)
  values (new.id, v_role, coalesce(v_meta ->> 'full_name', ''), v_lang,
          nullif(v_meta ->> 'state', ''), nullif(v_meta ->> 'district', ''), nullif(v_meta ->> 'village', ''));

  if v_role = 'farmer' then
    insert into public.farmer_profiles (id) values (new.id);
    perform private.award_points(new.id, 'register', new.id, 'Welcome bonus for free registration');
  else
    insert into public.buyer_profiles (id, business_name, buyer_type)
    values (new.id, nullif(v_meta ->> 'business_name', ''), v_btype);
    insert into public.wallets (buyer_id) values (new.id);
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

create or replace function private.check_profile_completion(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; f public.farmer_profiles; b public.buyer_profiles; v_ok boolean := false;
begin
  select * into p from public.profiles where id = p_uid;
  if not found or p.profile_completed then return; end if;
  if p.role = 'farmer' then
    select * into f from public.farmer_profiles where id = p_uid;
    v_ok := char_length(trim(p.full_name)) > 1 and p.state is not null and p.district is not null and p.village is not null
            and f.land_acres is not null and coalesce(array_length(f.crops, 1), 0) > 0 and f.farming_type is not null;
  elsif p.role = 'buyer' then
    select * into b from public.buyer_profiles where id = p_uid;
    v_ok := char_length(trim(p.full_name)) > 1 and p.state is not null and p.district is not null
            and b.business_name is not null and b.buyer_type is not null;
  end if;
  if v_ok then
    update public.profiles set profile_completed = true where id = p_uid;
    if p.role = 'farmer' then
      perform private.award_points(p_uid, 'profile_complete', p_uid, 'Profile completed');
    end if;
  end if;
end $$;

create or replace function private.tg_check_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform private.check_profile_completion(new.id); return new; end $$;

create trigger profiles_check_complete after update on public.profiles
  for each row when (not new.profile_completed) execute function private.tg_check_profile();
create trigger farmer_profiles_check_complete after update on public.farmer_profiles
  for each row execute function private.tg_check_profile();
create trigger buyer_profiles_check_complete after update on public.buyer_profiles
  for each row execute function private.tg_check_profile();

create or replace function public.request_buyer_verification(p_gstin text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('buyer');
begin
  update public.buyer_profiles
     set verification = 'pending', gstin = coalesce(nullif(trim(p_gstin), ''), gstin)
   where id = v_uid and verification in ('unverified', 'rejected');
end $$;

-- phone number of the other party, only once a deal exists between them
create or replace function public.get_counterparty_contact(p_transaction_id uuid)
returns table (full_name text, phone text) language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); t public.transactions; v_other uuid;
begin
  select * into t from public.transactions where id = p_transaction_id and status <> 'cancelled';
  if not found or v_uid not in (t.farmer_id, t.buyer_id) then raise exception 'Not allowed'; end if;
  v_other := case when v_uid = t.farmer_id then t.buyer_id else t.farmer_id end;
  return query select p.full_name, u.phone::text from public.profiles p join auth.users u on u.id = p.id where p.id = v_other;
end $$;

-- ---------- Module 2: listings ----------
create or replace function private.tg_listing_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; f public.farmer_profiles;
begin
  select * into p from public.profiles where id = new.farmer_id;
  select * into f from public.farmer_profiles where id = new.farmer_id;
  new.state    := coalesce(new.state, p.state);
  new.district := coalesce(new.district, p.district);
  new.village  := coalesce(new.village, p.village);
  new.lat      := coalesce(new.lat, f.lat);
  new.lng      := coalesce(new.lng, f.lng);
  new.status := 'active'; new.highest_bid := null; new.bid_count := 0; new.accepted_bid_id := null; new.closed_at := null;
  return new;
end $$;
create trigger listings_before_insert before insert on public.listings
  for each row execute function private.tg_listing_before_insert();

create or replace function private.tg_listing_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.award_points(new.farmer_id, 'listing_created', new.id, 'Listed produce for sale');
  return new;
end $$;
create trigger listings_after_insert after insert on public.listings
  for each row execute function private.tg_listing_after_insert();

create or replace function private.refresh_listing_stats(p_listing uuid) returns void
language sql security definer set search_path = '' as $$
  update public.listings l set
    highest_bid = (select max(price_per_unit) from public.bids where listing_id = l.id and status in ('active', 'accepted')),
    bid_count   = (select count(*) from public.bids where listing_id = l.id and status in ('active', 'accepted', 'rejected'))
  where l.id = p_listing;
$$;

create or replace function public.cancel_listing(p_listing_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user(); l public.listings; r record;
begin
  select * into l from public.listings where id = p_listing_id for update;
  if not found then raise exception 'Listing not found'; end if;
  if l.farmer_id <> v_uid and not public.is_admin() then raise exception 'Not your listing'; end if;
  if l.status <> 'active' then raise exception 'Only active listings can be cancelled'; end if;
  update public.listings set status = 'cancelled', closed_at = now() where id = l.id;
  for r in update public.bids set status = 'cancelled' where listing_id = l.id and status = 'active' returning id, buyer_id loop
    insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event) values (l.id, r.id, r.buyer_id, l.crop_id, 'cancelled');
    perform private.notify(r.buyer_id, 'listing_closed', 'Listing withdrawn', 'The farmer withdrew a listing you bid on.', jsonb_build_object('listing_id', l.id));
  end loop;
end $$;

-- ---------- Module 3: live bidding ----------
create or replace function public.place_bid(
  p_listing_id uuid, p_price numeric, p_quantity numeric default null,
  p_delivery_mode text default 'farm_pickup', p_delivery_by date default null, p_note text default null)
returns public.bids language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user('buyer');
  l public.listings; b public.bids; v_qty numeric; v_event text;
  v_top_buyer uuid; v_top_price numeric; v_crop text;
begin
  select * into l from public.listings where id = p_listing_id for update;
  if not found then raise exception 'Listing not found'; end if;
  if l.farmer_id = v_uid then raise exception 'You cannot bid on your own listing'; end if;
  if l.status <> 'active' then raise exception 'This listing is closed for bidding'; end if;
  if l.bid_end_at is not null and l.bid_end_at < now() then raise exception 'Bidding time for this listing has ended'; end if;
  if p_price is null or p_price < l.min_price then
    raise exception 'Bid must be at least the minimum price: Rs % per %', l.min_price, l.unit;
  end if;
  v_qty := coalesce(p_quantity, l.quantity);
  if v_qty <= 0 or v_qty > l.quantity then raise exception 'Quantity must be between 1 and % %', l.quantity, l.unit; end if;
  if p_delivery_mode not in ('farm_pickup', 'deliver_to_buyer', 'mandi_handover') then raise exception 'Invalid delivery mode'; end if;

  select buyer_id, price_per_unit into v_top_buyer, v_top_price
    from public.bids where listing_id = l.id and status = 'active'
   order by price_per_unit desc, created_at asc limit 1;

  select * into b from public.bids where listing_id = l.id and buyer_id = v_uid and status = 'active' for update;
  if found then
    if p_price < b.price_per_unit then raise exception 'You can only increase your bid (current Rs %)', b.price_per_unit; end if;
    update public.bids set price_per_unit = p_price, quantity = v_qty, delivery_mode = p_delivery_mode,
                           delivery_by = p_delivery_by, note = p_note
     where id = b.id returning * into b;
    v_event := 'raised';
  else
    insert into public.bids (listing_id, buyer_id, price_per_unit, quantity, delivery_mode, delivery_by, note)
    values (l.id, v_uid, p_price, v_qty, p_delivery_mode, p_delivery_by, p_note)
    returning * into b;
    v_event := 'placed';
  end if;

  insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event, price_per_unit, quantity)
  values (l.id, b.id, v_uid, l.crop_id, v_event, b.price_per_unit, b.quantity);
  perform private.refresh_listing_stats(l.id);

  select name_en into v_crop from public.crops where id = l.crop_id;
  perform private.notify(l.farmer_id, 'bid', 'New bid: Rs ' || b.price_per_unit || '/' || l.unit,
    v_crop || ' — ' || b.quantity || ' ' || l.unit || ' (' || v_event || ')',
    jsonb_build_object('listing_id', l.id, 'bid_id', b.id, 'price', b.price_per_unit));
  if v_top_buyer is not null and v_top_buyer <> v_uid and b.price_per_unit > v_top_price then
    perform private.notify(v_top_buyer, 'outbid', 'You have been outbid',
      'New top bid on ' || v_crop || ': Rs ' || b.price_per_unit || '/' || l.unit,
      jsonb_build_object('listing_id', l.id, 'price', b.price_per_unit));
  end if;
  return b;
end $$;

create or replace function public.withdraw_bid(p_bid_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('buyer'); b public.bids; v_crop text;
begin
  select * into b from public.bids where id = p_bid_id and buyer_id = v_uid for update;
  if not found or b.status <> 'active' then raise exception 'No active bid to withdraw'; end if;
  update public.bids set status = 'withdrawn' where id = b.id;
  select crop_id into v_crop from public.listings where id = b.listing_id;
  insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event, price_per_unit, quantity)
  values (b.listing_id, b.id, v_uid, v_crop, 'withdrawn', b.price_per_unit, b.quantity);
  perform private.refresh_listing_stats(b.listing_id);
end $$;

create or replace function public.reject_bid(p_bid_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('farmer'); b public.bids; l public.listings;
begin
  select * into b from public.bids where id = p_bid_id for update;
  if not found then raise exception 'Bid not found'; end if;
  select * into l from public.listings where id = b.listing_id;
  if l.farmer_id <> v_uid then raise exception 'Not your listing'; end if;
  if b.status <> 'active' then raise exception 'Bid is not active'; end if;
  update public.bids set status = 'rejected' where id = b.id;
  insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event, price_per_unit, quantity)
  values (l.id, b.id, b.buyer_id, l.crop_id, 'rejected', b.price_per_unit, b.quantity);
  perform private.refresh_listing_stats(l.id);
  perform private.notify(b.buyer_id, 'bid_rejected', 'Bid rejected', 'The farmer declined your bid. You can bid again.',
    jsonb_build_object('listing_id', l.id));
end $$;

-- move money from spendable balance into escrow for a transaction
create or replace function private.hold_funds(t public.transactions) returns boolean
language plpgsql security definer set search_path = '' as $$
declare w public.wallets;
begin
  select * into w from public.wallets where buyer_id = t.buyer_id for update;
  if not found or w.balance < t.total_amount then return false; end if;
  update public.wallets set balance = balance - t.total_amount, held = held + t.total_amount
   where buyer_id = t.buyer_id returning * into w;
  insert into public.wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, transaction_id, description)
  values (t.buyer_id, 'hold', t.total_amount, w.balance, w.held, t.id, 'Payment held in escrow for ' || t.receipt_no);
  update public.transactions set status = 'paid', paid_at = now(), payout_status = 'held' where id = t.id;
  perform private.notify(t.buyer_id, 'payment', 'Payment successful',
    'Rs ' || t.total_amount || ' paid from wallet and held safely until delivery (' || t.receipt_no || ')',
    jsonb_build_object('transaction_id', t.id));
  perform private.notify(t.farmer_id, 'payment', 'Buyer has paid',
    'Rs ' || t.total_amount || ' is secured in escrow. It is released to you after delivery.',
    jsonb_build_object('transaction_id', t.id));
  return true;
end $$;

create or replace function public.accept_bid(p_bid_id uuid) returns public.transactions
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user('farmer');
  b public.bids; l public.listings; t public.transactions; r record; v_crop text;
begin
  select listing_id into l.id from public.bids where id = p_bid_id;
  if l.id is null then raise exception 'Bid not found'; end if;
  select * into l from public.listings where id = l.id for update;
  if l.farmer_id <> v_uid then raise exception 'Only the farmer who listed this can accept bids'; end if;
  if l.status <> 'active' then raise exception 'This listing is already closed'; end if;
  select * into b from public.bids where id = p_bid_id for update;
  if b.status <> 'active' then raise exception 'This bid is no longer active'; end if;
  select name_en into v_crop from public.crops where id = l.crop_id;

  update public.bids set status = 'accepted' where id = b.id;
  insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event, price_per_unit, quantity)
  values (l.id, b.id, b.buyer_id, l.crop_id, 'accepted', b.price_per_unit, b.quantity);

  for r in update public.bids set status = 'rejected'
            where listing_id = l.id and status = 'active' and id <> b.id
        returning id, buyer_id, price_per_unit, quantity loop
    insert into public.bid_events (listing_id, bid_id, buyer_id, crop_id, event, price_per_unit, quantity)
    values (l.id, r.id, r.buyer_id, l.crop_id, 'closed', r.price_per_unit, r.quantity);
    perform private.notify(r.buyer_id, 'listing_closed', 'Listing sold to another buyer',
      v_crop || ' was sold at Rs ' || b.price_per_unit || '/' || l.unit, jsonb_build_object('listing_id', l.id));
  end loop;

  update public.listings set status = 'sold', accepted_bid_id = b.id, closed_at = now() where id = l.id;
  perform private.refresh_listing_stats(l.id);

  insert into public.transactions (listing_id, bid_id, farmer_id, buyer_id, crop_id, quantity, unit,
                                   price_per_unit, total_amount, delivery_mode)
  values (l.id, b.id, l.farmer_id, b.buyer_id, l.crop_id, b.quantity, l.unit,
          b.price_per_unit, b.total_amount, b.delivery_mode)
  returning * into t;

  perform private.notify(b.buyer_id, 'accepted', 'Your bid was accepted!',
    v_crop || ': ' || b.quantity || ' ' || l.unit || ' at Rs ' || b.price_per_unit || '/' || l.unit || ' = Rs ' || t.total_amount,
    jsonb_build_object('transaction_id', t.id, 'listing_id', l.id));

  -- try to pay immediately from wallet; otherwise buyer is asked to top up
  if not private.hold_funds(t) then
    perform private.notify(b.buyer_id, 'payment_due', 'Payment needed',
      'Add funds to your wallet and pay Rs ' || t.total_amount || ' to confirm this purchase.',
      jsonb_build_object('transaction_id', t.id));
  end if;

  perform private.award_points(l.farmer_id, 'sale_confirmed', t.id, 'Sale confirmed: ' || v_crop);
  select * into t from public.transactions where id = t.id;
  return t;
end $$;

create or replace function public.pay_transaction(p_transaction_id uuid) returns public.transactions
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('buyer'); t public.transactions; v_bal numeric;
begin
  select * into t from public.transactions where id = p_transaction_id for update;
  if not found or t.buyer_id <> v_uid then raise exception 'Transaction not found'; end if;
  if t.status <> 'pending_payment' then raise exception 'This transaction is already %', t.status; end if;
  if not private.hold_funds(t) then
    select balance into v_bal from public.wallets where buyer_id = v_uid;
    raise exception 'Insufficient wallet balance: need Rs %, available Rs %', t.total_amount, coalesce(v_bal, 0);
  end if;
  select * into t from public.transactions where id = t.id;
  return t;
end $$;

create or replace function public.confirm_delivery(p_transaction_id uuid, p_quality_ok boolean default true, p_rating int default null)
returns public.transactions language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('buyer'); t public.transactions; w public.wallets;
begin
  select * into t from public.transactions where id = p_transaction_id for update;
  if not found or t.buyer_id <> v_uid then raise exception 'Transaction not found'; end if;
  if t.status <> 'paid' then raise exception 'Only paid transactions can be confirmed (status: %)', t.status; end if;

  update public.wallets set held = held - t.total_amount where buyer_id = t.buyer_id returning * into w;
  insert into public.wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, transaction_id, description)
  values (t.buyer_id, 'release_to_farmer', t.total_amount, w.balance, w.held, t.id, 'Released to farmer for ' || t.receipt_no);

  update public.transactions
     set status = 'completed', completed_at = now(), payout_status = 'released',
         quality_confirmed = p_quality_ok, buyer_rating = p_rating
   where id = t.id returning * into t;

  perform private.award_points(t.farmer_id, 'delivery_completed', t.id, 'Delivery completed');
  if p_quality_ok then
    perform private.award_points(t.farmer_id, 'accurate_info', t.id, 'Buyer confirmed quality matched the listing');
  end if;
  perform private.notify(t.farmer_id, 'payout', 'Payment released',
    'Rs ' || t.total_amount || ' released for ' || t.receipt_no, jsonb_build_object('transaction_id', t.id));
  return t;
end $$;

create or replace function public.cancel_transaction(p_transaction_id uuid, p_reason text default null)
returns public.transactions language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user(); t public.transactions; w public.wallets; v_other uuid;
begin
  select * into t from public.transactions where id = p_transaction_id for update;
  if not found then raise exception 'Transaction not found'; end if;
  if v_uid not in (t.farmer_id, t.buyer_id) and not public.is_admin() then raise exception 'Not allowed'; end if;
  if t.status not in ('pending_payment', 'paid') then raise exception 'Cannot cancel a % transaction', t.status; end if;

  if t.status = 'paid' then   -- refund escrow to buyer
    update public.wallets set held = held - t.total_amount, balance = balance + t.total_amount
     where buyer_id = t.buyer_id returning * into w;
    insert into public.wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, transaction_id, description)
    values (t.buyer_id, 'refund', t.total_amount, w.balance, w.held, t.id, 'Refund for cancelled ' || t.receipt_no);
  end if;

  update public.transactions
     set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason,
         payout_status = case when t.status = 'paid' then 'refunded' else payout_status end
   where id = t.id returning * into t;
  update public.bids set status = 'cancelled' where id = t.bid_id;
  update public.listings set status = 'active', accepted_bid_id = null, closed_at = null where id = t.listing_id;  -- relist
  perform private.refresh_listing_stats(t.listing_id);
  perform private.deduct_points(t.farmer_id, (select points from public.reward_rules where code = 'sale_confirmed'),
                                'Sale cancelled — points reversed', t.id, false);

  v_other := case when v_uid = t.farmer_id then t.buyer_id else t.farmer_id end;
  perform private.notify(v_other, 'cancelled', 'Deal cancelled', coalesce(p_reason, 'The deal ' || t.receipt_no || ' was cancelled'),
                         jsonb_build_object('transaction_id', t.id));
  if v_uid not in (t.farmer_id, t.buyer_id) then
    perform private.notify(v_uid, 'cancelled', 'Deal cancelled', t.receipt_no, jsonb_build_object('transaction_id', t.id));
  end if;
  return t;
end $$;

-- ---------- Module 9: wallet top-up (called ONLY by the backend after verifying the payment) ----------
create or replace function public.credit_wallet_topup(p_payment_order_id uuid, p_provider_payment_id text)
returns public.wallet_entries language plpgsql security definer set search_path = '' as $$
declare o public.payment_orders; w public.wallets; e public.wallet_entries;
begin
  select * into o from public.payment_orders where id = p_payment_order_id for update;
  if not found then raise exception 'Payment order not found'; end if;
  if o.status = 'paid' then   -- idempotent: return the existing entry
    select * into e from public.wallet_entries where payment_order_id = o.id and entry_type = 'topup';
    return e;
  end if;
  if o.status <> 'created' then raise exception 'Payment order is %', o.status; end if;

  update public.payment_orders set status = 'paid', paid_at = now(), provider_payment_id = p_provider_payment_id where id = o.id;
  update public.wallets set balance = balance + o.amount where buyer_id = o.buyer_id returning * into w;
  insert into public.wallet_entries (buyer_id, entry_type, amount, balance_after, held_after, payment_order_id, description)
  values (o.buyer_id, 'topup', o.amount, w.balance, w.held, o.id, 'Wallet top-up via ' || o.provider)
  returning * into e;
  perform private.notify(o.buyer_id, 'payment', 'Money added to wallet',
    'Rs ' || o.amount || ' added. New balance Rs ' || w.balance || ' (receipt ' || e.receipt_no || ')',
    jsonb_build_object('wallet_entry_id', e.id));
  return e;
end $$;

create or replace function private.tg_wallet_low_balance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.balance < new.low_balance_threshold and old.balance >= old.low_balance_threshold then
    perform private.notify(new.buyer_id, 'low_balance', 'Low wallet balance',
      'Your wallet balance is Rs ' || new.balance || '. Add funds to keep bidding smoothly.', '{}');
  end if;
  return new;
end $$;
create trigger wallets_low_balance after update of balance on public.wallets
  for each row execute function private.tg_wallet_low_balance();

-- ---------- Module 6/7: offers, redemption & equipment orders ----------
create or replace function public.redeem_offer(p_offer_id uuid) returns public.redemptions
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user('farmer'); o public.offers; r public.redemptions;
begin
  select * into o from public.offers where id = p_offer_id for update;
  if not found or not o.active then raise exception 'Offer not available'; end if;
  if current_date < o.valid_from or (o.valid_to is not null and current_date > o.valid_to) then raise exception 'Offer has expired'; end if;
  if o.max_redemptions is not null and o.redeemed_count >= o.max_redemptions then raise exception 'Offer fully redeemed'; end if;
  if exists (select 1 from public.redemptions where farmer_id = v_uid and offer_id = o.id and status = 'issued') then
    raise exception 'You already have an unused coupon for this offer';
  end if;

  insert into public.redemptions (farmer_id, offer_id, points_spent, code)
  values (v_uid, o.id, o.points_cost, 'AGRI-' || upper(substr(md5(gen_random_uuid()::text), 1, 8)))
  returning * into r;
  if o.points_cost > 0 then
    perform private.deduct_points(v_uid, o.points_cost, 'Redeemed: ' || o.title, r.id, true);
  end if;
  update public.offers set redeemed_count = redeemed_count + 1 where id = o.id;
  perform private.notify(v_uid, 'reward', 'Coupon unlocked', o.title || ' — code ' || r.code, jsonb_build_object('redemption_id', r.id));
  return r;
end $$;

-- p_items: [{"product_id": "...", "quantity": 2}, ...]; prices are always taken from the DB
create or replace function public.place_order(p_items jsonb, p_redemption_id uuid default null, p_points int default 0,
                                              p_payment_method text default 'cod', p_address text default null)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user('farmer');
  it jsonb; p public.products; v_qty int;
  v_subtotal numeric := 0; v_eligible numeric := 0; v_offer_disc numeric := 0; v_points_disc numeric := 0;
  v_points int := greatest(coalesce(p_points, 0), 0); v_balance int;
  rd public.redemptions; o public.offers; ord public.orders;
  v_lines jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Cart is empty'; end if;
  if p_payment_method not in ('cod', 'sandbox') then raise exception 'Invalid payment method'; end if;

  if p_redemption_id is not null then
    select * into rd from public.redemptions where id = p_redemption_id and farmer_id = v_uid and status = 'issued' for update;
    if not found then raise exception 'Coupon not valid'; end if;
    select * into o from public.offers where id = rd.offer_id;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    v_qty := (it ->> 'quantity')::int;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;
    select * into p from public.products where id = (it ->> 'product_id')::uuid and active for update;
    if not found then raise exception 'Product not available'; end if;
    if p.stock < v_qty then raise exception '% — only % left in stock', p.name, p.stock; end if;
    v_subtotal := v_subtotal + p.farmer_price * v_qty;
    if o.id is not null and (o.product_id = p.id or o.category = p.category or (o.product_id is null and o.category is null)) then
      v_eligible := v_eligible + p.farmer_price * v_qty;
    end if;
    v_lines := v_lines || jsonb_build_object('product_id', p.id, 'quantity', v_qty, 'unit_price', p.farmer_price);
  end loop;

  if o.id is not null then
    if v_eligible = 0 then raise exception 'Coupon does not apply to items in your cart'; end if;
    v_offer_disc := round(v_eligible * o.discount_percent / 100, 2);
    if o.max_discount is not null then v_offer_disc := least(v_offer_disc, o.max_discount); end if;
  end if;

  if v_points > 0 then   -- 1 point = Rs 1, max 20% of the bill after coupon
    select reward_points into v_balance from public.farmer_profiles where id = v_uid;
    v_points := least(v_points, v_balance, floor((v_subtotal - v_offer_disc) * 0.20)::int);
    v_points_disc := v_points;
  end if;

  insert into public.orders (farmer_id, subtotal, offer_discount, points_used, points_discount, total, payment_method, shipping_address, redemption_id)
  values (v_uid, v_subtotal, v_offer_disc, v_points, v_points_disc, v_subtotal - v_offer_disc - v_points_disc,
          p_payment_method, p_address, rd.id)
  returning * into ord;

  for it in select * from jsonb_array_elements(v_lines) loop
    insert into public.order_items (order_id, product_id, quantity, unit_price, line_total)
    values (ord.id, (it ->> 'product_id')::uuid, (it ->> 'quantity')::int, (it ->> 'unit_price')::numeric,
            (it ->> 'unit_price')::numeric * (it ->> 'quantity')::int);
    update public.products set stock = stock - (it ->> 'quantity')::int where id = (it ->> 'product_id')::uuid;
  end loop;

  if v_points > 0 then perform private.deduct_points(v_uid, v_points, 'Used at checkout ' || ord.order_no, ord.id, true); end if;
  if rd.id is not null then update public.redemptions set status = 'used', used_at = now(), order_id = ord.id where id = rd.id; end if;
  insert into public.order_events (order_id, status, note) values (ord.id, 'placed', 'Order placed');
  perform private.notify(v_uid, 'order', 'Order placed', ord.order_no || ' — total Rs ' || ord.total, jsonb_build_object('order_id', ord.id));
  return ord;
end $$;

create or replace function public.cancel_order(p_order_id uuid) returns public.orders
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_user(); ord public.orders; it record;
begin
  select * into ord from public.orders where id = p_order_id for update;
  if not found or (ord.farmer_id <> v_uid and not public.is_admin()) then raise exception 'Order not found'; end if;
  if ord.status not in ('placed', 'confirmed') then raise exception 'Order already %', ord.status; end if;
  for it in select product_id, quantity from public.order_items where order_id = ord.id loop
    update public.products set stock = stock + it.quantity where id = it.product_id;
  end loop;
  if ord.points_used > 0 then
    insert into public.reward_ledger (farmer_id, points, rule_code, reason, reference_id)
    values (ord.farmer_id, ord.points_used, null, 'Points refunded for cancelled ' || ord.order_no, null);
  end if;
  if ord.redemption_id is not null then
    update public.redemptions set status = 'issued', used_at = null, order_id = null where id = ord.redemption_id;
  end if;
  update public.orders set status = 'cancelled' where id = ord.id returning * into ord;
  insert into public.order_events (order_id, status, note) values (ord.id, 'cancelled', 'Order cancelled');
  return ord;
end $$;

-- ---------- Module 13: admin ----------
create or replace function private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  return auth.uid();
end $$;

create or replace function public.admin_set_buyer_verification(p_buyer_id uuid, p_status public.verification_status) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.buyer_profiles set verification = p_status,
         verified_at = case when p_status = 'approved' then now() else null end
   where id = p_buyer_id;
  perform private.notify(p_buyer_id, 'system', 'Verification ' || p_status::text,
    case when p_status = 'approved' then 'You are now a verified buyer.' else 'Your verification status changed.' end, '{}');
end $$;

create or replace function public.admin_set_suspended(p_user_id uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_user_id = auth.uid() then raise exception 'You cannot suspend yourself'; end if;
  update public.profiles set is_suspended = p_suspended where id = p_user_id;
end $$;

create or replace function public.admin_update_order_status(p_order_id uuid, p_status public.order_status, p_note text default null)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare ord public.orders;
begin
  perform private.require_admin();
  if p_status = 'cancelled' then return public.cancel_order(p_order_id); end if;
  update public.orders set status = p_status where id = p_order_id returning * into ord;
  if not found then raise exception 'Order not found'; end if;
  insert into public.order_events (order_id, status, note) values (ord.id, p_status, p_note);
  perform private.notify(ord.farmer_id, 'order', 'Order ' || p_status::text, ord.order_no || coalesce(' — ' || p_note, ''),
                         jsonb_build_object('order_id', ord.id));
  return ord;
end $$;

create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'farmers',            (select count(*) from public.profiles where role = 'farmer'),
    'buyers',             (select count(*) from public.profiles where role = 'buyer'),
    'pending_verifications', (select count(*) from public.buyer_profiles where verification = 'pending'),
    'active_listings',    (select count(*) from public.listings where status = 'active'),
    'sold_listings',      (select count(*) from public.listings where status = 'sold'),
    'bids_total',         (select count(*) from public.bids),
    'transactions',       (select count(*) from public.transactions where status <> 'cancelled'),
    'trade_value',        (select coalesce(sum(total_amount), 0) from public.transactions where status in ('paid', 'completed')),
    'escrow_held',        (select coalesce(sum(held), 0) from public.wallets),
    'wallet_balances',    (select coalesce(sum(balance), 0) from public.wallets),
    'points_issued',      (select coalesce(sum(points), 0) from public.reward_ledger where points > 0),
    'orders',             (select count(*) from public.orders where status <> 'cancelled')
  );
end $$;

-- ---------- Module 8: market analytics (public read) ----------
create or replace function public.platform_trade_stats(p_crop_id text, p_days int default 90)
returns table (day date, avg_bid numeric, max_bid numeric, bids bigint, accepted_avg numeric)
language sql stable security definer set search_path = '' as $$
  select (e.created_at at time zone 'Asia/Kolkata')::date as day,
         round(avg(e.price_per_unit) filter (where e.event in ('placed', 'raised')), 2),
         max(e.price_per_unit) filter (where e.event in ('placed', 'raised')),
         count(*) filter (where e.event in ('placed', 'raised')),
         round(avg(e.price_per_unit) filter (where e.event = 'accepted'), 2)
    from public.bid_events e
   where e.crop_id = p_crop_id and e.created_at > now() - make_interval(days => p_days)
   group by 1 order by 1;
$$;

create or replace view public.market_prices_latest with (security_invoker = true) as
select distinct on (mp.market_id, mp.crop_id)
       mp.market_id, m.name as market_name, m.state, m.district, m.lat, m.lng,
       mp.crop_id, mp.price_date, mp.min_price, mp.max_price, mp.modal_price, mp.arrivals_tonnes, mp.source
  from public.market_prices mp join public.markets m on m.id = mp.market_id
 order by mp.market_id, mp.crop_id, mp.price_date desc;
