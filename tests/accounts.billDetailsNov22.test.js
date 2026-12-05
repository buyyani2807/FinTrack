import test from "node:test";
import assert from "node:assert/strict";
import { buildSalesInvoice } from "../src/features/accounts/model/salesInvoiceModel.js";
import { buildOfflineReceiptInvoice } from "../src/features/accounts/model/counterOffline.js";
import { isThermalPrint, renderSalesInvoicePdf } from "../src/features/accounts/io/salesInvoicePdf.js";
import { buildCounterWhatsAppReceipt } from "../src/features/accounts/model/counterBillMath.js";

const accounts = [
  { id: "ar", code: "1100", name: "Accounts Receivable", type: "asset", subtype: "receivable" },
  { id: "sales", code: "4100", name: "Sales", type: "income" },
];
const saleVoucher = (date, postedAt) => ({
  id: "v9", voucherNumber: "SALE-000029", date, postedAt, createdAt: postedAt, narration: "Credit sale", partyId: "p1",
  voucherType: "sales", status: "posted",
  lines: [{ coaId: "ar", debit: 1575, credit: 0 }, { coaId: "sales", debit: 0, credit: 1575 }],
});
const invoiceFor = voucher => buildSalesInvoice({
  voucher, party: { id: "p1", name: "Vamsee Sports" }, accounts, company: { name: "Buyyani's Sports" }, workspace: {},
});

test("sales invoice shows the time when entered on its invoice date (India time)", () => {
  // 22 Nov 2026, 11:11 am IST
  const sameDay = invoiceFor(saleVoucher("2026-11-22", "2026-11-22T05:41:00Z"));
  assert.equal(sameDay.showSaleTime, true);
  // 11:30 pm IST on the 22nd is still the 22nd in India although it is the 22nd/23rd boundary in UTC terms
  assert.equal(invoiceFor(saleVoucher("2026-11-22", "2026-11-22T18:00:00Z")).showSaleTime, true);
});

test("back-dated sales invoice shows the date only", () => {
  assert.equal(invoiceFor(saleVoucher("2026-11-20", "2026-11-22T05:41:00Z")).showSaleTime, false);
  assert.equal(invoiceFor(saleVoucher("2026-11-20", "")).showSaleTime, false);
});

const counterBill = settlement => ({
  id: "x", offlineRef: "B-9C4A4AD0", date: "2026-11-22", createdAt: "2026-11-22T05:41:00Z", amount: 1575, moneyMode: "cash",
  syncStatus: "posted", customerName: "Swathi", tillLabel: "Till 1", cashierName: "Sudheer",
  itemLines: [{ itemName: "Racquet", quantity: 1, rate: 1500, amount: 1500, taxableAmount: 1500 }],
  payload: { kind: "sale", settlement, totals: { taxable: 1500, tax: 75, total: 1575 } },
});
const counterInvoice = (settlement, upiId = "9160710101@ybl") => buildOfflineReceiptInvoice({
  bill: counterBill(settlement), companyName: "Buyyani's Sports", upiId, printFormat: "thermal80",
});

test("Khata Counter bill shows Khata, the full balance, and a UPI QR for it", () => {
  const invoice = counterInvoice("credit");
  assert.equal(invoice.settlement, "Khata");
  assert.equal(invoice.outstanding, 1575);
  assert.equal(invoice.payableAmount, 1575);
  assert.match(invoice.upiLink, /^upi:\/\/pay\?.*pa=9160710101%40ybl/);
  const pdf = renderSalesInvoicePdf(invoice, { template: "a4" });
  assert.ok(pdf.includes("(UPI: 9160710101@ybl)"));
  assert.ok(!pdf.includes("undefined"));
});

test("paid Counter bill never asks for its amount again (already collected at the till)", () => {
  const invoice = counterInvoice("paid");
  assert.equal(invoice.settlement, "Cash");
  assert.equal(invoice.upiLink, "");
  assert.equal(invoice.payableAmount, 0);
  assert.equal(counterInvoice("credit", "").upiLink, "");
});

