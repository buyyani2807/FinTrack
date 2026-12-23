// Mocked owner session plus a small set of books (one company, a few ledgers,
// parties, vouchers, items and cashbook rows) so Accounts screens render real rows.
import { Buffer } from "node:buffer";

const makeE2eToken = (sub = "e2e-user") => {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub })).toString("base64url");
  return `${header}.${payload}.e2e`;
};

const coa = (id, code, name, group_type, account_type, opening_balance = 0) => ({
  id, code, name, group_type, account_type, is_system: true, is_active: true, opening_balance,
  opening_side: group_type === "asset" || group_type === "expense" ? "dr" : "cr", parent_id: null,
});
const COA = [
  coa("cash", "1000", "Cash", "asset", "cash", 5000),
  coa("bank", "1010", "HDFC Bank", "asset", "bank", 20000),
  coa("debtors", "1100", "Sundry Debtors", "asset", "receivable"),
  coa("creditors", "2000", "Sundry Creditors", "liability", "payable"),
  coa("capital", "3000", "Capital", "equity", "capital", 25000),
  coa("sales", "4000", "Sales", "income", "sales"),
  coa("purchases", "5000", "Purchases", "expense", "purchase"),
  coa("rent", "5100", "Rent", "expense", "expense"),
];
const coaRef = id => ({ code: COA.find(a => a.id === id).code, name: COA.find(a => a.id === id).name });

const PARTIES = [
  { id: "p1", party_type: "customer", name: "Ravi Stores", phone: "9876543210", email: "", address: "MG Road", gstin: "", state_code: "29", gst_registration: "unregistered", notes: "", is_active: true },
  { id: "p2", party_type: "supplier", name: "Sri Wholesale", phone: "9876500000", email: "", address: "", gstin: "", state_code: "29", gst_registration: "unregistered", notes: "", is_active: true },
  { id: "p3", party_type: "employee", name: "Anita Rao", phone: "9845011122", email: "", address: "", gstin: "", state_code: "29", gst_registration: "unregistered", notes: "", is_active: true },
  { id: "p9", party_type: "employee", name: "Ravi Kumar", phone: "9845033344", email: "", address: "", gstin: "", state_code: "29", gst_registration: "unregistered", notes: "", is_active: true },
];

const voucher = (id, voucher_type, voucher_number, voucher_date, party_id, narration, due_date = null) => ({
  id, voucher_type, voucher_number, voucher_date, narration, status: "posted", party_id, source_module: null, source_type: null,
  source_transaction_id: null, cancel_reason: null, due_date, settlements: [], created_at: `${voucher_date}T10:00:00Z`, posted_at: `${voucher_date}T10:00:00Z`,
});
const VOUCHERS = [
  voucher("v1", "sales", "S-1", "2026-09-10", "p1", "Credit sale", "2026-09-20"),
  voucher("v2", "receipt", "R-1", "2026-09-15", "p1", "Part payment"),
  voucher("v3", "purchase", "P-1", "2026-09-05", "p2", "Stock purchase", "2026-10-05"),
  voucher("v4", "payment", "PY-1", "2026-09-12", null, "Shop rent"),
];
let lineNo = 0;
const line = (voucher_id, coa_id, debit, credit, party_id = null) => ({
  id: `l${++lineNo}`, voucher_id, line_no: lineNo, coa_id, party_id, debit, credit, description: "", acc_coa: coaRef(coa_id),
});
const LINES = [
  line("v1", "debtors", 12000, 0, "p1"), line("v1", "sales", 0, 12000),
  line("v2", "cash", 4000, 0), line("v2", "debtors", 0, 4000, "p1"),
  line("v3", "purchases", 8000, 0), line("v3", "creditors", 0, 8000, "p2"),
  line("v4", "rent", 3000, 0), line("v4", "bank", 0, 3000),
];

const ITEMS = [
  { id: "it1", item_type: "product", name: "Basmati Rice 25kg", sku: "RICE25", category_id: "cat1", unit: "Bag", description: "", selling_price: 1800, purchase_price: 1500, gst_rate: 5, hsn_sac: "1006", opening_stock: 40, opening_stock_date: "2026-04-01", opening_rate: 1450, reorder_level: 10, is_active: true },
  { id: "it2", item_type: "product", name: "Sunflower Oil 1L", sku: "OIL1", category_id: null, unit: "Nos", description: "", selling_price: 160, purchase_price: 130, gst_rate: 5, hsn_sac: "1512", opening_stock: 3, opening_stock_date: "2026-04-01", opening_rate: 125, reorder_level: 12, is_active: true },
];

