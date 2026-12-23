-- 164: Counter (POS) bills post even when an item is out of stock or short.
-- The till shows the short-stock warning; the sale is recorded and stock goes below zero until a
-- purchase or stock correction is entered. Covers new bills, edited bills (acc_amend_voucher) and
-- bills synced after working offline.
--
-- Unchanged: every other sale, purchase return, challan and adjustment still follows
-- Inventory > Settings > "Allow negative stock". The function below is the one from 081 with only
-- the stock check changed.
-- Safe to re-run. No new tables, so workspace backup and restore are unchanged.

create or replace function public.acc_apply_voucher_item_lines(
  input_org_id uuid,
  input_company_id uuid,
  input_voucher public.acc_vouchers,
  input_lines jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  line jsonb;
  idx integer := 0;
  item public.acc_items%rowtype;
  qty numeric(18,3);
  rate numeric(18,2);
  amount numeric(18,2);
  discount numeric(18,2);
  line_id uuid;
  delta numeric(18,3);
  reason_text text;
  stock_sign integer;
  v_item_type text;
  v_item_name text;
  v_item_sku text;
  v_unit text;
  source_line uuid;
  source_doc_type text;
  source_doc_status text;
  source_item uuid;
  source_pending numeric(18,3);
  skip_stock boolean;
begin
  if jsonb_typeof(input_lines) <> 'array' or jsonb_array_length(input_lines) = 0 then
    raise exception 'At least one item line is required';
  end if;
  if input_voucher.voucher_type not in ('sales', 'purchase', 'credit_note', 'debit_note') then
    raise exception 'Item lines are only supported on sales, purchase, credit note and debit note vouchers';
  end if;
  if exists (
    select 1 from public.acc_voucher_item_lines
    where voucher_id = input_voucher.id and organization_id = input_org_id and company_id = input_company_id
  ) then
    raise exception 'Item lines already exist for this voucher';
  end if;

  reason_text := case input_voucher.voucher_type
    when 'sales' then 'sale'
    when 'purchase' then 'purchase'
    when 'credit_note' then 'sales_return'
    else 'purchase_return'
  end;
  stock_sign := case when input_voucher.voucher_type in ('purchase', 'credit_note') then 1 else -1 end;

  for line in select value from jsonb_array_elements(input_lines)
  loop
    idx := idx + 1;
    qty := coalesce((line->>'quantity')::numeric, 0);
    rate := coalesce((line->>'rate')::numeric, 0);
    amount := coalesce((line->>'amount')::numeric, round(qty * rate, 2));
    discount := coalesce((line->>'discount_amount')::numeric, 0);
    if qty <= 0 then raise exception 'Item quantity must be greater than zero'; end if;
    if rate < 0 or amount < 0 then raise exception 'Item rate/amount cannot be negative'; end if;
    if discount < 0 then raise exception 'Discount cannot be negative on line %', idx; end if;
    if discount > amount then raise exception 'Discount cannot exceed the line amount on line %', idx; end if;

    item := null;
    if nullif(line->>'item_id', '') is not null then
      select * into item from public.acc_items
      where id = (line->>'item_id')::uuid
        and organization_id = input_org_id and company_id = input_company_id;
      if item.id is null then raise exception 'Item not found on line %', idx; end if;
      if item.is_active is false then raise exception 'Inactive item cannot be used on new vouchers'; end if;
    end if;

    v_item_name := coalesce(nullif(trim(coalesce(item.name, '')), ''), nullif(trim(coalesce(line->>'item_name', '')), ''));
    if v_item_name is null then
      raise exception 'Item name is required on line %', idx;
    end if;
    v_item_sku := coalesce(nullif(trim(coalesce(item.sku, '')), ''), nullif(trim(coalesce(line->>'item_sku', '')), ''));
    v_item_type := coalesce(
      nullif(trim(coalesce(item.item_type, '')), ''),
      nullif(trim(coalesce(line->>'item_type', '')), ''),
      'product'
    );
    v_unit := coalesce(
      nullif(trim(coalesce(line->>'unit', '')), ''),
      nullif(trim(coalesce(item.unit, '')), ''),
      'Nos'
    );

    source_line := nullif(line->>'source_document_line_id', '')::uuid;
    source_doc_type := null;
    source_doc_status := null;
    source_item := null;
    if source_line is not null then
      select d.doc_type, d.status, l.item_id into source_doc_type, source_doc_status, source_item
      from public.acc_trade_document_lines l
      join public.acc_trade_documents d on d.id = l.document_id
      where l.id = source_line and l.organization_id = input_org_id and l.company_id = input_company_id;
      if source_doc_type is null then raise exception 'Source document line not found on line %', idx; end if;
      if source_doc_status = 'cancelled' then raise exception 'Source document on line % is cancelled', idx; end if;
      if not (
        (input_voucher.voucher_type = 'sales' and source_doc_type in ('quotation', 'sales_order', 'delivery_challan'))
        or (input_voucher.voucher_type = 'purchase' and source_doc_type in ('purchase_order', 'goods_receipt'))
      ) then
        raise exception 'Line % cannot be billed from a %', idx, replace(source_doc_type, '_', ' ');
      end if;
    end if;
    skip_stock := source_line is not null
      and source_item is not distinct from item.id
      and (
        (input_voucher.voucher_type = 'sales' and source_doc_type = 'delivery_challan')
        or (input_voucher.voucher_type = 'purchase' and source_doc_type = 'goods_receipt')
      );
    if skip_stock then
      select l.quantity - coalesce((
        select sum(vil.quantity) from public.acc_voucher_item_lines vil
        join public.acc_vouchers v on v.id = vil.voucher_id and v.status = 'posted'
        where vil.source_document_line_id = l.id
      ), 0) into source_pending
      from public.acc_trade_document_lines l where l.id = source_line;
      if round(qty - source_pending, 3) > 0 then
        raise exception 'Line % bills % but only % is left to bill on that %', idx, qty, source_pending, replace(source_doc_type, '_', ' ');
      end if;
    end if;

    insert into public.acc_voucher_item_lines (
      organization_id, company_id, voucher_id, line_no, item_id, item_name, item_sku, item_type, unit,
      quantity, rate, amount, discount_amount, gst_rate, hsn_sac, taxable_amount, cgst_amount, sgst_amount, igst_amount,
      source_document_line_id
    ) values (
      input_org_id, input_company_id, input_voucher.id, idx,
      item.id,
      v_item_name,
      v_item_sku,
      v_item_type,
      v_unit,
      qty, rate, amount, discount,
      coalesce((line->>'gst_rate')::numeric, item.gst_rate, 0),
      coalesce(nullif(trim(coalesce(line->>'hsn_sac', '')), ''), item.hsn_sac),
      coalesce((line->>'taxable_amount')::numeric, amount - discount),
      coalesce((line->>'cgst_amount')::numeric, 0),
      coalesce((line->>'sgst_amount')::numeric, 0),
      coalesce((line->>'igst_amount')::numeric, 0),
      source_line
    ) returning id into line_id;

    if v_item_type = 'product' and item.id is not null and not skip_stock then
      delta := stock_sign * qty;
      -- Counter sales are never refused for short stock: the till has already warned the cashier.
      if not (input_voucher.voucher_type = 'sales' and coalesce(input_voucher.source_type, '') = 'pos_counter') then
        perform public.acc_assert_stock_available_on(input_org_id, input_company_id, item.id, delta, input_voucher.voucher_date);
      end if;
      insert into public.acc_stock_movements (
        organization_id, company_id, item_id, movement_date, quantity_delta, reason, note,
        voucher_id, voucher_item_line_id, voucher_number, created_by
      ) values (
        input_org_id, input_company_id, item.id, input_voucher.voucher_date, delta, reason_text, null,
        input_voucher.id, line_id, input_voucher.voucher_number, auth.uid()
      );
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
