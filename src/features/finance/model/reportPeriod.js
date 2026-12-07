import { monthlyInterestOnBalance } from "./calculations.js";
import { addDays, annualRate, addMonths, dailyFirstDueDate, monthlyBalance, today } from "./loanState.js";
import { paymentModeLabel, paymentValue } from "./paymentFormat.js";
import { investedAmount, realizedLoss } from "./pnl.js";
import { profitLossKindLabel, profitLossStatusLabel } from "./reports.js";

const iso = value => String(value || "").slice(0, 10);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(iso(value));
const roundMoney = value => Math.round(Number(value || 0) * 100) / 100;

/** Preset periods offered next to custom From / To dates (India business dates). */
export const REPORT_PERIOD_PRESETS = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "last-7", label: "Last 7 days" },
  { id: "last-30", label: "Last 30 days" },
  { id: "this-fy", label: "This financial year" },
  { id: "custom", label: "Custom dates" },
];

export function presetRange(id, asOf = today()) {
  const day = iso(asOf);
  const [year, month] = day.split("-").map(Number);
  const monthStart = `${day.slice(0, 7)}-01`;
  if (id === "this-month") return { from: monthStart, to: day };
  if (id === "last-month") {
    const from = addMonths(monthStart, -1);
    return { from, to: addDays(monthStart, -1) };
  }
  if (id === "last-7") return { from: addDays(day, -6), to: day };
  if (id === "last-30") return { from: addDays(day, -29), to: day };
  if (id === "this-fy") {
    const fyStart = month >= 4 ? year : year - 1;
    return { from: `${fyStart}-04-01`, to: day };
  }
  return null;
}

/** "" when the period is usable, otherwise a message for the screen. */
export function periodError(from, to) {
  if (!validDate(from) || !validDate(to)) return "Choose both a From and a To date.";
  if (iso(from) > iso(to)) return "The From date must be on or before the To date.";
  return "";
}

export const inPeriod = (date, from, to) => {
  const value = iso(date);
  return Boolean(value) && value >= iso(from) && value <= iso(to);
};

export const daysInPeriod = (from, to) => {
  if (periodError(from, to)) return 0;
  return Math.round((new Date(`${iso(to)}T12:00:00Z`) - new Date(`${iso(from)}T12:00:00Z`)) / 86400000) + 1;
};

export const periodDates = (from, to) => {
  const count = daysInPeriod(from, to);
  return Array.from({ length: count }, (_, index) => addDays(iso(from), index));
};

export const periodTransactions = (loan, from, to) => (loan?.transactions || [])
  .filter(transaction => inPeriod(transaction.date, from, to))
  .sort((a, b) => iso(a.date).localeCompare(iso(b.date)));

const paidUpTo = (loan, date) => (loan?.transactions || [])
  .filter(transaction => iso(transaction.date) <= iso(date))
  .reduce((sum, transaction) => sum + paymentValue(loan, transaction), 0);

/** Cash / UPI / bank split of one payment. Older cash- or UPI-only rows may not carry the split. */
export function paymentSplit(loan, transaction) {
  const value = paymentValue(loan, transaction);
  let cash = Number(transaction.cashAmount || 0);
  let upi = Number(transaction.upiAmount || 0);
  if (!cash && !upi) {
    if (transaction.mode === "cash") cash = value;
    else if (transaction.mode === "upi") upi = value;
  }
  return { cash, upi, other: roundMoney(Math.max(0, value - cash - upi)) };
}

/** Balance left on the account at the end of the given day. */
export function outstandingAt(loan, date) {
  if (loan?.status === "bankrupt") return 0;
  if (loan?.kind === "daily") return Math.max(0, Number(loan.collectionAmount || 0) - paidUpTo(loan, date));
  return monthlyBalance(loan, addDays(iso(date), 1));
}

/**
 * What the account was due to pay inside the period.
 * Daily: one installment per day from the first due date, never more than the balance left at the start.
 * Monthly: the interest falling due on each monthly due date inside the period.
 */
export function expectedInPeriod(loan, from, to) {
  if (periodError(from, to) || !loan?.startDate) return 0;
  if (loan.kind === "daily") {
    const firstDue = dailyFirstDueDate(iso(loan.startDate));
    const start = firstDue > iso(from) ? firstDue : iso(from);
    if (start > iso(to)) return 0;
    const days = daysInPeriod(start, to);
    const leftAtStart = Math.max(0, Number(loan.collectionAmount || 0) - paidUpTo(loan, addDays(start, -1)));
    return Math.min(leftAtStart, Number(loan.dailyCollection || 0) * days);
  }
  let due = 0;
  for (let n = 1; n < 1200; n += 1) {
    const dueDate = addMonths(iso(loan.startDate), n);
    if (dueDate > iso(to)) break;
    const balance = monthlyBalance(loan, dueDate);
    if (!balance) break;
    if (dueDate >= iso(from)) due += monthlyInterestOnBalance(balance, annualRate(loan, dueDate));
  }
  return due;
}

