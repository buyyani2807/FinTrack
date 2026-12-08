/**
 * Cashier commission, item by item.
 *
 * Each item can carry a commission: a percent of its sale value (taxable value, i.e. after
 * discount and before GST) or a fixed amount per stock unit sold. The rate in force when the
 * bill was saved is copied onto the bill line (migration 161); lines saved before that use
 * the item's current rate.
 *
 * Counted: posted Counter sales and returns that name a cashier. A return takes commission
 * back from the cashier who processed the return. Voided bills (reversed) and their reversal
 * entries earn nothing.
 */
import { isPosted, roundMoney } from "./accountingModel.js";
import { NO_CASHIER, cashierFromNarration } from "./salesByCashier.js";

const cashierKey = name => String(name || "").trim().toLowerCase();
const round4 = value => Math.round(Number(value || 0) * 10000) / 10000;
const round3 = value => Math.round(Number(value || 0) * 1000) / 1000;

const SIGN_BY_TYPE = { sales: 1, credit_note: -1 };

/** Rate that applies to a bill line: the copy saved on the line, else the item's current rate. */
export function lineCommissionRate(line = {}, item = null) {
  if (line.commissionType === "percent" || line.commissionType === "fixed") {
    const value = Number(line.commissionValue || 0);
    return value > 0 ? { type: line.commissionType, value, source: "bill" } : { type: "", value: 0, source: "bill" };
  }
  if (line.commissionType === "none") return { type: "", value: 0, source: "bill" };
  const type = item?.commissionType;
  const value = Number(item?.commissionValue || 0);
  if ((type === "percent" || type === "fixed") && value > 0) return { type, value, source: "item" };
  return { type: "", value: 0, source: "item" };
}

/** Sale value the percent applies to: taxable value (after discount, before GST). */
export function lineSaleValue(line = {}) {
  const taxable = Number(line.taxableAmount || 0);
  if (taxable > 0) return roundMoney(taxable);
  return roundMoney(Math.max(0, Number(line.amount || 0) - Number(line.discountAmount || 0)));
}

/** Commission on one bill line, before the sale/return sign. */
export function lineCommission(line = {}, item = null) {
  const rate = lineCommissionRate(line, item);
  if (!rate.type) return { ...rate, amount: 0 };
  const amount = rate.type === "percent"
    ? roundMoney(lineSaleValue(line) * rate.value / 100)
    : roundMoney(Number(line.quantity || 0) * rate.value);
  return { ...rate, amount };
}

export function commissionRateLabel(type, value, unit = "") {
  if (type === "percent") return `${round4(value)}%`;
  if (type === "fixed") return `₹${round4(value)}${unit ? ` / ${unit}` : ""}`;
  return "—";
}

/** A posted Counter sale or return that names a cashier, in the date range. */
function commissionVoucher(voucher, { from, to } = {}) {
  if (!voucher || !isPosted(voucher) || voucher.sourceType === "reversal") return null;
  const sign = SIGN_BY_TYPE[voucher.voucherType];
  if (!sign) return null;
  const date = String(voucher.date || "").slice(0, 10);
  if ((from && date < from) || (to && date > to)) return null;
  const cashier = cashierFromNarration(voucher.narration);
  if (!cashier) return null;
  return { sign, cashier };
}

/**
 * Commission per cashier for the period.
 * Returns rows sorted by commission: { key, cashier, bills, returns, saleValue, commission,
 * uncommissionedValue, items: [{ itemId, itemName, unit, quantity, saleValue, commission, rates }] }.
 */
