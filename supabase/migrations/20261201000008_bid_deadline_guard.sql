-- A bidding deadline must leave buyers time to bid.
-- Without this, picking "now" (or a past time) in the date picker publishes a listing whose
-- bidding has already ended: it looks open, but every bid is refused.
create or replace function private.tg_listing_validate_deadline()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.bid_end_at is not null
     and (tg_op = 'INSERT' or new.bid_end_at is distinct from old.bid_end_at)
     and new.bid_end_at < now() + interval '15 minutes' then
    raise exception 'Bidding end time must be at least 15 minutes from now';
  end if;
  return new;
end;
$$;

drop trigger if exists listings_validate_deadline on public.listings;
create trigger listings_validate_deadline
  before insert or update of bid_end_at on public.listings
  for each row execute function private.tg_listing_validate_deadline();
