import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCollectionPeriodCsvRows,
  buildProfitLossPeriodCsvRows,
  collectionPeriodRow,
  daysInPeriod,
  expectedInPeriod,
  filterCollectionPeriodAccounts,
  filterProfitLossPeriodAccounts,
  outstandingAt,
  periodError,
  presetRange,
  profitLossPeriodRow,
} from "../src/features/finance/model/reportPeriod.js";
import { loanStatus } from "../src/features/finance/model/loanState.js";

const daily = {
  id: "d1", kind: "daily", status: "active", customerName: "Ravi", startDate: "2026-11-01",
  disbursedAmount: 9000, collectionAmount: 10000, dailyCollection: 100,
  transactions: [
    { date: "2026-11-02", amount: 100, mode: "cash", cashAmount: 100 },
    { date: "2026-11-03", amount: 100, mode: "upi" },
    { date: "2026-11-05", amount: 200, mode: "cash_upi", cashAmount: 120, upiAmount: 80, collectorName: "Suresh", notes: "two days" },
    { date: "2026-12-01", amount: 100, mode: "bank" },
  ],
};
const monthly = {
  id: "m1", kind: "monthly", status: "active", customerName: "Meena", startDate: "2026-09-10",
  principal: 100000, annualRate: 2,
  transactions: [
    { date: "2026-10-10", interestAmount: 2000, principalAmount: 0, penaltyAmount: 0, mode: "upi", upiAmount: 2000 },
    { date: "2026-11-12", interestAmount: 2000, principalAmount: 10000, penaltyAmount: 100, mode: "cash", cashAmount: 12100 },
  ],
};

