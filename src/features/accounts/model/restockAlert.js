import { stockStatus } from "./inventoryModel.js";

/**
 * Inventory › Items restock alert: one line ("42 items need restocking · 40 out of stock ·
 * 2 running low") instead of a chip per item, plus the Stock filter on the Items table.
 *
 * - out: active product with stock history and nothing left.
 * - low: still some stock, but at or below its reorder level.
 * - never stocked: active product with no opening stock and no stock movement at all. It was
 *   set up in advance, so it is not counted as urgent.
 */
export const RESTOCK_INLINE_LIMIT = 5;

export function restockGroups(items = [], stockByItem = {}, movements = []) {
  const moved = new Set((movements || []).map(row => row?.itemId).filter(Boolean));
  const out = [];
  const low = [];
  const neverStocked = [];
  for (const item of items || []) {
    if (item?.itemType !== "product" || item.isActive === false) continue;
    const stock = stockByItem[item.id];
    if (stockStatus(stock, item.reorderLevel) !== "low") continue;
    const hasHistory = moved.has(item.id) || Number(item.openingStock || 0) !== 0;
    if (!hasHistory) neverStocked.push(item);
    else if (Number(stock) <= 0) out.push(item);
    else low.push(item);
  }
  const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));
  out.sort(byName);
  // Running low: furthest below its reorder level first.
  const ratio = item => Number(stockByItem[item.id] || 0) / Math.max(1, Number(item.reorderLevel || 0));
  low.sort((a, b) => ratio(a) - ratio(b) || byName(a, b));
  neverStocked.sort(byName);
  return { out, low, neverStocked, urgent: [...out, ...low] };
}

/** Item ids for a Stock filter value: all | restock | out | low | never. Null = no filtering. */
export function stockFilterIds(groups, filter = "all") {
  if (!groups || filter === "all") return null;
  const pick = filter === "restock" ? groups.urgent : filter === "out" ? groups.out : filter === "low" ? groups.low : filter === "never" ? groups.neverStocked : null;
  return pick ? new Set(pick.map(item => item.id)) : null;
}

/** Summary line: "42 items need restocking · 40 out of stock · 2 running low". */
export function restockSummary(groups) {
  const total = groups.urgent.length;
  const parts = [
    `${total} item${total === 1 ? " needs" : "s need"} restocking`,
    groups.out.length ? `${groups.out.length} out of stock` : "",
    groups.low.length ? `${groups.low.length} running low` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

// "Hide for today": the alert comes back tomorrow, or sooner when another item needs restocking.
const DISMISS_KEY = "fintrack-restock-dismissed-v1";

export function restockDismissed(urgentIds = [], today = "", storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage?.getItem(DISMISS_KEY) || "null");
    if (!saved || saved.date !== today) return false;
    const seen = new Set(saved.ids || []);
    return urgentIds.every(id => seen.has(id));
  } catch {
    return false;
  }
}

export function dismissRestock(urgentIds = [], today = "", storage = globalThis.localStorage) {
  try {
    storage?.setItem(DISMISS_KEY, JSON.stringify({ date: today, ids: urgentIds }));
  } catch {
    // Private mode: hidden for this visit only.
  }
}

/** Status badge for an item row: inactive, out, low, never (not stocked yet) or ok. */
export function itemStockBadge(item, groups) {
  if (item?.isActive === false) return { label: "Inactive", tone: "tone-muted" };
  const id = item?.id;
  if (groups?.out.some(row => row.id === id)) return { label: "Out of stock", tone: "tone-warn" };
  if (groups?.low.some(row => row.id === id)) return { label: "Low stock", tone: "tone-warn" };
  if (groups?.neverStocked.some(row => row.id === id)) return { label: "Not stocked yet", tone: "tone-muted" };
  return { label: "Active", tone: "tone-green" };
}