test("Counter bill shows the cashier, not the till", () => {
  const pdf = renderSalesInvoicePdf(counterInvoice("paid"), { template: "a4" });
  assert.ok(pdf.includes("(Cashier)") && pdf.includes("(Sudheer)"));
  assert.ok(!pdf.includes("(Till)") && !pdf.includes("(Till 1)"));
  const text = buildCounterWhatsAppReceipt({ companyName: "Buyyani's Sports", tillLabel: "Till 1", cashierName: "Sudheer", billNo: "B-1", lines: [], total: 0 });
  assert.match(text, /Cashier: Sudheer/);
  assert.doesNotMatch(text, /Till/);
});

test("Counter printer setting decides thermal slip vs regular bill", () => {
  assert.equal(isThermalPrint({ posSlip: true, documentTemplate: "thermal80" }), true);
  assert.equal(isThermalPrint({ posSlip: true, documentTemplate: "thermal58" }), true);
  assert.equal(isThermalPrint({ posSlip: true, documentTemplate: "a4" }), false);
  assert.equal(isThermalPrint({ posSlip: true, documentTemplate: "a5" }), false);
  assert.equal(isThermalPrint({ posSlip: true }), true);
  assert.equal(isThermalPrint({ documentTemplate: "a4" }), false);
});

test("paid bills print the shop's UPI QR with no amount", async () => {
  const { salesInvoicePdfModel } = await import("../src/features/accounts/io/salesInvoicePdf.js");
  const { shopUpiQr } = await import("../src/features/accounts/model/salesInvoiceModel.js");
  const paid = counterInvoice("paid");
  assert.match(paid.shopUpiLink, /^upi:\/\/pay\?pa=9160710101%40ybl/);
  assert.doesNotMatch(paid.shopUpiLink, /am=/);
  const qr = shopUpiQr(paid);
  assert.deepEqual(qr.caption, ["Pay us on UPI next time", "UPI: 9160710101@ybl"]);
  assert.equal(salesInvoicePdfModel({ ...paid, money: v => `Rs.${v}` }).upi.link, paid.shopUpiLink);
  // Khata bills keep the amount QR; no UPI ID or QR switched off means no QR at all.
  assert.equal(counterInvoice("credit").shopUpiLink, "");
  assert.equal(counterInvoice("paid", "").shopUpiLink, "");
  assert.equal(buildOfflineReceiptInvoice({ bill: counterBill("paid"), companyName: "S", upiId: "9160710101@ybl", showUpiQr: false }).shopUpiLink, "");
  // Online cash sale from the books: same no-amount QR.
  const cashSale = buildSalesInvoice({
    voucher: { ...saleVoucher("2026-11-22", "2026-11-22T05:41:00Z"), sourceType: "pos_counter", lines: [{ coaId: "cash", debit: 1575, credit: 0 }, { coaId: "sales", debit: 0, credit: 1575 }] },
    party: null,
    accounts: [...accounts, { id: "cash", code: "1000", name: "Cash", type: "asset", subtype: "cash" }],
    company: { name: "Ruchi", documentSettings: { upiId: "gutta.ruchi@ibl", showUpiQr: true } },
    workspace: {},
    outstanding: 0,
  });
  assert.equal(cashSale.upiLink, "");
  assert.match(cashSale.shopUpiLink, /pa=gutta.ruchi%40ibl/);
  assert.ok(renderSalesInvoicePdf({ ...cashSale, posSlip: true }, { template: "a4" }).length > 0);
});

