-- =====================================================================
-- AgriConnect AI — Row Level Security, grants, realtime, storage
-- Principle: clients can READ what they are allowed to see; every
-- state change that touches money, bids or points goes through an RPC.
-- =====================================================================

-- ---------- private schema: never callable by clients ----------
revoke all on schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;                       -- signup trigger
grant execute on function private.handle_new_user() to supabase_auth_admin;

-- ---------- public RPCs: logged-in users only ----------
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated, service_role;
-- wallet credit is backend-only (after payment signature verification)
revoke execute on function public.credit_wallet_topup(uuid, text) from authenticated;
-- anonymous visitors may browse market analytics
grant execute on function public.platform_trade_stats(text, int) to anon;
grant execute on function public.is_admin() to anon;   -- used in public read policies

-- ---------- table privileges: start from zero, then grant precisely ----------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- public reference / catalogue data
grant select on public.languages, public.crops, public.markets, public.market_prices, public.price_forecasts,
                public.reward_rules, public.companies, public.products, public.offers,
                public.listings, public.profiles, public.market_prices_latest
  to anon, authenticated;

grant select on public.farmer_profiles, public.buyer_profiles, public.bids, public.bid_events,
                public.transactions, public.wallets, public.wallet_entries, public.payment_orders,
                public.reward_ledger, public.redemptions, public.orders, public.order_items, public.order_events,
                public.conversations, public.chat_messages, public.direct_messages, public.notifications
  to authenticated;

-- column-level write grants (users can never touch role, points, balances, status...)
grant update (full_name, preferred_language, state, district, village, avatar_url) on public.profiles to authenticated;
grant update (land_acres, crops, farming_type, irrigation, lat, lng) on public.farmer_profiles to authenticated;
grant update (business_name, buyer_type, gstin) on public.buyer_profiles to authenticated;
grant insert (farmer_id, crop_id, variety, description, quantity, unit, quality_grade, harvest_date, expected_price,
              min_price, images, state, district, village, lat, lng, delivery_options, bid_end_at) on public.listings to authenticated;
grant update (variety, description, quantity, quality_grade, harvest_date, expected_price, min_price, images,
              delivery_options, bid_end_at) on public.listings to authenticated;
grant insert, update, delete on public.conversations to authenticated;
grant insert (conversation_id, user_id, role, content, language, audio_url, metadata) on public.chat_messages to authenticated;
grant insert (listing_id, sender_id, receiver_id, body) on public.direct_messages to authenticated;
grant update (read_at) on public.direct_messages to authenticated;
grant update (is_read) on public.notifications to authenticated;
grant insert, update, delete on public.companies, public.products, public.offers to authenticated;   -- admin-only via RLS

-- ---------- enable RLS everywhere ----------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- reference data: readable by everyone
create policy "read all" on public.languages      for select to anon, authenticated using (true);
create policy "read all" on public.crops          for select to anon, authenticated using (true);
create policy "read all" on public.markets        for select to anon, authenticated using (true);
create policy "read all" on public.market_prices  for select to anon, authenticated using (true);
create policy "read all" on public.price_forecasts for select to anon, authenticated using (true);
create policy "read all" on public.reward_rules   for select to anon, authenticated using (true);
create policy "read all" on public.companies      for select to anon, authenticated using (true);
create policy "read active" on public.products    for select to anon, authenticated using (active or public.is_admin());
create policy "read active" on public.offers      for select to anon, authenticated using (active or public.is_admin());

create policy "admin write" on public.companies for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.products  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.offers    for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- profiles (no phone numbers stored here; phone lives only in auth.users)
create policy "read all" on public.profiles for select to anon, authenticated using (true);
create policy "update own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "read own" on public.farmer_profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_admin());
create policy "update own" on public.farmer_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "read all" on public.buyer_profiles for select to authenticated using (true);
create policy "update own" on public.buyer_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- listings: public marketplace
create policy "read all" on public.listings for select to anon, authenticated using (true);
create policy "farmer inserts own" on public.listings for insert to authenticated
  with check (farmer_id = (select auth.uid())
              and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'farmer' and not p.is_suspended));
create policy "farmer edits own active" on public.listings for update to authenticated
  using (farmer_id = (select auth.uid()) and status = 'active')
  with check (farmer_id = (select auth.uid()) and status = 'active');

-- bids & bid history: transparent order book for logged-in users
create policy "read all" on public.bids       for select to authenticated using (true);
create policy "read all" on public.bid_events for select to authenticated using (true);

-- deals, money & points: only the parties (and admin)
create policy "parties read" on public.transactions for select to authenticated
  using (farmer_id = (select auth.uid()) or buyer_id = (select auth.uid()) or public.is_admin());
create policy "own wallet" on public.wallets for select to authenticated
  using (buyer_id = (select auth.uid()) or public.is_admin());
create policy "own entries" on public.wallet_entries for select to authenticated
  using (buyer_id = (select auth.uid()) or public.is_admin());
create policy "own payments" on public.payment_orders for select to authenticated
  using (buyer_id = (select auth.uid()) or public.is_admin());
create policy "own points" on public.reward_ledger for select to authenticated
  using (farmer_id = (select auth.uid()) or public.is_admin());
create policy "own coupons" on public.redemptions for select to authenticated
  using (farmer_id = (select auth.uid()) or public.is_admin());
create policy "own orders" on public.orders for select to authenticated
  using (farmer_id = (select auth.uid()) or public.is_admin());
create policy "own order items" on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.farmer_id = (select auth.uid()) or public.is_admin())));
create policy "own order events" on public.order_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.farmer_id = (select auth.uid()) or public.is_admin())));

-- AI chat history: owner only
create policy "own conversations" on public.conversations for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own messages read" on public.chat_messages for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own messages write" on public.chat_messages for insert to authenticated
  with check (user_id = (select auth.uid()) and role = 'user'
              and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));

-- direct farmer <-> buyer chat
create policy "participants read" on public.direct_messages for select to authenticated
  using (sender_id = (select auth.uid()) or receiver_id = (select auth.uid()));
create policy "send as self" on public.direct_messages for insert to authenticated
  with check (sender_id = (select auth.uid()));
create policy "receiver marks read" on public.direct_messages for update to authenticated
  using (receiver_id = (select auth.uid())) with check (receiver_id = (select auth.uid()));

-- notifications
create policy "own notifications" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "mark read" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------- realtime (WebSocket) feeds ----------
alter publication supabase_realtime add table
  public.listings, public.bids, public.bid_events, public.transactions,
  public.wallets, public.notifications, public.direct_messages, public.orders;

-- ---------- storage buckets ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('listing-images', 'listing-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('avatars',        'avatars',        true, 2097152, array['image/jpeg', 'image/png', 'image/webp']),
  ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('voice-notes',    'voice-notes',    false, 10485760, array['audio/webm', 'audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/mp4'])
on conflict (id) do nothing;

-- users upload into a folder named after their own user id: <uid>/<file>
create policy "public read images" on storage.objects for select to anon, authenticated
  using (bucket_id in ('listing-images', 'avatars', 'product-images'));
create policy "upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id in ('listing-images', 'avatars', 'voice-notes')
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "manage own files" on storage.objects for update to authenticated
  using (bucket_id in ('listing-images', 'avatars', 'voice-notes') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own files" on storage.objects for delete to authenticated
  using (bucket_id in ('listing-images', 'avatars', 'voice-notes') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "read own voice" on storage.objects for select to authenticated
  using (bucket_id = 'voice-notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "admin product images" on storage.objects for all to authenticated
  using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());
