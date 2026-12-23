-- Scratch-database test for 164_counter_bill_short_stock.sql (local Postgres with all migrations applied).
-- Creates a test shop inside one transaction and rolls everything back. Do NOT run on production.
\set ON_ERROR_STOP 1
begin;
insert into public.organizations(id, name) values ('00000000-0000-0000-0000-0000000000a1', 'Ruchi');
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000b1', 'owner@x.in'), ('00000000-0000-0000-0000-0000000000b2', 'cashier@x.in');
insert into public.profiles(id, organization_id, full_name, role) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Owner', 'owner'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'Rajesh', 'accounts');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select public.acc_create_company('Ruchi Rice Mart', '2026-04-01', 4, null) as company \gset
select set_config('request.headers', json_build_object('x-acc-company-id', :'company')::text, false);
insert into public.acc_user_roles(organization_id, user_id, role) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2', 'cashier');
insert into acc_user_company_access(organization_id, user_id, company_id) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2', :'company');
select public.acc_upsert_item(null, 'product', 'Oil', 'OIL', null, 'Nos', null, 100, 80, 0, null, 2, '2026-04-01', 0, true, null, null, null, null, null, null, :'company') as oil \gset
select id as sales from acc_coa where company_id = :'company' and group_type = 'income' order by code limit 1 \gset
select id as cash from acc_coa where company_id = :'company' and account_type = 'cash' order by code limit 1 \gset
create function pg_temp.sell(src text, qty numeric, company uuid, cash uuid, sales uuid, oil uuid) returns uuid language sql as $f$
  select public.acc_post_voucher('sales', (timezone('Asia/Kolkata', now()))::date, 'Sale',
    jsonb_build_array(jsonb_build_object('coa_id', cash, 'debit', qty * 100, 'credit', 0), jsonb_build_object('coa_id', sales, 'debit', 0, 'credit', qty * 100)),
    null, 'accounts', src, null, company, null, null,
    jsonb_build_array(jsonb_build_object('item_id', oil, 'quantity', qty, 'rate', 100, 'amount', qty * 100, 'unit', 'Nos')), null)
$f$;
\echo 'Cashier bills 5 with 2 on hand: expect stock -3'
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
select pg_temp.sell('pos_counter', 5, :'company', :'cash', :'sales', :'oil') as bill \gset
select 'on hand', public.acc_item_on_hand('00000000-0000-0000-0000-0000000000a1', :'company', :'oil');
\echo 'Bills again at -3: expect -4'
select pg_temp.sell('pos_counter', 1, :'company', :'cash', :'sales', :'oil') is not null as posted;
select 'on hand', public.acc_item_on_hand('00000000-0000-0000-0000-0000000000a1', :'company', :'oil');
\echo 'Owner edits the first bill from 5 to 6: expect -5'
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select public.acc_amend_voucher(:'bill', 'Sale', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 600, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 600)), null, null,
  jsonb_build_array(jsonb_build_object('item_id', :'oil', 'quantity', 6, 'rate', 100, 'amount', 600, 'unit', 'Nos')), null, :'company') = :'bill' as same_bill;
select 'on hand', public.acc_item_on_hand('00000000-0000-0000-0000-0000000000a1', :'company', :'oil');
\echo 'Normal sale invoice and stock adjustment: expect Insufficient stock twice'
\set ON_ERROR_STOP 0
savepoint s1;
select pg_temp.sell(null, 1, :'company', :'cash', :'sales', :'oil');
rollback to savepoint s1;
select public.acc_adjust_stock(:'oil', current_date, -1, 'Damaged', :'company');
rollback to savepoint s1;
\echo 'Cancel the first bill: expect +1'
select public.acc_cancel_voucher(:'bill', 'test') is null as cancelled;
select 'on hand', public.acc_item_on_hand('00000000-0000-0000-0000-0000000000a1', :'company', :'oil');
rollback;