test("khata bill prints the previous balance and the customer's total balance", async () => {
  const { salesInvoicePdfModel, salesInvoiceWhatsAppText } = await import("../src/features/accounts/io/salesInvoicePdf.js");
  const money = v => `Rs.${v}`;
  const credit = buildOfflineReceiptInvoice({ bill: { ...counterBill("credit"), previousBalance: 45548.5 }, companyName: "S", printFormat: "a4" });
  assert.equal(credit.previousBalance, 45548.5);
  const model = salesInvoicePdfModel({ ...credit, money, posSlip: true });
  assert.deepEqual(model.retail.summary.map(row => [row.label, row.value]), [
    ["Total Amount", "Rs.1575"],
    ["Received Amount", "Rs.0"],
    ["This Bill Balance", "Rs.1575"],
    ["Previous Balance", "Rs.45548.5"],
    ["Total Balance", "Rs.47123.5"],
  ]);
  assert.ok(model.totals.some(row => row.label === "Total Balance" && row.value === "Rs.47123.5"));
  assert.match(salesInvoiceWhatsAppText({ ...credit, money, posSlip: true }), /Previous balance: Rs\.45548\.5[\s\S]*Total balance: Rs\.47123\.5/);
  // Paid bill for a customer who owes from before: previous balance carries to the total.
  const paid = buildOfflineReceiptInvoice({ bill: { ...counterBill("paid"), previousBalance: 500 }, companyName: "S" });
  const paidModel = salesInvoicePdfModel({ ...paid, money, posSlip: true });
  assert.equal(paidModel.retail.summary.at(-1).value, "Rs.500");
  // Walk-in cash customer / zero previous balance on a paid bill / returns: nothing extra.
  assert.equal(buildOfflineReceiptInvoice({ bill: counterBill("paid"), companyName: "S" }).previousBalance, null);
  assert.equal(buildOfflineReceiptInvoice({ bill: { ...counterBill("paid"), previousBalance: 0 }, companyName: "S" }).previousBalance, null);
  assert.equal(salesInvoicePdfModel({ ...buildOfflineReceiptInvoice({ bill: counterBill("credit"), companyName: "S" }), money, posSlip: true }).retail.summary, undefined);
});

test("sales invoice shows the customer's balance before it from earlier vouchers", async () => {
  const { salesInvoicePdfModel } = await import("../src/features/accounts/io/salesInvoicePdf.js");
  const { partyBalanceBefore } = await import("../src/features/accounts/model/salesInvoiceModel.js");
  const books = [
    { id: "ar", code: "1100", name: "Accounts Receivable", type: "asset", subtype: "receivable", accountType: "receivable" },
    { id: "sales", code: "4100", name: "Sales", type: "income" },
    { id: "cash", code: "1000", name: "Cash", type: "asset", subtype: "cash" },
  ];
  const sale = (id, date, amount, at) => ({ id, voucherNumber: id, date, postedAt: at, voucherType: "sales", status: "posted", partyId: "p1",
    lines: [{ coaId: "ar", debit: amount, credit: 0 }, { coaId: "sales", debit: 0, credit: amount }] });
  const receipt = (id, date, amount, at) => ({ id, voucherNumber: id, date, postedAt: at, voucherType: "receipt", status: "posted", partyId: "p1",
    lines: [{ coaId: "cash", debit: amount, credit: 0 }, { coaId: "ar", debit: 0, credit: amount }] });
  const party = { id: "p1", name: "PADMAVATHI MESS", partyType: "customer" };
  const vouchers = [
    sale("S1", "2026-12-01", 50000, "2026-12-01T05:00:00Z"),
    receipt("R1", "2026-12-03", 4451.5, "2026-12-03T05:00:00Z"),
    sale("S2", "2026-12-05", 4202, "2026-12-05T13:30:00Z"),
    sale("S3", "2026-12-06", 999, "2026-12-06T05:00:00Z"),
  ];
  assert.equal(partyBalanceBefore({ accounts: books, vouchers, party, voucher: vouchers[2] }), 45548.5);
  const invoice = buildSalesInvoice({ voucher: vouchers[2], party, accounts: books, company: { name: "Ruchi" }, workspace: {}, vouchers });
  assert.equal(invoice.previousBalance, 45548.5);
  const model = salesInvoicePdfModel({ ...invoice, money: v => `Rs.${v}` });
  const rows = Object.fromEntries(model.retail.summary.map(row => [row.label, row.value]));
  assert.equal(rows["Previous Balance"], "Rs.45548.5");
  assert.equal(rows["Total Balance"], "Rs.49750.5");
  // Without the voucher list (older callers) nothing changes.
  assert.equal(buildSalesInvoice({ voucher: vouchers[2], party, accounts: books, company: { name: "Ruchi" }, workspace: {} }).previousBalance, null);
});
