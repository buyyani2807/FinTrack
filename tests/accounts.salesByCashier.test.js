import test from "node:test";
import assert from "node:assert/strict";
import { NO_CASHIER, cashierFromNarration, filterSalesByCashier, salesByCashier } from "../src/features/accounts/model/salesByCashier.js";

const accounts = [
  { id: "cash", accountType: "cash" },
  { id: "upi", accountType: "upi" },
  { id: "bank", accountType: "bank" },
  { id: "ar", accountType: "receivable" },
  { id: "sales", accountType: "income" },
];
const sale = (id, narration, lines) => ({ id, voucherType: "sales", narration, lines, debit: lines.reduce((sum, line) => sum + (line.debit || 0), 0) });
const rows = [
  sale("1", "Counter sale · Till 1 · Cashier Sudheer · Delivery Praveen · Cash", [{ coaId: "cash", debit: 150 }, { coaId: "sales", credit: 150 }]),
  sale("2", "Counter sale · Till 1 · Cashier sudheer · UPI", [{ coaId: "upi", debit: 200 }, { coaId: "sales", credit: 200 }]),
  sale("3", "Counter sale · Till 1 · Cashier Rajesh · Khata · PADMAVATHI MESS", [{ coaId: "ar", debit: 4202 }, { coaId: "sales", credit: 4202 }]),
  sale("4", "Counter sale · Till 2 · Cashier Rajesh · Cash + Card", [{ coaId: "cash", debit: 50 }, { coaId: "bank", debit: 50 }, { coaId: "sales", credit: 100 }]),
  sale("5", "Credit sale", [{ coaId: "ar", debit: 1000 }, { coaId: "sales", credit: 1000 }]),
];

test("cashier name is read from the Counter narration", () => {
  assert.equal(cashierFromNarration(rows[0].narration), "Sudheer");
  assert.equal(cashierFromNarration("Credit sale"), "");
});

test("totals per cashier with cash, UPI, card and khata", () => {
  const summary = salesByCashier(accounts, rows);
  assert.deepEqual(summary.map(row => [row.cashier, row.bills, row.total, row.cash, row.upi, row.card, row.khata]), [
    ["Rajesh", 2, 4302, 50, 0, 50, 4202],
    ["Sudheer", 2, 350, 150, 200, 0, 0],
    ["No cashier recorded", 1, 1000, 0, 0, 0, 1000],
  ]);
});

test("filter sales by cashier (case-insensitive) or no cashier", () => {
  assert.deepEqual(filterSalesByCashier(rows, "SUDHEER").map(row => row.id), ["1", "2"]);
  assert.deepEqual(filterSalesByCashier(rows, NO_CASHIER).map(row => row.id), ["5"]);
  assert.equal(filterSalesByCashier(rows, "").length, 5);
});
