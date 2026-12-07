import { grandfatheredSubscription, normalizeSubscription } from "../features/commercial/trial.js";
import { supabase } from "./supabase";
import { CHIT_TYPES } from "../features/chitFund/model/fixedChit.js";
import { flattenSchemePaymentsForReminders } from "../features/receipts/model/upcomingPayments.js";
import { portalResult } from "./portalResult.js";

const asNumber = value => Number(value || 0);
const memberDisplayName = row => row?.chit_members?.full_name || row?.full_name || "";
const sortMembersByName = rows => [...(rows || [])].sort((a, b) => memberDisplayName(a).localeCompare(memberDisplayName(b), undefined, { sensitivity: "base" }));

const CHIT_SCHEME_LIST_COLUMNS = [
  "id", "name", "chit_type", "chit_value", "duration_months", "member_count", "installment_amount",
  "commission_percent", "fixed_commission_amount", "fixed_initial_lift_amount", "fixed_monthly_increment",
  "predefined_manager_commission_percent", "start_date", "min_bid_percent", "max_bid_percent",
  "late_penalty_amount", "security_deposit_amount", "status",
].join(",");
const CHIT_ACTIVE_SCHEME_COLUMNS = "id,name,chit_type,chit_value,member_count,duration_months,status,start_date";
const CHIT_CYCLE_BOARD_COLUMNS = "id,scheme_id,cycle_number,cycle_date,winning_bid_amount,winning_enrollment_id,status,commission_amount,distributable_amount";
const CHIT_ENROLLMENT_BOARD_COLUMNS = "id,scheme_id,ticket_number,status,chit_members(full_name)";
const FIXED_LIFT_BOARD_COLUMNS = "id,scheme_id,month_number,status,enrollment_id,lift_amount,manager_commission,lift_date";
const PREDEFINED_SCHEDULE_BOARD_COLUMNS = "id,scheme_id,month_number,status,enrollment_id,bid_amount,net_receivable,emi,manager_commission,assigned_date";

let chitDashboardCache = { token: "", at: 0, payload: null };
const CHIT_DASHBOARD_CACHE_MS = 30_000;

export const invalidateChitDashboardCache = () => {
  chitDashboardCache = { token: "", at: 0, payload: null };
};

export const seedChitDashboardCache = (token, payload) => {
  writeChitDashboardCache(token, payload);
};

const readChitDashboardCache = token => {
  if (chitDashboardCache.token !== token || !chitDashboardCache.payload) return null;
  if (Date.now() - chitDashboardCache.at > CHIT_DASHBOARD_CACHE_MS) return null;
  return chitDashboardCache.payload;
};

const writeChitDashboardCache = (token, payload) => {
  chitDashboardCache = { token, at: Date.now(), payload };
};

export const loadChitBoardRelated = token => Promise.all([
  supabase.query(`/rest/v1/chit_cycles?select=${CHIT_CYCLE_BOARD_COLUMNS}&order=cycle_number.asc`, token),
  supabase.query(`/rest/v1/chit_enrollments?select=${CHIT_ENROLLMENT_BOARD_COLUMNS}&order=scheme_id.asc,ticket_number.asc`, token),
  supabase.query(`/rest/v1/fixed_chit_lifts?select=${FIXED_LIFT_BOARD_COLUMNS}&order=month_number.asc`, token).catch(() => []),
  supabase.query(`/rest/v1/predefined_chit_schedule?select=${PREDEFINED_SCHEDULE_BOARD_COLUMNS}&order=month_number.asc`, token).catch(() => []),
]).then(([cycles, enrollments, fixedLifts, predefinedSchedule]) => ({
  cycles,
  enrollments,
  fixedLifts,
  predefinedSchedule,
}));

const mapOrganizationSettings = organization => ({
  companyName: organization?.name || "",
  companyAddress: organization?.company_address || "",
  companyPhone: organization?.company_phone || "",
  companyEmail: organization?.company_email || "",
  companyLogoUrl: organization?.company_logo_url || "",
  receiptFooter: organization?.receipt_footer || "",
  receiptTerms: organization?.receipt_terms || "",
  whatsappTemplates: organization?.whatsapp_templates || {},
  reminderSettings: organization?.reminder_settings || {
    monthly: { 7: true, 3: true, 1: true, 0: true },
    chit: { 7: true, 3: true, 1: true, 0: true },
    confirmations: { daily_account: true, monthly_account: true, chit_lift: true },
  },
  featurePacks: Array.isArray(organization?.feature_packs) ? organization.feature_packs : ["full"],
  moduleOverrides: organization?.module_overrides && typeof organization.module_overrides === "object"
    ? organization.module_overrides
    : {},
  einvoiceSettings: organization?.einvoice_settings && typeof organization.einvoice_settings === "object"
    ? organization.einvoice_settings
    : {},
});

const ORG_RECEIPT_SETTINGS_SELECT = "name,company_address,company_phone,company_email,company_logo_url,receipt_footer,receipt_terms,whatsapp_templates,reminder_settings,feature_packs,module_overrides,einvoice_settings";

const isMissingSchemaError = error => {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("does not exist") || message.includes("could not find") || message.includes("schema cache");
};

async function loadProfileOrganization(token, profileSelect) {
  const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  try {
    return await supabase.query(
      `/rest/v1/profiles?id=eq.${payload.sub}&select=${profileSelect},organizations(${ORG_RECEIPT_SETTINGS_SELECT})&limit=1`,
      token,
    );
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    return supabase.query(
      `/rest/v1/profiles?id=eq.${payload.sub}&select=${profileSelect},organizations(name)&limit=1`,
      token,
    );
  }
}

