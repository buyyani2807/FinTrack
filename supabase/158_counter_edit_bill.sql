-- 158: Edit a posted sale in place — same voucher, same bill / invoice number.
-- A customer phones in more items after the bill was made: the shop updates that bill instead
-- of making a second one. acc_amend_voucher replaces the sale's ledger lines, GST lines, item
-- lines and stock movements in one transaction, with the same checks as acc_post_voucher.
--
-- Rules
--   * Posted sales only (not cancelled / reversed), in an open period, no e-invoice IRN.
--   * Payments already settled against the bill must still fit the edited total.
--   * A cashier may edit only Counter bills, and only with the supervisor PIN (the same
--     one-time 'void' approval for that bill, consumed here).
--   * Stock is checked again for the new quantities; the bill's own old quantities are
--     released first.
--   * The edit is written to the audit log with the totals before and after.
-- Safe to re-run. No new tables, so workspace backup and restore are unchanged.

-- Cashiers cannot delete voucher details — except the rows of the one bill acc_amend_voucher
-- is replacing (it marks that bill for its own transaction only).
create or replace function public.acc_cashier_guard_voucher_child()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  target_voucher uuid;
begin
  if not public.acc_is_cashier() then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if coalesce(current_setting('myfin.counter_edit_voucher', true), '') = old.voucher_id::text then
      return old;
    end if;
    raise exception 'A cashier cannot delete voucher details';
  end if;
  target_voucher := new.voucher_id;
  if target_voucher is null or not exists (
    select 1 from public.acc_vouchers v
    where v.id = target_voucher and v.source_type = 'pos_counter'
  ) then
    raise exception 'A cashier can only record Counter bills';
  end if;
  return new;
end;
$$;

