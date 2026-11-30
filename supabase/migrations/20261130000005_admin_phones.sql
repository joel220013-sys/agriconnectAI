-- Pre-approved admin phone numbers: a user signing up with one of these
-- numbers becomes admin automatically. Nobody can self-assign admin via the
-- app (signup metadata is ignored for admin); only rows in this private table count.
create table private.admin_phones (
  phone text primary key   -- E.164 without '+', e.g. 919999999990
);
insert into private.admin_phones (phone) values ('919999999990');

-- promote existing users whose phone is on the list
update public.profiles p set role = 'admin'
  from auth.users u
 where u.id = p.id and u.phone in (select phone from private.admin_phones);

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role public.user_role := case when v_meta ->> 'role' = 'buyer' then 'buyer' else 'farmer' end;  -- never admin from metadata
  v_lang text := coalesce(nullif(v_meta ->> 'preferred_language', ''), 'en');
  v_btype text := v_meta ->> 'buyer_type';
begin
  if new.phone is not null and exists (select 1 from private.admin_phones where phone = new.phone) then
    v_role := 'admin';
  end if;
  if not exists (select 1 from public.languages where code = v_lang) then v_lang := 'en'; end if;
  if v_btype not in ('retailer', 'wholesaler', 'company', 'consumer', 'exporter', 'processor') then v_btype := null; end if;

  insert into public.profiles (id, role, full_name, preferred_language, state, district, village)
  values (new.id, v_role, coalesce(v_meta ->> 'full_name', ''), v_lang,
          nullif(v_meta ->> 'state', ''), nullif(v_meta ->> 'district', ''), nullif(v_meta ->> 'village', ''));

  if v_role = 'farmer' then
    insert into public.farmer_profiles (id) values (new.id);
    perform private.award_points(new.id, 'register', new.id, 'Welcome bonus for free registration');
  elsif v_role = 'buyer' then
    insert into public.buyer_profiles (id, business_name, buyer_type)
    values (new.id, nullif(v_meta ->> 'business_name', ''), v_btype);
    insert into public.wallets (buyer_id) values (new.id);
  end if;
  return new;
end $$;
