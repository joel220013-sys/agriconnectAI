-- Module 2: "direct communication between farmers and VERIFIED buyers", enforced by the database
-- (the screen already hides the chat box; this stops anyone bypassing it through the API).
--
-- A message is allowed only when it is about a listing, goes between that listing's farmer and a
-- buyer, and that buyer is verified by an admin OR already has a deal (transaction) on the listing.
drop policy if exists "send as self" on public.direct_messages;
create policy "send as self" on public.direct_messages for insert to authenticated
  with check (
    direct_messages.sender_id = (select auth.uid())
    and direct_messages.listing_id is not null
    and exists (
      select 1
        from public.listings l
       where l.id = direct_messages.listing_id
         and l.farmer_id in (direct_messages.sender_id, direct_messages.receiver_id)
         and exists (
           select 1
             from public.buyer_profiles bp
            where bp.id = case when l.farmer_id = direct_messages.sender_id
                               then direct_messages.receiver_id else direct_messages.sender_id end
              and (bp.verification = 'approved'
                   or exists (select 1 from public.transactions t
                               where t.listing_id = l.id and t.buyer_id = bp.id))
         )
    )
  );
