import { downloadPdf, pdfBinaryToBytes, renderDocumentPdf } from "../../accounts/io/documentPdf.js";
import { rupeesInWords } from "../../accounts/model/payroll.js";

// "Account Opening" PDF for a new Daily / Monthly Finance account, in the same bordered layout
// as payment receipts (receiptPdf.js). It sits behind the WhatsApp link sent when the account
// is opened, the way a Counter bill PDF sits behind the bill link.
// `variables` are the confirmation template values (already formatted: "₹50,000", "11.11%").

const clean = value => String(value ?? "").trim();

/** Rows shown on the PDF; blank values are left out. */
export function accountOpeningRows(kind, v = {}) {
  const rows = kind === "monthly"
    ? [
      ["Financed Amount", v.financed_amount],
      ["Amount Paid to Customer", v.amount_paid],
      ["Interest Rate", v.interest_rate],
      ["First Month Interest", v.interest_amount],
      ["Monthly Payment", v.monthly_installment],
      ["Start Date", v.start_date],
      ["First Payment Date", v.first_payment_date],
    ]
    : [
      ["Financed Amount", v.financed_amount],
      ["Amount Paid to Customer", v.amount_paid],
      ["Interest", v.interest_amount],
      ["Interest Rate", v.interest_rate],
      ["Total Repayment", v.total_repayment],
      ["Daily Payment", v.daily_installment],
      ["Repayment Period", clean(v.repayment_days) ? `${clean(v.repayment_days)} days` : ""],
      ["Start Date", v.start_date],
      ["Expected Completion", v.completion_date],
    ];
  return rows.filter(([, value]) => clean(value)).map(([name, value]) => ({ name, detail: "", amount: clean(value) }));
}

/**
 * @param {object} args
 * @param {"daily"|"monthly"} args.kind
 * @param {object} args.variables confirmation template values
 * @param {number} args.financedAmount for "amount in words"
 * @param {object} args.branding companyName, companyPhone, companyAddress, companyEmail, companyLogoUrl, receiptTerms
 * @param {string} args.customerPhone
 */
export function accountOpeningPdfModel({ kind = "daily", variables = {}, financedAmount = 0, branding = {}, customerPhone = "" }) {
  const v = variables;
  const daily = kind !== "monthly";
  const label = daily ? "Daily Finance" : "Monthly Finance";
  return {
    title: "ACCOUNT OPENING",
    seller: { name: clean(branding.companyName) || clean(v.company_name) || "MyFinTracker", logoDataUrl: branding.companyLogoUrl || "" },
    party: { name: clean(v.customer_name) },
    footer: "Thank you.",
    retailLayout: true,
    retail: {
      phone: clean(branding.companyPhone || v.company_phone),
      address: clean(branding.companyAddress),
      email: clean(branding.companyEmail),
      gstin: "",
      meta: [
        ["Account No.", clean(v.account_number) || "-"],
        ["Account Type", label],
        clean(v.branch_name) ? ["Branch", clean(v.branch_name)] : null,
        ["Opened On", clean(v.start_date) || "-"],
      ].filter(Boolean),
      partyHeading: "Customer",
      customerName: clean(v.customer_name) || "Customer",
      customerPhone: clean(customerPhone),
      particulars: true,
      amountColumnLabel: "Details",
      items: accountOpeningRows(kind, v),
      subtotalLabel: daily ? "TOTAL REPAYMENT" : "FINANCED AMOUNT",
      subtotal: clean(daily ? v.total_repayment : v.financed_amount),
      taxLines: [],
      summary: daily
        ? [
          { label: "Daily Payment", value: clean(v.daily_installment), bold: true, big: true, rule: true },
          clean(v.repayment_days) ? { label: "Repayment Period", value: `${clean(v.repayment_days)} days` } : null,
          clean(v.completion_date) ? { label: "Expected Completion", value: clean(v.completion_date) } : null,
        ].filter(Boolean)
        : [
          { label: "Monthly Payment", value: clean(v.monthly_installment), bold: true, big: true, rule: true },
          clean(v.first_payment_date) ? { label: "First Payment Date", value: clean(v.first_payment_date) } : null,
        ].filter(Boolean),
      wordsLabel: "Financed Amount (in words)",
      words: rupeesInWords(Number(financedAmount || 0)),
      settlement: "",
      notes: [clean(branding.receiptTerms) ? ["Terms", clean(branding.receiptTerms)] : null].filter(Boolean),
      bankLines: [],
    },
  };
}

export function renderAccountOpeningPdf(args) {
  return renderDocumentPdf(accountOpeningPdfModel(args), { template: "a4" });
}

export function accountOpeningPdfFileName(variables = {}) {
  return `account-${String(variables.account_number || "opening").replace(/[^A-Za-z0-9_-]/g, "-")}.pdf`;
}

/** PDF as a File, for uploading behind the WhatsApp link. Null outside a browser. */
export function accountOpeningPdfFile(args) {
  if (typeof File !== "function") return null;
  return new File([pdfBinaryToBytes(renderAccountOpeningPdf(args))], accountOpeningPdfFileName(args.variables), { type: "application/pdf" });
}

export function downloadAccountOpeningPdf(args) {
  downloadPdf(renderAccountOpeningPdf(args), accountOpeningPdfFileName(args.variables));
}