export function cashierCommission({ vouchers = [], voucherItemLines = [], items = [], from = "", to = "" } = {}) {
  const itemsById = new Map((items || []).map(item => [item.id, item]));
  const linesByVoucher = new Map();
  for (const line of voucherItemLines || []) {
    if (!line?.voucherId) continue;
    const list = linesByVoucher.get(line.voucherId) || [];
    list.push(line);
    linesByVoucher.set(line.voucherId, list);
  }
  const groups = new Map();
  for (const voucher of vouchers || []) {
    const hit = commissionVoucher(voucher, { from, to });
    if (!hit) continue;
    const key = cashierKey(hit.cashier);
    const group = groups.get(key) || {
      key,
      cashier: hit.cashier,
      bills: 0,
      returns: 0,
      saleValue: 0,
      commission: 0,
      uncommissionedValue: 0,
      itemMap: new Map(),
    };
    if (hit.sign > 0) group.bills += 1;
    else group.returns += 1;
    for (const line of linesByVoucher.get(voucher.id) || []) {
      const item = line.itemId ? itemsById.get(line.itemId) : null;
      const result = lineCommission(line, item);
      const value = roundMoney(lineSaleValue(line) * hit.sign);
      const earned = roundMoney(result.amount * hit.sign);
      const unit = line.unit || item?.unit || "";
      group.saleValue = roundMoney(group.saleValue + value);
      group.commission = roundMoney(group.commission + earned);
      if (!result.type) group.uncommissionedValue = roundMoney(group.uncommissionedValue + value);
      const itemKey = line.itemId || `name:${String(line.itemName || "").trim().toLowerCase()}`;
      const row = group.itemMap.get(itemKey) || {
        itemId: line.itemId || null,
        itemName: item?.name || line.itemName || "Item",
        unit,
        quantity: 0,
        saleValue: 0,
        commission: 0,
        rates: new Set(),
      };
      row.quantity = round3(row.quantity + Number(line.quantity || 0) * hit.sign);
      row.saleValue = roundMoney(row.saleValue + value);
      row.commission = roundMoney(row.commission + earned);
      row.rates.add(commissionRateLabel(result.type, result.value, unit));
      group.itemMap.set(itemKey, row);
    }
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ itemMap, ...group }) => ({
      ...group,
      items: [...itemMap.values()]
        .map(row => ({ ...row, rates: [...row.rates].filter(label => label !== "—").join(", ") || "—" }))
        .sort((a, b) => b.commission - a.commission || b.saleValue - a.saleValue || a.itemName.localeCompare(b.itemName)),
    }))
    .sort((a, b) => b.commission - a.commission || b.saleValue - a.saleValue || a.cashier.localeCompare(b.cashier));
}

export const COMMISSION_ITEMS_SHOWN = 15;

/**
 * Items shown in a cashier's breakdown: the top 15 by commission (already sorted), all of them
 * once "Show all" is chosen, or those matching a search. Totals always cover every item.
 */
export function commissionItemsShown(items = [], { search = "", showAll = false, limit = COMMISSION_ITEMS_SHOWN } = {}) {
  const needle = String(search || "").trim().toLowerCase();
  const matched = needle ? (items || []).filter(item => String(item.itemName || "").toLowerCase().includes(needle)) : (items || []);
  const shown = showAll || needle ? matched : matched.slice(0, limit);
  return { items: shown, matched: matched.length, hidden: matched.length - shown.length, limit };
}

/** Commission row for a cashier name (case-insensitive), or null. NO_CASHIER never earns. */
export function commissionForCashier(rows = [], cashier = "") {
  if (!cashier || cashier === NO_CASHIER) return null;
  const want = cashierKey(cashier);
  return (rows || []).find(row => row.key === want) || null;
}

/** CSV rows: one summary block, then each cashier's items. */
export function cashierCommissionCsvRows(rows = [], { period = "" } = {}) {
  const out = [["Cashier commission"]];
  if (period) out.push(["Period", period]);
  out.push([], ["Cashier", "Bills", "Returns", "Sale value (before GST)", "Sale value with no commission", "Commission"]);
  for (const row of rows) out.push([row.cashier, row.bills, row.returns, row.saleValue, row.uncommissionedValue, row.commission]);
  out.push(["Total", rows.reduce((s, r) => s + r.bills, 0), rows.reduce((s, r) => s + r.returns, 0),
    roundMoney(rows.reduce((s, r) => s + r.saleValue, 0)), roundMoney(rows.reduce((s, r) => s + r.uncommissionedValue, 0)),
    roundMoney(rows.reduce((s, r) => s + r.commission, 0))]);
  for (const row of rows) {
    out.push([], [`${row.cashier} — by item`], ["Item", "Quantity (net of returns)", "Unit", "Sale value (before GST)", "Rate", "Commission"]);
    for (const item of row.items) out.push([item.itemName, item.quantity, item.unit, item.saleValue, item.rates, item.commission]);
  }
  return out;
}
