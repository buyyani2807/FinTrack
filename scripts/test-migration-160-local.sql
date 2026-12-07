-- Scratch-database test for 160_finance_branches.sql (local Postgres with all migrations applied).
-- Creates a test business inside one transaction and rolls everything back. Do NOT run on production.
-- Each check prints "ok <name>" or "FAIL <name>".
\set ON_ERROR_STOP 1
begin;
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;

create temp table results(name text, ok boolean);
grant all on results to public;
create or replace function pg_temp.expect_error(sql text, needle text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return position(lower(needle) in lower(sqlerrm)) > 0;
end;
$$;
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid::text, false);
end;
$$;

insert into public.organizations(id, name) values ('00000000-0000-0000-0000-00000000aa01', 'Branch Test Finance');
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-00000000bb01', 'owner@t.in'),
  ('00000000-0000-0000-0000-00000000bb02', 'manager@t.in'),
  ('00000000-0000-0000-0000-00000000bb03', 'agent@t.in'),
  ('00000000-0000-0000-0000-00000000bb04', 'partner-branch@t.in'),
  ('00000000-0000-0000-0000-00000000bb05', 'partner-all@t.in');
insert into public.profiles(id, organization_id, full_name, role) values
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-00000000aa01', 'Owner', 'owner'),
  ('00000000-0000-0000-0000-00000000bb03', '00000000-0000-0000-0000-00000000aa01', 'Agent', 'staff'),
  ('00000000-0000-0000-0000-00000000bb04', '00000000-0000-0000-0000-00000000aa01', 'Partner B', 'finance_partner'),
  ('00000000-0000-0000-0000-00000000bb05', '00000000-0000-0000-0000-00000000aa01', 'Partner All', 'finance_partner');

-- Owner: a customer before any branch exists lands in Main branch
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb01');
select public.create_finance_account('Main Customer', '9000000001', 'Kukatpally', 'daily', current_date - 10, 10000, 9000, 100, null, null, 0, 'cash', 9000, 0) as main_acc \gset
select id as main_branch from public.finance_branches where organization_id = '00000000-0000-0000-0000-00000000aa01' and is_main \gset
insert into results select 'new customer goes to Main branch', (select c.branch_id = :'main_branch' from finance_accounts a join customers c on c.id = a.customer_id where a.id = :'main_acc');

select public.finance_save_branch(null, 'KPHB', 'kphb', 'KPHB Colony', '9100000000', true) as b2 \gset
insert into results select 'branch code saved upper-case', (select code = 'KPHB' from finance_branches where id = :'b2');
insert into results select 'duplicate branch name refused', pg_temp.expect_error(format($q$select public.finance_save_branch(null, ' kphb ')$q$), 'already exists');
insert into results select 'Main branch cannot be switched off', pg_temp.expect_error(format($q$select public.finance_save_branch(%L, 'Main branch', null, null, null, false)$q$, :'main_branch'), 'cannot be switched off');

select public.create_finance_account('Branch Customer', '9000000002', 'KPHB', 'daily', current_date - 10, 5000, 4500, 50, null, null, 0, 'cash', 4500, 0, :'b2') as b2_acc \gset
insert into results select 'owner picks the branch', (select c.branch_id = :'b2' from finance_accounts a join customers c on c.id = a.customer_id where a.id = :'b2_acc');

-- Branch manager for KPHB (created the way the API does: profile row with branch)
insert into public.profiles(id, organization_id, full_name, role, finance_branch_id) values
  ('00000000-0000-0000-0000-00000000bb02', '00000000-0000-0000-0000-00000000aa01', 'Manager', 'branch_manager', :'b2');
select public.finance_set_member_branch('00000000-0000-0000-0000-00000000bb04', :'b2');
select public.finance_set_member_branch('00000000-0000-0000-0000-00000000bb03', :'b2');
insert into results select 'manager needs a branch', pg_temp.expect_error($q$select public.finance_set_member_branch('00000000-0000-0000-0000-00000000bb02', null)$q$, 'needs a branch');

-- Manager: reads only KPHB (under RLS)
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb02');
set role authenticated;
insert into results select 'manager sees only branch customers', (select count(*) = 1 and bool_and(full_name = 'Branch Customer') from customers);
insert into results select 'manager sees only branch accounts', (select count(*) = 1 from finance_accounts);
insert into results select 'manager sees the branch list', (select count(*) = 2 from finance_branches);
reset role;