create or replace function public.acc_amend_voucher(
  input_voucher_id uuid,
  input_narration text,
  input_lines jsonb,
  input_party_id uuid default null,
  input_gst_lines jsonb default null,
  input_item_lines jsonb default null,
  input_reason text default null,
  input_company_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  org_id uuid;
  active_company_id uuid;
  v public.acc_vouchers%rowtype;
  line jsonb;
  line_no integer := 0;
  total_debit numeric := 0;
  total_credit numeric := 0;
  debit_amt numeric;
  credit_amt numeric;
  coa uuid;
  party uuid;
  old_total numeric := 0;
  settled numeric := 0;
  override_id uuid;
  has_irn boolean := false;
begin
  org_id := public.acc_require_owner();
  active_company_id := public.acc_require_company(input_company_id);

  select * into v from public.acc_vouchers
  where id = input_voucher_id and organization_id = org_id and company_id = active_company_id
  for update;
  if v.id is null then raise exception 'Bill not found'; end if;
  if v.status <> 'posted' then raise exception 'Only a posted bill can be edited (this one is %)', v.status; end if;
  if v.voucher_type <> 'sales' then raise exception 'Only sales bills can be edited'; end if;
  perform public.acc_assert_period_open(org_id, v.voucher_date, active_company_id);

  if to_regclass('public.acc_einvoice_payloads') is not null then
    execute 'select exists (select 1 from public.acc_einvoice_payloads where voucher_id = $1 and nullif(trim(coalesce(irn, '''')), '''') is not null and status <> ''cancelled'')'
      into has_irn using v.id;
    if has_irn then raise exception 'This bill has an e-invoice (IRN). Cancel the e-invoice before editing the bill'; end if;
  end if;

  if public.acc_is_cashier() then
    if v.source_type is distinct from 'pos_counter' then
      raise exception 'A cashier can only edit Counter bills';
    end if;
    select o.id into override_id
      from public.acc_counter_overrides o
      where o.requested_by = auth.uid() and o.company_id = active_company_id
        and o.action = 'void' and o.voucher_id = v.id
        and o.used_at is null and o.expires_at > now()
      order by o.approved_at
      limit 1
      for update;
    if override_id is null then
      raise exception 'Editing a Counter bill needs the supervisor PIN';
    end if;
    update public.acc_counter_overrides set used_at = now(), used_voucher_id = v.id where id = override_id;
  end if;

  if input_party_id is not null and not exists (
    select 1 from public.acc_parties p where p.id = input_party_id and p.company_id = active_company_id
  ) then
    raise exception 'Party does not belong to this company';
  end if;
  if jsonb_typeof(input_lines) <> 'array' or jsonb_array_length(input_lines) < 2 then
    raise exception 'A voucher needs at least two lines';
  end if;
  for line in select * from jsonb_array_elements(input_lines)
  loop
    debit_amt := round(coalesce((line->>'debit')::numeric, 0), 2);
    credit_amt := round(coalesce((line->>'credit')::numeric, 0), 2);
    if debit_amt < 0 or credit_amt < 0 then raise exception 'Voucher lines cannot be negative'; end if;
    if debit_amt > 0 and credit_amt > 0 then raise exception 'A voucher line cannot be both debit and credit'; end if;
    if debit_amt = 0 and credit_amt = 0 then raise exception 'Every voucher line needs a debit or a credit'; end if;
    if coalesce(nullif(line->>'coa_id', ''), '') = '' then raise exception 'Every voucher line needs an account'; end if;
    coa := (line->>'coa_id')::uuid;
    if not exists (select 1 from public.acc_coa c where c.id = coa and c.company_id = active_company_id) then
      raise exception 'Account does not belong to this company';
    end if;
    party := nullif(line->>'party_id', '')::uuid;
    if party is not null and not exists (
      select 1 from public.acc_parties p where p.id = party and p.company_id = active_company_id
    ) then
      raise exception 'Party does not belong to this company';
    end if;
    total_debit := total_debit + debit_amt;
    total_credit := total_credit + credit_amt;
  end loop;
  if total_debit <= 0 or total_debit <> total_credit then
    raise exception 'Unbalanced voucher cannot be posted. Debits % · Credits %', total_debit, total_credit;
  end if;

  if jsonb_typeof(input_gst_lines) = 'array' and jsonb_array_length(input_gst_lines) > 0 then
    declare
      gst_cgst numeric := 0;
      gst_sgst numeric := 0;
      gst_igst numeric := 0;
      led_cgst numeric := 0;
      led_sgst numeric := 0;
      led_igst numeric := 0;
    begin
      select
        coalesce(sum(round(coalesce((g->>'cgst_amount')::numeric, 0), 2)), 0),
        coalesce(sum(round(coalesce((g->>'sgst_amount')::numeric, 0), 2)), 0),
        coalesce(sum(round(coalesce((g->>'igst_amount')::numeric, 0), 2)), 0)
      into gst_cgst, gst_sgst, gst_igst
      from jsonb_array_elements(input_gst_lines) g;
      select
        coalesce(sum(case when c.code in ('1140', '2210') then round(coalesce((l->>'debit')::numeric, 0) + coalesce((l->>'credit')::numeric, 0), 2) else 0 end), 0),
        coalesce(sum(case when c.code in ('1141', '2211') then round(coalesce((l->>'debit')::numeric, 0) + coalesce((l->>'credit')::numeric, 0), 2) else 0 end), 0),
        coalesce(sum(case when c.code in ('1142', '2212') then round(coalesce((l->>'debit')::numeric, 0) + coalesce((l->>'credit')::numeric, 0), 2) else 0 end), 0)
      into led_cgst, led_sgst, led_igst
      from jsonb_array_elements(input_lines) l
      join public.acc_coa c on c.id = (l->>'coa_id')::uuid and c.company_id = active_company_id;
      if gst_cgst <> led_cgst or gst_sgst <> led_sgst or gst_igst <> led_igst then
        raise exception 'GST document does not match tax ledgers. CGST % / % · SGST % / % · IGST % / %',
          gst_cgst, led_cgst, gst_sgst, led_sgst, gst_igst, led_igst;
      end if;
    end;
  end if;

  -- Payments linked to this bill (bill-wise settlements) must still fit.
  select coalesce(sum(round(coalesce((s->>'amount')::numeric, 0), 2)), 0) into settled
  from public.acc_vouchers r
  cross join lateral jsonb_array_elements(coalesce(r.settlements, '[]'::jsonb)) s
  where r.company_id = active_company_id and r.status = 'posted'
    and nullif(s->>'invoice_voucher_id', '')::uuid = v.id;
  if settled > total_debit then
    raise exception 'Payments of % are already linked to this bill, more than the edited total %', settled, total_debit;
  end if;

  select coalesce(sum(debit), 0) into old_total from public.acc_voucher_lines where voucher_id = v.id;

  -- Replace the bill's details. The cashier guard allows these deletes for this bill only.
  perform set_config('myfin.counter_edit_voucher', v.id::text, true);
  delete from public.acc_stock_movements where voucher_id = v.id;
  delete from public.acc_voucher_item_lines where voucher_id = v.id;
  delete from public.acc_gst_lines where voucher_id = v.id;
  delete from public.acc_voucher_lines where voucher_id = v.id;
  perform set_config('myfin.counter_edit_voucher', '', true);

  update public.acc_vouchers
    set narration = coalesce(input_narration, narration),
        party_id = input_party_id
    where id = v.id
    returning * into v;

  for line in select * from jsonb_array_elements(input_lines)
  loop
    line_no := line_no + 1;
    insert into public.acc_voucher_lines(organization_id, company_id, voucher_id, line_no, coa_id, party_id, debit, credit, description)
    values (
      org_id, active_company_id, v.id, line_no,
      (line->>'coa_id')::uuid,
      coalesce(nullif(line->>'party_id', '')::uuid, input_party_id),
      round(coalesce((line->>'debit')::numeric, 0), 2),
      round(coalesce((line->>'credit')::numeric, 0), 2),
      coalesce(line->>'description', input_narration)
    );
  end loop;

  if jsonb_typeof(input_gst_lines) = 'array' then
    insert into public.acc_gst_lines(
      organization_id, company_id, voucher_id, line_no, hsn_sac, description, taxable_amount, rate,
      cgst_amount, sgst_amount, igst_amount, supply_type, itc_eligible
    )
    select org_id, active_company_id, v.id,
           coalesce((g->>'line_no')::integer, ordinality::integer),
           nullif(trim(g->>'hsn_sac'), ''),
           coalesce(g->>'description', input_narration),
           round(coalesce((g->>'taxable_amount')::numeric, 0), 2),
           round(coalesce((g->>'rate')::numeric, 0), 2),
           round(coalesce((g->>'cgst_amount')::numeric, 0), 2),
           round(coalesce((g->>'sgst_amount')::numeric, 0), 2),
           round(coalesce((g->>'igst_amount')::numeric, 0), 2),
           coalesce(nullif(g->>'supply_type', ''), 'none'),
           coalesce((g->>'itc_eligible')::boolean, true)
    from jsonb_array_elements(input_gst_lines) with ordinality as t(g, ordinality);
  end if;

  if jsonb_typeof(input_item_lines) = 'array' and jsonb_array_length(input_item_lines) > 0 then
    perform public.acc_apply_voucher_item_lines(org_id, active_company_id, v, input_item_lines);
  end if;

  perform public.acc_write_audit(org_id, 'voucher', v.id, 'amend',
    jsonb_build_object('total', old_total),
    jsonb_build_object('voucher_number', v.voucher_number, 'total', total_debit),
    coalesce(nullif(trim(coalesce(input_reason, '')), ''), 'Bill edited'), active_company_id);
  return v.id;
end;
$$;

revoke all on function public.acc_amend_voucher(uuid, text, jsonb, uuid, jsonb, jsonb, text, uuid) from public, anon;
grant execute on function public.acc_amend_voucher(uuid, text, jsonb, uuid, jsonb, jsonb, text, uuid) to authenticated;

notify pgrst, 'reload schema';