export async function loadWorkspace(token) {
  // The subscription depends only on the signed-in user, so fetch it alongside the profile instead of
  // after it. This takes one round trip off every sign-in and reload. A profile failure still throws below.
  const subscriptionPromise = loadSubscription(token);
  subscriptionPromise.catch(() => {});
  const rows = await loadProfileOrganization(token, "id,full_name,role,is_active");
  const profile = rows[0];
  const organization = Array.isArray(profile?.organizations) ? profile.organizations[0] : profile?.organizations;
  if (profile?.role !== "owner" && profile?.role !== "staff" && profile?.role !== "accounts" && profile?.role !== "finance_partner" && profile?.role !== "branch_manager") {
    throw new Error("Could not load workspace role.");
  }
  let businessName = organization?.name || "My Finance Business";
  let collectionScope = "";
  let accountsCompanyId = "";
  // Branch a login is limited to (migration 160): branch managers, and agents / partners the owner limited.
  let financeBranchId = "";
  if (profile.role === "branch_manager" || profile.role === "finance_partner" || profile.role === "staff") {
    try {
      const [self] = await supabase.query(`/rest/v1/profiles?id=eq.${profile.id}&select=finance_branch_id&limit=1`, token);
      financeBranchId = self?.finance_branch_id || "";
    } catch {
      // Before migration 160 there are no branches.
    }
  }
  if (profile.role === "staff") {
    try {
      const [self] = await supabase.query(`/rest/v1/profiles?id=eq.${profile.id}&select=collection_scope,accounts_company_id&limit=1`, token);
      collectionScope = self?.collection_scope || "";
      accountsCompanyId = self?.accounts_company_id || "";
    } catch {
      // Columns arrive with migration 085. Until then the agent keeps the workspace name.
    }
    try {
      const companyName = await supabase.rpc("my_agent_company_name", {}, token);
      const name = typeof companyName === "string" ? companyName.trim() : "";
      if (name) businessName = name;
    } catch {
      // Sign-in still works. The route sheet names the company once collections load.
    }
  }
  return {
    businessName,
    collectionScope,
    accountsCompanyId,
    financeBranchId,
    fullName: profile?.full_name || "",
    role: profile.role,
    active: profile?.is_active !== false,
    id: profile?.id || "",
    organizationSettings: mapOrganizationSettings(organization),
    subscription: await subscriptionPromise,
  };
}

async function loadSubscription(token) {
  try {
    const payload = await supabase.rpc("current_workspace_subscription", {}, token);
    return normalizeSubscription(payload);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    return grandfatheredSubscription();
  }
}

export async function loadOrganizationSettings(token) {
  const rows = await loadProfileOrganization(token, "id");
  const organization = Array.isArray(rows[0]?.organizations) ? rows[0].organizations[0] : rows[0]?.organizations;
  return mapOrganizationSettings(organization);
}

export async function saveOrganizationSettings(token, settings) {
  return supabase.rpc("update_organization_receipt_settings", {
    input_company_name: settings.companyName || null,
    input_company_address: settings.companyAddress ?? null,
    input_company_phone: settings.companyPhone ?? null,
    input_company_email: settings.companyEmail ?? null,
    input_company_logo_url: settings.companyLogoUrl ?? null,
    input_receipt_footer: settings.receiptFooter ?? null,
    input_receipt_terms: settings.receiptTerms ?? null,
    input_whatsapp_templates: settings.whatsappTemplates ?? null,
    input_reminder_settings: settings.reminderSettings ?? null,
  }, token);
}

export const logReceiptActivity = (token, paymentSource, paymentId, action) => supabase.rpc("log_receipt_activity", {
  input_payment_source: paymentSource,
  input_payment_id: paymentId,
  input_action: action,
}, token);

export const markPaymentReminderSent = (token, reminderSource, sourceId, cycleKey, daysBefore) => supabase.rpc("mark_payment_reminder_sent", {
  input_reminder_source: reminderSource,
  input_source_id: sourceId,
  input_cycle_key: cycleKey,
  input_days_before: daysBefore,
}, token);

export const claimTransactionConfirmation = async (token, eventType, sourceId) => {
  try {
    return Boolean(await supabase.rpc("claim_transaction_confirmation", {
      input_event_type: eventType,
      input_source_id: sourceId,
    }, token));
  } catch (error) {
    if (isMissingSchemaError(error)) return true; // allow open when migration not applied yet
    throw error;
  }
};

export const updateTransactionConfirmationStatus = async (token, eventType, sourceId, status, errorText = null) => {
  try {
    await supabase.rpc("update_transaction_confirmation_status", {
      input_event_type: eventType,
      input_source_id: sourceId,
      input_status: status,
      input_error: errorText,
    }, token);
  } catch (error) {
    if (isMissingSchemaError(error)) return;
    throw error;
  }
};

export const recordTransactionConfirmationResend = async (token, eventType, sourceId, status = "opened", errorText = null) => {
  try {
    await supabase.rpc("record_transaction_confirmation_resend", {
      input_event_type: eventType,
      input_source_id: sourceId,
      input_status: status,
      input_error: errorText,
    }, token);
  } catch (error) {
    if (isMissingSchemaError(error)) return;
    throw error;
  }
};

