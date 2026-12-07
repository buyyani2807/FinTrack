import test from "node:test";
import assert from "node:assert/strict";
import { ALL_BRANCHES, branchComparison, filterLoansByBranch, hasBranches, receiptBranch } from "../src/features/finance/model/branches.js";

const branches = [
  { id: "main", name: "Main branch", isMain: true, active: true },
  { id: "kphb", name: "KPHB", address: "KPHB Colony", phone: "9100000000", active: true },
];
const day = "2026-12-07";
const loans = [
  { id: "d1", customerId: "c1", branchId: "main", kind: "daily", status: "active", collectionAmount: 1000, disbursedAmount: 900, dailyCollection: 100,
    startDate: "2026-11-01", transactions: [{ date: "2026-12-06", amount: 100, mode: "cash" }, { date: day, amount: 100, mode: "cash" }] },
  { id: "d2", customerId: "c2", branchId: "kphb", kind: "daily", status: "active", collectionAmount: 2000, disbursedAmount: 1800, dailyCollection: 200,
    startDate: "2026-11-01", transactions: [{ date: day, amount: 200, mode: "cash_upi", cashAmount: 50, upiAmount: 150 }] },
  { id: "d3", customerId: "c2", branchId: "kphb", kind: "daily", status: "active", collectionAmount: 500, disbursedAmount: 450, dailyCollection: 50,
    startDate: "2026-11-01", transactions: [{ date: "2026-12-01", amount: 500, mode: "upi" }] },
];

test("branch UI only with a second branch", () => {
  assert.equal(hasBranches([branches[0]]), false);
  assert.equal(hasBranches(branches), true);
});

test("filter loans by branch, or all", () => {
  assert.deepEqual(filterLoansByBranch(loans, "kphb").map(loan => loan.id), ["d2", "d3"]);
  assert.equal(filterLoansByBranch(loans, ALL_BRANCHES).length, 3);
});

test("branch comparison: customers, money out and in, outstanding, today's cash and UPI", () => {
  const rows = branchComparison(loans, branches, { date: day });
  const kphb = rows.find(row => row.id === "kphb");
  assert.equal(kphb.customers, 1, "one customer with two accounts");
  assert.equal(kphb.activeAccounts, 1, "the paid-off account is not active");
  assert.equal(kphb.financed, 2250);
  assert.equal(kphb.collected, 700);
  assert.equal(kphb.outstanding, 1800);
  assert.equal(kphb.receivedToday, 200);
  assert.equal(kphb.cashToday, 50);
  assert.equal(kphb.upiToday, 150);
  const main = rows.find(row => row.id === "main");
  assert.equal(main.receivedToday, 100);
  assert.equal(main.cashToday, 100);
  assert.equal(main.outstanding, 800);
});

test("receipt shows the branch only when the business has branches", () => {
  assert.deepEqual(receiptBranch(branches, "kphb"), { name: "KPHB", address: "KPHB Colony", phone: "9100000000" });
  assert.equal(receiptBranch([branches[0]], "main"), null);
  assert.equal(receiptBranch(branches, "gone"), null);
});

test("finance receipt names the branch and uses its address and phone", async () => {
  const { buildFinanceReceipt } = await import("../src/features/receipts/model/receiptModel.js");
  const loan = { ...loans[1], customerName: "Ravi", phone: "9", branchInfo: { name: "KPHB", address: "KPHB Colony", phone: "9100000000" } };
  const receipt = buildFinanceReceipt({ loan, transaction: loan.transactions[0], settings: { companyName: "Ruchi Finance", companyAddress: "Head office", companyPhone: "9000" } });
  assert.equal(receipt.companyName, "Ruchi Finance · KPHB");
  assert.equal(receipt.companyAddress, "KPHB Colony");
  assert.equal(receipt.companyPhone, "9100000000");
  const plain = buildFinanceReceipt({ loan: { ...loan, branchInfo: null }, transaction: loan.transactions[0], settings: { companyName: "Ruchi Finance", companyAddress: "Head office" } });
  assert.equal(plain.companyName, "Ruchi Finance");
  assert.equal(plain.companyAddress, "Head office");
});