const cashEntry = (id, ledger, entry_date, transaction_type, category, description, money_in, money_out) => ({
  id, ledger_account_id: ledger.id, ledger_accounts: { name: ledger.name, account_type: ledger.account_type }, entry_date, entry_time: "10:00:00",
  transaction_type, category, description, money_in, money_out, reference: "", notes: "", source_type: "manual", source_id: null, source_line_key: null,
  customer_id: null, finance_account_id: null, receipt_number: "", payment_mode: "cash", is_editable: true, created_at: `${entry_date}T04:30:00Z`,
});
const LEDGERS = [
  { id: "la-cash", account_type: "cash", name: "Cash in hand", bank_account_last4: "", is_default: true, is_active: true },
  { id: "la-bank", account_type: "bank", name: "HDFC Current", bank_account_last4: "4321", is_default: false, is_active: true },
];

const financeAccount = (n, name, extra, payments, status = "active") => ({
  id: `fa${n}`, customer_id: `c${n}`, customers: { full_name: name, phone: "9876543210", address: "MG Road" }, kind: "daily",
  start_date: "2026-08-20", status, collection_order: n, disbursement_mode: "cash", payments, rate_changes: [],
  customer_portal_credentials: [], created_at: "2026-08-20T09:00:00Z", ...extra,
});
const financePayment = (n, paidOn, total) => ({
  id: `fp${n}`, paid_on: paidOn, mode: "cash", total_amount: total, interest_amount: 0, principal_amount: 0, penalty_amount: 0,
  receipt_number: `R${n}`, created_at: `${paidOn}T10:00:00Z`, profiles: { full_name: "E2E Owner" },
});
const FINANCE_ACCOUNTS = [
  financeAccount(1, "Ravi Kumar", { collection_amount: 12000, disbursed_amount: 10000, daily_collection: 120 }, [financePayment(1, "2026-09-27", 120), financePayment(2, "2026-09-29", 240)]),
  financeAccount(2, "Lakshmi Devi", { collection_amount: 24000, disbursed_amount: 20000, daily_collection: 240 }, [financePayment(3, "2026-09-28", 240)]),
  financeAccount(3, "Suresh Babu", { collection_amount: 6000, disbursed_amount: 5000, daily_collection: 60 }, [financePayment(4, "2026-09-30", 60)]),
  financeAccount(4, "Meena Traders", {
    kind: "monthly",
    principal: 50000,
    monthly_interest_rate: 2,
    start_date: "2026-08-30",
    customers: { full_name: "Meena Traders", phone: "", address: "" },
  }, []),
];