/**
 * Accounts that belong in a collection report for a period: accounts open now that had started by the
 * end of the period, plus any account that paid inside the period (including ones that have since closed).
 */
export function filterCollectionPeriodAccounts(loans, { kind = "all", customer = "", statusOf, from, to }) {
  const q = String(customer || "").trim().toLowerCase();
  return (loans || []).filter(loan => {
    if (kind !== "all" && loan.kind !== kind) return false;
    if (q && !String(loan.customerName || "").toLowerCase().includes(q)) return false;
    if (periodTransactions(loan, from, to).length) return true;
    return statusOf(loan) === "active" && (!loan.startDate || iso(loan.startDate) <= iso(to));
  });
}

export function collectionPeriodRow(loan, from, to) {
  const transactions = periodTransactions(loan, from, to);
  const monthly = loan.kind === "monthly";
  const sum = key => transactions.reduce((total, transaction) => total + Number(transaction[key] || 0), 0);
  const splits = transactions.map(transaction => paymentSplit(loan, transaction));
  const collected = transactions.reduce((total, transaction) => total + paymentValue(loan, transaction), 0);
  const expected = expectedInPeriod(loan, from, to);
  const outstanding = outstandingAt(loan, to);
  const status = collected <= 0
    ? (expected > 0 ? "Not collected" : "Nothing due")
    : outstanding <= 0 ? "Collected · account completed"
      : collected >= expected ? "Fully collected" : "Part collected";
  return {
    id: loan.id,
    customerName: loan.customerName,
    kind: loan.kind,
    expected,
    collected,
    shortfall: Math.max(0, expected - collected),
    daysPaid: new Set(transactions.map(transaction => iso(transaction.date))).size,
    cash: splits.reduce((total, split) => total + split.cash, 0),
    upi: splits.reduce((total, split) => total + split.upi, 0),
    other: splits.reduce((total, split) => total + split.other, 0),
    interest: monthly ? sum("interestAmount") : "",
    principal: monthly ? sum("principalAmount") : "",
    penalty: monthly ? sum("penaltyAmount") : "",
    outstanding,
    status,
    collectedBy: [...new Set(transactions.map(transaction => transaction.collectorName || "Financier/Admin"))].join("; ") || "—",
    notes: transactions.map(transaction => transaction.notes).filter(Boolean).join("; ") || "—",
    transactions,
  };
}

export function collectionPeriodSummary(loans, from, to) {
  const rows = (loans || []).map(loan => collectionPeriodRow(loan, from, to));
  const total = key => rows.reduce((sum, row) => sum + Number(row[key] || 0), 0);
  return { rows, expected: total("expected"), collected: total("collected"), cash: total("cash"), upi: total("upi"), other: total("other"), outstanding: total("outstanding") };
}

export function buildCollectionPeriodCsvRows(loans, { from, to, kind = "all", customer = "", financeKindLabel = value => value }) {
  const summary = collectionPeriodSummary(loans, from, to);
  const byLoan = new Map((loans || []).map(loan => [loan.id, loan]));
  const days = periodDates(from, to).map(date => {
    const payments = summary.rows.flatMap(row => row.transactions
      .filter(transaction => iso(transaction.date) === date)
      .map(transaction => ({ value: paymentValue(byLoan.get(row.id), transaction), ...paymentSplit(byLoan.get(row.id), transaction) })));
    const add = key => payments.reduce((sum, payment) => sum + payment[key], 0);
    return [date, payments.length, add("cash"), add("upi"), add("other"), add("value")];
  });
  const payments = summary.rows
    .flatMap(row => row.transactions.map(transaction => ({ row, transaction, loan: byLoan.get(row.id) })))
    .sort((a, b) => iso(a.transaction.date).localeCompare(iso(b.transaction.date)) || String(a.row.customerName).localeCompare(String(b.row.customerName)))
    .map(({ row, transaction, loan }) => {
      const split = paymentSplit(loan, transaction);
      const monthly = loan.kind === "monthly";
      return [iso(transaction.date), row.customerName, financeKindLabel(loan.kind), paymentValue(loan, transaction), monthly ? Number(transaction.interestAmount || 0) : "", monthly ? Number(transaction.principalAmount || 0) : "", monthly ? Number(transaction.penaltyAmount || 0) : "", paymentModeLabel(transaction), split.cash, split.upi, split.other, transaction.collectorName || "Financier/Admin", transaction.ref || "", transaction.notes || ""];
    });
  return [
    ["MyFinTracker Collection Report"],
    ["Period", `${iso(from)} to ${iso(to)}`],
    ["Days in period", daysInPeriod(from, to)],
    ["Finance type", profitLossKindLabel(kind)],
    ["Customer filter", String(customer || "").trim() || "All customers"],
    ["Accounts in report", summary.rows.length],
    ["Expected collection", summary.expected],
    ["Total collected", summary.collected],
    ["Cash", summary.cash],
    ["UPI", summary.upi],
    ["Bank / other", summary.other],
    ["Outstanding at period end", summary.outstanding],
    [],
    ["Customer summary"],
    ["Customer", "Finance type", "Expected in period", "Collected in period", "Short by", "Days paid", "Cash", "UPI", "Bank / other", "Interest", "Principal", "Penalty", "Outstanding at period end", "Collection status", "Collected by", "Notes/comments"],
    ...summary.rows.map(row => [row.customerName, financeKindLabel(row.kind), row.expected, row.collected, row.shortfall, row.daysPaid, row.cash, row.upi, row.other, row.interest, row.principal, row.penalty, row.outstanding, row.status, row.collectedBy, row.notes]),
    ["Total", "", summary.expected, summary.collected, summary.rows.reduce((sum, row) => sum + row.shortfall, 0), "", summary.cash, summary.upi, summary.other, "", "", "", summary.outstanding],
    [],
    ["Day-wise collection"],
    ["Date", "Payments", "Cash", "UPI", "Bank / other", "Total collected"],
    ...days,
    [],
    ["Payment details"],
    ["Date", "Customer", "Finance type", "Amount", "Interest", "Principal", "Penalty", "Payment mode", "Cash", "UPI", "Bank / other", "Collected by", "Reference", "Notes/comments"],
    ...(payments.length ? payments : [["No payments in this period"]]),
  ];
}

