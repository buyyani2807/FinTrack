export function applyTemplate(template = "", variables = {}) {
  return String(template || "").replace(/\{([a-z_]+)\}/gi, (_, key) => {
    const value = variables[key.toLowerCase()] ?? variables[key] ?? "";
    return value == null ? "" : String(value);
  });
}

export const DEFAULT_WHATSAPP_TEMPLATES = {
  // Payment receipts: a short note with a link to the receipt PDF (and its preview card),
  // like Counter bills and sales invoices. {receipt_link} is left out when no link could be
  // made (offline), and the "View your receipt:" line goes with it.
  payment_receipt: `Hi {customer_name},

Thank you for your payment to *{company_name}*.

Receipt No: {receipt_number}
Amount Received: *{amount}*
Payment Mode: {payment_mode}
Remaining Balance: {remaining_balance}

View your receipt:
{receipt_link}

Thank you!
{company_name}
{company_phone}`,
  daily_payment_receipt: `Hi {customer_name},

Thank you for your payment to *{company_name}*.

Receipt No: {receipt_number}
Amount Received: *{amount}*
Payment Mode: {payment_mode}
{day_progress}
Remaining Balance: {remaining_balance}

View your receipt:
{receipt_link}

Thank you!
{company_name}
{company_phone}`,
  chit_payment_receipt: `Hi {customer_name},

Thank you for your chit payment to *{company_name}*.

Receipt No: {receipt_number}
Amount Received: *{amount}*
Payment Month: {payment_month}
Payment Mode: {payment_mode}
Remaining Balance: {remaining_balance}

View your receipt:
{receipt_link}

Thank you!
{company_name}
{company_phone}`,
  monthly_reminder: `Hi {customer_name},
This is a reminder that your Monthly Finance payment of {amount} is due on {due_date}.
Account: {account_id}
Please make the payment on or before the due date.
Thank you,
{company_name}`,
  chit_reminder: `Hi {customer_name},

This is a reminder from {company_name} that your Chit Fund installment of {amount} is due on {due_date}.

Chit Scheme: {scheme_name}
Chit Type: {chit_type}
Month: {month_number} of {total_months}

Please make the payment on or before the due date.

Thank you,
{company_name}
{company_phone}`,
  sales_invoice: `Hi {customer_name},
Thank you for your purchase.
Invoice No: {invoice_number}
Date: {invoice_date}
Amount: {amount}
Due date: {due_date}
Settlement: {settlement}
Thank you,
{company_name}
{company_phone}`,
  ar_reminder: `Hi {customer_name},
This is a reminder that invoice {invoice_number} for {amount} is outstanding.
Due date: {due_date}
Outstanding: {outstanding}
Days overdue: {days_overdue}
Please arrange payment at the earliest.
Thank you,
{company_name}
{company_phone}`,
  // Account opened: a short note and a link to the Account Opening PDF, like payment receipts
  // and Counter bills. With no link (offline) the full text below (ACCOUNT_OPENED_FULL_TEXT) is sent.
  daily_account_opened: `Hi {customer_name},

Your Daily Finance account with *{company_name}* is open.

Account No: {account_number}
Branch: {branch_name}
Amount Paid to You: *{amount_paid}*
Daily Payment: *{daily_installment}* for {repayment_days} days
Start Date: {start_date}

View your account details:
{receipt_link}

Thank you!
{company_name}
{company_phone}`,
  monthly_account_opened: `Hi {customer_name},

Your Monthly Finance account with *{company_name}* is open.

Account No: {account_number}
Branch: {branch_name}
Amount Paid to You: *{amount_paid}*
Monthly Payment: *{monthly_installment}* ({interest_rate})
First Payment Date: {first_payment_date}

View your account details:
{receipt_link}

Thank you!
{company_name}
{company_phone}`,
  chit_lift_confirmation: `Hello {member_name},
Congratulations! Your chit has been successfully lifted.
Scheme: {scheme_name}
Chit Type: {chit_type}
Chit Value: {chit_value}
Month: Month {month_number}
Winning Bid / Amount Lifted: {amount_lifted}
Commission: {commission}
Discount: {discount}
Dividend: {dividend}
Monthly Installment: {monthly_installment}
Remaining Period: {remaining_months} months
Date: {lift_date}
Thank you,
{company_name}`,
  payment_advice: `Hi {supplier_name},
Please find payment advice for {amount}.
Payment Date: {payment_date}
Payment Mode: {payment_mode}
Reference: {payment_reference}
Voucher / Bill: {voucher_number}
Thank you,
{company_name}
{company_phone}`,
  purchase_document: `Hi {supplier_name},
Purchase document {document_number} dated {document_date}.
Amount: {amount}
Due date: {due_date}
Items / notes: {notes}
Thank you,
{company_name}
{company_phone}`,
  party_statement: `Hi {party_name},
Please find your statement from {company_name}.
Period: {period_from} to {period_to}
Opening: {opening_balance}
Closing: {closing_balance}
Please review and confirm.
{company_phone}`,
};

