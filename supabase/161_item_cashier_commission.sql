-- 161: Cashier commission per item.
-- Apply after 160. Safe to re-run. The app keeps working before this is applied
-- (commission fields stay hidden until the columns exist).
--
-- Business rule (pilot request, 7 Dec 2026): the owner pays the person running the
-- shop (the cashier) a commission on what they sell, set per item because margins
-- differ by item. Each item has either
--   * a percentage of the sale value (taxable value: after discount, before GST), or
--   * a fixed amount per unit sold (per the item's stock unit; loose kg sold from a
--     25 kg bag counts as 0.2 bag), or
--   * no commission.
--
-- The rate in force when a bill is made is copied onto each bill line, so a rate
-- changed later does not alter commission already earned. Lines saved before this
-- migration have no copy; reports fall back to the item's current rate for them.
--
-- Optional feature, off by default: the owner turns on "Pay cashiers commission per item"
-- under Inventory › Settings (acc_inventory_settings.cashier_commission_enabled, per company).
-- While it is off, commission fields and reports are hidden and an item's commission can be
-- cleared but not set. Rates already saved stay in place and are hidden, not deleted, so
-- switching it back on shows past commission unchanged.
--
-- Only the business owner can set commission or flip the switch (cashiers already cannot
-- write items; accountants can edit items but not commission).

alter table public.acc_inventory_settings
  add column if not exists cashier_commission_enabled boolean not null default false;

comment on column public.acc_inventory_settings.cashier_commission_enabled is
  'Per-company switch for cashier commission per item. Off by default.';

alter table public.acc_items
  add column if not exists commission_type text,
  add column if not exists commission_value numeric(18,4);

alter table public.acc_voucher_item_lines
  add column if not exists commission_type text,
  add column if not exists commission_value numeric(18,4);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'acc_items_commission_check') then
    alter table public.acc_items
      add constraint acc_items_commission_check check (
        (commission_type is null and commission_value is null)
        or (commission_type = 'percent' and commission_value > 0 and commission_value <= 100)
        or (commission_type = 'fixed' and commission_value > 0)
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'acc_voucher_item_lines_commission_check') then
    alter table public.acc_voucher_item_lines
      add constraint acc_voucher_item_lines_commission_check check (
        commission_type is null
        or (commission_type = 'none' and commission_value is null)
        or (commission_type = 'percent' and commission_value > 0 and commission_value <= 100)
        or (commission_type = 'fixed' and commission_value > 0)
      );
  end if;
end $$;

comment on column public.acc_items.commission_type is
  'Cashier commission on this item: percent (of taxable sale value) or fixed (amount per stock unit). Null = none.';
comment on column public.acc_items.commission_value is
  'Percent (0-100] or amount per unit, matching commission_type.';
comment on column public.acc_voucher_item_lines.commission_type is
  'Item commission copied when the line was saved: percent, fixed or none. Null = saved before commission existed.';
comment on column public.acc_voucher_item_lines.commission_value is
  'Commission rate copied from the item when the line was saved.';

-- Copy the item's rate onto each new bill line. A line that already carries a rate
-- (e.g. a workspace restore) keeps it.
create or replace function public.acc_voucher_item_line_commission_snapshot()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  item_type text;
  item_value numeric(18,4);
begin
  if new.commission_type is not null then
    return new;
  end if;
  if new.item_id is not null then
    select i.commission_type, i.commission_value into item_type, item_value
    from public.acc_items i
    where i.id = new.item_id;
  end if;
  if item_type in ('percent', 'fixed') and coalesce(item_value, 0) > 0 then
    new.commission_type := item_type;
    new.commission_value := item_value;
  else
    new.commission_type := 'none';
    new.commission_value := null;
  end if;
  return new;
end;
$$;

drop trigger if exists acc_voucher_item_line_commission_snapshot on public.acc_voucher_item_lines;
create trigger acc_voucher_item_line_commission_snapshot
  before insert on public.acc_voucher_item_lines
  for each row execute function public.acc_voucher_item_line_commission_snapshot();

create or replace function public.acc_set_cashier_commission_enabled(
  input_enabled boolean,
  input_company_id uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  org_id uuid;
  active_company_id uuid;
  previous boolean;
begin
  org_id := public.acc_require_admin();
  active_company_id := public.acc_require_company(input_company_id);
  select cashier_commission_enabled into previous from public.acc_inventory_settings
  where company_id = active_company_id and organization_id = org_id;

  insert into public.acc_inventory_settings (company_id, organization_id, cashier_commission_enabled, updated_at, updated_by)
  values (active_company_id, org_id, coalesce(input_enabled, false), now(), auth.uid())
  on conflict (company_id) do update
    set cashier_commission_enabled = excluded.cashier_commission_enabled,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  perform public.acc_write_audit(
    org_id, 'inventory_settings', active_company_id, 'update',
    jsonb_build_object('cashier_commission_enabled', coalesce(previous, false)),
    jsonb_build_object('cashier_commission_enabled', coalesce(input_enabled, false)),
    null, active_company_id
  );
end;
$$;

create or replace function public.acc_set_item_commission(
  input_item_id uuid,
  input_commission_type text default null,
  input_commission_value numeric default null,
  input_company_id uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  org_id uuid;
  active_company_id uuid;
  item public.acc_items%rowtype;
  next_type text;
  next_value numeric(18,4);
begin
  org_id := public.acc_require_admin();
  active_company_id := public.acc_require_company(input_company_id);
  next_type := nullif(lower(trim(coalesce(input_commission_type, ''))), '');
  if next_type = 'none' then next_type := null; end if;
  next_value := case when next_type is null then null else round(input_commission_value, 4) end;

  if next_type is not null and next_type not in ('percent', 'fixed') then
    raise exception 'Commission type must be percent or fixed';
  end if;
  if next_type is not null and (next_value is null or next_value <= 0) then
    raise exception 'Commission must be greater than zero (or choose No commission)';
  end if;
  if next_type = 'percent' and next_value > 100 then
    raise exception 'Commission percent cannot be more than 100';
  end if;

  if next_type is not null and not coalesce((
    select s.cashier_commission_enabled from public.acc_inventory_settings s
    where s.company_id = active_company_id and s.organization_id = org_id
  ), false) then
    raise exception 'Turn on cashier commission in Inventory › Settings first';
  end if;

  select * into item from public.acc_items
  where id = input_item_id and organization_id = org_id and company_id = active_company_id;
  if item.id is null then raise exception 'Item not found'; end if;
  if item.commission_type is not distinct from next_type
     and item.commission_value is not distinct from next_value then
    return;
  end if;

  update public.acc_items
  set commission_type = next_type, commission_value = next_value, updated_at = now()
  where id = item.id;

  perform public.acc_write_audit(
    org_id, 'item', item.id, 'update',
    jsonb_build_object('commission_type', item.commission_type, 'commission_value', item.commission_value),
    jsonb_build_object('commission_type', next_type, 'commission_value', next_value),
    null, active_company_id
  );
end;
$$;

revoke all on function public.acc_voucher_item_line_commission_snapshot() from public, anon, authenticated;
grant execute on function public.acc_set_item_commission(uuid, text, numeric, uuid) to authenticated;
grant execute on function public.acc_set_cashier_commission_enabled(boolean, uuid) to authenticated;

notify pgrst, 'reload schema';
