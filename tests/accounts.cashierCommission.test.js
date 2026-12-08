import test from "node:test";
import assert from "node:assert/strict";
import {
  cashierCommission,
  cashierCommissionCsvRows,
  commissionForCashier,
  lineCommission,
  lineCommissionRate,
} from "../src/features/accounts/model/cashierCommission.js";
import { salesByCashier } from "../src/features/accounts/model/salesByCashier.js";
import { itemCommissionOf, itemToForm, validateItemCommission } from "../src/features/accounts/model/inventoryModel.js";

const items = [
  { id: "rice", name: "Rice 25kg", unit: "Bag", commissionType: "fixed", commissionValue: 10 },
  { id: "oil", name: "Sunflower oil", unit: "Litre", commissionType: "percent", commissionValue: 2 },
  { id: "salt", name: "Salt", unit: "Nos", commissionType: "", commissionValue: null },
];

const voucher = ({ id, type = "sales", date = "2026-12-05", cashier = "Ravi", status = "posted", sourceType = "pos_counter" }) => ({
  id,
  voucherType: type,
  voucherNumber: id,
  date,
  status,
  sourceType,
  narration: [type === "credit_note" ? "Counter return · Till 1" : "Counter sale · Till 1", cashier ? `Cashier ${cashier}` : "", "Cash"].filter(Boolean).join(" · "),
  lines: [{ coaId: "cash", debit: 100, credit: 0 }],
});

const line = (voucherId, itemId, quantity, taxableAmount, extra = {}) => ({
  voucherId,
  itemId,
  itemName: itemId,
  unit: items.find(i => i.id === itemId)?.unit || "Nos",
  quantity,
  amount: taxableAmount,
  taxableAmount,
  ...extra,
});

test("percent applies to taxable value; fixed applies per stock unit", () => {
  assert.equal(lineCommission(line("v", "oil", 3, 450), items[1]).amount, 9);
  assert.equal(lineCommission(line("v", "rice", 2, 2400), items[0]).amount, 20);
  // 5 kg loose from a 25 kg bag is stored as 0.2 Bag.
  assert.equal(lineCommission(line("v", "rice", 0.2, 260), items[0]).amount, 2);
  assert.equal(lineCommission(line("v", "salt", 4, 80), items[2]).amount, 0);
});

test("rate copied on the bill line wins over the item's current rate", () => {
  const saved = line("v", "oil", 1, 1000, { commissionType: "percent", commissionValue: 5 });
  assert.equal(lineCommission(saved, items[1]).amount, 50);
  const none = line("v", "oil", 1, 1000, { commissionType: "none" });
  assert.equal(lineCommission(none, items[1]).amount, 0);
  assert.equal(lineCommissionRate(line("v", "oil", 1, 1000), items[1]).source, "item");
});

test("falls back to amount minus discount when taxable value is missing", () => {
  const raw = { voucherId: "v", itemId: "oil", quantity: 1, amount: 500, discountAmount: 100, taxableAmount: 0 };
  assert.equal(lineCommission(raw, items[1]).amount, 8);
});

test("per cashier: sums items, returns take commission back, voids earn nothing", () => {
  const vouchers = [
    voucher({ id: "s1", cashier: "Ravi" }),
    voucher({ id: "s2", cashier: "ravi" }),
    voucher({ id: "s3", cashier: "Anil" }),
    voucher({ id: "r1", type: "credit_note", cashier: "Ravi" }),
    voucher({ id: "void", cashier: "Ravi", status: "reversed" }),
    voucher({ id: "rev", cashier: "", sourceType: "reversal" }),
    voucher({ id: "nocashier", cashier: "" }),
    voucher({ id: "old", cashier: "Ravi", date: "2026-11-01" }),
  ];
  const lines = [
    line("s1", "rice", 2, 2400),
    line("s1", "oil", 5, 1000),
    line("s1", "salt", 10, 200),
    line("s2", "oil", 1, 500),
    line("s3", "rice", 1, 1200),
    line("r1", "oil", 1, 200),
    line("void", "rice", 10, 12000),
    line("rev", "rice", 10, 12000),
    line("nocashier", "rice", 10, 12000),
    line("old", "rice", 10, 12000),
  ];
  const rows = cashierCommission({ vouchers, voucherItemLines: lines, items, from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(rows.map(r => r.cashier), ["Ravi", "Anil"]);
  const ravi = commissionForCashier(rows, "RAVI");
  // rice 2×10 = 20, oil 2% of (1000 + 500 − 200) = 26, salt none.
  assert.equal(ravi.commission, 46);
  assert.equal(ravi.bills, 2);
  assert.equal(ravi.returns, 1);
  assert.equal(ravi.saleValue, 3900);
  assert.equal(ravi.uncommissionedValue, 200);
  const oil = ravi.items.find(i => i.itemId === "oil");
  assert.equal(oil.quantity, 5);
  assert.equal(oil.commission, 26);
  assert.equal(oil.rates, "2%");
  assert.equal(commissionForCashier(rows, "Anil").commission, 10);
  const csv = cashierCommissionCsvRows(rows, { period: "2026-12-01 to 2026-12-31" });
  assert.deepEqual(csv.find(r => r[0] === "Total"), ["Total", 3, 1, 5100, 200, 56]);
});

test("sales by cashier leaves out voided bills and their reversal entries", () => {
  const rows = [
    { ...voucher({ id: "a" }), debit: 100 },
    { ...voucher({ id: "b", status: "reversed" }), debit: 100 },
    { ...voucher({ id: "c", cashier: "", sourceType: "reversal" }), debit: 100 },
  ];
  const summary = salesByCashier([], rows);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].bills, 1);
});

test("item form commission validation and save shape", () => {
  assert.equal(validateItemCommission({ commissionType: "" }), "");
  assert.match(validateItemCommission({ commissionType: "percent", commissionValue: "" }), /percent/);
  assert.match(validateItemCommission({ commissionType: "percent", commissionValue: "120" }), /more than 100/);
  assert.match(validateItemCommission({ commissionType: "fixed", commissionValue: "0" }), /amount/);
  assert.equal(validateItemCommission({ commissionType: "fixed", commissionValue: "7.5" }), "");
  assert.deepEqual(itemCommissionOf({ commissionType: "fixed", commissionValue: "7.5" }), { type: "fixed", value: 7.5 });
  assert.deepEqual(itemCommissionOf({ commissionType: "percent", commissionValue: "" }), { type: "", value: null });
  const form = itemToForm(items[1]);
  assert.equal(form.commissionType, "percent");
  assert.equal(form.commissionValue, "2");
  assert.deepEqual(itemCommissionOf(form), itemCommissionOf(items[1]));
});

test("big item list: top 15 by commission, search, show all", async () => {
  const { commissionItemsShown } = await import("../src/features/accounts/model/cashierCommission.js");
  const many = Array.from({ length: 40 }, (_, i) => ({ itemName: i === 39 ? "Basmati Rice" : `Item ${i}`, commission: 40 - i }));
  const top = commissionItemsShown(many);
  assert.equal(top.items.length, 15);
  assert.equal(top.hidden, 25);
  assert.equal(top.items[0].itemName, "Item 0");
  const found = commissionItemsShown(many, { search: "basmati" });
  assert.deepEqual(found.items.map(item => item.itemName), ["Basmati Rice"]);
  assert.equal(found.hidden, 0);
  assert.equal(commissionItemsShown(many, { showAll: true }).items.length, 40);
});