test("period presets and validation", () => {
  assert.deepEqual(presetRange("this-month", "2026-12-07"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(presetRange("last-month", "2026-12-07"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(presetRange("last-month", "2026-03-15"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(presetRange("last-7", "2026-12-07"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(presetRange("this-fy", "2026-12-07"), { from: "2026-04-01", to: "2026-12-07" });
  assert.deepEqual(presetRange("this-fy", "2027-02-10"), { from: "2026-04-01", to: "2027-02-10" });
  assert.equal(presetRange("custom"), null);
  assert.equal(periodError("2026-11-01", "2026-11-30"), "");
  assert.match(periodError("2026-12-01", "2026-11-30"), /on or before/);
  assert.match(periodError("", "2026-11-30"), /Choose both/);
  assert.equal(daysInPeriod("2026-11-01", "2026-11-30"), 30);
  assert.equal(daysInPeriod("2026-11-05", "2026-11-05"), 1);
});

test("daily expected starts the day after opening and never exceeds the balance left", () => {
  // Opens Nov 1, first due Nov 2 → 29 due days in November.
  assert.equal(expectedInPeriod(daily, "2026-11-01", "2026-11-30"), 2900);
  assert.equal(expectedInPeriod(daily, "2026-10-01", "2026-10-31"), 0);
  const nearlyDone = { ...daily, collectionAmount: 650 };
  // 400 paid before Nov 10 → only 250 left to expect.
  assert.equal(expectedInPeriod(nearlyDone, "2026-11-10", "2026-11-30"), 250);
});

test("monthly expected is the interest falling due inside the period", () => {
  // Due dates Oct 10, Nov 10, Dec 10. Nov 10 balance is still 100000 (principal repaid Nov 12).
  assert.equal(expectedInPeriod(monthly, "2026-11-01", "2026-11-30"), 2000);
  assert.equal(expectedInPeriod(monthly, "2026-10-01", "2026-12-31"), 2000 + 2000 + 1800);
  assert.equal(outstandingAt(monthly, "2026-11-11"), 100000);
  assert.equal(outstandingAt(monthly, "2026-11-12"), 90000);
});

test("collection period row splits cash, UPI and bank and lists collectors", () => {
  const row = collectionPeriodRow(daily, "2026-11-01", "2026-11-30");
  assert.equal(row.collected, 400);
  assert.equal(row.cash, 220);
  assert.equal(row.upi, 180);
  assert.equal(row.other, 0);
  assert.equal(row.daysPaid, 3);
  assert.equal(row.outstanding, 9600);
  assert.equal(row.status, "Part collected");
  assert.equal(row.collectedBy, "Financier/Admin; Suresh");
  const december = collectionPeriodRow(daily, "2026-12-01", "2026-12-01");
  assert.equal(december.other, 100);
});

test("period account filter keeps paid accounts even after they close", () => {
  const closed = { ...daily, id: "d2", status: "closed", customerName: "Closed Ravi" };
  const later = { ...daily, id: "d3", startDate: "2026-12-05", transactions: [] };
  const rows = filterCollectionPeriodAccounts([daily, closed, later, monthly], { kind: "all", customer: "", statusOf: loanStatus, from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(rows.map(row => row.id), ["d1", "d2", "m1"]);
  const quiet = filterCollectionPeriodAccounts([closed], { kind: "daily", customer: "", statusOf: loanStatus, from: "2026-10-01", to: "2026-10-31" });
  assert.equal(quiet.length, 0);
});

test("collection period csv has summary, customers, day-wise totals and payments", () => {
  const rows = buildCollectionPeriodCsvRows([daily, monthly], { from: "2026-11-01", to: "2026-11-30", kind: "all", customer: "" });
  assert.deepEqual(rows[1], ["Period", "2026-11-01 to 2026-11-30"]);
  assert.deepEqual(rows[2], ["Days in period", 30]);
  assert.deepEqual(rows[7], ["Total collected", 400 + 12100]);
  const dayHeader = rows.findIndex(row => row[0] === "Day-wise collection");
  const days = rows.slice(dayHeader + 2, dayHeader + 32);
  assert.equal(days.length, 30);
  assert.deepEqual(days.find(row => row[0] === "2026-11-05"), ["2026-11-05", 1, 120, 80, 0, 200]);
  assert.deepEqual(days.find(row => row[0] === "2026-11-12"), ["2026-11-12", 1, 12100, 0, 0, 12100]);
  const detailHeader = rows.findIndex(row => row[0] === "Payment details");
  assert.equal(rows.length - detailHeader - 2, 4);
  assert.equal(rows.at(-1)[1], "Meena");
});

test("profit and loss for a period counts only what happened inside it", () => {
  const nov = profitLossPeriodRow(monthly, "2026-11-01", "2026-11-30");
  assert.deepEqual(nov, { paidOut: 0, collected: 12100, profit: 2100, loss: 0, outstanding: 90000 });
  const sept = profitLossPeriodRow(monthly, "2026-09-01", "2026-09-30");
  assert.equal(sept.paidOut, 100000);
  // Daily profit is earned only after collections pass the 9000 paid out.
  const paidUp = { ...daily, transactions: [{ date: "2026-11-20", amount: 8800 }, { date: "2026-12-02", amount: 500 }] };
  assert.equal(profitLossPeriodRow(paidUp, "2026-11-01", "2026-11-30").profit, 0);
  assert.equal(profitLossPeriodRow(paidUp, "2026-12-01", "2026-12-31").profit, 300);
  const bankrupt = { ...daily, status: "bankrupt", statusChangedAt: "2026-12-03T06:00:00Z" };
  assert.equal(profitLossPeriodRow(bankrupt, "2026-12-01", "2026-12-31").loss, 9000 - 500);
  assert.equal(profitLossPeriodRow(bankrupt, "2026-11-01", "2026-11-30").loss, 0);
  assert.deepEqual(filterProfitLossPeriodAccounts([daily, monthly], { from: "2026-08-01", to: "2026-08-31" }), []);
});

test("profit and loss period csv labels the period", () => {
  const rows = buildProfitLossPeriodCsvRows([
    { customerName: "Meena", kindLabel: "Monthly finance", statusLabel: "Active", paidOut: 0, collected: 12100, outstanding: 90000, profit: 2100, loss: 0 },
  ], { from: "2026-11-01", to: "2026-11-30", generatedOn: "2026-12-07" });
  assert.deepEqual(rows[1], ["Period", "2026-11-01 to 2026-11-30"]);
  assert.deepEqual(rows[12], ["Net profit / loss", 2100]);
  assert.deepEqual(rows.at(-1), ["Total", "", "", 0, 12100, 90000, 2100, 0, 2100]);
});