/** Profit position earned inside a period, using the same rules as the all-time P&L. */
export function profitLossPeriodRow(loan, from, to) {
  const transactions = periodTransactions(loan, from, to);
  const invested = investedAmount(loan);
  const paidOut = inPeriod(loan.startDate, from, to) ? invested : 0;
  const collected = transactions.reduce((sum, transaction) => sum + paymentValue(loan, transaction), 0);
  let profit;
  if (loan.kind === "daily") {
    // Daily profit is earned only once collections pass the amount paid to the customer.
    const earnedBy = date => Math.max(0, paidUpTo(loan, date) - invested);
    profit = earnedBy(to) - earnedBy(addDays(iso(from), -1));
  } else {
    profit = transactions.reduce((sum, transaction) => sum + Number(transaction.interestAmount || 0) + Number(transaction.penaltyAmount || 0), 0);
  }
  const bankruptOn = loan.status === "bankrupt" ? (loan.statusChangedAt ? new Date(loan.statusChangedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : today()) : "";
  const loss = bankruptOn && inPeriod(bankruptOn, from, to) ? realizedLoss(loan) : 0;
  return { paidOut, collected, profit, loss, outstanding: outstandingAt(loan, to) };
}

/** Accounts with anything to show for the period: opened by its end and either active in it or still owing. */
export function filterProfitLossPeriodAccounts(loans, { from, to }) {
  return (loans || []).filter(loan => {
    if (loan.startDate && iso(loan.startDate) > iso(to)) return false;
    const row = profitLossPeriodRow(loan, from, to);
    return row.paidOut || row.collected || row.loss || row.outstanding > 0;
  });
}

export function buildProfitLossPeriodCsvRows(accounts, { from, to, kind = "all", status = "all", customer = "", generatedOn }) {
  const totals = (accounts || []).reduce((sum, row) => ({
    paidOut: sum.paidOut + Number(row.paidOut || 0),
    collected: sum.collected + Number(row.collected || 0),
    outstanding: sum.outstanding + Number(row.outstanding || 0),
    profit: sum.profit + Number(row.profit || 0),
    loss: sum.loss + Number(row.loss || 0),
  }), { paidOut: 0, collected: 0, outstanding: 0, profit: 0, loss: 0 });
  const net = totals.profit - totals.loss;
  return [
    ["MyFinTracker Profit & Loss Report"],
    ["Period", `${iso(from)} to ${iso(to)}`],
    ["Generated on", generatedOn],
    ["Finance type", profitLossKindLabel(kind)],
    ["Account status", profitLossStatusLabel(status)],
    ["Customer filter", String(customer || "").trim() || "All customers"],
    ["Accounts in report", (accounts || []).length],
    ["Paid to customers in period", totals.paidOut],
    ["Collected in period", totals.collected],
    ["Outstanding at period end", totals.outstanding],
    ["Profit earned in period", totals.profit],
    ["Loss / bankrupt in period", totals.loss],
    ["Net profit / loss", net],
    [],
    ["Customer", "Finance type", "Status", "Paid to customers in period", "Collected in period", "Outstanding at period end", "Profit earned", "Loss", "Net profit / loss"],
    ...(accounts || []).map(row => [row.customerName, row.kindLabel, row.statusLabel, row.paidOut, row.collected, row.outstanding, row.profit, row.loss, Number(row.profit || 0) - Number(row.loss || 0)]),
    [],
    ["Total", "", "", totals.paidOut, totals.collected, totals.outstanding, totals.profit, totals.loss, net],
  ];
}
