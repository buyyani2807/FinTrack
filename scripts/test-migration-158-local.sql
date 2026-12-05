-- Scratch-database test for 158_counter_edit_bill.sql (local Postgres with all migrations applied).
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
insert into public.acc_parties(id, organization_id, company_id, party_type, name) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', :'company', 'customer', 'PADMAVATHI MESS');
select public.acc_upsert_item(null, 'product', 'Rice', 'RICE', null, 'Kg', null, 60, 50, 0, null, 100, '2026-04-01', 0, true, null, null, null, null, null, null, :'company') as rice \gset
select public.acc_upsert_item(null, 'product', 'Oil', 'OIL', null, 'Nos', null, 140, 120, 0, null, 50, '2026-04-01', 0, true, null, null, null, null, null, null, :'company') as oil \gset
select id as ar from acc_coa where company_id = :'company' and account_type = 'receivable' order by code limit 1 \gset
select id as sales from acc_coa where company_id = :'company' and group_type = 'income' order by code limit 1 \gset
select id as cash from acc_coa where company_id = :'company' and account_type = 'cash' order by code limit 1 \gset
-- Original bill: 5 Kg rice on khata = 300
select public.acc_post_voucher('sales', (timezone('Asia/Kolkata', now()))::date, 'Counter sale · Till 1 · Khata · PADMAVATHI MESS',
  jsonb_build_array(jsonb_build_object('coa_id', :'ar', 'party_id', '00000000-0000-0000-0000-0000000000c1', 'debit', 300, 'credit', 0),
                    jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 300)),
  '00000000-0000-0000-0000-0000000000c1', 'accounts', 'pos_counter', null, :'company', null, null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 5, 'rate', 60, 'amount', 300, 'unit', 'Kg')), null) as bill \gset
select voucher_number as number_before from acc_vouchers where id = :'bill' \gset
\echo 'before:' :number_before
select 'stock rice before edit', sum(quantity_delta) from acc_stock_movements where item_id = :'rice';
-- Customer phones for more: 5 Kg rice + 2 oil = 580, now paid in cash
select public.acc_amend_voucher(:'bill', 'Counter sale · Till 1 · Cash · PADMAVATHI MESS',
  jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 580, 'credit', 0),
                    jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 580)),
  '00000000-0000-0000-0000-0000000000c1', null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 5, 'rate', 60, 'amount', 300, 'unit', 'Kg'),
                    jsonb_build_object('item_id', :'oil', 'quantity', 2, 'rate', 140, 'amount', 280, 'unit', 'Nos')),
  'Customer added items', :'company');
select 'same number', voucher_number = :'number_before', status, narration from acc_vouchers where id = :'bill';
select 'lines', count(*), sum(debit) from acc_voucher_lines where voucher_id = :'bill';
select 'item lines', count(*) from acc_voucher_item_lines where voucher_id = :'bill';
select 'stock rice', sum(quantity_delta) from acc_stock_movements where item_id = :'rice';
select 'stock oil', sum(quantity_delta) from acc_stock_movements where item_id = :'oil';
select 'audit', action from acc_audit_log where entity_id = :'bill' and action = 'amend';
-- Cashier: no PIN -> refused
insert into acc_user_company_access(organization_id, user_id, company_id) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2', :'company');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false);
\set ON_ERROR_STOP 0
savepoint s1;
select public.acc_amend_voucher(:'bill', 'x', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 60, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 60)), null, null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 1, 'rate', 60, 'amount', 60, 'unit', 'Kg')), null, :'company');
rollback to savepoint s1;
-- Cashier with a supervisor approval for this bill -> allowed (deletes go through the guard)
insert into acc_counter_overrides(organization_id, company_id, action, voucher_id, requested_by, expires_at)
  values ('00000000-0000-0000-0000-0000000000a1', :'company', 'void', :'bill', '00000000-0000-0000-0000-0000000000b2', now() + interval '2 minutes');
select 'cashier edit', public.acc_amend_voucher(:'bill', 'Counter sale · Till 1 · Cash', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 60, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 60)), null, null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 1, 'rate', 60, 'amount', 60, 'unit', 'Kg')), null, :'company') = :'bill';
select 'stock rice after cashier edit', sum(quantity_delta) from acc_stock_movements where item_id = :'rice';
select 'stock oil after cashier edit', sum(quantity_delta) from acc_stock_movements where item_id = :'oil';
select 'override used', used_at is not null from acc_counter_overrides where voucher_id = :'bill';
-- Same approval cannot be used twice
savepoint s2;
select public.acc_amend_voucher(:'bill', 'x', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 120, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 120)), null, null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 2, 'rate', 60, 'amount', 120, 'unit', 'Kg')), null, :'company');
rollback to savepoint s2;
-- Cashier still cannot delete voucher details directly
savepoint s3;
delete from acc_voucher_lines where voucher_id = :'bill';
rollback to savepoint s3;
-- Owner: a linked payment larger than the new total is refused
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
select public.acc_amend_voucher(:'bill', 'Khata', jsonb_build_array(jsonb_build_object('coa_id', :'ar', 'party_id', '00000000-0000-0000-0000-0000000000c1', 'debit', 300, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 300)), '00000000-0000-0000-0000-0000000000c1', null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 5, 'rate', 60, 'amount', 300, 'unit', 'Kg')), null, :'company');
select public.acc_post_voucher('receipt', (timezone('Asia/Kolkata', now()))::date, 'Paid', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 200, 'credit', 0), jsonb_build_object('coa_id', :'ar', 'party_id', '00000000-0000-0000-0000-0000000000c1', 'debit', 0, 'credit', 200)),
  '00000000-0000-0000-0000-0000000000c1', null, null, null, :'company', null, null, null, jsonb_build_array(jsonb_build_object('invoice_voucher_id', :'bill', 'amount', 200)));
savepoint s4;
select public.acc_amend_voucher(:'bill', 'Khata', jsonb_build_array(jsonb_build_object('coa_id', :'ar', 'party_id', '00000000-0000-0000-0000-0000000000c1', 'debit', 120, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 120)), '00000000-0000-0000-0000-0000000000c1', null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 2, 'rate', 60, 'amount', 120, 'unit', 'Kg')), null, :'company');
rollback to savepoint s4;
-- More stock than on hand is refused
savepoint s5;
select public.acc_amend_voucher(:'bill', 'Khata', jsonb_build_array(jsonb_build_object('coa_id', :'ar', 'party_id', '00000000-0000-0000-0000-0000000000c1', 'debit', 60000, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 60000)), '00000000-0000-0000-0000-0000000000c1', null,
  jsonb_build_array(jsonb_build_object('item_id', :'rice', 'quantity', 1000, 'rate', 60, 'amount', 60000, 'unit', 'Kg')), null, :'company');
rollback to savepoint s5;
-- Cancelled bills cannot be edited
select public.acc_cancel_voucher(:'bill', 'test') is null as cancelled;
select public.acc_amend_voucher(:'bill', 'x', jsonb_build_array(jsonb_build_object('coa_id', :'cash', 'debit', 60, 'credit', 0), jsonb_build_object('coa_id', :'sales', 'debit', 0, 'credit', 60)), null, null, null, null, :'company');
rollback;
