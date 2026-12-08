import test from "node:test";
import assert from "node:assert/strict";
import { buildConfirmationMessage, buildDailyAccountOpenedVariables, CONFIRMATION_EVENTS } from "../src/features/receipts/io/transactionConfirmations.js";
import { ACCOUNT_OPENED_FULL_TEXT, resolveWhatsAppTemplate } from "../src/features/receipts/model/templateEngine.js";
import { accountOpeningPdfModel, accountOpeningRows } from "../src/features/receipts/io/accountOpeningPdf.js";
import { documentWording } from "../api/_lib/receiptLinkPage.js";

const loan = {
  id: "f0738b14-0000-0000-0000-000000000000",
  kind: "daily",
  portalId: "FT-F0738B14",
  customerName: "Vivek Buyyani",
  collectionAmount: 50000,
  disbursedAmount: 45000,
  dailyCollection: 500,
  startDate: "2026-12-08",
};
const settings = { companyName: "Sudheer Finance", companyPhone: "9160710101" };
const vars = buildDailyAccountOpenedVariables(loan, settings);
const link = "https://staging-fintrack.vercel.app/b/0123456789ab";

test("account opened with a link: short note in the payment-receipt style", () => {
  const text = buildConfirmationMessage(CONFIRMATION_EVENTS.daily, vars, settings, link);
  assert.equal(text, [
    "Hi Vivek Buyyani,",
    "",
    "Your Daily Finance account with *Sudheer Finance* is open.",
    "",
    "Account No: FT-F0738B14",
    "Amount Paid to You: *₹45,000*",
    "Daily Payment: *₹500* for 100 days",
    "Start Date: 08 Dec 2026",
    "",
    "View your account details:",
    link,
    "",
    "Thank you!",
    "Sudheer Finance",
    "9160710101",
  ].join("\n"));
});

test("no link (offline): the full account text, every figure included", () => {
  const text = buildConfirmationMessage(CONFIRMATION_EVENTS.daily, vars, settings, "");
  assert.match(text, /has been successfully opened/);
  assert.match(text, /Interest Rate: 11\.11%/);
  assert.match(text, /Expected Completion: 17 Mar 2027/);
  assert.doesNotMatch(text, /View your account details/);
});

test("owner's own template: link added at the end, or its link line dropped offline", () => {
  const custom = { ...settings, whatsappTemplates: { daily_account_opened: "Dear {customer_name}, account {account_number} is ready." } };
  assert.equal(buildConfirmationMessage(CONFIRMATION_EVENTS.daily, vars, custom, link),
    `Dear Vivek Buyyani, account FT-F0738B14 is ready.\n\nView your account details:\n${link}`);
  const withLine = { ...settings, whatsappTemplates: { daily_account_opened: "Dear {customer_name}\nView your account details:\n{receipt_link}\nBye" } };
  assert.equal(buildConfirmationMessage(CONFIRMATION_EVENTS.daily, vars, withLine, ""), "Dear Vivek Buyyani\n\nBye");
});

test("a saved copy of the old default is upgraded to the new short template", () => {
  const saved = { whatsappTemplates: { daily_account_opened: ACCOUNT_OPENED_FULL_TEXT.daily_account_opened } };
  assert.match(resolveWhatsAppTemplate(saved, "daily_account_opened"), /\{receipt_link\}/);
});

test("Account Opening PDF carries every figure from the message", () => {
  const rows = accountOpeningRows("daily", vars).map(row => `${row.name}: ${row.amount}`);
  assert.deepEqual(rows, [
    "Financed Amount: ₹50,000",
    "Amount Paid to Customer: ₹45,000",
    "Interest: ₹5,000",
    "Interest Rate: 11.11%",
    "Daily Payment: ₹500",
    "Repayment Period: 100 days",
    "Start Date: 08 Dec 2026",
    "Expected Completion: 17 Mar 2027",
  ]);
  const model = accountOpeningPdfModel({ kind: "daily", variables: vars, financedAmount: 50000, branding: settings });
  assert.equal(model.title, "ACCOUNT OPENING");
  assert.equal(model.retail.words, "Rupees Fifty Thousand Only");
  // Total repayment is the table's total bar, not repeated as a row.
  assert.equal(model.retail.subtotalLabel, "TOTAL REPAYMENT");
  assert.equal(model.retail.subtotal, "₹50,000");
  assert.equal(model.retail.summary.length, 1);
});

test("link card wording for an opened account", () => {
  const words = documentWording({ kind: "account_opening", amount: 50000 });
  assert.equal(words.noun, "Account");
  assert.equal(words.amountLabel, "Financed Amount");
  assert.equal(words.pill, "Opened");
});

test("business with branches: branch name in the message (and offline text), branch phone in the sign-off", () => {
  const branchLoan = { ...loan, branchId: "b2", branchInfo: { name: "Kukatpally", address: "KPHB Colony", phone: "9000000002" } };
  const branchVars = buildDailyAccountOpenedVariables(branchLoan, settings);
  const text = buildConfirmationMessage(CONFIRMATION_EVENTS.daily, branchVars, settings, link);
  assert.match(text, /Account No: FT-F0738B14\nBranch: Kukatpally\n/);
  assert.match(text, /Sudheer Finance\n9000000002$/);
  const offline = buildConfirmationMessage(CONFIRMATION_EVENTS.daily, branchVars, settings, "");
  assert.match(offline, /Account No: FT-F0738B14\nBranch: Kukatpally\n/);
  const model = accountOpeningPdfModel({ kind: "daily", variables: branchVars, financedAmount: 50000, branding: settings });
  assert.deepEqual(model.retail.meta.find(row => row[0] === "Branch"), ["Branch", "Kukatpally"]);
});

test("one branch: no Branch line, business phone", () => {
  const text = buildConfirmationMessage(CONFIRMATION_EVENTS.daily, vars, settings, "");
  assert.doesNotMatch(text, /Branch:/);
  assert.match(text, /Account No: FT-F0738B14\nFinanced Amount/);
});

test("Account Opening PDF stays on one page with logo, branch address and long terms", async () => {
  const { renderAccountOpeningPdf } = await import("../src/features/receipts/io/accountOpeningPdf.js");
  const terms = Array(4).fill("Payments are due daily before 6 pm. Late payments may attract a penalty as agreed.").join(" ");
  for (const kind of ["daily", "monthly"]) {
    const pdf = renderAccountOpeningPdf({
      kind,
      variables: { ...vars, branch_name: "Kukatpally", monthly_installment: "₹1,000", first_payment_date: "08 Jan 2027" },
      financedAmount: 50000,
      branding: { ...settings, companyAddress: "Plot 12, Road No 4, KPHB Colony 6th Phase, Kukatpally, Hyderabad 500072", companyEmail: "support@example.com", receiptTerms: terms },
      customerPhone: "9876500000",
    });
    assert.equal((pdf.match(/\/Type\s*\/Page[^s]/g) || []).length, 1, kind);
  }
});