// Built-in receipt templates before the short-note-with-link format. The Settings page saved
// copies of these alongside any real edit, so a saved template that matches one exactly is
// treated as "not customised" and gets the current default.
/**
 * The full account-opened messages (the defaults before the account link). Sent when no link
 * could be made, so the customer still gets every figure; also retired as saved defaults.
 */
export const ACCOUNT_OPENED_FULL_TEXT = {
  daily_account_opened: `Hello {customer_name},
Your Daily Finance account has been successfully opened.
Account No: {account_number}
Financed Amount: {financed_amount}
Amount Paid to Customer: {amount_paid}
Interest: {interest_amount}
Interest Rate: {interest_rate}
Total Repayment: {total_repayment}
Daily Payment: {daily_installment}
Repayment Period: {repayment_days} days
Start Date: {start_date}
Expected Completion: {completion_date}
Thank you,
{company_name}`,
  monthly_account_opened: `Hello {customer_name},
Your Monthly Finance account has been successfully opened.
Account No: {account_number}
Financed Amount: {financed_amount}
Amount Paid to Customer: {amount_paid}
Interest Rate: {interest_rate}
First Month Interest: {interest_amount}
Monthly Payment: {monthly_installment}
Start Date: {start_date}
First Payment Date: {first_payment_date}
Thank you,
{company_name}`,
};

/** Sent when no link could be made: the full text, with the branch once the business has branches. */
export const ACCOUNT_OPENED_OFFLINE_TEXT = Object.fromEntries(Object.entries(ACCOUNT_OPENED_FULL_TEXT)
  .map(([key, text]) => [key, text.replace("Account No: {account_number}\n", "Account No: {account_number}\nBranch: {branch_name}\n")]));

const RETIRED_RECEIPT_TEMPLATES = {
  daily_account_opened: ACCOUNT_OPENED_FULL_TEXT.daily_account_opened,
  monthly_account_opened: ACCOUNT_OPENED_FULL_TEXT.monthly_account_opened,
  payment_receipt: `Hi {customer_name},
We have received your payment of {amount}.
Receipt No: {receipt_number}
Account: {account_id}
Payment Date: {payment_date}
Payment Mode: {payment_mode}
Remaining Balance: {remaining_balance}
Thank you.
{company_name}`,
  daily_payment_receipt: `Hi {customer_name},

We have received your payment of {amount}.

Receipt No: {receipt_number}
Account: {account_id}
Payment Date: {payment_date}
Payment Mode: {payment_mode}
{day_progress}
Remaining Balance: {remaining_balance}

Thank you for your payment.
{company_name}
Bachupally | {company_phone}`,
  chit_payment_receipt: `Hi {customer_name},

We have received your payment of {amount}.

Receipt No: {receipt_number}
Account: {account_id}
Payment Date: {payment_date}
Payment Mode: {payment_mode}
Payment Month: {payment_month}
Remaining Balance: {remaining_balance}

Thank you for your payment.
{company_name}
Bachupally | {company_phone}`,
};

const sameTemplate = (a, b) => String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim();

/** True when a saved template is just a copy of an older built-in default for that key. */
export function isRetiredDefaultTemplate(key, text) {
  return Boolean(RETIRED_RECEIPT_TEMPLATES[key]) && sameTemplate(text, RETIRED_RECEIPT_TEMPLATES[key]);
}

export function resolveWhatsAppTemplate(settings = {}, key = "payment_receipt") {
  const custom = settings?.whatsappTemplates?.[key];
  const trimmed = custom?.trim() || "";
  if (key === "chit_reminder" && trimmed) {
    // Upgrade older saved templates that omit chit type or still show days remaining.
    if (/days.?remaining/i.test(trimmed) || !/\{chit_type\}/i.test(trimmed) || !/\{scheme_name\}/i.test(trimmed)) {
      return DEFAULT_WHATSAPP_TEMPLATES.chit_reminder;
    }
  }
  if (trimmed && isRetiredDefaultTemplate(key, trimmed)) return DEFAULT_WHATSAPP_TEMPLATES[key];
  return trimmed || DEFAULT_WHATSAPP_TEMPLATES[key] || "";
}