const restRows = url => {
  // The app reads pages until one comes back empty; every mock row fits on the first page.
  if (/[?&]offset=[1-9]/.test(url)) return [];
  if (url.includes("/finance_accounts?")) return FINANCE_ACCOUNTS;
  if (url.includes("/chit_schemes?")) return [{ id: "s1", name: "Morning Auction", chit_type: "auction", chit_value: 30000, duration_months: 3, member_count: 3, status: "active", installment_amount: 10000, commission_percent: 4 }];
  if (url.includes("/profiles?")) return [{ id: "e2e-user", full_name: "E2E Owner", role: "owner", is_active: true, organizations: { name: "E2E Finance" } }];
  if (url.includes("/acc_settings?")) return [{ company_name: "E2E Traders", fy_start_month: 4, books_started_on: "2026-04-01", integration_enabled: false }];
  if (url.includes("/acc_coa?")) return COA;
  if (url.includes("/acc_parties?")) return PARTIES;
  if (url.includes("/acc_vouchers?")) return VOUCHERS;
  if (url.includes("/acc_voucher_lines?")) return LINES;
  if (url.includes("/acc_items?")) return ITEMS;
  if (url.includes("/acc_item_categories?")) return [{ id: "cat1", name: "Grains", is_active: true }];
  if (url.includes("/acc_bank_statements?")) return [{ id: "bs1", coa_id: "bank", statement_date: "2026-09-30", opening_balance: 20000, closing_balance: 17000, acc_coa: coaRef("bank") }];
  if (url.includes("/acc_bank_statement_lines?")) return [{ id: "bl1", statement_id: "bs1", line_date: "2026-09-12", description: "RENT SEPT", reference: "NEFT1", amount: 3000, direction: "out", matched_voucher_line_id: null, match_status: "unmatched" }];
  if (url.includes("/ledger_accounts?")) return LEDGERS;
  if (url.includes("/cashbook_entries?")) return [
    cashEntry("ce1", LEDGERS[0], "2026-09-30", "manual_in", "Other Income", "Counter sales", 2500, 0),
    cashEntry("ce2", LEDGERS[1], "2026-09-29", "expense", "Rent", "Shop rent", 0, 3000),
  ];
  return [];
};
const rpcResult = name => {
  if (name === "acc_list_companies") return [{ id: "co1", name: "E2E Traders", is_primary: true, books_started_on: "2026-04-01", fy_start_month: 4, status: "active" }];
  if (name === "accounts_access_role") return "owner";
  if (name === "acc_payroll_bundle") return {
    phase: 1,
    profiles: [
      { party_id: "p3", basic: 18000, hra: 6000, allowance: 0, day_basis: 30, pay_type: "monthly", rate: 0, overtime_rate: 100, paid_leave_quota: 12, sick_leave_quota: 6, pf: 1800, esi: 0, professional_tax: 200, tds: 0, other_deduction: 0 },
      { party_id: "p9", basic: 0, hra: 0, allowance: 0, day_basis: 0, pay_type: "daily", rate: 600, overtime_rate: 0, paid_leave_quota: 0, sick_leave_quota: 0, pf: 0, esi: 0, professional_tax: 0, tds: 0, other_deduction: 0 },
    ],
    days: [
      { party_id: "p3", work_date: "2026-09-02", status: "absent", hours: 0, overtime_hours: 0 },
      { party_id: "p3", work_date: "2026-09-05", status: "present", hours: 0, overtime_hours: 2 },
    ],
    leave: [{ id: "lv1", party_id: "p3", leave_type: "paid", from_date: "2026-09-10", to_date: "2026-09-11", note: "Family function" }],
    leave_used: [{ party_id: "p3", leave_type: "paid", days: 2 }],
    holidays: [{ date: "2026-09-15", name: "Founders day" }],
    advances: [{ id: "adv1", party_id: "p3", kind: "loan", given_on: "2026-08-10", amount: 10000, emi: 2500, note: "Festival loan", post_to_books: true, voucher_id: "v-adv1", status: "open", recovered: 2500 }],
    run: null,
  };
  if (name === "acc_payroll_phase3_bundle") return {
    staff: [{ party_id: "p3", joined_on: "2020-04-01", left_on: null, fixed_term: false, bank_holder: "Anita Rao", bank_account: "001234567890", bank_ifsc: "HDFC0001234", bank_name: "HDFC Bank" }],
    revisions: [
      { id: "rv1", party_id: "p3", effective_from: "2000-01-01", pay_type: "monthly", basic: 15000, hra: 5000, allowance: 0, rate: 0, note: "Starting pay", created_at: "2026-04-01T00:00:00Z" },
      { id: "rv2", party_id: "p3", effective_from: "2026-08-01", pay_type: "monthly", basic: 18000, hra: 6000, allowance: 0, rate: 0, note: "Annual raise", created_at: "2026-08-01T00:00:00Z" },
    ],
    settlements: [],
    logins: [{ party_id: "p3", staff_id: "ST-1A2B3C4D", enabled: true, locked: false }],
    punches: [{ id: "pn1", party_id: "p3", work_date: "2026-09-29", in_at: "2026-09-29T03:35:00Z", in_lat: 12.9716, in_lng: 77.5946, in_accuracy: 12, out_at: "2026-09-29T12:40:00Z", out_lat: 12.9716, out_lng: 77.5946, out_accuracy: 15, has_in_photo: true, has_out_photo: true }],
    requests: [{ id: "rq1", party_id: "p3", leave_type: "sick", from_date: "2026-09-22", to_date: "2026-09-22", note: "Fever", status: "pending", created_at: "2026-09-21T10:00:00Z" }],
  };
  return [];
};

export async function mockAccountsWorkspace(page) {
  await page.addInitScript(() => {
    // Freeze "today" inside the mocked financial year (FY 2026-27).
    const frozen = new Date("2026-09-30T12:00:00Z").valueOf();
    const RealDate = Date;
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [frozen])); }
      static now() { return frozen; }
    };
    localStorage.setItem("fintrack-accounts-onboarding-v1:co1", "done");
    sessionStorage.setItem("fintrack-accounts-nav", "expanded");
  });
  await page.route("**/api/auth/session", route => (route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ access_token: makeE2eToken(), expires_in: 3600 }) })
    : route.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
  await page.route("**/api/agents", route => (route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "ag1", full_name: "Suresh Agent", email: "suresh@example.com", phone: "9876500000", is_active: true, assigned_customer_count: 0 }]) })
    : route.fulfill({ status: 200, contentType: "application/json", body: "{}" })));
  await page.route("**/rest/v1/**", route => {
    const url = route.request().url();
    const rpc = url.match(/\/rest\/v1\/rpc\/([a-z_0-9]+)/);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rpc ? rpcResult(rpc[1]) : restRows(url)) });
  });
}
