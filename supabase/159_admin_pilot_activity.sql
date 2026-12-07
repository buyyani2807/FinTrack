-- Admin-only per-workspace activity, for following pilot accounts.
-- Run once in the Supabase SQL editor after 158 (needs is_platform_admin() from 153). Safe to re-run.
--
-- Unlike admin_signup_stats() this returns one row per workspace, with the workspace name
-- and owner email(s), so the operator can see which pilots are actually using the app.
-- It returns counts and dates only — no customer names, phone numbers, amounts or
-- any record contents. Access is checked the same way as 153: the signed-in auth
-- user's email, every call, never a user-editable role.

create or replace function public.admin_pilot_activity()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if not public.is_platform_admin() then
    raise exception 'Not authorized';
  end if;

  with people as (
    select p.organization_id,
           string_agg(u.email, ', ' order by u.email) filter (where p.role = 'owner') as owner_emails,
           count(*) as user_count,
           max(u.last_sign_in_at) as last_sign_in_at
    from public.profiles p
    join auth.users u on u.id = p.id
    group by p.organization_id
  ),
  activity as (
    select organization_id, 'finance' as module, created_at as at from public.finance_accounts
    union all select organization_id, 'finance', created_at from public.payments
    union all select organization_id, 'chit', created_at from public.chit_schemes
    union all select organization_id, 'chit', created_at from public.chit_members
    union all select organization_id, 'chit', paid_date::timestamptz from public.chit_installments where paid_date is not null
    union all select organization_id, 'cashbook', created_at from public.cashbook_entries
    -- Counter / POS bills
    union all select organization_id, 'counter', created_at from public.acc_vouchers where source_type = 'pos_counter'
    -- Accounts entries made by people (Finance postings are counted under Finance above)
    union all select organization_id, 'accounts', created_at from public.acc_vouchers
      where coalesce(source_type, '') not in ('pos_counter', 'finance_payment', 'finance_disbursement')
  ),
  per_org as (
    select organization_id,
           max(at) as last_record_at,
           count(*) filter (where at >= now() - interval '7 days') as records_7d,
           count(*) filter (where at >= now() - interval '30 days') as records_30d,
           count(*) as records_total,
           count(*) filter (where module = 'finance' and at >= now() - interval '30 days') as finance_30d,
           count(*) filter (where module = 'chit' and at >= now() - interval '30 days') as chit_30d,
           count(*) filter (where module = 'cashbook' and at >= now() - interval '30 days') as cashbook_30d,
           count(*) filter (where module = 'accounts' and at >= now() - interval '30 days') as accounts_30d,
           count(*) filter (where module = 'counter' and at >= now() - interval '30 days') as counter_30d
    from activity
    group by organization_id
  )
  select jsonb_build_object(
    'generated_at', now(),
    'workspaces', coalesce(jsonb_agg(jsonb_build_object(
      'organization_id', o.id,
      'name', o.name,
      'owner_emails', pe.owner_emails,
      'user_count', coalesce(pe.user_count, 0),
      'signed_up_at', o.created_at,
      'subscription_status', o.subscription_status,
      'trial_ends_at', o.trial_ends_at,
      'last_sign_in_at', pe.last_sign_in_at,
      'last_record_at', a.last_record_at,
      'records_7d', coalesce(a.records_7d, 0),
      'records_30d', coalesce(a.records_30d, 0),
      'records_total', coalesce(a.records_total, 0),
      'finance_30d', coalesce(a.finance_30d, 0),
      'chit_30d', coalesce(a.chit_30d, 0),
      'cashbook_30d', coalesce(a.cashbook_30d, 0),
      'accounts_30d', coalesce(a.accounts_30d, 0),
      'counter_30d', coalesce(a.counter_30d, 0)
    ) order by greatest(a.last_record_at, pe.last_sign_in_at) desc nulls last, o.created_at desc), '[]'::jsonb)
  ) into result
  from public.organizations o
  left join people pe on pe.organization_id = o.id
  left join per_org a on a.organization_id = o.id;

  return result;
end;
$$;

revoke all on function public.admin_pilot_activity() from public, anon;
grant execute on function public.admin_pilot_activity() to authenticated;

notify pgrst, 'reload schema';
