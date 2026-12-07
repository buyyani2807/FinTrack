// Daily / Monthly Finance branches (migration 160): helpers shared by the switcher, the reports and
// the receipts. A business with only Main branch sees no branch UI at all.
import { loanBalance, today as todayIso } from "./loanState.js";
import { paymentValue } from "./paymentFormat.js";
import { receivedByMode } from "./paymentSplit.js";

export const ALL_BRANCHES = "";

/** Branch UI appears only once the business has a second branch. */
export const hasBranches = (branches = []) => (branches || []).length > 1;

export const branchName = (branches = [], id = "") => (branches || []).find(branch => branch.id === id)?.name || "";

/** Loans of one branch, or all of them for "" (All branches). */
export function filterLoansByBranch(loans = [], branchId = ALL_BRANCHES) {
  if (!branchId) return loans || [];
  return (loans || []).filter(loan => loan.branchId === branchId);
}

const selectionKey = orgKey => `fintrack-finance-branch-v1:${orgKey || "default"}`;

export function readSelectedBranch(orgKey, branches = []) {
  try {
    const saved = localStorage.getItem(selectionKey(orgKey)) || "";
    return (branches || []).some(branch => branch.id === saved) ? saved : ALL_BRANCHES;
  } catch {
    return ALL_BRANCHES;
  }
}

export function saveSelectedBranch(orgKey, branchId) {
  try {
    localStorage.setItem(selectionKey(orgKey), branchId || "");
  } catch {
    // Private mode / storage full: the choice lasts for this visit only.
  }
}

const paidOn = (loan, date) => (loan.transactions || []).filter(transaction => transaction.date === date);

/**
 * One row per branch (in the branch list's order): customers, money out, money in, what is still
 * owed, and today's cash / UPI collected, which is what each branch should hand over today.
 */
export function branchComparison(loans = [], branches = [], { date = todayIso() } = {}) {
  const rows = (branches || []).map(branch => ({
    id: branch.id,
    name: branch.name,
    active: branch.active !== false,
    customers: 0,
    activeAccounts: 0,
    financed: 0,
    collected: 0,
    outstanding: 0,
    receivedToday: 0,
    cashToday: 0,
    upiToday: 0,
  }));
  const byId = new Map(rows.map(row => [row.id, row]));
  const seenCustomers = new Map(rows.map(row => [row.id, new Set()]));
  for (const loan of loans || []) {
    const row = byId.get(loan.branchId);
    if (!row) continue;
    seenCustomers.get(row.id).add(loan.customerId || loan.id);
    if ((loan.status || "active") === "active" && loanBalance(loan) > 0) row.activeAccounts += 1;
    row.financed += Number(loan.kind === "daily" ? loan.disbursedAmount : loan.principal) || 0;
    row.collected += (loan.transactions || []).reduce((sum, transaction) => sum + paymentValue(loan, transaction), 0);
    row.outstanding += loanBalance(loan);
    const today = paidOn(loan, date);
    if (today.length) {
      const split = receivedByMode(today.map(transaction => ({ ...transaction, amount: paymentValue(loan, transaction) })));
      row.receivedToday += today.reduce((sum, transaction) => sum + paymentValue(loan, transaction), 0);
      row.cashToday += Number(split.find(part => part.mode === "cash")?.amount || 0);
      row.upiToday += Number(split.find(part => part.mode === "upi")?.amount || 0);
    }
  }
  for (const row of rows) row.customers = seenCustomers.get(row.id).size;
  return rows;
}

/** Branch name, address and phone for a receipt, or null when the business has one branch. */
export function receiptBranch(branches = [], branchId = "") {
  if (!hasBranches(branches)) return null;
  const branch = (branches || []).find(item => item.id === branchId);
  if (!branch) return null;
  return { name: branch.name, address: branch.address || "", phone: branch.phone || "" };
}
