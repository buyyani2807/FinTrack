import { uploadOrganizationPdfLink } from "../../accounts/io/receiptLink.js";
import { withReceiptBranding } from "../model/receiptModel.js";
import { accountOpeningPdfFile } from "./accountOpeningPdf.js";

// The link sent when a Daily / Monthly Finance account is opened: the Account Opening PDF is
// uploaded under the organization (like Finance receipts, 156_receipt_links_all_modules.sql)
// and shared as a short myfintracker.com/b/<code> link. The card says "Account" with the
// financed amount once 162_account_opening_link.sql is run.

export const ACCOUNT_LINK_DAYS = 90;

/** Resolves to the link, or "" when it can't be made (offline, not signed in, no upload). */
export async function accountOpeningLinkFor({ token, loan, variables, settings = {} }) {
  if (!token || !loan?.id) return "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "";
  const kind = loan.kind === "monthly" ? "monthly" : "daily";
  const financedAmount = Number(kind === "monthly" ? loan.principal : loan.collectionAmount) || 0;
  // Branch name, address and phone on the PDF, as on payment receipts.
  const base = withReceiptBranding({}, settings);
  const branch = loan.branchInfo || null;
  const branding = branch?.name
    ? { ...base, companyName: `${base.companyName} · ${branch.name}`, companyAddress: branch.address || base.companyAddress, companyPhone: branch.phone || base.companyPhone }
    : base;
  const file = accountOpeningPdfFile({ kind, variables, financedAmount, branding, customerPhone: loan.phone || "" });
  if (!file) return "";
  return uploadOrganizationPdfLink({
    token,
    billKey: `finance-open-${loan.id}`,
    file,
    days: ACCOUNT_LINK_DAYS,
    details: {
      kind: "account_opening",
      businessName: base.companyName || "",
      customerName: loan.customerName || "",
      billNo: variables?.account_number || "",
      billDate: loan.startDate || "",
      amount: financedAmount,
      balance: 0,
    },
  }).catch(() => "");
}
