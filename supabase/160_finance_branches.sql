-- 160: Daily / Monthly Finance branches.
-- One business (one account) can run several branches. Every finance customer belongs to one
-- branch, and their loans and payments follow it. Existing customers go to "Main branch".
--
--   * finance_branches: the branch list (owner manages it).
--   * customers.branch_id: the customer's branch. Moves are logged in finance_customer_branch_moves.
--   * profiles.finance_branch_id: limits a login to one branch. Applies to the new branch_manager
--     role (owner-like Daily / Monthly Finance, own branch only), to collection agents (they can be
--     assigned only customers of their branch) and to finance partners (view-only, their branch only;
--     a branch-limited partner no longer sees business-wide cashbook, chits or Accounts).
--   * Enforced in the database: branch-limited logins read only their branch's customers, loans and
--     payments, and triggers refuse any change outside their branch, whichever function makes it.
--   * Deleting accounts or payments, cash book and settings stay owner-only. Chit Funds: later.
-- Backup and restore include the new tables. Safe to re-run.

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------
create table if not exists public.finance_branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  code text check (code is null or length(trim(code)) between 1 and 12),
  address text,
  phone text,
  is_active boolean not null default true,
  is_main boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists finance_branches_org_name_key on public.finance_branches (organization_id, lower(trim(name)));
create unique index if not exists finance_branches_one_main on public.finance_branches (organization_id) where is_main;
alter table public.finance_branches enable row level security;

create table if not exists public.finance_customer_branch_moves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  from_branch_id uuid references public.finance_branches(id) on delete set null,
  to_branch_id uuid references public.finance_branches(id) on delete set null,
  note text,
  moved_by uuid references auth.users(id) on delete set null,
  moved_at timestamptz not null default now()
);
create index if not exists finance_customer_branch_moves_customer on public.finance_customer_branch_moves (customer_id, moved_at desc);
alter table public.finance_customer_branch_moves enable row level security;

alter table public.customers add column if not exists branch_id uuid references public.finance_branches(id) on delete restrict;
create index if not exists customers_branch_id on public.customers (branch_id);
alter table public.profiles add column if not exists finance_branch_id uuid references public.finance_branches(id) on delete set null;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['owner'::text, 'staff'::text, 'accounts'::text, 'finance_partner'::text, 'branch_manager'::text]));

-- ---------------------------------------------------------------------------------------------
-- Who is limited to a branch
-- ---------------------------------------------------------------------------------------------
-- The branch the signed-in login is limited to, or null (owner, unrestricted partner, service jobs).
create or replace function public.finance_user_branch()
returns uuid language sql stable security definer set search_path = public as $$
  select p.finance_branch_id
  from public.profiles p
  where p.id = auth.uid() and p.role in ('branch_manager', 'finance_partner', 'staff')
$$;

create or replace function public.is_branch_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select role = 'branch_manager' and is_active and finance_branch_id is not null
    from public.profiles where id = auth.uid()
  ), false)
$$;

-- A partner limited to a branch is not a business-wide partner (no cashbook, chits or Accounts).
create or replace function public.is_finance_partner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select role = 'finance_partner' and is_active and finance_branch_id is null
    from public.profiles where id = auth.uid()
  ), false)
$$;

-- Owner, or a branch manager (whose changes the triggers below keep inside their branch).
create or replace function public.can_manage_finance()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_financier_owner() or public.is_branch_manager()
$$;

-- The branch a branch-only reader may read: branch managers and branch-limited partners.
create or replace function public.finance_scoped_branch()
returns uuid language sql stable security definer set search_path = public as $$
  select p.finance_branch_id
  from public.profiles p
  where p.id = auth.uid() and p.is_active and p.finance_branch_id is not null
    and p.role in ('branch_manager', 'finance_partner')
$$;

