-- 157: My profile. Every signed-in workspace user reads their own profile; owners,
-- accounts-team users and view-only partners may change their own name and mobile.
-- Collection agents (role 'staff') stay read-only: the owner manages staff details.
-- Safe to re-run. No new tables, so workspace backup and restore are unchanged.

create or replace function public.my_profile()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', p.id,
    'full_name', p.full_name,
    'phone', p.phone,
    'email', p.email,
    'role', p.role,
    'created_at', p.created_at
  )
  from public.profiles p
  where p.id = auth.uid();
$$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

create or replace function public.update_my_profile(
  input_full_name text,
  input_phone text default null
) returns json language plpgsql security definer set search_path = public as $$
declare
  me public.profiles%rowtype;
  clean_name text := regexp_replace(trim(coalesce(input_full_name, '')), '\s+', ' ', 'g');
  clean_phone text := regexp_replace(coalesce(input_phone, ''), '[\s\-()]', '', 'g');
begin
  if auth.uid() is null then
    raise exception 'Sign in again to update your profile';
  end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then
    raise exception 'Profile not found';
  end if;
  if me.is_active = false then
    raise exception 'This account has been disabled';
  end if;
  if me.role = 'staff' then
    raise exception 'Ask the owner to change your name or mobile number';
  end if;
  if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
    raise exception 'Name must be 2 to 80 characters';
  end if;
  if clean_phone = '' then
    clean_phone := null;
  elsif clean_phone !~ '^\+?[0-9]{10,13}$' then
    raise exception 'Enter a valid mobile number (10 digits, optionally with country code)';
  end if;
  update public.profiles
     set full_name = clean_name, phone = clean_phone
   where id = auth.uid();
  return public.my_profile();
end;
$$;
revoke all on function public.update_my_profile(text, text) from public, anon;
grant execute on function public.update_my_profile(text, text) to authenticated;
