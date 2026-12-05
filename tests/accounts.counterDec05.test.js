import test from "node:test";
import assert from "node:assert/strict";
import {
  hasSavedCounterSession,
  readCounterSession,
  readDeliveryNames,
  rememberDeliveryName,
  saveCounterSession,
  userIdFromToken,
} from "../src/features/accounts/model/counterSettings.js";
import { buildSalesInvoice } from "../src/features/accounts/model/salesInvoiceModel.js";
import { buildOfflineReceiptInvoice } from "../src/features/accounts/model/counterOffline.js";
import { salesInvoicePdfModel, salesInvoiceWhatsAppText } from "../src/features/accounts/io/salesInvoicePdf.js";

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
};

test("cashier name is remembered per login and company, across tabs", () => {
  globalThis.localStorage = memoryStorage();
  globalThis.sessionStorage = memoryStorage();
  const token = `x.${Buffer.from(JSON.stringify({ sub: "user-1" })).toString("base64url")}.y`;
  const userId = userIdFromToken(token);
  assert.equal(userId, "user-1");
  assert.equal(hasSavedCounterSession("c1", userId), false);
  saveCounterSession("c1", { cashierName: " RAJESH " }, userId);
  // A new tab: sessionStorage is empty, the name is still there.
  globalThis.sessionStorage = memoryStorage();
  assert.equal(readCounterSession("c1", userId).cashierName, "RAJESH");
  assert.equal(hasSavedCounterSession("c1", userId), true);
  // Another login on the same device, or another company, has its own name.
  assert.equal(readCounterSession("c1", "user-2").cashierName, "");
  assert.equal(readCounterSession("c2", userId).cashierName, "");
});

test("delivery names are remembered newest first without duplicates", () => {
  globalThis.localStorage = memoryStorage();
  rememberDeliveryName("c1", "Ravi");
  rememberDeliveryName("c1", "Suresh");
  rememberDeliveryName("c1", "ravi");
  assert.deepEqual(readDeliveryNames("c1"), ["ravi", "Suresh"]);
  assert.deepEqual(readDeliveryNames("c2"), []);
});

test("delivery person prints on Counter bills, invoices and WhatsApp", () => {
  const money = value => `Rs.${value}`;
  const bill = {
    id: "x", offlineRef: "B-1", date: "2026-12-05", createdAt: "2026-12-05T13:00:00Z", amount: 100, moneyMode: "cash",
    syncStatus: "posted", cashierName: "RAJESH", deliveryPerson: "Ravi",
    itemLines: [{ itemName: "Rice", quantity: 1, rate: 100, amount: 100, taxableAmount: 100 }],
    payload: { kind: "sale", settlement: "paid", totals: { taxable: 100, tax: 0, total: 100 } },
  };
  const offline = buildOfflineReceiptInvoice({ bill, companyName: "Ruchi" });
  assert.equal(offline.deliveryPerson, "Ravi");
  const model = salesInvoicePdfModel({ ...offline, money, posSlip: true });
  assert.ok(model.meta.some(([label, value]) => label === "Delivery By" && value === "Ravi"));
  assert.ok(model.retail.meta.some(([label, value]) => label === "Delivery By" && value === "Ravi"));
  assert.match(salesInvoiceWhatsAppText({ ...offline, money, posSlip: true }), /Delivery by: Ravi/);
  // Reprint from the books reads it from the narration.
  const invoice = buildSalesInvoice({
    voucher: {
      id: "v1", voucherNumber: "SALE-1", date: "2026-12-05", voucherType: "sales", status: "posted", sourceType: "pos_counter",
      narration: "Counter sale · Till 1 · Cashier RAJESH · Delivery Suresh Kumar · Khata · PADMAVATHI MESS",
      lines: [{ coaId: "ar", debit: 100, credit: 0 }, { coaId: "s", debit: 0, credit: 100 }],
    },
    accounts: [], company: { name: "Ruchi" }, workspace: {},
  });
  assert.equal(invoice.deliveryPerson, "Suresh Kumar");
  assert.equal(invoice.cashier, "RAJESH");
  // No delivery person: nothing extra.
  assert.equal(buildOfflineReceiptInvoice({ bill: { ...bill, deliveryPerson: "" }, companyName: "Ruchi" }).deliveryPerson, "");
});