create or replace function public.finance_scoped_can_see_account(input_account_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.finance_scoped_branch() is not null and exists (
    select 1 from public.finance_accounts a
    join public.customers c on c.id = a.customer_id
    where a.id = input_account_id and a.organization_id = public.current_organization_id()
      and c.branch_id = public.finance_scoped_branch()
  )
$$;

create or replace function public.finance_scoped_can_see_customer(input_customer_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.finance_scoped_branch() is not null and exists (
    select 1 from public.customers c
    where c.id = input_customer_id and c.organization_id = public.current_organization_id()
      and c.branch_id = public.finance_scoped_branch()
  )
$$;

-- Refuse early (before any data is read or reported) when a branch-limited login names a loan or
-- payment outside its branch.
create or replace function public.finance_assert_account_in_scope(input_account_id uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare limited uuid := public.finance_user_branch();
begin
  if limited is null or input_account_id is null then return; end if;
  if not exists (
    select 1 from public.finance_accounts a join public.customers c on c.id = a.customer_id
    where a.id = input_account_id and c.branch_id = limited
  ) then
    raise exception 'This customer belongs to another branch';
  end if;
end;
$$;

create or replace function public.finance_assert_payment_in_scope(input_payment_id uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare limited uuid := public.finance_user_branch();
begin
  if limited is null or input_payment_id is null then return; end if;
  if not exists (
    select 1 from public.payments p join public.finance_accounts a on a.id = p.finance_account_id
    join public.customers c on c.id = a.customer_id
    where p.id = input_payment_id and c.branch_id = limited
  ) then
    raise exception 'This customer belongs to another branch';
  end if;
end;
$$;

-- Main branch for an organization, created on first use.
create or replace function public.finance_ensure_main_branch(input_org_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare main_id uuid;
begin
  if input_org_id is null then return null; end if;
  select id into main_id from public.finance_branches where organization_id = input_org_id and is_main;
  if main_id is null then
    insert into public.finance_branches(organization_id, name, is_main)
      values (input_org_id, 'Main branch', true)
      on conflict do nothing
      returning id into main_id;
    if main_id is null then
      select id into main_id from public.finance_branches where organization_id = input_org_id and is_main;
    end if;
  end if;
  return main_id;
end;
$$;

-- Existing customers: Main branch.
do $$
declare org record;
begin
  for org in select distinct organization_id from public.customers where branch_id is null loop
    update public.customers set branch_id = public.finance_ensure_main_branch(org.organization_id)
      where organization_id = org.organization_id and branch_id is null;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Enforcement: a branch-limited login changes nothing outside its branch
-- ---------------------------------------------------------------------------------------------
create or replace function public.finance_customer_branch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare limited uuid := public.finance_user_branch();
begin
  if tg_op = 'INSERT' then
    if new.branch_id is null then
      new.branch_id := coalesce(limited, public.finance_ensure_main_branch(new.organization_id));
    elsif not exists (select 1 from public.finance_branches b where b.id = new.branch_id and b.organization_id = new.organization_id) then
      -- e.g. a restored backup naming a branch this business no longer has
      new.branch_id := public.finance_ensure_main_branch(new.organization_id);
    end if;
    if limited is not null and new.branch_id is distinct from limited then
      raise exception 'You can add customers only to your own branch';
    end if;
    return new;
  end if;
  if limited is null then
    if tg_op = 'UPDATE' and new.branch_id is null then new.branch_id := old.branch_id; end if;
    return coalesce(new, old);
  end if;
  if old.branch_id is distinct from limited then
    raise exception 'This customer belongs to another branch';
  end if;
  if tg_op = 'UPDATE' and new.branch_id is distinct from old.branch_id then
    raise exception 'Only the owner can move a customer to another branch';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists finance_customer_branch_guard on public.customers;
create trigger finance_customer_branch_guard
  before insert or update or delete on public.customers
  for each row execute function public.finance_customer_branch_guard();

create or replace function public.finance_account_branch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  limited uuid := public.finance_user_branch();
  row_customer uuid := coalesce(new.customer_id, old.customer_id);
  customer_branch uuid;
  agent_branch uuid;
begin
  select branch_id into customer_branch from public.customers where id = row_customer;
  if limited is not null then
    if customer_branch is distinct from limited then
      raise exception 'This customer belongs to another branch';
    end if;
    if tg_op = 'UPDATE' and old.customer_id is distinct from new.customer_id then
      select branch_id into customer_branch from public.customers where id = old.customer_id;
      if customer_branch is distinct from limited then raise exception 'This customer belongs to another branch'; end if;
    end if;
  end if;
  -- A collection agent limited to a branch takes only that branch's customers.
  if tg_op <> 'DELETE' and new.collection_agent_id is not null
     and (tg_op = 'INSERT' or new.collection_agent_id is distinct from old.collection_agent_id) then
    select finance_branch_id into agent_branch from public.profiles where id = new.collection_agent_id;
    if agent_branch is not null and agent_branch is distinct from customer_branch then
      raise exception 'This collection agent works in another branch. Assign customers from their branch only.';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists finance_account_branch_guard on public.finance_accounts;
create trigger finance_account_branch_guard
  before insert or update or delete on public.finance_accounts
  for each row execute function public.finance_account_branch_guard();

create or replace function public.finance_child_branch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  limited uuid := public.finance_user_branch();
  account uuid := coalesce(new.finance_account_id, old.finance_account_id);
begin
  if limited is null then return coalesce(new, old); end if;
  if not exists (
    select 1 from public.finance_accounts a join public.customers c on c.id = a.customer_id
    where a.id = account and c.branch_id = limited
  ) then
    raise exception 'This customer belongs to another branch';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists finance_payment_branch_guard on public.payments;
create trigger finance_payment_branch_guard
  before insert or update or delete on public.payments
  for each row execute function public.finance_child_branch_guard();
drop trigger if exists finance_rate_change_branch_guard on public.rate_changes;
create trigger finance_rate_change_branch_guard
  before insert or update or delete on public.rate_changes
  for each row execute function public.finance_child_branch_guard();
do $$
begin
  if to_regclass('public.customer_portal_credentials') is not null then
    execute 'drop trigger if exists finance_portal_branch_guard on public.customer_portal_credentials';
    execute 'create trigger finance_portal_branch_guard before insert or update or delete on public.customer_portal_credentials for each row execute function public.finance_child_branch_guard()';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Reading: branch managers and branch-limited partners see only their branch
-- ---------------------------------------------------------------------------------------------
drop policy if exists "org members read finance branches" on public.finance_branches;
create policy "org members read finance branches" on public.finance_branches for select to authenticated
  using (organization_id = public.current_organization_id() and public.is_active_finance_member());

drop policy if exists "owners and branch read branch moves" on public.finance_customer_branch_moves;
create policy "owners and branch read branch moves" on public.finance_customer_branch_moves for select to authenticated
  using (organization_id = public.current_organization_id() and (
    public.can_finance_read()
    or public.finance_scoped_can_see_customer(customer_id)
  ));

drop policy if exists "branch members read branch customers" on public.customers;
create policy "branch members read branch customers" on public.customers for select to authenticated
  using (organization_id = public.current_organization_id() and branch_id = public.finance_scoped_branch());

drop policy if exists "branch members read branch accounts" on public.finance_accounts;
create policy "branch members read branch accounts" on public.finance_accounts for select to authenticated
  using (organization_id = public.current_organization_id() and public.finance_scoped_can_see_account(id));

drop policy if exists "branch members read branch payments" on public.payments;
create policy "branch members read branch payments" on public.payments for select to authenticated
  using (organization_id = public.current_organization_id() and public.finance_scoped_can_see_account(finance_account_id));

drop policy if exists "branch members read branch rate changes" on public.rate_changes;
create policy "branch members read branch rate changes" on public.rate_changes for select to authenticated
  using (public.finance_scoped_can_see_account(finance_account_id));

do $$
begin
  if to_regclass('public.customer_portal_credentials') is not null then
    execute 'drop policy if exists "branch managers read portal credential metadata" on public.customer_portal_credentials';
    execute 'create policy "branch managers read portal credential metadata" on public.customer_portal_credentials for select to authenticated using (public.is_branch_manager() and public.finance_scoped_can_see_account(finance_account_id))';
  end if;
end $$;

drop policy if exists "branch members read branch audit" on public.finance_audit_log;
create policy "branch members read branch audit" on public.finance_audit_log for select to authenticated
  using (organization_id = public.current_organization_id() and finance_account_id is not null
    and public.finance_scoped_can_see_account(finance_account_id));

-- ---------------------------------------------------------------------------------------------
-- Owner actions
-- ---------------------------------------------------------------------------------------------
create or replace function public.finance_save_branch(
  input_id uuid,
  input_name text,
  input_code text default null,
  input_address text default null,
  input_phone text default null,
  input_active boolean default true
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  org_id uuid := public.current_organization_id();
  saved_id uuid;
  current_row public.finance_branches%rowtype;
begin
  if not public.is_financier_owner() then raise exception 'Only the owner can manage branches'; end if;
  if nullif(trim(coalesce(input_name, '')), '') is null then raise exception 'Enter the branch name'; end if;
  perform public.finance_ensure_main_branch(org_id);
  if input_id is null then
    insert into public.finance_branches(organization_id, name, code, address, phone, is_active)
      values (org_id, trim(input_name), nullif(upper(trim(coalesce(input_code, ''))), ''),
              nullif(trim(coalesce(input_address, '')), ''), nullif(trim(coalesce(input_phone, '')), ''), coalesce(input_active, true))
      returning id into saved_id;
  else
    select * into current_row from public.finance_branches where id = input_id and organization_id = org_id for update;
    if current_row.id is null then raise exception 'Branch not found'; end if;
    if current_row.is_main and coalesce(input_active, true) = false then
      raise exception 'Main branch cannot be switched off';
    end if;
    if coalesce(input_active, true) = false and exists (
      select 1 from public.profiles where finance_branch_id = input_id and role = 'branch_manager' and is_active
    ) then
      raise exception 'Switch off or move this branch''s manager login first';
    end if;
    update public.finance_branches set
      name = trim(input_name),
      code = nullif(upper(trim(coalesce(input_code, ''))), ''),
      address = nullif(trim(coalesce(input_address, '')), ''),
      phone = nullif(trim(coalesce(input_phone, '')), ''),
      is_active = coalesce(input_active, true)
    where id = input_id
    returning id into saved_id;
  end if;
  return saved_id;
exception when unique_violation then
  raise exception 'A branch with this name already exists';
end;
$$;

create or replace function public.finance_move_customer_branch(input_customer_id uuid, input_branch_id uuid, input_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  org_id uuid := public.current_organization_id();
  from_branch uuid;
begin
  if not public.is_financier_owner() then raise exception 'Only the owner can move a customer to another branch'; end if;
  select branch_id into from_branch from public.customers where id = input_customer_id and organization_id = org_id for update;
  if not found then raise exception 'Customer not found'; end if;
  if not exists (select 1 from public.finance_branches where id = input_branch_id and organization_id = org_id and is_active) then
    raise exception 'Choose an active branch';
  end if;
  if from_branch = input_branch_id then return; end if;
  -- Agents limited to the old branch can no longer collect this customer.
  update public.finance_accounts a set collection_agent_id = null
    where a.customer_id = input_customer_id and a.collection_agent_id is not null
      and exists (select 1 from public.profiles p where p.id = a.collection_agent_id
                  and p.finance_branch_id is not null and p.finance_branch_id <> input_branch_id);
  update public.customers set branch_id = input_branch_id where id = input_customer_id;
  insert into public.finance_customer_branch_moves(organization_id, customer_id, from_branch_id, to_branch_id, note, moved_by)
    values (org_id, input_customer_id, from_branch, input_branch_id, nullif(trim(coalesce(input_note, '')), ''), auth.uid());
end;
$$;

-- Limit a login (branch manager, collection agent or finance partner) to a branch; null = all branches.
create or replace function public.finance_set_member_branch(input_user_id uuid, input_branch_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  org_id uuid := public.current_organization_id();
  member public.profiles%rowtype;
  outside integer;
begin
  if not public.is_financier_owner() then raise exception 'Only the owner can set a login''s branch'; end if;
  select * into member from public.profiles where id = input_user_id and organization_id = org_id for update;
  if member.id is null or member.role not in ('branch_manager', 'staff', 'finance_partner') then
    raise exception 'Login not found';
  end if;
  if input_branch_id is not null and not exists (
    select 1 from public.finance_branches where id = input_branch_id and organization_id = org_id and is_active
  ) then
    raise exception 'Choose an active branch';
  end if;
  if member.role = 'branch_manager' and input_branch_id is null then
    raise exception 'A branch manager needs a branch';
  end if;
  if member.role = 'staff' and input_branch_id is not null then
    select count(*) into outside from public.finance_accounts a join public.customers c on c.id = a.customer_id
      where a.collection_agent_id = input_user_id and c.branch_id is distinct from input_branch_id;
    if outside > 0 then
      raise exception 'This agent has % assigned customer(s) in other branches. Unassign them first.', outside;
    end if;
  end if;
  update public.profiles set finance_branch_id = input_branch_id where id = input_user_id;
end;
$$;

revoke all on function public.finance_save_branch(uuid, text, text, text, text, boolean) from public, anon;
grant execute on function public.finance_save_branch(uuid, text, text, text, text, boolean) to authenticated;
revoke all on function public.finance_move_customer_branch(uuid, uuid, text) from public, anon;
grant execute on function public.finance_move_customer_branch(uuid, uuid, text) to authenticated;
revoke all on function public.finance_set_member_branch(uuid, uuid) from public, anon;
grant execute on function public.finance_set_member_branch(uuid, uuid) to authenticated;
revoke all on function public.finance_ensure_main_branch(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Finance actions open to branch managers (deleting accounts / payments stays owner-only).
-- Same bodies as before; only the owner check became can_manage_finance().
-- ---------------------------------------------------------------------------------------------
drop function if exists public.create_finance_account(text, text, text, public.finance_kind, date, numeric, numeric, numeric, numeric, numeric, numeric, public.payment_mode, numeric, numeric);

CREATE OR REPLACE FUNCTION public.create_finance_account(customer_full_name text, customer_phone text, customer_address text, account_kind finance_kind, account_start_date date, account_collection_amount numeric, account_disbursed_amount numeric, account_daily_collection numeric, account_principal numeric, account_monthly_interest_rate numeric, account_penalty_rate numeric, payout_mode payment_mode DEFAULT 'cash'::payment_mode, payout_cash_amount numeric DEFAULT NULL::numeric, payout_upi_amount numeric DEFAULT NULL::numeric, account_branch_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  org_id uuid;
  new_customer_id uuid;
  new_account_id uuid;
  v_total numeric;
  v_mode public.payment_mode;
  v_cash numeric;
  v_upi numeric;
  v_branch uuid;
begin
  if not public.can_manage_finance() then raise exception 'Only a financier can create accounts'; end if;
  select organization_id into org_id from public.profiles where id = auth.uid();
  -- Branch: a branch manager always adds to their own branch; the owner picks one (default Main branch).
  v_branch := coalesce(public.finance_user_branch(), account_branch_id, public.finance_ensure_main_branch(org_id));
  if public.finance_user_branch() is not null and account_branch_id is not null and account_branch_id <> public.finance_user_branch() then
    raise exception 'You can add customers only to your own branch';
  end if;
  if not exists (select 1 from public.finance_branches b where b.id = v_branch and b.organization_id = org_id and b.is_active) then
    raise exception 'Choose an active branch for this customer';
  end if;
  v_total := case when account_kind = 'daily' then account_disbursed_amount else account_principal end;
  v_mode := coalesce(payout_mode, 'cash');
  if v_mode = 'upi' then
    v_cash := 0;
    v_upi := round(case when coalesce(payout_upi_amount, 0) > 0 then payout_upi_amount else v_total end, 2);
  elsif v_mode = 'cash_upi' then
    v_cash := round(coalesce(payout_cash_amount, 0), 2);
    v_upi := round(coalesce(payout_upi_amount, 0), 2);
  elsif v_mode = 'bank' then
    v_cash := 0;
    v_upi := 0;
  else
    v_mode := 'cash';
    v_cash := round(case when coalesce(payout_cash_amount, 0) > 0 then payout_cash_amount else v_total end, 2);
    v_upi := 0;
  end if;
  if v_mode = 'cash_upi' and (v_cash <= 0 or v_upi <= 0 or round(v_cash + v_upi, 2) <> round(v_total, 2)) then
    raise exception 'Cash and UPI payout amounts must both be positive and equal the amount paid to the customer';
  end if;
  if v_mode = 'cash' and (round(v_cash, 2) <> round(v_total, 2) or v_upi <> 0) then
    raise exception 'Cash payout must equal the amount paid to the customer';
  end if;
  if v_mode = 'upi' and (round(v_upi, 2) <> round(v_total, 2) or v_cash <> 0) then
    raise exception 'UPI payout must equal the amount paid to the customer';
  end if;
  if v_mode = 'bank' and (v_cash <> 0 or v_upi <> 0 or coalesce(v_total, 0) <= 0) then
    raise exception 'Bank transfer payout must equal the amount paid to the customer';
  end if;
  insert into public.customers(organization_id, full_name, phone, address, branch_id)
    values (org_id, trim(customer_full_name), trim(customer_phone), nullif(trim(customer_address), ''), v_branch)
    returning id into new_customer_id;
  insert into public.finance_accounts(
    organization_id, customer_id, kind, start_date, collection_amount, disbursed_amount, daily_collection,
    principal, monthly_interest_rate, penalty_rate, collection_order,
    disbursement_mode, disbursement_cash_amount, disbursement_upi_amount
  ) values (
    org_id, new_customer_id, account_kind, account_start_date, account_collection_amount, account_disbursed_amount,
    account_daily_collection, account_principal, account_monthly_interest_rate, coalesce(account_penalty_rate, 0),
    (select coalesce(max(collection_order), 0) + 1 from public.finance_accounts where organization_id = org_id),
    v_mode, v_cash, v_upi
  ) returning id into new_account_id;
  perform public.write_finance_audit(new_account_id, 'account_created', jsonb_build_object(
    'kind', account_kind, 'start_date', account_start_date, 'payout_mode', v_mode
  ));
  perform public.accounts_sync_finance_disbursement(new_account_id);
  return new_account_id;
end;
$function$;
revoke all on function public.create_finance_account(text, text, text, public.finance_kind, date, numeric, numeric, numeric, numeric, numeric, numeric, public.payment_mode, numeric, numeric, uuid) from public, anon;
grant execute on function public.create_finance_account(text, text, text, public.finance_kind, date, numeric, numeric, numeric, numeric, numeric, numeric, public.payment_mode, numeric, numeric, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.update_finance_account(account_id uuid, customer_full_name text, customer_phone text, customer_address text, account_kind finance_kind, account_collection_amount numeric, account_disbursed_amount numeric, account_daily_collection numeric, account_principal numeric, account_monthly_interest_rate numeric, account_penalty_rate numeric, payout_mode payment_mode DEFAULT 'cash'::payment_mode, payout_cash_amount numeric DEFAULT NULL::numeric, payout_upi_amount numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  customer_uuid uuid;
  before_data jsonb;
  previous_kind public.finance_kind;
  previous_rate numeric;
  previous_start date;
  today_ist date := (timezone('Asia/Kolkata', now()))::date;
  new_rate numeric;
  v_total numeric;
  v_mode public.payment_mode;
  v_cash numeric;
  v_upi numeric;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can edit accounts'; end if;
  select customer_id, to_jsonb(a), a.kind, a.monthly_interest_rate, a.start_date
    into customer_uuid, before_data, previous_kind, previous_rate, previous_start
    from public.finance_accounts a
    where id = account_id and organization_id = public.current_organization_id();
  if customer_uuid is null then raise exception 'Finance account not found'; end if;

  v_total := case when account_kind = 'daily' then account_disbursed_amount else account_principal end;
  v_mode := coalesce(payout_mode, 'cash');
  if v_mode = 'upi' then
    v_cash := 0;
    v_upi := round(case when coalesce(payout_upi_amount, 0) > 0 then payout_upi_amount else v_total end, 2);
  elsif v_mode = 'cash_upi' then
    v_cash := round(coalesce(payout_cash_amount, 0), 2);
    v_upi := round(coalesce(payout_upi_amount, 0), 2);
  elsif v_mode = 'bank' then
    v_cash := 0;
    v_upi := 0;
  else
    v_mode := 'cash';
    v_cash := round(case when coalesce(payout_cash_amount, 0) > 0 then payout_cash_amount else v_total end, 2);
    v_upi := 0;
  end if;
  if v_mode = 'cash_upi' and (v_cash <= 0 or v_upi <= 0 or round(v_cash + v_upi, 2) <> round(v_total, 2)) then
    raise exception 'Cash and UPI payout amounts must both be positive and equal the amount paid to the customer';
  end if;
  if v_mode = 'cash' and (round(v_cash, 2) <> round(v_total, 2) or v_upi <> 0) then
    raise exception 'Cash payout must equal the amount paid to the customer';
  end if;
  if v_mode = 'upi' and (round(v_upi, 2) <> round(v_total, 2) or v_cash <> 0) then
    raise exception 'UPI payout must equal the amount paid to the customer';
  end if;
  if v_mode = 'bank' and (v_cash <> 0 or v_upi <> 0 or coalesce(v_total, 0) <= 0) then
    raise exception 'Bank transfer payout must equal the amount paid to the customer';
  end if;

  update public.customers set full_name = trim(customer_full_name), phone = trim(customer_phone),
    address = nullif(trim(customer_address), '') where id = customer_uuid;
  update public.finance_accounts set kind = account_kind, collection_amount = account_collection_amount,
    disbursed_amount = account_disbursed_amount, daily_collection = account_daily_collection,
    principal = account_principal, monthly_interest_rate = account_monthly_interest_rate,
    penalty_rate = coalesce(account_penalty_rate, 0),
    disbursement_mode = v_mode, disbursement_cash_amount = v_cash, disbursement_upi_amount = v_upi
  where id = account_id;

  new_rate := account_monthly_interest_rate;
  if account_kind = 'monthly' and previous_kind = 'monthly'
     and new_rate is not null
     and round(coalesce(previous_rate, 0), 4) is distinct from round(new_rate, 4) then
    if not exists (select 1 from public.rate_changes where finance_account_id = account_id)
       and previous_start is not null and previous_start < today_ist then
      insert into public.rate_changes(finance_account_id, effective_date, monthly_interest_rate)
      values (account_id, previous_start, coalesce(previous_rate, 0));
    end if;
    if exists (
      select 1 from public.rate_changes
      where finance_account_id = account_id and effective_date = today_ist
    ) then
      update public.rate_changes
        set monthly_interest_rate = new_rate
        where finance_account_id = account_id and effective_date = today_ist;
    else
      insert into public.rate_changes(finance_account_id, effective_date, monthly_interest_rate)
      values (account_id, today_ist, new_rate);
    end if;
  end if;

  perform public.write_finance_audit(account_id, 'account_updated', jsonb_build_object('before', before_data, 'payout_mode', v_mode));
  perform public.accounts_sync_finance_disbursement(account_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_finance_payment(account_id uuid, payment_date date, payment_mode payment_mode, amount_total numeric, amount_interest numeric, amount_principal numeric, amount_penalty numeric, payment_ref text, payment_notes text, payment_cash_amount numeric, payment_upi_amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare org_id uuid; payment_id uuid; account_status text; receipt_no text;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.is_active_finance_member() then raise exception 'Your collection agent account is inactive'; end if;
  perform pg_advisory_xact_lock(hashtext(account_id::text || ':' || payment_date::text));
  select organization_id, status into org_id, account_status from public.finance_accounts
  where id = account_id and organization_id = public.current_organization_id()
    and (public.can_manage_finance() or collection_agent_id = auth.uid());
  if org_id is null then raise exception 'Account not found or not assigned to you'; end if;
  if account_status <> 'active' then raise exception 'Collections are disabled for this account because it is %', account_status; end if;
  if amount_total <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
  if payment_cash_amount < 0 or payment_upi_amount < 0 then raise exception 'Cash and UPI amounts cannot be negative'; end if;
  if payment_mode = 'cash_upi' and (payment_cash_amount <= 0 or payment_upi_amount <= 0 or round(payment_cash_amount + payment_upi_amount, 2) <> round(amount_total, 2)) then
    raise exception 'Cash and UPI amounts must both be positive and equal the total collected';
  end if;
  if payment_mode = 'cash' and (round(payment_cash_amount, 2) <> round(amount_total, 2) or payment_upi_amount <> 0) then raise exception 'Cash amount must equal the total collected'; end if;
  if payment_mode = 'upi' and (round(payment_upi_amount, 2) <> round(amount_total, 2) or payment_cash_amount <> 0) then raise exception 'UPI amount must equal the total collected'; end if;
  if payment_mode = 'bank' and (payment_cash_amount <> 0 or payment_upi_amount <> 0) then raise exception 'Bank-transfer payments cannot include cash or UPI amounts'; end if;
  perform public.assert_finance_payment_integrity(
    account_id, null, payment_date, amount_total, amount_interest, amount_principal, amount_penalty
  );
  receipt_no := public.fintrack_next_receipt_number(org_id);
  insert into public.payments(
    organization_id, finance_account_id, paid_on, mode, total_amount, interest_amount, principal_amount,
    penalty_amount, payment_reference, notes, cash_amount, upi_amount, created_by, collected_by, receipt_number
  ) values (
    org_id, account_id, payment_date, payment_mode, round(amount_total, 2), coalesce(amount_interest, 0),
    coalesce(amount_principal, 0), coalesce(amount_penalty, 0), nullif(trim(payment_ref), ''),
    nullif(trim(payment_notes), ''), round(payment_cash_amount, 2), round(payment_upi_amount, 2),
    auth.uid(), auth.uid(), receipt_no
  ) returning id into payment_id;
  perform public.write_finance_audit(account_id, 'payment_recorded', jsonb_build_object(
    'amount', amount_total, 'date', payment_date, 'mode', payment_mode,
    'cash_amount', payment_cash_amount, 'upi_amount', payment_upi_amount, 'receipt_number', receipt_no
  ), payment_id);
  perform public.log_receipt_activity('finance', payment_id, 'generated');
  perform public.accounts_sync_finance_payment(payment_id);
  return payment_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_finance_payment(payment_id uuid, payment_date date, payment_mode payment_mode, amount_total numeric, amount_interest numeric, amount_principal numeric, amount_penalty numeric, payment_ref text, payment_notes text, payment_cash_amount numeric, payment_upi_amount numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare account_id uuid; before_data jsonb;
begin
  perform public.finance_assert_payment_in_scope(payment_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can edit recorded payments'; end if;
  if amount_total <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
  if payment_cash_amount < 0 or payment_upi_amount < 0 then raise exception 'Cash and UPI amounts cannot be negative'; end if;
  if payment_mode = 'cash_upi' and (payment_cash_amount <= 0 or payment_upi_amount <= 0 or round(payment_cash_amount + payment_upi_amount, 2) <> round(amount_total, 2)) then
    raise exception 'Cash and UPI amounts must both be positive and equal the total collected';
  end if;
  if payment_mode = 'cash' and (round(payment_cash_amount, 2) <> round(amount_total, 2) or payment_upi_amount <> 0) then raise exception 'Cash amount must equal the total collected'; end if;
  if payment_mode = 'upi' and (round(payment_upi_amount, 2) <> round(amount_total, 2) or payment_cash_amount <> 0) then raise exception 'UPI amount must equal the total collected'; end if;
  if payment_mode = 'bank' and (payment_cash_amount <> 0 or payment_upi_amount <> 0) then raise exception 'Bank-transfer payments cannot include cash or UPI amounts'; end if;
  select finance_account_id, to_jsonb(p) into account_id, before_data from public.payments p
    where p.id = payment_id and p.organization_id = public.current_organization_id();
  if account_id is null then raise exception 'Payment not found'; end if;
  perform public.assert_finance_payment_integrity(
    account_id, payment_id, payment_date, amount_total, amount_interest, amount_principal, amount_penalty
  );
  update public.payments set paid_on = payment_date, mode = payment_mode, total_amount = round(amount_total, 2),
    interest_amount = coalesce(amount_interest, 0), principal_amount = coalesce(amount_principal, 0), penalty_amount = coalesce(amount_penalty, 0),
    payment_reference = nullif(trim(payment_ref), ''), notes = nullif(trim(payment_notes), ''),
    cash_amount = round(payment_cash_amount, 2), upi_amount = round(payment_upi_amount, 2),
    updated_by = auth.uid(), updated_at = now() where id = payment_id;
  perform public.write_finance_audit(account_id, 'payment_corrected', jsonb_build_object('before', before_data, 'cash_amount', payment_cash_amount, 'upi_amount', payment_upi_amount), payment_id);
  perform public.accounts_sync_finance_payment(payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_payment_notes(payment_id uuid, payment_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare account_id uuid; old_notes text;
begin
  perform public.finance_assert_payment_in_scope(payment_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can edit existing payment notes'; end if;
  select finance_account_id, notes into account_id, old_notes from public.payments where id = payment_id and organization_id = public.current_organization_id();
  if account_id is null then raise exception 'Payment not found'; end if;
  update public.payments set notes = nullif(trim(payment_notes), ''), updated_by = auth.uid(), updated_at = now() where id = payment_id;
  perform public.write_finance_audit(account_id, 'payment_notes_updated', jsonb_build_object('before', old_notes, 'after', nullif(trim(payment_notes), '')), payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_finance_account_status(account_id uuid, new_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare balance numeric; account_kind public.finance_kind;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can change account status'; end if;
  select kind into account_kind from public.finance_accounts where id = account_id and organization_id = public.current_organization_id();
  if account_kind is null or new_status not in ('active', 'closed', 'bankrupt') then raise exception 'Invalid account status'; end if;
  select case when account_kind = 'daily' then greatest(0, a.collection_amount - coalesce(sum(p.total_amount), 0))
              else greatest(0, a.principal - coalesce(sum(p.principal_amount), 0)) end into balance
  from public.finance_accounts a left join public.payments p on p.finance_account_id = a.id where a.id = account_id
  group by a.id, a.kind, a.collection_amount, a.principal;
  update public.finance_accounts set status = new_status, loss_amount = case when new_status = 'bankrupt' then balance else 0 end,
    status_changed_at = now(), status_changed_by = auth.uid() where id = account_id;
  perform public.write_finance_audit(account_id, 'account_status_changed', jsonb_build_object('status', new_status, 'loss_amount', case when new_status = 'bankrupt' then balance else 0 end));
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_finance_account_status(account_id uuid, new_status text, action_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare receivable numeric; capital_loss numeric; account_kind public.finance_kind; previous_status text;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can change account status'; end if;
  if new_status not in ('active', 'closed', 'bankrupt') then raise exception 'Invalid account status'; end if;
  if new_status in ('closed', 'bankrupt') and nullif(trim(action_note), '') is null then
    raise exception 'A closure or bankruptcy reason is required';
  end if;
  select kind, status into account_kind, previous_status from public.finance_accounts
    where id = account_id and organization_id = public.current_organization_id();
  if account_kind is null then raise exception 'Account not found'; end if;
  select
    case when account_kind = 'daily' then greatest(0, a.collection_amount - coalesce(sum(p.total_amount), 0))
         else greatest(0, a.principal - coalesce(sum(p.principal_amount), 0)) end,
    case when account_kind = 'daily' then greatest(0, a.disbursed_amount - coalesce(sum(p.total_amount), 0))
         else greatest(0, a.principal - coalesce(sum(p.principal_amount), 0)) end
    into receivable, capital_loss
  from public.finance_accounts a
  left join public.payments p on p.finance_account_id = a.id
  where a.id = account_id
  group by a.id, a.kind, a.collection_amount, a.principal, a.disbursed_amount;
  if new_status = 'closed' and receivable > 0 then
    raise exception 'This account still has an outstanding balance of % and cannot be closed. Mark it bankrupt only if unrecoverable.', receivable;
  end if;
  update public.finance_accounts set
    status = new_status,
    loss_amount = case when new_status = 'bankrupt' then capital_loss else 0 end,
    status_changed_at = now(), status_changed_by = auth.uid(),
    status_note = nullif(trim(action_note), ''), status_note_at = now(), status_note_by = auth.uid()
  where id = account_id;
  perform public.write_finance_audit(account_id,
    case when new_status = 'closed' then 'account_closed' when new_status = 'bankrupt' then 'account_marked_bankrupt' else 'account_reopened' end,
    jsonb_build_object('previous_status', previous_status, 'new_status', new_status, 'outstanding_at_action', receivable, 'capital_loss', capital_loss, 'note', nullif(trim(action_note), '')));
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_collection_order(account_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.can_manage_finance() then raise exception 'Only a financier can change collection order'; end if;
  if exists (select 1 from unnest(account_ids) id where not exists (select 1 from public.finance_accounts where finance_accounts.id = id and organization_id = public.current_organization_id())) then raise exception 'Invalid account in collection order'; end if;
  update public.finance_accounts a set collection_order = o.position from unnest(account_ids) with ordinality as o(id, position) where a.id = o.id;
  perform public.write_finance_audit(account_ids[1], 'collection_order_updated', jsonb_build_object('account_count', cardinality(account_ids)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_collection_agent(account_id uuid, agent_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can assign collection agents'; end if;
  if agent_id is not null and not exists (
    select 1 from public.profiles
    where id = agent_id and organization_id = public.current_organization_id() and role = 'staff'
      and collection_scope is distinct from 'accounts'
  ) then
    raise exception 'Assign finance customers only to a finance and chit agent. Accounts agents collect customers on their company routes.';
  end if;
  update public.finance_accounts set collection_agent_id = agent_id
    where id = account_id and organization_id = public.current_organization_id();
  if not found then raise exception 'Account not found'; end if;
  perform public.write_finance_audit(account_id, 'collection_agent_assigned', jsonb_build_object('agent_id', agent_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_collection_agents_batch(input_assignments jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare item jsonb; account uuid; agent uuid;
begin
  if not public.can_manage_finance() then raise exception 'Only a financier can assign collection agents'; end if;
  if input_assignments is null or jsonb_typeof(input_assignments) <> 'array' then
    raise exception 'Assignment list is required';
  end if;
  for item in select value from jsonb_array_elements(input_assignments)
  loop
    account := nullif(item->>'account_id', '')::uuid;
    agent := nullif(item->>'agent_id', '')::uuid;
    if account is null then raise exception 'Account is required'; end if;
    if agent is not null and not exists (
      select 1 from public.profiles
      where id = agent and organization_id = public.current_organization_id() and role = 'staff'
        and collection_scope is distinct from 'accounts'
    ) then
      raise exception 'Assign finance customers only to a finance and chit agent. Accounts agents collect customers on their company routes.';
    end if;
    update public.finance_accounts
      set collection_agent_id = agent
      where id = account and organization_id = public.current_organization_id();
    if not found then raise exception 'Account not found'; end if;
    perform public.write_finance_audit(account, 'collection_agent_assigned', jsonb_build_object('agent_id', agent));
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enable_customer_portal(account_id uuid, new_pin text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare public_id text;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then
    raise exception 'Only a financier can manage the customer portal';
  end if;
  if not new_pin ~ '^[0-9]{6,}$' then
    raise exception 'PIN must be at least 6 digits';
  end if;
  if not exists (
    select 1 from public.finance_accounts
    where id = account_id and organization_id = public.current_organization_id()
  ) then
    raise exception 'Account not found';
  end if;
  public_id := public.fintrack_random_portal_id('FT');
  insert into public.customer_portal_credentials (finance_account_id, portal_id, pin_hash, failed_attempts, locked_until, updated_at)
  values (account_id, public_id, crypt(new_pin, gen_salt('bf')), 0, null, now())
  on conflict (finance_account_id) do update set
    pin_hash = excluded.pin_hash,
    failed_attempts = 0,
    locked_until = null,
    updated_at = now();
  return public_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reset_customer_portal_pin(account_id uuid, new_pin text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can manage the customer portal'; end if;
  if not new_pin ~ '^[0-9]{6,}$' then raise exception 'PIN must be at least 6 digits'; end if;
  if not exists (select 1 from public.finance_accounts where id = account_id and organization_id = public.current_organization_id()) then raise exception 'Account not found'; end if;
  update public.customer_portal_credentials set pin_hash = crypt(new_pin, gen_salt('bf')), failed_attempts = 0, locked_until = null, updated_at = now() where finance_account_id = account_id;
end; $function$;

CREATE OR REPLACE FUNCTION public.save_customer_kyc(account_id uuid, aadhaar text, pan text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'extensions'
AS $function$
declare encryption_key text;
begin
  perform public.finance_assert_account_in_scope(account_id);
  if not public.can_manage_finance() then raise exception 'Only a financier can access KYC'; end if;
  if not exists (select 1 from public.finance_accounts where id = account_id and organization_id = public.current_organization_id()) then raise exception 'Account not found'; end if;
  if nullif(trim(aadhaar), '') is not null and trim(aadhaar) !~ '^[0-9]{12}$' then raise exception 'Aadhaar must contain exactly 12 digits'; end if;
  if nullif(trim(pan), '') is not null and upper(trim(pan)) !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'PAN format is invalid'; end if;
  select decrypted_secret into encryption_key from vault.decrypted_secrets where name = 'fintrack_kyc_key' limit 1;
  update public.customers c set aadhaar_ciphertext = case when nullif(trim(aadhaar), '') is null then null else encode(pgp_sym_encrypt(trim(aadhaar), encryption_key, 'cipher-algo=aes256, compress-algo=1'), 'base64') end,
    pan_ciphertext = case when nullif(trim(pan), '') is null then null else encode(pgp_sym_encrypt(upper(trim(pan)), encryption_key, 'cipher-algo=aes256, compress-algo=1'), 'base64') end from public.finance_accounts a where a.id = account_id and c.id = a.customer_id;
end; $function$;

-- KYC: branch managers and branch partners read KYC of their branch's customers.
CREATE OR REPLACE FUNCTION public.get_customer_kyc(account_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'extensions'
AS $function$
declare encryption_key text;
begin
  if not (public.can_finance_read() or public.finance_scoped_can_see_account(account_id)) then raise exception 'Only a financier can access KYC'; end if;
  select decrypted_secret into encryption_key from vault.decrypted_secrets where name = 'fintrack_kyc_key' limit 1;
  return (
    select jsonb_build_object(
      'aadhaar', case when c.aadhaar_ciphertext is null then '' else convert_from(pgp_sym_decrypt(decode(c.aadhaar_ciphertext, 'base64'), encryption_key), 'utf8') end,
      'pan', case when c.pan_ciphertext is null then '' else convert_from(pgp_sym_decrypt(decode(c.pan_ciphertext, 'base64'), encryption_key), 'utf8') end
    )
    from public.finance_accounts a
    join public.customers c on c.id = a.customer_id
    where a.id = account_id and a.organization_id = public.current_organization_id()
  );
end;
$function$;

-- Backup restore: branches and branch moves (finance module).
CREATE OR REPLACE FUNCTION public.restore_workspace_backup_json(target_org_id uuid, payload jsonb, module_keys text[] DEFAULT NULL::text[], actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  wanted text[];
  key text;
  finance jsonb;
  cashbook jsonb;
  chit jsonb;
  accounts jsonb;
  company jsonb;
  restored text[] := '{}';
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'Workspace restore requires a verified server call';
  end if;
  if target_org_id is null then
    raise exception 'Organization is required';
  end if;
  if payload is null or payload->>'format' is distinct from 'myfintracker-workspace-backup' then
    raise exception 'Invalid workspace backup payload';
  end if;
  if (payload #>> '{organization,id}')::uuid is distinct from target_org_id then
    raise exception 'Backup organization does not match this workspace';
  end if;

  if module_keys is null or array_length(module_keys, 1) is null then
    select array_agg(k) into wanted
    from jsonb_array_elements_text(coalesce(payload->'moduleKeys', '[]'::jsonb)) as k;
  else
    wanted := module_keys;
  end if;
  if wanted is null or array_length(wanted, 1) is null then
    raise exception 'Backup has no modules to restore';
  end if;

  -- Chit/finance cashbook sync triggers use current_organization_id(), which is null
  -- for service_role restore and would insert ledger_accounts with a null org.
  perform public._ws_backup_toggle_data_triggers(false);

  begin
  -- Optional org branding / packs (never touch subscription columns here).
  update public.organizations o
  set
    name = coalesce(nullif(trim(payload #>> '{organization,name}'), ''), o.name),
    feature_packs = coalesce(payload #>'{organization,feature_packs}', o.feature_packs),
    module_overrides = coalesce(payload #>'{organization,module_overrides}', o.module_overrides),
    company_address = coalesce(payload #>> '{organization,company_address}', o.company_address),
    company_phone = coalesce(payload #>> '{organization,company_phone}', o.company_phone),
    company_email = coalesce(payload #>> '{organization,company_email}', o.company_email),
    company_logo_url = coalesce(payload #>> '{organization,company_logo_url}', o.company_logo_url),
    receipt_footer = coalesce(payload #>> '{organization,receipt_footer}', o.receipt_footer),
    receipt_terms = coalesce(payload #>> '{organization,receipt_terms}', o.receipt_terms),
    whatsapp_templates = coalesce(payload #>'{organization,whatsapp_templates}', o.whatsapp_templates),
    reminder_settings = coalesce(payload #>'{organization,reminder_settings}', o.reminder_settings)
  where o.id = target_org_id;

  foreach key in array wanted loop
    if key = 'finance' then
      finance := payload #>'{modules,finance}';
      if finance is null then continue; end if;
      -- Branches (migration 160): restore before customers; an older backup without them puts
      -- every customer in Main branch (customers trigger).
      if to_regclass('public.finance_branches') is not null and jsonb_typeof(finance->'finance_branches') = 'array' then
        insert into public.finance_branches
        select r.*
        from jsonb_array_elements(finance->'finance_branches') elem,
             lateral jsonb_populate_record(null::public.finance_branches, elem || jsonb_build_object('organization_id', target_org_id)) r
        on conflict (id) do update set
          name = excluded.name, code = excluded.code, address = excluded.address, phone = excluded.phone,
          is_active = excluded.is_active, is_main = excluded.is_main;
      end if;
      delete from public.payments where organization_id = target_org_id;
      delete from public.rate_changes rc
        using public.finance_accounts fa
        where rc.finance_account_id = fa.id and fa.organization_id = target_org_id;
      delete from public.finance_accounts where organization_id = target_org_id;
      delete from public.customers where organization_id = target_org_id;

      insert into public.customers
      select r.*
      from jsonb_array_elements(coalesce(finance->'customers', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.customers,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      insert into public.finance_accounts
      select r.*
      from jsonb_array_elements(coalesce(finance->'finance_accounts', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.finance_accounts,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      insert into public.rate_changes
      select * from jsonb_populate_recordset(null::public.rate_changes, coalesce(finance->'rate_changes', '[]'::jsonb));
      insert into public.payments
      select r.*
      from jsonb_array_elements(coalesce(finance->'payments', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.payments,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      if to_regclass('public.finance_customer_branch_moves') is not null and jsonb_typeof(finance->'finance_customer_branch_moves') = 'array' then
        insert into public.finance_customer_branch_moves
        select r.*
        from jsonb_array_elements(finance->'finance_customer_branch_moves') elem,
             lateral jsonb_populate_record(null::public.finance_customer_branch_moves, elem || jsonb_build_object('organization_id', target_org_id)) r
        where exists (select 1 from public.customers c where c.id = r.customer_id)
        on conflict (id) do nothing;
      end if;
      restored := array_append(restored, 'finance');

    elsif key = 'cashbook' then
      cashbook := payload #>'{modules,cashbook}';
      if cashbook is null then continue; end if;
      delete from public.day_closings where organization_id = target_org_id;
      delete from public.account_transfers where organization_id = target_org_id;
      delete from public.cashbook_entries where organization_id = target_org_id;
      delete from public.ledger_accounts where organization_id = target_org_id;

      -- Explicit columns — never rely on record position / populate_record for NOT NULL org id.
      insert into public.ledger_accounts (
        id, organization_id, account_type, name, bank_account_last4, is_default, is_active, created_at, updated_at
      )
      select
        coalesce((elem->>'id')::uuid, gen_random_uuid()),
        target_org_id,
        elem->>'account_type',
        coalesce(nullif(elem->>'name', ''), 'Account'),
        nullif(elem->>'bank_account_last4', ''),
        coalesce((elem->>'is_default')::boolean, false),
        coalesce((elem->>'is_active')::boolean, true),
        coalesce((elem->>'created_at')::timestamptz, now()),
        coalesce((elem->>'updated_at')::timestamptz, now())
      from jsonb_array_elements(coalesce(cashbook->'ledger_accounts', '[]'::jsonb)) elem;

      insert into public.cashbook_entries
      select r.*
      from jsonb_array_elements(coalesce(cashbook->'cashbook_entries', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.cashbook_entries,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      insert into public.account_transfers
      select r.*
      from jsonb_array_elements(coalesce(cashbook->'account_transfers', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.account_transfers,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      insert into public.day_closings
      select r.*
      from jsonb_array_elements(coalesce(cashbook->'day_closings', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.day_closings,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      restored := array_append(restored, 'cashbook');

    elsif key = 'chit' then
      chit := payload #>'{modules,chit}';
      if chit is null then continue; end if;
      -- Child tables first (best-effort; ignore missing tables on older DBs via exception blocks).
      begin delete from public.chit_live_auction_bids b using public.chit_live_auctions a, public.chit_schemes s
        where b.auction_id = a.id and a.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_live_auctions a using public.chit_schemes s
        where a.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.fixed_chit_payments p using public.chit_schemes s
        where p.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.fixed_chit_lifts l using public.chit_schemes s
        where l.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.predefined_chit_payments p using public.chit_schemes s
        where p.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.predefined_chit_schedule p using public.chit_schemes s
        where p.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_security_deposits d using public.chit_schemes s
        where d.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      -- chit_payouts / chit_installments have cycle_id (+ organization_id), not scheme_id.
      begin delete from public.chit_payouts where organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_installments where organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_bids b using public.chit_cycles c, public.chit_schemes s
        where b.cycle_id = c.id and c.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_cycles c using public.chit_schemes s
        where c.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      begin delete from public.chit_enrollments e using public.chit_schemes s
        where e.scheme_id = s.id and s.organization_id = target_org_id; exception when undefined_table then null; end;
      delete from public.chit_schemes where organization_id = target_org_id;
      delete from public.chit_members where organization_id = target_org_id;

      insert into public.chit_members
      select r.*
      from jsonb_array_elements(coalesce(chit->'chit_members', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.chit_members,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      insert into public.chit_schemes
      select r.*
      from jsonb_array_elements(coalesce(chit->'chit_schemes', '[]'::jsonb)) elem,
           lateral jsonb_populate_record(
             null::public.chit_schemes,
             elem || jsonb_build_object('organization_id', target_org_id)
           ) r;
      begin
        insert into public.chit_enrollments
        select r.*
        from jsonb_array_elements(coalesce(chit->'chit_enrollments', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.chit_enrollments,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.chit_cycles
        select r.*
        from jsonb_array_elements(coalesce(chit->'chit_cycles', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.chit_cycles,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.chit_bids
        select * from jsonb_populate_recordset(null::public.chit_bids, coalesce(chit->'chit_bids', '[]'::jsonb));
      exception when undefined_table then null; end;
      begin
        insert into public.chit_installments
        select r.*
        from jsonb_array_elements(coalesce(chit->'chit_installments', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.chit_installments,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.chit_payouts
        select r.*
        from jsonb_array_elements(coalesce(chit->'chit_payouts', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.chit_payouts,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.chit_security_deposits
        select r.*
        from jsonb_array_elements(coalesce(chit->'chit_security_deposits', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.chit_security_deposits,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.predefined_chit_schedule
        select r.*
        from jsonb_array_elements(coalesce(chit->'predefined_chit_schedule', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.predefined_chit_schedule,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.predefined_chit_payments
        select r.*
        from jsonb_array_elements(coalesce(chit->'predefined_chit_payments', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.predefined_chit_payments,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.fixed_chit_lifts
        select r.*
        from jsonb_array_elements(coalesce(chit->'fixed_chit_lifts', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.fixed_chit_lifts,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      begin
        insert into public.fixed_chit_payments
        select r.*
        from jsonb_array_elements(coalesce(chit->'fixed_chit_payments', '[]'::jsonb)) elem,
             lateral jsonb_populate_record(
               null::public.fixed_chit_payments,
               elem || jsonb_build_object('organization_id', target_org_id)
             ) r;
      exception when undefined_table then null; end;
      restored := array_append(restored, 'chit');

    elsif key = 'accounts' then
      accounts := payload #>'{modules,accounts}';
      if accounts is null then continue; end if;
      for company in select * from jsonb_array_elements(coalesce(accounts->'companies', '[]'::jsonb))
      loop
        perform public.restore_accounts_company_from_backup(target_org_id, company);
      end loop;
      restored := array_append(restored, 'accounts');
    end if;
  end loop;

  perform public._ws_backup_toggle_data_triggers(true);
  return jsonb_build_object(
    'ok', true,
    'restored', to_jsonb(restored),
    'actorId', actor_id
  );
  exception when others then
    perform public._ws_backup_toggle_data_triggers(true);
    raise;
  end;
end;
$function$;

notify pgrst, 'reload schema';