export const loadTransactionConfirmationLog = async token => {
  try {
    return await supabase.query(
      "/rest/v1/transaction_confirmation_log?select=event_type,source_id,status,sent_at,resend_count,last_resent_at,last_error&order=created_at.desc",
      token,
    );
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
};

export const loadPaymentReminderLog = async token => {
  try {
    return await supabase.query("/rest/v1/payment_reminder_log?select=reminder_source,source_id,cycle_key,days_before,sent_at&order=sent_at.desc", token);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
};

const schemeInFilter = schemeIds => (schemeIds.length ? `in.(${schemeIds.join(",")})` : "");

async function querySchemeRows(token, table, schemeIds, order = "due_date.asc") {
  if (!schemeIds.length) return [];
  try {
    return await supabase.query(`/rest/v1/${table}?scheme_id=${schemeInFilter(schemeIds)}&select=*&order=${order}`, token);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

async function loadUpcomingChitPaymentsFromSchemes(token) {
  const schemes = (await loadChitSchemes(token).catch(() => [])).filter(scheme => scheme.status === "active");
  if (!schemes.length) return [];

  const schemeIds = schemes.map(scheme => scheme.id);
  const auctionSchemes = schemes.filter(scheme => (scheme.chit_type || CHIT_TYPES.AUCTION) === CHIT_TYPES.AUCTION);
  const fixedSchemes = schemes.filter(scheme => scheme.chit_type === CHIT_TYPES.FIXED);
  const predefinedSchemes = schemes.filter(scheme => scheme.chit_type === CHIT_TYPES.FIXED_PREDEFINED_BID);

  // Members, auction months and the Fixed / Predefined schedules are independent of each other, so they
  // load together instead of one after another (was five sequential round trips on the dashboard).
  const loadAuction = async () => {
    if (!auctionSchemes.length) return { cycles: [], installments: [] };
    const cycles = await querySchemeRows(token, "chit_cycles", auctionSchemes.map(scheme => scheme.id), "cycle_number.asc");
    const cycleIds = cycles.map(cycle => cycle.id);
    let installments = [];
    if (cycleIds.length) {
      try {
        installments = await supabase.query(
          `/rest/v1/chit_installments?cycle_id=in.(${cycleIds.join(",")})&select=*&order=due_date.asc`,
          token,
        );
      } catch (error) {
        if (!isMissingSchemaError(error)) throw error;
      }
    }
    return { cycles, installments };
  };
  const fixedIds = fixedSchemes.map(scheme => scheme.id);
  const predefinedIds = predefinedSchemes.map(scheme => scheme.id);
  const [enrollments, auction, fixedPayments, fixedLifts, predefinedPayments, predefinedSchedule] = await Promise.all([
    supabase.query(
      `/rest/v1/chit_enrollments?scheme_id=${schemeInFilter(schemeIds)}&select=id,scheme_id,status,chit_members(full_name,phone)&status=eq.active&order=scheme_id.asc,ticket_number.asc`,
      token,
    ).catch(() => []),
    loadAuction(),
    fixedIds.length ? querySchemeRows(token, "fixed_chit_payments", fixedIds, "payment_month.asc") : [],
    fixedIds.length ? querySchemeRows(token, "fixed_chit_lifts", fixedIds, "month_number.asc") : [],
    predefinedIds.length ? querySchemeRows(token, "predefined_chit_payments", predefinedIds, "payment_month.asc") : [],
    predefinedIds.length ? querySchemeRows(token, "predefined_chit_schedule", predefinedIds, "month_number.asc") : [],
  ]);

  const rows = [];
  const enrollmentsFor = schemeId => (enrollments || []).filter(item => item.scheme_id === schemeId);

  auctionSchemes.forEach(scheme => {
    const schemeCycles = auction.cycles.filter(cycle => cycle.scheme_id === scheme.id);
    const cycleIdSet = new Set(schemeCycles.map(cycle => cycle.id));
    rows.push(...flattenSchemePaymentsForReminders(scheme, {
      enrollments: enrollmentsFor(scheme.id),
      cycles: schemeCycles,
      installments: auction.installments.filter(item => cycleIdSet.has(item.cycle_id)),
    }));
  });
  fixedSchemes.forEach(scheme => {
    rows.push(...flattenSchemePaymentsForReminders(scheme, {
      enrollments: enrollmentsFor(scheme.id),
      fixedPayments: fixedPayments.filter(item => item.scheme_id === scheme.id),
      fixedLifts: fixedLifts.filter(item => item.scheme_id === scheme.id),
    }));
  });
  predefinedSchemes.forEach(scheme => {
    rows.push(...flattenSchemePaymentsForReminders(scheme, {
      enrollments: enrollmentsFor(scheme.id),
      predefinedPayments: predefinedPayments.filter(item => item.scheme_id === scheme.id),
      predefinedSchedule: predefinedSchedule.filter(item => item.scheme_id === scheme.id),
    }));
  });

  return rows;
}

// Components that mount together (Chit Fund's insights card and reminder list) ask within a few
// milliseconds of each other; they share that one request. The window is short and measured from
// when the request started, so a refresh after a payment or lift always reads the rows again.
const UPCOMING_SHARE_MS = 250;
let upcomingChitInFlight = null;
export function loadUpcomingChitPayments(token) {
  const now = Date.now();
  if (upcomingChitInFlight && upcomingChitInFlight.token === token && now - upcomingChitInFlight.at <= UPCOMING_SHARE_MS) {
    return upcomingChitInFlight.promise;
  }
  const promise = loadUpcomingChitPaymentsFromSchemes(token);
  const entry = { token, at: now, promise };
  upcomingChitInFlight = entry;
  promise.then(() => {}, () => {}).finally(() => {
    if (upcomingChitInFlight === entry) upcomingChitInFlight = null;
  });
  return promise;
}

export const fetchChitInstallmentById = (token, id) => supabase.query(`/rest/v1/chit_installments?id=eq.${id}&select=*`, token).then(rows => rows[0]);
export const fetchFixedChitPaymentById = (token, id) => supabase.query(`/rest/v1/fixed_chit_payments?id=eq.${id}&select=*`, token).then(rows => rows[0]);
export const fetchPredefinedChitPaymentById = (token, id) => supabase.query(`/rest/v1/predefined_chit_payments?id=eq.${id}&select=*`, token).then(rows => rows[0]);

const REST_PAGE = 1000;
const REST_MAX_ROWS = 50000;
const FINANCE_ACCOUNT_SELECT = "*,customers(*),rate_changes(*),customer_portal_credentials(portal_id)";
const PAYMENT_SELECT_RECEIPT = "id,finance_account_id,receipt_number,paid_on,mode,total_amount,interest_amount,principal_amount,penalty_amount,payment_reference,notes,cash_amount,upi_amount,collected_by,created_at,profiles!payments_collected_by_fkey(full_name)";
const PAYMENT_SELECT_BASIC = "id,finance_account_id,paid_on,mode,total_amount,interest_amount,principal_amount,penalty_amount,payment_reference,notes,cash_amount,upi_amount,collected_by,created_at,profiles!payments_collected_by_fkey(full_name)";

async function restGetAll(token, path) {
  const rows = [];
  let offset = 0;
  const joiner = path.includes("?") ? "&" : "?";
  while (offset < REST_MAX_ROWS) {
    const chunk = await supabase.query(`${path}${joiner}limit=${REST_PAGE}&offset=${offset}`, token);
    const list = Array.isArray(chunk) ? chunk : [];
    rows.push(...list);
    if (list.length < REST_PAGE) break;
    offset += REST_PAGE;
  }
  return rows;
}

function mapPaymentRow(payment) {
  if (!payment) return null;
  const profile = Array.isArray(payment.profiles) ? payment.profiles[0] : payment.profiles;
  return {
    id: payment.id,
    receiptNumber: payment.receipt_number || "",
    date: payment.paid_on,
    mode: payment.mode,
    amount: asNumber(payment.total_amount),
    interestAmount: asNumber(payment.interest_amount),
    principalAmount: asNumber(payment.principal_amount),
    penaltyAmount: asNumber(payment.penalty_amount),
    ref: payment.payment_reference || "",
    notes: payment.notes || "",
    cashAmount: asNumber(payment.cash_amount),
    upiAmount: asNumber(payment.upi_amount),
    collectedBy: payment.collected_by || "",
    collectorName: profile?.full_name || "Financier/Admin",
    createdAt: payment.created_at || "",
  };
}

async function loadFinancePaymentRows(token) {
  try {
    return await restGetAll(token, `/rest/v1/payments?select=${PAYMENT_SELECT_RECEIPT}&order=paid_on.asc,created_at.asc`);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    return restGetAll(token, `/rest/v1/payments?select=${PAYMENT_SELECT_BASIC}&order=paid_on.asc,created_at.asc`);
  }
}

export async function fetchFinancePaymentReceipt(token, paymentId) {
  const selectWithReceipt = "id,receipt_number,paid_on,mode,total_amount,interest_amount,principal_amount,penalty_amount,payment_reference,notes,cash_amount,upi_amount,collected_by,created_at,profiles!payments_collected_by_fkey(full_name)";
  const selectBasic = "id,paid_on,mode,total_amount,interest_amount,principal_amount,penalty_amount,payment_reference,notes,cash_amount,upi_amount,collected_by,created_at,profiles!payments_collected_by_fkey(full_name)";
  let rows;
  try {
    rows = await supabase.query(`/rest/v1/payments?id=eq.${paymentId}&select=${selectWithReceipt}`, token);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    rows = await supabase.query(`/rest/v1/payments?id=eq.${paymentId}&select=${selectBasic}`, token);
  }
  return mapPaymentRow(rows[0]);
}

export async function loadFinanceAccounts(token) {
  const [rows, paymentRows] = await Promise.all([
    restGetAll(token, `/rest/v1/finance_accounts?select=${FINANCE_ACCOUNT_SELECT}&order=collection_order.asc,created_at.asc`),
    loadFinancePaymentRows(token),
  ]);
  const paymentsByAccount = new Map();
  for (const payment of paymentRows || []) {
    const id = payment.finance_account_id;
    if (!id) continue;
    const list = paymentsByAccount.get(id);
    if (list) list.push(payment);
    else paymentsByAccount.set(id, [payment]);
  }
  return rows.map(account => {
    const credential = Array.isArray(account.customer_portal_credentials) ? account.customer_portal_credentials[0] : account.customer_portal_credentials;
    return ({
    id: account.id,
    customerId: account.customer_id,
    customerName: account.customers.full_name,
    branchId: account.customers.branch_id || "",
    phone: account.customers.phone,
    address: account.customers.address || "",
    kind: account.kind,
    startDate: account.start_date,
    collectionAmount: asNumber(account.collection_amount),
    disbursedAmount: asNumber(account.disbursed_amount),
    disbursementMode: account.disbursement_mode || "cash",
    disbursementCashAmount: asNumber(account.disbursement_cash_amount),
    disbursementUpiAmount: asNumber(account.disbursement_upi_amount),
    dailyCollection: asNumber(account.daily_collection),
    principal: asNumber(account.principal),
    annualRate: asNumber(account.monthly_interest_rate),
    penaltyRate: asNumber(account.penalty_rate),
    status: account.status || "active",
    lossAmount: asNumber(account.loss_amount),
    statusNote: account.status_note || "",
    statusChangedAt: account.status_changed_at || "",
    collectionOrder: Number(account.collection_order || 999999),
    collectionAgentId: account.collection_agent_id || "",
    portalId: credential?.portal_id || "",
    rateChanges: (account.rate_changes || []).map(rate => ({ effectiveDate: rate.effective_date, annualRate: asNumber(rate.monthly_interest_rate) })),
    transactions: (paymentsByAccount.get(account.id) || []).map(mapPaymentRow),
    });
  });
}

export async function createFinanceAccount(token, loan) {
  return supabase.rpc("create_finance_account", {
    customer_full_name: loan.customerName, customer_phone: loan.phone, customer_address: loan.address,
    account_kind: loan.kind, account_start_date: loan.startDate,
    account_collection_amount: loan.kind === "daily" ? loan.collectionAmount : null,
    account_disbursed_amount: loan.kind === "daily" ? loan.disbursedAmount : null,
    account_daily_collection: loan.kind === "daily" ? loan.dailyCollection : null,
    account_principal: loan.kind === "monthly" ? loan.principal : null,
    account_monthly_interest_rate: loan.kind === "monthly" ? loan.annualRate : null,
    account_penalty_rate: loan.kind === "monthly" ? loan.penaltyRate : 0,
    payout_mode: loan.disbursementMode || "cash",
    payout_cash_amount: loan.disbursementCashAmount ?? 0,
    payout_upi_amount: loan.disbursementUpiAmount ?? 0,
    // Only sent when chosen, so databases before migration 160 keep working.
    ...(loan.branchId ? { account_branch_id: loan.branchId } : {}),
  }, token);
}

export async function recordPayment(token, loan, payment) {
  const paymentId = await supabase.rpc("record_finance_payment", {
    account_id: loan.id, payment_date: payment.date, payment_mode: payment.mode,
    amount_total: payment.amount,
    amount_interest: payment.interestAmount || 0, amount_principal: payment.principalAmount || 0,
    amount_penalty: payment.penaltyAmount || 0, payment_ref: payment.ref || "", payment_notes: payment.notes || "",
    payment_cash_amount: payment.cashAmount || 0, payment_upi_amount: payment.upiAmount || 0,
  }, token);
  const receipt = await fetchFinancePaymentReceipt(token, paymentId);
  return { paymentId, transaction: receipt };
}

export async function updateFinanceAccount(token, loan) {
  return supabase.rpc("update_finance_account", {
    account_id: loan.id, customer_full_name: loan.customerName, customer_phone: loan.phone, customer_address: loan.address,
    account_kind: loan.kind,
    account_collection_amount: loan.kind === "daily" ? loan.collectionAmount : null,
    account_disbursed_amount: loan.kind === "daily" ? loan.disbursedAmount : null,
    account_daily_collection: loan.kind === "daily" ? loan.dailyCollection : null,
    account_principal: loan.kind === "monthly" ? loan.principal : null,
    account_monthly_interest_rate: loan.kind === "monthly" ? loan.annualRate : null,
    account_penalty_rate: loan.kind === "monthly" ? loan.penaltyRate : 0,
    payout_mode: loan.disbursementMode || "cash",
    payout_cash_amount: loan.disbursementCashAmount ?? 0,
    payout_upi_amount: loan.disbursementUpiAmount ?? 0,
  }, token);
}

export async function deleteFinanceAccount(token, accountId) {
  return supabase.rpc("delete_finance_account", { account_id: accountId }, token);
}
export const resetCustomerPortalPin = (token, accountId, pin) => supabase.rpc("reset_customer_portal_pin", { account_id: accountId, new_pin: pin }, token);
export const enableCustomerPortal = (token, accountId, pin) => supabase.rpc("enable_customer_portal", { account_id: accountId, new_pin: pin }, token);
export const customerPortalLogin = async (portalId, pin) =>
  portalResult(await supabase.rpc("customer_portal_login", { input_portal_id: portalId, input_pin: pin }));
export const loadCustomerKyc = (token, accountId) => supabase.rpc("get_customer_kyc", { account_id: accountId }, token);
export const saveCustomerKyc = (token, accountId, aadhaar, pan) => supabase.rpc("save_customer_kyc", { account_id: accountId, aadhaar, pan }, token);
export const updatePaymentNotes = (token, paymentId, notes) => supabase.rpc("update_payment_notes", { payment_id: paymentId, payment_notes: notes }, token);
export const updateFinancePayment = (token, payment) => supabase.rpc("update_finance_payment", { payment_id: payment.id, payment_date: payment.date, payment_mode: payment.mode, amount_total: payment.amount, amount_interest: payment.interestAmount || 0, amount_principal: payment.principalAmount || 0, amount_penalty: payment.penaltyAmount || 0, payment_ref: payment.ref || "", payment_notes: payment.notes || "", payment_cash_amount: payment.cashAmount || 0, payment_upi_amount: payment.upiAmount || 0 }, token);
export const deleteFinancePayment = (token, paymentId) => supabase.rpc("delete_finance_payment", { payment_id: paymentId }, token);
export const setAccountStatus = (token, accountId, status, note) => supabase.rpc("set_finance_account_status", { account_id: accountId, new_status: status, action_note: note || "" }, token);
export const saveCollectionOrder = (token, accountIds) => supabase.rpc("set_collection_order", { account_ids: accountIds }, token);
export const createCollectionAgent = async (token, details) => {
  const response = await fetch("/api/agents", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(details) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not create collection agent");
  return body;
};
export const loadManagedAgents = async token => {
  const response = await fetch("/api/agents", { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => []);
  if (!response.ok) throw new Error(body.error || "Could not load collection agents");
  return body;
};
export const listFinancePartners = async (token, role = "finance_partner") => {
  const response = await fetch(`/api/finance/partners${role === "branch_manager" ? "?role=branch_manager" : ""}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not load finance partners");
  return body.members || [];
};
export const createFinancePartner = async (token, details) => {
  const response = await fetch("/api/finance/partners", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(details),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not create finance partner");
  return body;
};
export const updateFinancePartner = async (token, details) => {
  const response = await fetch("/api/finance/partners", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(details),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not update finance partner");
  return body;
};
export const updateCollectionAgent = async (token, details) => {
  const response = await fetch("/api/agents", { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(details) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not update collection staff");
  return body;
};
export const loadCollectionAgents = token => supabase.query("/rest/v1/profiles?select=id,full_name,role&role=eq.staff&order=full_name.asc", token);
export const assignCollectionAgent = (token, accountId, agentId) => supabase.rpc("assign_collection_agent", { account_id: accountId, agent_id: agentId || null }, token);
export const assignCollectionAgents = async (token, assignments = []) => {
  if (!assignments.length) return;
  try {
    await supabase.rpc("assign_collection_agents_batch", { input_assignments: assignments }, token);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    for (const row of assignments) {
      await assignCollectionAgent(token, row.account_id, row.agent_id || null);
    }
  }
};
export const loadChitSchemes = token => supabase.query(`/rest/v1/chit_schemes?select=${CHIT_SCHEME_LIST_COLUMNS}&order=start_date.desc`, token);
export const loadActiveChitSchemes = token => supabase.query(`/rest/v1/chit_schemes?select=${CHIT_ACTIVE_SCHEME_COLUMNS}&status=eq.active&order=start_date.desc`, token);
export const loadChitMembers = token => supabase.query("/rest/v1/chit_members?select=id,full_name,phone,address,created_at,updated_at&order=full_name.asc", token);
export const createChitScheme = (token, scheme) => supabase.rpc("chit_create_scheme", {
  scheme_name: scheme.name, scheme_chit_value: Number(scheme.chitValue), scheme_duration_months: Number(scheme.durationMonths),
  scheme_member_count: Number(scheme.memberCount), scheme_installment_amount: Number(scheme.installmentAmount),
  scheme_commission_percent: Number(scheme.commissionPercent), scheme_start_date: scheme.startDate,
  scheme_min_bid_percent: Number(scheme.minBidPercent), scheme_max_bid_percent: Number(scheme.maxBidPercent),
  scheme_late_penalty_amount: Number(scheme.latePenaltyAmount || 0), scheme_security_deposit_amount: Number(scheme.securityDepositAmount || 0),
}, token);
export const createFixedChitScheme = (token, scheme) => supabase.rpc("chit_create_fixed_scheme", {
  scheme_name: scheme.name, scheme_chit_value: Number(scheme.chitValue),
  scheme_duration_months: Number(scheme.durationMonths), scheme_member_count: Number(scheme.memberCount),
  scheme_installment_amount: Number(scheme.installmentAmount),
  scheme_commission_amount: Number(scheme.fixedCommissionAmount),
  scheme_commission_percent: Number(scheme.commissionPercent),
  scheme_initial_lift_amount: Number(scheme.fixedInitialLiftAmount),
  scheme_monthly_increment: Number(scheme.fixedMonthlyIncrement),
  scheme_start_date: scheme.startDate,
  scheme_late_penalty_amount: Number(scheme.latePenaltyAmount || 0),
  scheme_security_deposit_amount: Number(scheme.securityDepositAmount || 0),
}, token);
export const createPredefinedBidChitScheme = (token, scheme) => supabase.rpc("chit_create_predefined_bid_scheme", {
  scheme_name: scheme.name, scheme_chit_value: Number(scheme.chitValue),
  scheme_duration_months: Number(scheme.durationMonths), scheme_member_count: Number(scheme.memberCount),
  scheme_start_date: scheme.startDate, scheme_starting_emi: Number(scheme.predefinedStartingEmi),
  scheme_emi_increment: Number(scheme.predefinedEmiIncrement),
  scheme_starting_comm: Number(scheme.predefinedStartingComm),
  scheme_comm_decrement: Number(scheme.predefinedCommDecrement),
  scheme_starting_auction_amount: Number(scheme.predefinedStartingAuctionAmount),
  scheme_auction_decrement: Number(scheme.predefinedAuctionDecrement),
  scheme_starting_bid_amount: Number(scheme.predefinedStartingBidAmount),
  scheme_bid_increment: Number(scheme.predefinedBidIncrement),
  scheme_manager_commission_percent: Number(scheme.predefinedManagerCommissionPercent),
  scheme_late_penalty_amount: Number(scheme.latePenaltyAmount || 0),
  scheme_security_deposit_amount: Number(scheme.securityDepositAmount || 0),
}, token);
export const createChitMember = (token, member) => supabase.rpc("chit_create_member", {
  member_name: member.name, member_phone: member.phone, member_address: member.address || null,
  member_aadhaar_ciphertext: member.aadhaar || null, member_pan_ciphertext: member.pan || null,
}, token);
export const enrollChitMember = (token, enrollment) => supabase.rpc("chit_enroll_member", {
  input_scheme_id: enrollment.schemeId, input_member_id: enrollment.memberId, input_ticket_number: Number(enrollment.ticketNumber),
  input_guarantor_name: enrollment.guarantorName, input_guarantor_phone: enrollment.guarantorPhone,
  input_guarantor_address: enrollment.guarantorAddress || null, input_security_deposit: Number(enrollment.securityDeposit || 0),
}, token);
export const updateEnrolledChitMember = (token, enrollment) => supabase.rpc("chit_update_enrolled_member", {
  input_enrollment_id: enrollment.id, input_member_name: enrollment.name,
  input_member_phone: enrollment.phone, input_member_address: enrollment.address || null,
  input_guarantor_name: enrollment.guarantorName,
  input_guarantor_phone: enrollment.guarantorPhone,
  input_guarantor_address: enrollment.guarantorAddress || null,
  input_security_deposit: Number(enrollment.securityDeposit || 0),
}, token);
export const deleteEnrolledChitMember = (token, enrollmentId) => supabase.rpc("chit_delete_enrolled_member", {
  input_enrollment_id: enrollmentId,
}, token);
export const deleteChitScheme = (token, schemeId) => supabase.rpc("chit_delete_scheme", {
  input_scheme_id: schemeId,
}, token);
/** Undo a recorded lift (auction month, Fixed lift or Predefined month). Server refuses if the month is already collected or synced to Accounts. */
export const reverseChitLift = (token, schemeId, monthNumber, reason) => supabase.rpc("chit_reverse_lift", {
  input_scheme_id: schemeId, input_month_number: Number(monthNumber), input_reason: String(reason || "").trim(),
}, token);
export const activateChitScheme = (token, schemeId) => supabase.rpc("chit_activate_scheme", { input_scheme_id: schemeId }, token);
export const recordChitMonthlyBid = (token, bid) => supabase.rpc("chit_record_monthly_bid", {
  input_scheme_id: bid.schemeId, input_cycle_number: Number(bid.cycleNumber), input_cycle_date: bid.cycleDate,
  input_winning_enrollment_id: bid.winningEnrollmentId, input_winning_bid_amount: Number(bid.winningBidAmount), input_notes: bid.notes || null,
}, token);
export const updateChitScheme = (token, scheme) => supabase.rpc("chit_update_scheme", {
  input_scheme_id: scheme.id, scheme_name: scheme.name, scheme_chit_value: Number(scheme.chitValue), scheme_duration_months: Number(scheme.durationMonths),
  scheme_member_count: Number(scheme.memberCount), scheme_installment_amount: Number(scheme.installmentAmount), scheme_start_date: scheme.startDate,
  scheme_commission_percent: Number(scheme.commissionPercent), scheme_min_bid_percent: Number(scheme.minBidPercent),
  scheme_max_bid_percent: Number(scheme.maxBidPercent), scheme_late_penalty_amount: Number(scheme.latePenaltyAmount || 0),
  scheme_security_deposit_amount: Number(scheme.securityDepositAmount || 0),
}, token);
export const updateFixedChitScheme = (token, scheme) => supabase.rpc("chit_update_fixed_scheme", {
  input_scheme_id: scheme.id, scheme_name: scheme.name,
  scheme_chit_value: Number(scheme.chitValue), scheme_duration_months: Number(scheme.durationMonths),
  scheme_member_count: Number(scheme.memberCount), scheme_installment_amount: Number(scheme.installmentAmount),
  scheme_commission_amount: Number(scheme.fixedCommissionAmount),
  scheme_commission_percent: Number(scheme.commissionPercent),
  scheme_initial_lift_amount: Number(scheme.fixedInitialLiftAmount),
  scheme_monthly_increment: Number(scheme.fixedMonthlyIncrement),
  scheme_start_date: scheme.startDate,
  scheme_late_penalty_amount: Number(scheme.latePenaltyAmount || 0),
  scheme_security_deposit_amount: Number(scheme.securityDepositAmount || 0),
}, token);
const attachChitCollectorNames = async (token, groups) => {
  const rows = (groups || []).flat().filter(Boolean);
  rows.forEach(row => { if (row.collectorName == null) row.collectorName = ""; });
  const ids = [...new Set(rows.map(row => row.collected_by).filter(Boolean))];
  if (!ids.length) return;
  const profiles = await supabase.query(`/rest/v1/profiles?select=id,full_name&id=in.(${ids.join(",")})`, token).catch(() => []);
  const names = Object.fromEntries((profiles || []).map(profile => [profile.id, profile.full_name || ""]));
  rows.forEach(row => {
    row.collectorName = names[row.collected_by] || "";
  });
};

export const loadChitSchemeDetails = async (token, schemeId) => {
  const enrollmentSelect = async extra => supabase.query(`/rest/v1/chit_enrollments?scheme_id=eq.${schemeId}&select=*,chit_members(full_name,phone,address)${extra}&order=ticket_number.asc`, token);
  const enrollmentPromise = enrollmentSelect(",chit_member_portal_credentials(portal_id)").catch(() => enrollmentSelect(""));
  const [enrollments, cycles, fixedLifts, fixedPayments, predefinedSchedule, predefinedPayments] = await Promise.all([
    enrollmentPromise,
    supabase.query(`/rest/v1/chit_cycles?scheme_id=eq.${schemeId}&select=*&order=cycle_number.asc`, token),
    supabase.query(`/rest/v1/fixed_chit_lifts?scheme_id=eq.${schemeId}&select=*&order=month_number.asc`, token).catch(() => []),
    supabase.query(`/rest/v1/fixed_chit_payments?scheme_id=eq.${schemeId}&select=*&order=payment_month.asc`, token).catch(() => []),
    supabase.query(`/rest/v1/predefined_chit_schedule?scheme_id=eq.${schemeId}&select=*&order=month_number.asc`, token).catch(() => []),
    supabase.query(`/rest/v1/predefined_chit_payments?scheme_id=eq.${schemeId}&select=*&order=payment_month.asc`, token).catch(() => []),
  ]);
  const members = sortMembersByName(enrollments);
  const cycleIds = cycles.map(cycle => cycle.id);
  let bids = [];
  let installments = [];
  if (cycleIds.length) {
    const cycleFilter = cycleIds.join(",");
    [bids, installments] = await Promise.all([
      supabase.query(`/rest/v1/chit_bids?cycle_id=in.(${cycleFilter})&select=*`, token),
      supabase.query(`/rest/v1/chit_installments?cycle_id=in.(${cycleFilter})&select=*&order=due_date.desc`, token),
    ]);
  }
  await attachChitCollectorNames(token, [fixedPayments, predefinedPayments, installments]);
  return { enrollments: members, cycles, bids, installments, fixedLifts, fixedPayments, predefinedSchedule, predefinedPayments };
};
export const updateChitInstallmentPayment = (token, payment) => supabase.rpc("chit_update_installment_payment", {
  input_installment_id: payment.id, input_amount_paid: Number(payment.amountPaid), input_paid_date: payment.paidDate || null,
  input_payment_mode: payment.paymentMode || null, input_payment_reference: payment.paymentReference || null,
  input_cash_amount: Number(payment.cashAmount || 0), input_upi_amount: Number(payment.upiAmount || 0), input_notes: payment.notes || null,
}, token);
export const recordChitInstallmentPayment = updateChitInstallmentPayment;
const chitPaymentReversal = (name, idKey, token, paymentId, reason) => supabase.rpc(name, {
  [idKey]: paymentId,
  input_reason: String(reason || "").trim(),
}, token);
export const deleteChitInstallmentPayment = (token, paymentId, reason) => chitPaymentReversal("chit_delete_installment_payment", "input_installment_id", token, paymentId, reason);
export const finalizeFixedChitLift = (token, lift) => supabase.rpc("chit_finalize_fixed_lift", {
  input_scheme_id: lift.schemeId, input_month_number: Number(lift.monthNumber),
  input_enrollment_id: lift.enrollmentId, input_lift_date: lift.liftDate,
  payout_mode: lift.payoutMode || "cash",
  payout_cash_amount: lift.payoutCashAmount != null ? Number(lift.payoutCashAmount) : null,
  payout_upi_amount: lift.payoutUpiAmount != null ? Number(lift.payoutUpiAmount) : null,
}, token);
export const updateFixedChitPayment = (token, payment) => supabase.rpc("chit_update_fixed_payment", {
  input_payment_id: payment.id, input_amount_paid: Number(payment.amountPaid),
  input_paid_date: payment.paidDate, input_payment_mode: payment.paymentMode,
  input_payment_reference: payment.paymentReference || null, input_notes: payment.notes || null,
  input_cash_amount: Number(payment.cashAmount || 0), input_upi_amount: Number(payment.upiAmount || 0),
}, token);
export const deleteFixedChitPayment = (token, paymentId, reason) => chitPaymentReversal("chit_delete_fixed_payment", "input_payment_id", token, paymentId, reason);
export const updatePredefinedChitScheduleMonth = (token, item) => supabase.rpc("chit_update_predefined_schedule_month", {
  input_schedule_id: item.id, input_emi: Number(item.emi), input_comm_amount: Number(item.commAmount),
  input_auction_amount: Number(item.auctionAmount), input_bid_amount: Number(item.bidAmount),
  input_manager_commission_percent: Number(item.managerCommissionPercent),
}, token);
export const finalizePredefinedChitMonth = (token, item) => supabase.rpc("chit_finalize_predefined_month", {
  input_schedule_id: item.id, input_enrollment_id: item.enrollmentId, input_assigned_date: item.assignedDate,
  payout_mode: item.payoutMode || "cash",
  payout_cash_amount: item.payoutCashAmount != null ? Number(item.payoutCashAmount) : null,
  payout_upi_amount: item.payoutUpiAmount != null ? Number(item.payoutUpiAmount) : null,
}, token);
export const updatePredefinedChitPayment = (token, payment) => supabase.rpc("chit_update_predefined_payment", {
  input_payment_id: payment.id, input_amount_paid: Number(payment.amountPaid),
  input_paid_date: payment.paidDate, input_payment_mode: payment.paymentMode,
  input_payment_reference: payment.paymentReference || null, input_notes: payment.notes || null,
  input_cash_amount: Number(payment.cashAmount || 0), input_upi_amount: Number(payment.upiAmount || 0),
}, token);
export const setChitMemberStanding = (token, enrollmentId, standing, note) => supabase.rpc("chit_set_member_standing", {
  input_enrollment_id: enrollmentId,
  input_standing: standing,
  input_note: String(note || "").trim() || null,
}, token);
export const deletePredefinedChitPayment = (token, paymentId, reason) => chitPaymentReversal("chit_delete_predefined_payment", "input_payment_id", token, paymentId, reason);
export const loadChitDashboard = async (token, { force = false } = {}) => {
  if (!force) {
    const cached = readChitDashboardCache(token);
    if (cached) return cached;
  }
  const [schemes, related] = await Promise.all([
    loadChitSchemes(token),
    loadChitBoardRelated(token),
  ]);
  const payload = { schemes, ...related };
  writeChitDashboardCache(token, payload);
  return payload;
};
export const loadChitLiveAuction = (token, schemeId) => supabase.rpc("chit_live_auction_snapshot", { input_scheme_id: schemeId }, token);
export const startChitLiveAuction = (token, schemeId, cycleNumber, cycleDate) => {
  const args = { input_scheme_id: schemeId };
  if (cycleNumber != null && cycleNumber !== "") args.input_cycle_number = Number(cycleNumber);
  if (cycleDate) args.input_cycle_date = cycleDate;
  return supabase.rpc("chit_start_live_auction", args, token);
};
export const pauseChitLiveAuction = (token, schemeId) => supabase.rpc("chit_pause_live_auction", { input_scheme_id: schemeId }, token);
export const placeChitLiveBid = (token, auctionId, enrollmentId, bidAmount, clientNonce) => supabase.rpc("chit_place_live_bid", {
  input_auction_id: auctionId, input_enrollment_id: enrollmentId, input_bid_amount: Number(bidAmount), input_client_nonce: clientNonce,
}, token);
export const endChitLiveAuction = (token, auctionId, payout = {}) => supabase.rpc("chit_end_live_auction", {
  input_auction_id: auctionId,
  payout_mode: payout.payoutMode || "cash",
  payout_cash_amount: payout.payoutCashAmount != null ? Number(payout.payoutCashAmount) : null,
  payout_upi_amount: payout.payoutUpiAmount != null ? Number(payout.payoutUpiAmount) : null,
}, token);
export const enableChitMemberPortal = (token, enrollmentId, pin) => supabase.rpc("enable_chit_member_portal", { input_enrollment_id: enrollmentId, new_pin: pin }, token);
export const resetChitMemberPortalPin = (token, enrollmentId, pin) => supabase.rpc("reset_chit_member_portal_pin", { input_enrollment_id: enrollmentId, new_pin: pin }, token);
export const chitCustomerPortalLogin = async (portalId, pin) =>
  portalResult(await supabase.rpc("chit_customer_portal_login", { input_portal_id: portalId, input_pin: pin }));
export const chitCustomerLiveState = sessionToken => supabase.rpc("chit_customer_live_state", { input_session_token: sessionToken });
export const chitCustomerPaymentHistory = sessionToken => supabase.rpc("chit_customer_payment_history", { input_session_token: sessionToken });
export const chitCustomerSelectMembership = (sessionToken, enrollmentId) => supabase.rpc("chit_customer_select_membership", {
  input_session_token: sessionToken, input_enrollment_id: enrollmentId,
});
export const chitCustomerPlaceLiveBid = (sessionToken, bidAmount, clientNonce) => supabase.rpc("chit_customer_place_live_bid", {
  input_session_token: sessionToken, input_bid_amount: Number(bidAmount), input_client_nonce: clientNonce,
});

// ---- Branches (migration 160) -------------------------------------------------------------------

const mapBranch = row => ({
  id: row.id,
  name: row.name || "",
  code: row.code || "",
  address: row.address || "",
  phone: row.phone || "",
  active: row.is_active !== false,
  isMain: Boolean(row.is_main),
});

/** Branches of this business, Main branch first. [] before migration 160. */
export async function loadFinanceBranches(token) {
  try {
    const rows = await supabase.query("/rest/v1/finance_branches?select=id,name,code,address,phone,is_active,is_main&order=is_main.desc,name.asc", token);
    return (rows || []).map(mapBranch);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

const branchMigrationError = error => (isMissingSchemaError(error)
  ? new Error("Branches need database migration 160_finance_branches.sql. Apply it in the Supabase SQL editor, then try again.")
  : error);

export async function saveFinanceBranch(token, branch) {
  try {
    return await supabase.rpc("finance_save_branch", {
      input_id: branch.id || null,
      input_name: branch.name,
      input_code: branch.code || null,
      input_address: branch.address || null,
      input_phone: branch.phone || null,
      input_active: branch.active !== false,
    }, token);
  } catch (error) {
    throw branchMigrationError(error);
  }
}

export async function moveCustomerBranch(token, customerId, branchId, note = "") {
  try {
    return await supabase.rpc("finance_move_customer_branch", { input_customer_id: customerId, input_branch_id: branchId, input_note: note || null }, token);
  } catch (error) {
    throw branchMigrationError(error);
  }
}

/** Limit a login (branch manager, collection agent, finance partner) to a branch; "" = all branches. */
export async function setMemberBranch(token, userId, branchId) {
  try {
    return await supabase.rpc("finance_set_member_branch", { input_user_id: userId, input_branch_id: branchId || null }, token);
  } catch (error) {
    throw branchMigrationError(error);
  }
}

export async function loadCustomerBranchMoves(token, customerId) {
  try {
    return (await supabase.query(`/rest/v1/finance_customer_branch_moves?customer_id=eq.${customerId}&select=id,from_branch_id,to_branch_id,note,moved_at&order=moved_at.desc`, token)) || [];
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}