-- Manager: writes inside the branch only
select public.create_finance_account('Manager Customer', '9000000003', 'KPHB', 'monthly', current_date, null, null, null, 20000, 2, 0, 'cash', 20000, 0) as mgr_acc \gset
insert into results select 'manager adds to own branch by default', (select c.branch_id = :'b2' from finance_accounts a join customers c on c.id = a.customer_id where a.id = :'mgr_acc');
insert into results select 'manager cannot add to another branch', pg_temp.expect_error(format($q$select public.create_finance_account('X', '1', '', 'daily', current_date, 100, 90, 1, null, null, 0, 'cash', 90, 0, %L)$q$, :'main_branch'), 'own branch');
select public.record_finance_payment(:'b2_acc', current_date, 'cash', 50, 0, 0, 0, '', '', 50, 0) as mgr_pay \gset
insert into results select 'manager records a payment in branch', (select count(*) = 1 from payments where id = :'mgr_pay');
insert into results select 'manager cannot collect another branch', pg_temp.expect_error(format($q$select public.record_finance_payment(%L, current_date, 'cash', 100, 0, 0, 0, '', '', 100, 0)$q$, :'main_acc'), 'another branch');
insert into results select 'manager cannot change another branch status', pg_temp.expect_error(format($q$select public.set_finance_account_status(%L, 'closed', 'x')$q$, :'main_acc'), 'another branch');
insert into results select 'manager cannot reorder another branch', pg_temp.expect_error(format($q$select public.set_collection_order(array[%L, %L]::uuid[])$q$, :'b2_acc', :'main_acc'), 'another branch');
insert into results select 'manager cannot delete accounts', pg_temp.expect_error(format($q$select public.delete_finance_account(%L)$q$, :'b2_acc'), 'only a financier');
insert into results select 'manager cannot move customers', pg_temp.expect_error(format($q$select public.finance_move_customer_branch((select customer_id from finance_accounts where id = %L), %L)$q$, :'b2_acc', :'main_branch'), 'only the owner');
insert into results select 'manager cannot manage branches', pg_temp.expect_error($q$select public.finance_save_branch(null, 'Sneaky')$q$, 'only the owner');
insert into results select 'manager cannot edit a customer row directly', pg_temp.expect_error(format($q$update customers set full_name = 'x' where id = (select customer_id from finance_accounts where id = %L)$q$, :'main_acc'), 'another branch');

-- Agent limited to KPHB
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb01');
insert into results select 'agent cannot take another branch customer', pg_temp.expect_error(format($q$select public.assign_collection_agent(%L, '00000000-0000-0000-0000-00000000bb03')$q$, :'main_acc'), 'another branch');
select public.assign_collection_agent(:'b2_acc', '00000000-0000-0000-0000-00000000bb03');
insert into results select 'agent takes own branch customer', (select collection_agent_id = '00000000-0000-0000-0000-00000000bb03' from finance_accounts where id = :'b2_acc');
insert into results select 'agent branch change blocked while assigned elsewhere', pg_temp.expect_error(format($q$select public.finance_set_member_branch('00000000-0000-0000-0000-00000000bb03', %L)$q$, :'main_branch'), 'other branches');

-- Partners
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb04');
insert into results select 'branch partner is not a business-wide partner', not public.is_finance_partner();
set role authenticated;
insert into results select 'branch partner reads only branch customers', (select count(*) = 2 from customers);
insert into results select 'branch partner reads only branch payments', (select count(*) = 1 from payments);
insert into results select 'branch partner reads no cashbook', (select count(*) = 0 from cashbook_entries);
reset role;
insert into results select 'branch partner cannot write', pg_temp.expect_error(format($q$select public.create_finance_account('X', '1', '', 'daily', current_date, 100, 90, 1, null, null, 0, 'cash', 90, 0)$q$), 'only a financier');
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb05');
set role authenticated;
insert into results select 'unrestricted partner reads all customers', (select count(*) = 3 from customers);
reset role;

-- Owner moves a customer; history kept; agent of the old branch unassigned
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb01');
select public.finance_move_customer_branch((select customer_id from finance_accounts where id = :'b2_acc'), :'main_branch', 'Shifted house');
insert into results select 'move changes the branch', (select c.branch_id = :'main_branch' from finance_accounts a join customers c on c.id = a.customer_id where a.id = :'b2_acc');
insert into results select 'move is logged', (select count(*) = 1 and bool_and(note = 'Shifted house' and from_branch_id = :'b2' and to_branch_id = :'main_branch') from finance_customer_branch_moves);
insert into results select 'move unassigns the old-branch agent', (select collection_agent_id is null from finance_accounts where id = :'b2_acc');
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb02');
insert into results select 'manager loses the moved customer', pg_temp.expect_error(format($q$select public.record_finance_payment(%L, current_date, 'cash', 50, 0, 0, 0, '', '', 50, 0)$q$, :'b2_acc'), 'another branch');

-- Owner is never limited
select pg_temp.as_user('00000000-0000-0000-0000-00000000bb01');
select public.record_finance_payment(:'main_acc', current_date, 'cash', 100, 0, 0, 0, '', '', 100, 0);
insert into results select 'owner collects in any branch', (select count(*) = 1 from payments where finance_account_id = :'main_acc');

select case when ok then 'ok   ' else 'FAIL ' end || name from results;
select count(*) filter (where ok) || ' passed, ' || count(*) filter (where not ok) || ' failed' from results;
rollback;
