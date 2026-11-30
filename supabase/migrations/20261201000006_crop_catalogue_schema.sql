-- =====================================================================
-- Crop catalogue: ~1,250 crops with aliases, warnings, units and photos
-- =====================================================================
alter table public.crops
  add column if not exists units              text[]  not null default '{}',  -- allowed selling units
  add column if not exists aliases            text[]  not null default '{}',  -- other names, incl. Indian names (search)
  add column if not exists flags              text[]  not null default '{}',  -- permit | toxic | invasive
  add column if not exists blocked            boolean not null default false, -- illegal to trade without a licence
  add column if not exists india_rank         integer,                        -- commonly traded in India: shown first
  add column if not exists catalogue_sections text[]  not null default '{}',
  add column if not exists image_page         text,                           -- Wikimedia Commons file page (attribution)
  add column if not exists image_confidence   text check (image_confidence in ('high', 'medium', 'low', 'none'));

create index if not exists crops_india_rank_idx on public.crops (india_rank);

-- more selling units: flowers by bunch/stem, plants by pot, saplings by piece, timber by cubic foot
alter table public.listings drop constraint if exists listings_unit_check;
alter table public.listings add constraint listings_unit_check
  check (unit in ('kg', 'quintal', 'tonne', 'piece', 'dozen', 'bunch', 'stem', 'pot', 'cubic_ft'));

-- every listing must use a tradeable crop and one of that crop's units
create or replace function private.tg_listing_validate_crop() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.crops;
begin
  select * into c from public.crops where id = new.crop_id;
  if not found then raise exception 'Unknown crop'; end if;
  if c.blocked then
    raise exception '% cannot be traded on AgriConnect: it is illegal to grow or sell without a government licence', c.name_en;
  end if;
  if coalesce(array_length(c.units, 1), 0) > 0 and not (new.unit = any (c.units)) then
    raise exception '% is sold by %, not by %', c.name_en, array_to_string(c.units, ' / '), new.unit;
  end if;
  return new;
end $$;
drop trigger if exists listings_validate_crop on public.listings;
create trigger listings_validate_crop before insert or update of crop_id, unit on public.listings
  for each row execute function private.tg_listing_validate_crop();
