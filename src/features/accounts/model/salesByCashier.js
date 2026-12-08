import { isReversed, roundMoney } from "./accountingModel.js";
import { counterTenderFromVoucher } from "./counterDayReport.js";

/** Filter value for sales with no cashier recorded (Accounts invoices, older Counter bills). */
export const NO_CASHIER = "__none__";

/** Cashier written on a Counter bill ("Counter sale · Till 1 · Cashier Sudheer · …"), or "". */
export function cashierFromNarration(narration = "") {
  const match = String(narration || "").match(/(?:^|·)\s*Cashier\s+([^·]+)/i);
  return match ? match[1].trim() : "";
}

const cashierKey = name => String(name || "").trim().toLowerCase();

/** Sales rows for one cashier ("" = everyone, NO_CASHIER = no cashier recorded). Names match case-insensitively. */
export function filterSalesByCashier(rows = [], cashier = "") {
  if (!cashier) return rows || [];
  if (cashier === NO_CASHIER) return (rows || []).filter(row => !cashierFromNarration(row.narration));
  const want = cashierKey(cashier);
  return (rows || []).filter(row => cashierKey(cashierFromNarration(row.narration)) === want);
}

/**
 * Totals per cashier: bills, sales, and how it was paid. Cash / UPI / card come from the bill's
 * ledger lines (same as the Counter day report); the rest of the bill is khata / credit.
 * Voided bills and their reversal entries are left out.
 */
export function salesByCashier(accounts = [], rows = []) {
  const groups = new Map();
  for (const row of rows || []) {
    // A voided bill stays in the books as "reversed" next to its reversal entry; neither is a sale.
    if (isReversed(row) || row.sourceType === "reversal") continue;
    const name = cashierFromNarration(row.narration);
    const key = name ? cashierKey(name) : NO_CASHIER;
    const total = roundMoney(Number(row.debit ?? 0) || (row.lines || []).reduce((sum, line) => sum + Number(line.debit || 0), 0));
    const tender = counterTenderFromVoucher(accounts, row);
    const group = groups.get(key) || { key, cashier: name || "No cashier recorded", bills: 0, total: 0, cash: 0, upi: 0, card: 0, khata: 0 };
    group.bills += 1;
    group.total = roundMoney(group.total + total);
    group.cash = roundMoney(group.cash + tender.cash);
    group.upi = roundMoney(group.upi + tender.upi);
    group.card = roundMoney(group.card + tender.card);
    group.khata = roundMoney(group.khata + Math.max(0, roundMoney(total - tender.total)));
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.key === NO_CASHIER) - (b.key === NO_CASHIER) || b.total - a.total || a.cashier.localeCompare(b.cashier));
}
