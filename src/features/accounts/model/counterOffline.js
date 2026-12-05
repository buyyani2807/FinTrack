/** Counter offline billing helpers — Phase 1 (paid till queue, 48h window). */
import { formatInr } from "../../../lib/formatMoney.js";
import { roundMoney } from "./accountingModel.js";
import { counterPayLabel, counterTenderLabel } from "./counterDayReport.js";
import { isValidUpiId, upiPayLink } from "./upiPay.js";

export const OFFLINE_MAX_MS = 48 * 60 * 60 * 1000;
export const OFFLINE_MAX_LABEL = "2 days";

export function isBrowserOnline() {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

export function isLikelyNetworkError(err) {
  if (!isBrowserOnline()) return true;
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "").toLowerCase();
  return name === "TypeError"
    || /failed to fetch|networkerror|network request failed|load failed|offline|timeout|temporarily unavailable/i.test(msg);
}

export function nextOfflineReference(dateIso, existingRefs = []) {
  const day = String(dateIso || "").slice(0, 10).replace(/-/g, "");
  const prefix = `OFF-${day}-`;
  let max = 0;
  for (const ref of existingRefs) {
    const text = String(ref || "");
    if (!text.startsWith(prefix)) continue;
    const n = Number(text.slice(prefix.length));
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

export function pendingOfflineBills(bills = []) {
  return (bills || []).filter(bill => bill && (bill.syncStatus === "pending" || bill.syncStatus === "error" || bill.syncStatus === "syncing"));
}

/** Block new offline charges when any pending bill is older than 48 hours. */
export function offlineChargeBlocked(bills = [], now = Date.now()) {
  const pending = pendingOfflineBills(bills).filter(bill => bill.syncStatus !== "synced");
  if (!pending.length) return { blocked: false, reason: "" };
  const oldest = Math.min(...pending.map(bill => Date.parse(bill.createdAt) || now));
  if (Number.isFinite(oldest) && now - oldest > OFFLINE_MAX_MS) {
    return {
      blocked: true,
      reason: `Offline bills are older than ${OFFLINE_MAX_LABEL}. Connect to the internet and sync before charging more.`,
    };
  }
  return { blocked: false, reason: "" };
}

export function buildOfflineReceiptInvoice({
  bill,
  companyName = "MyFinTracker",
  companyAddress = "",
  companyGstin = "",
  companyPhone = "",
  companyEmail = "",
  companyLogoUrl = "",
  bankLines = [],
  upiId = "",
  upiPayeeName = "",
  showUpiQr = true,
  printFormat = "thermal80",
} = {}) {
  if (!bill) return null;
  // Online bills are "posted" and synced offline bills are "synced"; anything else
  // (pending, error, syncing, or an older queued bill with no status) is still offline.
  const stillOffline = !["posted", "synced"].includes(bill.syncStatus);
  const rawLines = bill.payload?.itemLines || bill.itemLines || [];
  const itemLines = rawLines.map(line => ({
    name: line.itemName || line.name || "Item",
    sku: line.itemSku || line.sku || "",
    quantity: Number(line.quantity || 0),
    unit: line.unit || "",
    rate: Number(line.rate || 0),
    discount: Number(line.discountAmount || 0),
    amount: Number(line.taxableAmount ?? line.amount ?? 0),
    gstRate: Number(line.gstRate || 0),
    hsnSac: line.hsnSac || "",
  }));
  const taxable = roundMoney(
    Number(bill.payload?.totals?.taxable)
    || itemLines.reduce((sum, line) => sum + Number(line.amount || 0), 0),
  );
  const lineCgst = roundMoney(rawLines.reduce((sum, line) => sum + Number(line.cgstAmount || 0), 0));
  const lineSgst = roundMoney(rawLines.reduce((sum, line) => sum + Number(line.sgstAmount || 0), 0));
  const lineIgst = roundMoney(rawLines.reduce((sum, line) => sum + Number(line.igstAmount || 0), 0));
  const lineTax = roundMoney(Number(bill.payload?.totals?.tax) || lineCgst + lineSgst + lineIgst);
  const amount = roundMoney(Number(bill.amount || bill.payload?.totals?.total || taxable + lineTax));
  // Bills charged by a non-GST company before the fix kept per-item GST amounts that were
  // never charged (the bill total is just the taxable value). Print no tax for those.
  const taxCharged = !(lineTax > 0 && amount > 0 && amount - taxable < lineTax - 1);
  const cgst = taxCharged ? lineCgst : 0;
  const sgst = taxCharged ? lineSgst : 0;
  const igst = taxCharged ? lineIgst : 0;
  const tax = taxCharged ? lineTax : 0;
  const customerName = bill.customerName || bill.payload?.customerName || "Cash customer";
  const customerPhone = bill.customerPhone || bill.payload?.customerPhone || "";
  // Khata sale: nothing was collected at the till, so the bill shows the full amount as
  // balance and (when the shop has UPI set up) a QR to pay it. A paid bill gets no QR —
  // it was already collected, and a QR would only invite paying twice.
  // Bills charged before `settlement` was stored on the payload only say "Khata" in the
  // Counter narration ("Counter sale · Till 1 · … · Khata · Customer"); read that so
  // reprints of those bills show the balance due instead of "paid".
  const storedSettlement = bill.payload?.settlement;
  const narrationSaysKhata = /(?:^|·)\s*Khata\s*(?:·|$)/i.test(String(bill.payload?.narration || ""));
  const onCredit = (storedSettlement === "credit" || (storedSettlement == null && narrationSaysKhata))
    && bill.payload?.kind !== "credit_note"
    && bill.payload?.voucherType !== "credit_note";
  const invoiceNumber = bill.offlineRef || bill.id;
  const upiLink = onCredit && showUpiQr !== false && isValidUpiId(upiId) && amount > 0
    ? upiPayLink({ upiId, payeeName: upiPayeeName || companyName, amount, note: invoiceNumber })
    : "";
  // A paid sale gets the shop's UPI QR without an amount (never this bill's amount again).
  const isReturn = bill.payload?.kind === "credit_note";
  const shopUpiLink = !upiLink && !isReturn && showUpiQr !== false && isValidUpiId(upiId) && amount > 0
    ? upiPayLink({ upiId, payeeName: upiPayeeName || companyName })
    : "";
  return {
    kind: "sales_invoice",
    title: tax > 0 && companyGstin ? "TAX INVOICE" : "BILL",
    invoiceNumber,
    invoiceDate: bill.date || "",
    soldAt: bill.createdAt || "",
    showSaleTime: true,
    dueDate: "",
    settlement: onCredit
      ? "Khata"
      : bill.moneyMode === "split" ? counterTenderLabel(bill.moneyParts || {}) || "Split" : counterPayLabel(bill.moneyMode),
    customerName,
    customerPhone,
    customerGstin: "",
    customerAddress: "",
    cashier: bill.cashierName || "",
    deliveryPerson: bill.deliveryPerson
      || (String(bill.payload?.narration || "").match(/(?:^|·)\s*Delivery\s+([^·]+)/i)?.[1] || "").trim(),
    tillLabel: bill.tillLabel || "",
    narration: [
      bill.payload?.narration || "",
      bill.syncStatus === "pending" ? "Offline bill · pending sync" : "",
    ].filter(Boolean).join(" · "),
    amount,
    taxable,
    cgst,
    sgst,
    igst,
    tax,
    outstanding: onCredit ? amount : 0,
    // Khata customer's balance before this bill (stored on the bill when it was charged).
    previousBalance: !isReturn && bill.previousBalance != null && Number.isFinite(Number(bill.previousBalance))
      && (Number(bill.previousBalance) !== 0 || onCredit)
      ? roundMoney(Number(bill.previousBalance))
      : null,
    payableAmount: upiLink ? amount : 0,
    upiLink,
    upiId: upiLink || shopUpiLink ? upiId : "",
    showUpiQr: Boolean(upiLink || shopUpiLink),
    shopUpiLink,
    itemLines: taxCharged ? itemLines : itemLines.map(line => ({ ...line, gstRate: 0 })),
    companyName,
    companyLegalName: "",
    companyAddress,
    companyGstin,
    companyPhone,
    companyEmail,
    companyLogoUrl,
    bankLines,
    receiptFooter: stillOffline
      ? "Thank You & Visit Again..! Offline — final bill no. after sync."
      : "Thank You & Visit Again..!",
    receiptTerms: "",
    documentTemplate: printFormat || "thermal80",
    autoPrint: true,
    posSlip: true,
    money: formatInr,
  };
}
