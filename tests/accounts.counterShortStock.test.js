import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { counterOversellText } from "../src/features/accounts/model/counterBillMath.js";
import { emptyCounterSettings, readCounterSettings, saveCounterSettings } from "../src/features/accounts/model/counterSettings.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const KEY = "fintrack-accounts-counter-settings-v1:co-1";

function withStorage(initial, run) {
  const store = new Map(Object.entries(initial));
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) },
  });
  try { run(store); } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
}

test("short stock warns by default, including on tills that saved the old default", () => {
  assert.equal(emptyCounterSettings().blockOversell, false);
  withStorage({ [KEY]: JSON.stringify({ blockOversell: true, tillLabel: "Front" }) }, () => {
    const settings = readCounterSettings("co-1");
    assert.equal(settings.blockOversell, false);
    assert.equal(settings.tillLabel, "Front");
  });
});

test("a shop can still choose to block, and other settings do not undo it", () => {
  withStorage({}, () => {
    saveCounterSettings("co-1", { blockOversell: true });
    saveCounterSettings("co-1", { printFormat: "a5" });
    assert.equal(readCounterSettings("co-1").blockOversell, true);
    saveCounterSettings("co-1", { blockOversell: false });
    assert.equal(readCounterSettings("co-1").blockOversell, false);
  });
});

test("warning text separates out of stock from short stock", () => {
  assert.equal(
    counterOversellText([{ name: "Paint", need: 5, stock: 2 }, { name: "Brush", need: 1, stock: 0 }, { name: "Tape", need: 1, stock: -3 }]),
    "Paint: billing 5, only 2 in stock; Brush is out of stock; Tape is out of stock (-3)",
  );
});

test("migration 164 changes only the stock check of the 081 function", () => {
  const pick = sql => {
    const start = sql.indexOf("create or replace function public.acc_apply_voucher_item_lines(");
    return sql.slice(start, sql.indexOf("$$;", start));
  };
  const before = pick(read("../supabase/081_accounts_trade_documents.sql"));
  const after = pick(read("../supabase/164_counter_bill_short_stock.sql"));
  const flat = text => text.replace(/\s+/g, " ");
  const guard = /-- Counter sales are never refused[^\n]*\n\s*if not \(input_voucher\.voucher_type = 'sales' and coalesce\(input_voucher\.source_type, ''\) = 'pos_counter'\) then\s*(perform [^;]+;)\s*end if;/;
  assert.match(after, guard);
  assert.equal(flat(after.replace(guard, "$1")), flat(before));
});
