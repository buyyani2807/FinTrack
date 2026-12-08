import { supabase } from "../../../lib/supabase";
import { groupByKey } from "../model/accountsList.js";
import { assembleVouchers } from "../model/accountsVoucherAssembly.js";
import { mapVoucherItemLinesForRpc } from "../model/inventoryModel.js";
import { assemblePriceLists } from "../model/priceLists.js";

export { assembleVouchers, mapVoucherItemLinesForRpc };

// Only treat PostgREST / Postgres schema gaps as "run migrations" — not business errors
// that happen to say "not found" / "does not exist" (those must stay visible).
// Specific missing columns (e.g. discount_amount → 079) are handled separately so we do
// not dump the broad "052–076" banner for a single later migration.
const isMissing = err => {
  const code = String(err?.code || "");
  const message = String(err?.message || "");
  if (/discount_amount/i.test(message) && /acc_voucher_item_lines/i.test(message)) return false;
  if (/^PGRST20[25]$/i.test(code) || code === "42P01") return true;
  return /could not find the (table|view|function|relationship)|relation ["'].+["'] does not exist|schema cache/i.test(message);
};

const migrationHintForSchemaError = err => {
  const message = String(err?.message || err?.details || "");
  if (/discount_amount/i.test(message) && /acc_voucher_item_lines/i.test(message)) {
    return "Counter sales need migration 079. In the Supabase SQL editor, run supabase/079_accounts_inventory_returns_discounts.sql (or at least: alter table public.acc_voucher_item_lines add column if not exists discount_amount numeric(18,2) not null default 0;), then try Charge again.";
  }
  return null;
};

let activeCompanyId = null;

export const setActiveAccountsCompanyId = id => {
  activeCompanyId = id || null;
};

export const getActiveAccountsCompanyId = () => activeCompanyId;

const companyHeaders = () => (activeCompanyId ? { "x-acc-company-id": activeCompanyId } : {});
const companyEq = () => (activeCompanyId ? `&company_id=eq.${encodeURIComponent(activeCompanyId)}` : "");
const accOpts = () => ({
  headers: companyHeaders(),
  signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined,
});
const accRpc = (name, args, token) => supabase.rpc(name, { ...args, ...(activeCompanyId ? { input_company_id: activeCompanyId } : {}) }, token, companyHeaders());
const accQuery = (path, token) => supabase.query(path, token, accOpts());

// PostgREST caps each response page, so a company with more rows than one page used to
// silently lose its oldest vouchers/lines from every report. `pagedQuery` fetches a path
// (already built with select/order/filters but WITHOUT its own limit/offset) in pages of
// `pageSize` until a short page tells us we have reached the end, so callers always get the
// company's complete data regardless of how many vouchers it has accumulated.
const PAGE_SIZE = 2000;
// Supabase's own project-level "Max Rows" API setting can cap a page below the `limit` we
// ask for, so we can't treat "got fewer rows than requested" as "reached the end" — that
// would silently drop everything past the first page again, just at a different count. We
// advance `offset` by what we actually got back and only stop on a genuinely empty page.
const pagedQuery = async (path, token, pageSize = PAGE_SIZE) => {
  const rows = [];
  for (let offset = 0; ; ) {
    const page = await accQuery(`${path}&limit=${pageSize}&offset=${offset}`, token);
    const batch = Array.isArray(page) ? page : [];
    if (!batch.length) break;
    rows.push(...batch);
    offset += batch.length;
  }
  return rows;
};

const wrap = promise => promise.catch(err => {
  if (isMissing(err)) {
    const error = new Error("Run migrations 052–076 in the Supabase SQL editor to enable MyFinTracker Accounts companies, GST, attachments, items, QA hardening, bill-wise settlements, team invites, and recurring templates.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    error.details = err?.details || err?.message || null;
    error.hint = err?.hint || null;
    throw error;
  }
  throw err;
});

const ignoreMissing = promise => promise.catch(err => {
  if (isMissing(err)) return null;
  throw err;
});

const mapCoa = row => ({
  id: row.id,
  code: row.code,
  name: row.name,
  groupType: row.group_type,
  accountType: row.account_type,
  isSystem: row.is_system,
  isActive: row.is_active,
  openingBalance: Number(row.opening_balance || 0),
  openingSide: row.opening_side,
  parentId: row.parent_id || null,
});

const mapParty = row => ({
  id: row.id,
  partyType: row.party_type,
  name: row.name,
  phone: row.phone || "",
  email: row.email || "",
  address: row.address || "",
  gstin: row.gstin || "",
  stateCode: row.state_code || "",
  gstRegistration: row.gst_registration || "",
  notes: row.notes || "",
  isActive: row.is_active,
  creditLimit: Number(row.credit_limit || 0),
  creditDays: row.credit_days === null || row.credit_days === undefined ? null : Number(row.credit_days),
  priceListId: row.price_list_id || null,
});

const mapCompany = row => ({
  id: row.id,
  name: row.name || "",
  fyStartMonth: Number(row.fyStartMonth || row.fy_start_month || 4),
  booksStartedOn: row.booksStartedOn || row.books_started_on || "",
  status: row.status || "active",
  isPrimary: Boolean(row.isPrimary ?? row.is_primary),
  createdAt: row.createdAt || row.created_at,
  updatedAt: row.updatedAt || row.updated_at,
  gstRegistration: row.gstRegistration || row.gst_registration || "unregistered",
  gstin: row.gstin || "",
  pan: row.pan || "",
  legalName: row.legalName || row.legal_name || "",
  stateCode: row.stateCode || row.state_code || "",
  stateName: row.stateName || row.state_name || "",
});

export const loadAccountsCompanies = token => wrap(
  supabase.rpc("acc_list_companies", {}, token).then(rows => {
    let list = rows;
    if (typeof list === "string") {
      try { list = JSON.parse(list); } catch { list = []; }
    }
    return (Array.isArray(list) ? list : []).map(mapCompany);
  }),
);

/** Company ids this Accounts-team user may open (empty for owners — they use the full company list). */
export const loadMyAccountsCompanyIds = (token, userId) => {
  if (!userId) return Promise.resolve([]);
  return wrap(
    accQuery(
      `/rest/v1/acc_user_company_access?user_id=eq.${encodeURIComponent(userId)}&select=company_id`,
      token,
    ).then(rows => (Array.isArray(rows) ? rows.map(row => row.company_id).filter(Boolean) : []))
      .catch(() => []),
  );
};

export const createAccountsCompany = (token, payload) =>
  wrap(supabase.rpc("acc_create_company", {
    input_name: payload.name,
    input_books_started_on: payload.booksStartedOn || null,
    input_fy_start_month: payload.fyStartMonth || 4,
    input_pan: payload.pan || null,
  }, token));

/** Create a company and optionally copy masters + closing balances from another company. */
export const createAccountsCompanyFrom = (token, payload) =>
  wrap(supabase.rpc("acc_create_company_from", {
    input_name: payload.name,
    input_source_company_id: payload.sourceCompanyId,
    input_books_started_on: payload.booksStartedOn || null,
    input_as_of: payload.asOf || null,
    input_fy_start_month: payload.fyStartMonth || 4,
    input_pan: payload.pan || null,
    input_copy_coa: payload.copyCoa !== false,
    input_copy_parties: payload.copyParties !== false,
    input_copy_items: payload.copyItems !== false,
    input_copy_document_settings: payload.copyDocumentSettings !== false,
    input_copy_openings: payload.copyOpenings !== false,
  }, token));

export const archiveAccountsCompany = (token, id, reason) =>
  wrap(supabase.rpc("acc_archive_company", {
    input_company_id: id,
    input_reason: reason || null,
  }, token));

export const unarchiveAccountsCompany = (token, id, reason) =>
  wrap(supabase.rpc("acc_unarchive_company", {
    input_company_id: id,
    input_reason: reason || null,
  }, token));

export const loadAccountingSettings = token => wrap(
  accQuery("/rest/v1/acc_settings?select=company_name,fy_start_month,books_started_on,integration_enabled&limit=1", token)
    .then(rows => rows[0] ? {
      companyName: rows[0].company_name || "",
      fyStartMonth: Number(rows[0].fy_start_month || 4),
      booksStartedOn: rows[0].books_started_on || "",
      integrationEnabled: Boolean(rows[0].integration_enabled),
    } : null),
);

export const loadChartOfAccounts = token => wrap(
  accQuery(`/rest/v1/acc_coa?select=id,code,name,group_type,account_type,is_system,is_active,opening_balance,opening_side,parent_id&order=code.asc${companyEq()}`, token).then(rows => rows.map(mapCoa)),
);

const PARTY_COLUMNS = "id,party_type,name,phone,email,address,gstin,state_code,gst_registration,notes,is_active";
const partiesPath = columns => `/rest/v1/acc_parties?select=${columns}&order=name.asc,id.asc${companyEq()}`;

export const loadParties = token => wrap(
  pagedQuery(partiesPath(`${PARTY_COLUMNS},credit_limit,credit_days,price_list_id`), token)
    .catch(err => {
      if (/price_list_id/i.test(String(err?.message || ""))) {
        return pagedQuery(partiesPath(`${PARTY_COLUMNS},credit_limit,credit_days`), token).catch(inner => {
          if (!/credit_limit|credit_days/i.test(String(inner?.message || ""))) throw inner;
          return pagedQuery(partiesPath(PARTY_COLUMNS), token);
        });
      }
      if (!/credit_limit|credit_days/i.test(String(err?.message || ""))) throw err;
      return pagedQuery(partiesPath(PARTY_COLUMNS), token);
    })
    .then(rows => rows.map(mapParty)),
);

const migration081Error = err => {
  if (!isMissing(err)) return err;
  const error = new Error("Run migration 081_accounts_trade_documents.sql in the Supabase SQL editor to enable quotations, orders, challans, document settings and credit limits.");
  error.code = "MIGRATION_REQUIRED";
  return error;
};

export const setPartyCredit = (token, partyId, { creditLimit, creditDays }) =>
  accRpc("acc_set_party_credit", {
    input_party_id: partyId,
    input_credit_limit: Number(creditLimit || 0),
    input_credit_days: creditDays === "" || creditDays === null || creditDays === undefined ? null : Number(creditDays),
  }, token).catch(err => { throw migration081Error(err); });

const migration107Error = err => {
  if (!isMissing(err)) return err;
  const error = new Error("Run migration 107_accounts_price_lists.sql in the Supabase SQL editor to enable price lists.");
  error.code = "MIGRATION_REQUIRED";
  return error;
};

const mapPriceList = row => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  isDefault: Boolean(row.is_default),
  isActive: row.is_active !== false,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapPriceListRate = row => ({
  id: row.id,
  priceListId: row.price_list_id,
  itemId: row.item_id,
  rate: Number(row.rate || 0),
});

/** Price lists with rates, or [] when migration 107 has not been run. */
export const loadPriceLists = token => ignoreMissing(Promise.all([
  accQuery(`/rest/v1/acc_price_lists?select=id,name,kind,is_default,is_active,created_at,updated_at&order=kind.asc,name.asc${companyEq()}`, token),
  accQuery(`/rest/v1/acc_price_list_rates?select=id,price_list_id,item_id,rate&order=item_id.asc&limit=50000${companyEq()}`, token),
]).then(([lists, rates]) => assemblePriceLists((lists || []).map(mapPriceList), (rates || []).map(mapPriceListRate))));

export const upsertPriceList = (token, draft) =>
  accRpc("acc_upsert_price_list", {
    input_id: draft.id || null,
    input_name: draft.name,
    input_kind: draft.kind,
    input_is_default: Boolean(draft.isDefault),
    input_is_active: draft.isActive !== false,
  }, token).catch(err => { throw migration107Error(err); });

export const deletePriceList = (token, id) =>
  accRpc("acc_delete_price_list", { input_id: id }, token).catch(err => { throw migration107Error(err); });

export const savePriceListRates = (token, priceListId, rates) =>
  accRpc("acc_save_price_list_rates", {
    input_price_list_id: priceListId,
    input_rates: rates,
  }, token).catch(err => { throw migration107Error(err); });

export const setPartyPriceList = (token, partyId, priceListId) =>
  accRpc("acc_set_party_price_list", {
    input_party_id: partyId,
    input_price_list_id: priceListId || null,
  }, token).catch(err => { throw migration107Error(err); });

const migration112Error = err => {
  if (!isMissing(err)) throw err;
  const error = new Error("Run migration 112_accounts_bulk_party_maps.sql in the Supabase SQL editor to share bulk-import party mappings across the team.");
  error.code = "MIGRATION_REQUIRED";
  throw error;
};

/** Company-shared bulk import maps: { "customer|acme traders": partyId, ... } */
export const loadBulkPartyMaps = token =>
  accQuery(
    `/rest/v1/acc_bulk_party_maps?select=party_type,name_key,party_id&limit=5000${companyEq()}`,
    token,
  )
    .then(rows => {
      const map = {};
      for (const row of rows || []) {
        const type = row.party_type === "supplier" ? "supplier" : "customer";
        const key = String(row.name_key || "").trim();
        if (key && row.party_id) map[`${type}|${key}`] = row.party_id;
      }
      return map;
    })
    .catch(err => {
      if (isMissing(err)) return {};
      throw err;
    });

export const upsertBulkPartyMap = (token, { partyName, partyId, partyType }) =>
  accRpc("acc_upsert_bulk_party_map", {
    input_party_name: partyName,
    input_party_id: partyId,
    input_party_type: partyType === "supplier" ? "supplier" : "customer",
  }, token).catch(err => { throw migration112Error(err); });

export const loadPartyPipeline = token => wrap(
  supabase.rpc("acc_list_party_pipeline", { input_company_id: activeCompanyId }, token).then(rows => (Array.isArray(rows) ? rows : []).map(row => ({ partyId: row.party_id, stage: row.stage }))),
);

export const setPartyPipelineStage = (token, partyId, stage) => wrap(
  supabase.rpc("acc_set_party_pipeline", { input_company_id: activeCompanyId, input_party_id: partyId, input_stage: stage }, token),
);

export const loadVouchers = token => wrap(
  Promise.all([
    pagedQuery(`/rest/v1/acc_vouchers?select=id,voucher_type,voucher_number,voucher_date,narration,status,party_id,source_module,source_type,source_transaction_id,cancel_reason,due_date,settlements,created_at,posted_at&order=voucher_date.desc,voucher_number.desc${companyEq()}`, token)
      .catch(err => {
        if (!isMissing(err) && !/settlements/i.test(String(err?.message || ""))) throw err;
        return pagedQuery(`/rest/v1/acc_vouchers?select=id,voucher_type,voucher_number,voucher_date,narration,status,party_id,source_module,source_type,source_transaction_id,cancel_reason,due_date,created_at,posted_at&order=voucher_date.desc,voucher_number.desc${companyEq()}`, token);
      }),
    pagedQuery(`/rest/v1/acc_voucher_lines?select=id,voucher_id,line_no,coa_id,party_id,debit,credit,description,acc_coa(code,name)&order=line_no.asc${companyEq()}`, token),
    pagedQuery(`/rest/v1/acc_gst_lines?select=id,voucher_id,line_no,hsn_sac,description,taxable_amount,rate,cgst_amount,sgst_amount,igst_amount,supply_type,itc_eligible&order=line_no.asc${companyEq()}`, token).catch(() => []),
  ]).then(([vouchers, lines, gstLines]) => assembleVouchers(vouchers, lines, gstLines || [])),
);

export const loadAuditLog = token => wrap(
  accQuery(`/rest/v1/acc_audit_log?select=id,entity_type,entity_id,action,actor_id,old_value,new_value,reason,created_at&order=created_at.desc&limit=300${companyEq()}`, token)
    .then(rows => rows.map(row => ({
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      action: row.action,
      actorId: row.actor_id,
      oldValue: row.old_value,
      newValue: row.new_value,
      reason: row.reason || "",
      createdAt: row.created_at,
    }))),
);

export const loadPeriodLocks = token => wrap(
  accQuery(`/rest/v1/acc_period_locks?select=id,period_from,period_to,is_locked,reopen_reason,locked_at&order=period_from.desc${companyEq()}`, token)
    .then(rows => rows.map(row => ({
      id: row.id,
      periodFrom: row.period_from,
      periodTo: row.period_to,
      isLocked: row.is_locked,
      reopenReason: row.reopen_reason || "",
      lockedAt: row.locked_at,
    }))),
);

export const loadBankStatements = token => wrap(
  Promise.all([
    accQuery(`/rest/v1/acc_bank_statements?select=id,coa_id,statement_date,opening_balance,closing_balance,acc_coa(name,code)&order=statement_date.desc${companyEq()}`, token),
    accQuery(`/rest/v1/acc_bank_statement_lines?select=id,statement_id,line_date,description,reference,amount,direction,matched_voucher_line_id,match_status&order=line_date.asc${companyEq()}`, token)
      .catch(err => {
        if (!isMissing(err) && !/reference/i.test(String(err?.message || ""))) throw err;
        return accQuery(`/rest/v1/acc_bank_statement_lines?select=id,statement_id,line_date,description,amount,direction,matched_voucher_line_id,match_status&order=line_date.asc${companyEq()}`, token);
      }),
  ]).then(([statements, lines]) => {
    const linesBy = groupByKey(lines, "statement_id");
    return statements.map(row => ({
      id: row.id,
      coaId: row.coa_id,
      accountName: row.acc_coa?.name || "",
      statementDate: row.statement_date,
      openingBalance: Number(row.opening_balance || 0),
      closingBalance: Number(row.closing_balance || 0),
      lines: (linesBy.get(row.id) || []).map(line => ({
        id: line.id,
        lineDate: line.line_date,
        description: line.description,
        ...(line.reference != null ? { reference: line.reference || "" } : {}),
        amount: Number(line.amount || 0),
        direction: line.direction,
        matchedVoucherLineId: line.matched_voucher_line_id,
        matchStatus: line.match_status,
      })),
    }));
  }),
);

export const initializeAccounting = (token, { companyName, booksStartedOn } = {}) =>
  wrap(supabase.rpc("acc_initialize", {
    input_company_name: companyName || null,
    input_books_started_on: booksStartedOn || null,
  }, token));

export const saveAccountingSettings = (token, payload) =>
  wrap(accRpc("acc_save_settings", {
    input_company_name: payload.companyName || null,
    input_fy_start_month: payload.fyStartMonth || 4,
    input_books_started_on: payload.booksStartedOn || null,
  }, token));

export const saveGstSettings = (token, payload) =>
  wrap(accRpc("acc_save_gst_settings", {
    input_gst_registration: payload.gstRegistration || "unregistered",
    input_gstin: payload.gstin || null,
    input_legal_name: payload.legalName || null,
    input_state_code: payload.stateCode || null,
    input_state_name: payload.stateName || null,
    input_pan: payload.pan || null,
  }, token));

export const setAccountingIntegration = (token, enabled) =>
  wrap(supabase.rpc("acc_set_integration", { input_enabled: Boolean(enabled) }, token));

export const createChartAccount = async (token, payload) => {
  const id = await wrap(accRpc("acc_create_coa", {
    input_code: payload.code,
    input_name: payload.name,
    input_group_type: payload.groupType,
    input_account_type: payload.accountType || "other",
    input_opening: Number(payload.openingBalance || 0),
    input_opening_side: payload.openingSide || "debit",
  }, token));
  if (payload.parentId) await setChartAccountParent(token, id, payload.parentId);
  return id;
};

export const updateChartAccount = async (token, payload) => {
  await wrap(accRpc("acc_update_coa", {
    input_id: payload.id,
    input_code: payload.code,
    input_name: payload.name,
    input_opening: Number(payload.openingBalance || 0),
    input_opening_side: payload.openingSide || "debit",
    input_is_active: payload.isActive !== false,
  }, token));
  await setChartAccountParent(token, payload.id, payload.parentId || null);
};

export const setChartAccountParent = (token, id, parentId) =>
  ignoreMissing(accRpc("acc_set_coa_parent", {
    input_id: id,
    input_parent_id: parentId || null,
  }, token));

export const deleteChartAccount = (token, id) =>
  wrap(accRpc("acc_delete_coa", { input_id: id }, token));

const wrapPartyMutation = promise => promise.catch(err => {
  if (isMissing(err)) {
    throw new Error("Run 058–060 in the Supabase SQL editor to enable party edit and GST.");
  }
  if (/cannot be changed because accounting transactions/i.test(String(err?.message || ""))) {
    throw new Error("Run 093 in the Supabase SQL editor to change a party type. Historical vouchers stay as they are.");
  }
  throw err;
});

export const createParty = (token, payload) =>
  wrap(accRpc("acc_create_party", {
    input_party_type: payload.partyType,
    input_name: payload.name,
    input_phone: payload.phone || null,
    input_email: payload.email || null,
    input_address: payload.address || null,
    input_gstin: payload.gstin || null,
    input_notes: payload.notes || null,
    input_state_code: payload.stateCode || null,
    input_gst_registration: payload.gstRegistration || null,
  }, token));

export const updateParty = (token, payload) =>
  wrapPartyMutation(accRpc("acc_update_party", {
    input_id: payload.id,
    input_party_type: payload.partyType,
    input_name: payload.name,
    input_phone: payload.phone || null,
    input_email: payload.email || null,
    input_address: payload.address || null,
    input_gstin: payload.gstin || null,
    input_notes: payload.notes || null,
    input_state_code: payload.stateCode || null,
    input_gst_registration: payload.gstRegistration || null,
  }, token));

export const deleteParty = (token, id) =>
  wrapPartyMutation(accRpc("acc_delete_party", { input_id: id }, token));

export const setPartyActive = (token, id, isActive) =>
  wrapPartyMutation(accRpc("acc_set_party_active", {
    input_id: id,
    input_active: isActive !== false,
  }, token));

// PostgREST matches RPC by parameter *names* present in the JSON body. Null optional
// keys still count, so older DBs (pre-072) reject calls that include input_item_lines /
// input_client_request_id even when those values are null. Drop null/undefined keys.
const rpcArgs = (args) => Object.fromEntries(
  Object.entries(args).filter(([, value]) => value !== null && value !== undefined),
);

const isPostVoucherMissing = err => (
  err?.code === "MIGRATION_REQUIRED"
  || isMissing(err)
  || /could not find the function public\.acc_post_voucher/i.test(String(err?.message || ""))
);

export const postVoucher = async (token, payload) => {
  const itemLines = mapVoucherItemLinesForRpc(payload.itemLines);
  const settlements = (payload.settlements || [])
    .filter(link => Number(link.amount || 0) > 0 && (link.invoiceVoucherId || link.invoice_voucher_id))
    .map(link => ({
      invoice_voucher_id: link.invoiceVoucherId || link.invoice_voucher_id,
      amount: Number(link.amount || 0),
    }));
  const baseArgs = {
    input_voucher_type: payload.voucherType,
    input_date: payload.date,
    input_narration: payload.narration || "",
    input_lines: payload.lines.map(line => ({
      coa_id: line.coaId,
      party_id: line.partyId || null,
      debit: Number(line.debit || 0),
      credit: Number(line.credit || 0),
      description: line.description || payload.narration || "",
    })),
    input_party_id: payload.partyId || null,
    input_source_module: payload.sourceModule || null,
    input_source_type: payload.sourceType || null,
    input_source_transaction_id: payload.sourceTransactionId || null,
    input_gst_lines: payload.gstLines?.length ? payload.gstLines : null,
    input_client_request_id: payload.clientRequestId || null,
  };

  const attempt = async (args) => {
    try {
      return await accRpc("acc_post_voucher", rpcArgs(args), token);
    } catch (err) {
      const schemaHint = migrationHintForSchemaError(err);
      if (schemaHint) {
        const error = new Error(schemaHint);
        error.code = "MIGRATION_REQUIRED";
        error.cause = err;
        error.details = err?.message || null;
        throw error;
      }
      if (/only supported on sales and purchase/i.test(String(err?.message || ""))) {
        throw new Error("Returned items need migration 079 (079_accounts_inventory_returns_discounts.sql) in the Supabase SQL editor. Use \"Amount only\" until it is applied.");
      }
      if (isPostVoucherMissing(err)) return { missing: true, err };
      throw err;
    }
  };

  // Newest → oldest signatures. Prefer in-RPC item lines; fall back to a separate save.
  const trials = [
    { args: { ...baseArgs, input_item_lines: itemLines.length ? itemLines : null, input_settlements: settlements.length ? settlements : null }, separateItems: false },
    { args: { ...baseArgs, input_item_lines: itemLines.length ? itemLines : null }, separateItems: false },
    { args: { ...baseArgs }, separateItems: itemLines.length > 0 },
    { args: { ...baseArgs, input_client_request_id: null }, separateItems: itemLines.length > 0 },
  ];

  let id = null;
  let separateItems = Boolean(payload.forceSeparateItemSave && itemLines.length);
  let lastMissing = null;
  for (const trial of trials) {
    const result = await attempt(trial.args);
    if (result?.missing) {
      lastMissing = result.err;
      continue;
    }
    id = result;
    separateItems = separateItems || trial.separateItems;
    break;
  }
  if (!id) {
    const error = new Error("Run migrations 052–076 in the Supabase SQL editor to enable MyFinTracker Accounts companies, GST, attachments, items, QA hardening, bill-wise settlements, team invites, and recurring templates.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = lastMissing;
    error.details = lastMissing?.details || lastMissing?.message || null;
    error.hint = lastMissing?.hint || null;
    throw error;
  }

  if (payload.dueDate) await setVoucherDueDate(token, id, payload.dueDate);
  if (separateItems && itemLines.length) {
    try {
      await saveVoucherItemLines(token, id, payload.itemLines);
    } catch (err) {
      try { await cancelVoucher(token, id, "Item lines failed; voucher cancelled"); } catch { /* best effort */ }
      throw err;
    }
  }
  return id;
};

/**
 * Edit a posted sale in place (migration 158): same voucher, same bill number. Replaces its
 * ledger, GST and item lines and re-does its stock, in one transaction on the server.
 */
export const amendVoucher = async (token, voucherId, payload, reason = "") => {
  const itemLines = mapVoucherItemLinesForRpc(payload.itemLines);
  const args = {
    input_voucher_id: voucherId,
    input_narration: payload.narration || "",
    input_lines: payload.lines.map(line => ({
      coa_id: line.coaId,
      party_id: line.partyId || null,
      debit: Number(line.debit || 0),
      credit: Number(line.credit || 0),
      description: line.description || payload.narration || "",
    })),
    input_party_id: payload.partyId || null,
    input_gst_lines: payload.gstLines?.length ? payload.gstLines : null,
    input_item_lines: itemLines.length ? itemLines : null,
    input_reason: reason || null,
  };
  try {
    return await accRpc("acc_amend_voucher", rpcArgs(args), token);
  } catch (err) {
    if (isMissing(err) || /could not find the function public\.acc_amend_voucher/i.test(String(err?.message || ""))) {
      const error = new Error("Editing a bill needs database migration 158_counter_edit_bill.sql. Apply it in the Supabase SQL editor, then try again.");
      error.code = "MIGRATION_REQUIRED";
      error.cause = err;
      throw error;
    }
    throw err;
  }
};

export const queueEinvoicePayload = (token, voucherId, payload) =>
  wrap(accRpc("acc_queue_einvoice_payload", {
    input_voucher_id: voucherId,
    input_payload: payload,
  }, token));

export const queueEwaybillPayload = (token, voucherId, payload) =>
  wrap(accRpc("acc_queue_ewaybill_payload", {
    input_voucher_id: voucherId,
    input_payload: payload,
  }, token));

export const recordEwaybillNumber = (token, voucherId, ebn, validUntil = null) =>
  wrap(accRpc("acc_record_ewaybill_number", {
    input_voucher_id: voucherId,
    input_ebn: ebn,
    input_valid_until: validUntil,
  }, token));

export const setVoucherDueDate = (token, id, dueDate) =>
  ignoreMissing(accRpc("acc_set_voucher_due", {
    input_voucher_id: id,
    input_due: dueDate || null,
  }, token));

export const cancelVoucher = async (token, id, reason) => {
  await wrap(accRpc("acc_cancel_voucher", { input_voucher_id: id, input_reason: reason }, token));
  // Stock reversal is performed inside acc_cancel_voucher (072+); keep best-effort for older DBs.
  await ignoreMissing(accRpc("acc_reverse_voucher_stock", { input_voucher_id: id }, token));
};

export const reverseVoucher = async (token, id, date, reason) => {
  await wrap(accRpc("acc_reverse_voucher", {
    input_voucher_id: id,
    input_date: date,
    input_reason: reason,
  }, token));
  await ignoreMissing(accRpc("acc_reverse_voucher_stock", { input_voucher_id: id }, token));
};
export const lockAccountingPeriod = (token, from, to) =>
  wrap(accRpc("acc_lock_period", { input_from: from, input_to: to }, token));

export const reopenAccountingPeriod = (token, id, reason) =>
  wrap(accRpc("acc_reopen_period", { input_lock_id: id, input_reason: reason }, token));

export const syncAccountingOperations = token =>
  wrap(supabase.rpc("acc_sync_operations", {}, token));

export const addBankStatement = (token, payload) =>
  wrap(accRpc("acc_add_bank_statement", {
    input_coa_id: payload.coaId,
    input_statement_date: payload.statementDate,
    input_opening: Number(payload.openingBalance || 0),
    input_closing: Number(payload.closingBalance || 0),
    input_lines: (payload.lines || []).map(line => ({
      line_date: line.line_date || line.lineDate,
      description: line.description || "",
      amount: Number(line.amount || 0),
      direction: line.direction || "in",
      reference: line.reference || "",
    })),
  }, token));

export const ignoreBankLine = (token, lineId, note) =>
  wrap(accRpc("acc_ignore_bank_line", {
    input_line_id: lineId,
    input_note: note || null,
  }, token));

export const trackProductEventRpc = (token, eventName, properties = {}) =>
  ignoreMissing(supabase.rpc("track_product_event", {
    input_event_name: eventName,
    input_properties: properties || {},
  }, token));

export const loadAccountsRoles = token =>
  ignoreMissing(
    accQuery("/rest/v1/acc_user_roles?select=id,user_id,role,created_at&order=created_at.asc", token)
      .then(rows => (rows || []).map(row => ({
        id: row.id,
        userId: row.user_id,
        role: row.role,
        createdAt: row.created_at,
      }))),
  ).then(rows => rows || []);

export const setAccountsUserRole = (token, userId, role) =>
  wrap(supabase.rpc("acc_set_user_role", {
    input_user_id: userId,
    input_role: role || null,
  }, token));

export const loadAccountsAccessRole = token =>
  ignoreMissing(supabase.rpc("accounts_access_role", {}, token))
    .then(role => (role == null || role === "" ? null : String(role)))
    .catch(() => null);

const mapAttachmentRow = (row, withContent = false) => ({
  id: row.id,
  voucherId: row.voucher_id,
  fileName: row.file_name,
  contentType: row.content_type,
  byteSize: Number(row.byte_size || 0),
  createdAt: row.created_at,
  ...(withContent ? { contentBase64: row.content_base64 } : {}),
});

export const loadVoucherAttachmentIndex = token => wrap(
  accQuery(
    `/rest/v1/acc_voucher_attachments?select=id,voucher_id,file_name,content_type,byte_size,created_at&order=created_at.desc&limit=5000${companyEq()}`,
    token,
  ).then(rows => (rows || []).map(row => mapAttachmentRow(row))),
);

export const loadVoucherAttachments = (token, voucherId) => wrap(
  accQuery(
    `/rest/v1/acc_voucher_attachments?select=id,voucher_id,file_name,content_type,byte_size,content_base64,created_at&voucher_id=eq.${encodeURIComponent(voucherId)}&order=created_at.desc${companyEq()}`,
    token,
  ).then(rows => (rows || []).map(row => mapAttachmentRow(row, true))),
);

export const addVoucherAttachment = (token, { voucherId, fileName, contentType, contentBase64 }) =>
  wrap(accRpc("acc_add_voucher_attachment", {
    input_voucher_id: voucherId,
    input_file_name: fileName,
    input_content_type: contentType,
    input_content_base64: contentBase64,
  }, token));

export const deleteVoucherAttachment = (token, attachmentId) =>
  wrap(accRpc("acc_delete_voucher_attachment", { input_attachment_id: attachmentId }, token));

export const matchBankLine = (token, lineId, voucherLineId, note) =>
  wrap(accRpc("acc_match_bank_line", {
    input_line_id: lineId,
    input_voucher_line_id: voucherLineId || null,
    input_note: note || null,
  }, token));

const mapItemCategory = row => ({
  id: row.id,
  name: row.name,
  parentId: row.parent_id || null,
  isActive: row.is_active !== false,
});

const mapItem = row => ({
  id: row.id,
  itemType: row.item_type || "product",
  name: row.name,
  sku: row.sku,
  barcode: row.barcode || "",
  brand: row.brand || "",
  batchNo: row.batch_no || "",
  expiryDate: row.expiry_date || null,
  categoryId: row.category_id || null,
  unit: row.unit || "Nos",
  description: row.description || "",
  sellingPrice: Number(row.selling_price || 0),
  purchasePrice: Number(row.purchase_price || 0),
  gstRate: Number(row.gst_rate || 0),
  hsnSac: row.hsn_sac || "",
  openingStock: Number(row.opening_stock || 0),
  openingStockDate: row.opening_stock_date || null,
  openingRate: row.opening_rate === null || row.opening_rate === undefined ? null : Number(row.opening_rate),
  reorderLevel: Number(row.reorder_level || 0),
  packContainsQty: row.pack_contains_qty == null || row.pack_contains_qty === "" ? null : Number(row.pack_contains_qty),
  packContainsUnit: row.pack_contains_unit || "",
  commissionType: row.commission_type === "percent" || row.commission_type === "fixed" ? row.commission_type : "",
  commissionValue: row.commission_value == null || row.commission_value === "" ? null : Number(row.commission_value),
  isActive: row.is_active !== false,
});

const mapVoucherItemLine = row => ({
  id: row.id,
  voucherId: row.voucher_id,
  lineNo: row.line_no,
  itemId: row.item_id || null,
  itemName: row.item_name,
  itemSku: row.item_sku || "",
  itemType: row.item_type || "product",
  unit: row.unit || "Nos",
  quantity: Number(row.quantity || 0),
  rate: Number(row.rate || 0),
  amount: Number(row.amount || 0),
  discountAmount: Number(row.discount_amount || 0),
  gstRate: Number(row.gst_rate || 0),
  hsnSac: row.hsn_sac || "",
  taxableAmount: Number(row.taxable_amount || 0),
  cgstAmount: Number(row.cgst_amount || 0),
  sgstAmount: Number(row.sgst_amount || 0),
  igstAmount: Number(row.igst_amount || 0),
  sourceDocumentLineId: row.source_document_line_id || null,
  // Rate copied when the bill was saved: "percent" | "fixed" | "none"; null = saved before migration 161.
  commissionType: row.commission_type || null,
  commissionValue: row.commission_value == null || row.commission_value === "" ? null : Number(row.commission_value),
});

const mapStockMovement = row => ({
  id: row.id,
  itemId: row.item_id,
  movementDate: row.movement_date,
  quantityDelta: Number(row.quantity_delta || 0),
  reason: row.reason,
  note: row.note || "",
  voucherId: row.voucher_id || null,
  voucherItemLineId: row.voucher_item_line_id || null,
  voucherNumber: row.voucher_number || "",
  documentId: row.document_id || null,
  documentLineId: row.document_line_id || null,
  createdAt: row.created_at,
  createdBy: row.created_by || null,
});

const itemCategoriesPath = columns => `/rest/v1/acc_item_categories?select=${columns}&order=name.asc${companyEq()}`;

export const loadItemCategories = token => wrap(
  accQuery(itemCategoriesPath("id,name,parent_id,is_active"), token)
    .catch(err => {
      if (!/parent_id/i.test(String(err?.message || ""))) throw err;
      return accQuery(itemCategoriesPath("id,name,is_active"), token);
    })
    .then(rows => (rows || []).map(mapItemCategory)),
);

const ITEM_COLUMNS = "id,item_type,name,sku,category_id,unit,description,selling_price,purchase_price,gst_rate,hsn_sac,opening_stock,opening_stock_date,reorder_level,is_active";
const ITEM_COLUMNS_CORE = `${ITEM_COLUMNS},opening_rate,brand,barcode,batch_no,expiry_date`;
const ITEM_COLUMNS_FULL = `${ITEM_COLUMNS_CORE},pack_contains_qty,pack_contains_unit`;
const itemsPath = columns => `/rest/v1/acc_items?select=${columns}&order=name.asc,id.asc${companyEq()}`;

const loadItemsWithoutCommission = token => (
  pagedQuery(itemsPath(ITEM_COLUMNS_FULL), token)
    .catch(err => {
      const message = String(err?.message || "");
      if (/pack_contains/i.test(message)) {
        return pagedQuery(itemsPath(ITEM_COLUMNS_CORE), token).catch(inner => {
          const innerMessage = String(inner?.message || "");
          if (/batch_no|expiry_date/i.test(innerMessage)) {
            return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate,brand,barcode`), token).catch(older => {
              if (!/brand|barcode/i.test(String(older?.message || ""))) {
                if (/opening_rate/i.test(String(older?.message || ""))) return pagedQuery(itemsPath(ITEM_COLUMNS), token);
                throw older;
              }
              return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate`), token).catch(legacy => {
                if (!/opening_rate/i.test(String(legacy?.message || ""))) throw legacy;
                return pagedQuery(itemsPath(ITEM_COLUMNS), token);
              });
            });
          }
          if (/brand|barcode/i.test(innerMessage)) {
            return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate`), token).catch(older => {
              if (!/opening_rate/i.test(String(older?.message || ""))) throw older;
              return pagedQuery(itemsPath(ITEM_COLUMNS), token);
            });
          }
          if (/opening_rate/i.test(innerMessage)) return pagedQuery(itemsPath(ITEM_COLUMNS), token);
          throw inner;
        });
      }
      if (/batch_no|expiry_date/i.test(message)) {
        return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate,brand,barcode`), token).catch(inner => {
          if (!/brand|barcode/i.test(String(inner?.message || ""))) {
            if (/opening_rate/i.test(String(inner?.message || ""))) return pagedQuery(itemsPath(ITEM_COLUMNS), token);
            throw inner;
          }
          return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate`), token).catch(older => {
            if (!/opening_rate/i.test(String(older?.message || ""))) throw older;
            return pagedQuery(itemsPath(ITEM_COLUMNS), token);
          });
        });
      }
      if (/brand|barcode/i.test(message)) {
        return pagedQuery(itemsPath(`${ITEM_COLUMNS},opening_rate`), token).catch(inner => {
          if (!/opening_rate/i.test(String(inner?.message || ""))) throw inner;
          return pagedQuery(itemsPath(ITEM_COLUMNS), token);
        });
      }
      if (/opening_rate/i.test(message)) return pagedQuery(itemsPath(ITEM_COLUMNS), token);
      throw err;
    })
);

// Commission columns arrive with migration 161; older databases load items without them.
export const loadItems = token => wrap(
  pagedQuery(itemsPath(`${ITEM_COLUMNS_FULL},commission_type,commission_value`), token)
    .catch(err => {
      if (!/commission_/i.test(String(err?.message || ""))) throw err;
      return loadItemsWithoutCommission(token);
    })
    .then(rows => (rows || []).map(mapItem)),
);

const migration080Error = err => {
  if (!isMissing(err)) return err;
  const error = new Error("Run migration 080_accounts_inventory_valuation_stock_rules.sql in the Supabase SQL editor to enable opening rate and stock settings.");
  error.code = "MIGRATION_REQUIRED";
  return error;
};

export const setItemOpeningRate = (token, itemId, openingRate) =>
  accRpc("acc_set_item_opening_rate", {
    input_item_id: itemId,
    input_opening_rate: openingRate === "" || openingRate === null || openingRate === undefined ? null : Number(openingRate),
  }, token).catch(err => { throw migration080Error(err); });

/** Owner only. type "percent" | "fixed" | "" (no commission). */
export const setItemCommission = (token, itemId, { type = "", value = null } = {}) =>
  accRpc("acc_set_item_commission", {
    input_item_id: itemId,
    input_commission_type: type === "percent" || type === "fixed" ? type : null,
    input_commission_value: type === "percent" || type === "fixed" ? Number(value) : null,
  }, token).catch(err => {
    if (!isMissing(err)) throw err;
    const error = new Error("Run migration 161_item_cashier_commission.sql in the Supabase SQL editor to enable cashier commission on items.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    throw error;
  });

const inventorySettingsPath = columns => `/rest/v1/acc_inventory_settings?select=${columns}${companyEq()}&limit=1`;

// cashier_commission_enabled arrives with migration 161; older databases report it unavailable.
export const loadInventorySettings = token =>
  ignoreMissing(accQuery(inventorySettingsPath("allow_negative_stock,cashier_commission_enabled"), token))
    .then(rows => ({ rows, commissionAvailable: true }))
    .catch(err => {
      if (!/cashier_commission_enabled/i.test(String(err?.message || ""))) throw err;
      return ignoreMissing(accQuery(inventorySettingsPath("allow_negative_stock"), token))
        .then(rows => ({ rows, commissionAvailable: false }));
    })
    .then(({ rows, commissionAvailable }) => ({
      available: rows !== null,
      allowNegativeStock: Boolean(rows?.[0]?.allow_negative_stock),
      commissionAvailable: rows !== null && commissionAvailable,
      cashierCommission: Boolean(rows?.[0]?.cashier_commission_enabled),
    }));

/** Owner only: per-company switch for cashier commission per item (migration 161). */
export const saveCashierCommissionEnabled = (token, enabled) =>
  accRpc("acc_set_cashier_commission_enabled", { input_enabled: Boolean(enabled) }, token).catch(err => {
    if (!isMissing(err)) throw err;
    const error = new Error("Run migration 161_item_cashier_commission.sql in the Supabase SQL editor to enable cashier commission.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    throw error;
  });

export const saveInventorySettings = (token, { allowNegativeStock }) =>
  accRpc("acc_save_inventory_settings", { input_allow_negative_stock: Boolean(allowNegativeStock) }, token)
    .catch(err => { throw migration080Error(err); });

const VOUCHER_ITEM_LINE_COLUMNS = "id,voucher_id,line_no,item_id,item_name,item_sku,item_type,unit,quantity,rate,amount,gst_rate,hsn_sac,taxable_amount,cgst_amount,sgst_amount,igst_amount";
const voucherItemLinesPath = columns => `/rest/v1/acc_voucher_item_lines?select=${columns}&order=line_no.asc${companyEq()}`;

export const loadVoucherItemLines = token => wrap(
  pagedQuery(voucherItemLinesPath(`${VOUCHER_ITEM_LINE_COLUMNS},discount_amount,source_document_line_id,commission_type,commission_value`), token)
    .catch(err => {
      // Commission rate copied onto each bill line arrives with migration 161.
      if (!/commission_/i.test(String(err?.message || ""))) throw err;
      return pagedQuery(voucherItemLinesPath(`${VOUCHER_ITEM_LINE_COLUMNS},discount_amount,source_document_line_id`), token);
    })
    .catch(err => {
      if (!/source_document_line_id/i.test(String(err?.message || ""))) throw err;
      return pagedQuery(voucherItemLinesPath(`${VOUCHER_ITEM_LINE_COLUMNS},discount_amount`), token);
    })
    .catch(err => {
      if (!/discount_amount/i.test(String(err?.message || ""))) throw err;
      return pagedQuery(voucherItemLinesPath(VOUCHER_ITEM_LINE_COLUMNS), token);
    })
    .then(rows => (rows || []).map(mapVoucherItemLine)),
);

const STOCK_MOVEMENT_COLUMNS = "id,item_id,movement_date,quantity_delta,reason,note,voucher_id,voucher_item_line_id,voucher_number,created_at,created_by";
const stockMovementsPath = columns => `/rest/v1/acc_stock_movements?select=${columns}&order=movement_date.desc,created_at.desc${companyEq()}`;

export const loadStockMovements = token => wrap(
  pagedQuery(stockMovementsPath(`${STOCK_MOVEMENT_COLUMNS},document_id,document_line_id`), token)
    .catch(err => {
      if (!/document_id|document_line_id/i.test(String(err?.message || ""))) throw err;
      return pagedQuery(stockMovementsPath(STOCK_MOVEMENT_COLUMNS), token);
    })
    .then(rows => (rows || []).map(mapStockMovement)),
);

const mapTradeDocumentLine = row => ({
  id: row.id,
  documentId: row.document_id,
  lineNo: row.line_no,
  itemId: row.item_id || null,
  itemName: row.item_name,
  itemSku: row.item_sku || "",
  itemType: row.item_type || "product",
  unit: row.unit || "Nos",
  quantity: Number(row.quantity || 0),
  rate: Number(row.rate || 0),
  amount: Number(row.amount || 0),
  discountAmount: Number(row.discount_amount || 0),
  gstRate: Number(row.gst_rate || 0),
  hsnSac: row.hsn_sac || "",
  taxableAmount: Number(row.taxable_amount || 0),
  cgstAmount: Number(row.cgst_amount || 0),
  sgstAmount: Number(row.sgst_amount || 0),
  igstAmount: Number(row.igst_amount || 0),
  sourceLineId: row.source_line_id || null,
});

const mapTradeDocument = (row, lines = []) => ({
  id: row.id,
  docType: row.doc_type,
  docNumber: row.doc_number,
  docDate: row.doc_date,
  validUntil: row.valid_until || "",
  partyId: row.party_id,
  status: row.status,
  reference: row.reference || "",
  notes: row.notes || "",
  terms: row.terms || "",
  sourceDocumentId: row.source_document_id || null,
  stockPosted: Boolean(row.stock_posted),
  taxableTotal: Number(row.taxable_total || 0),
  taxTotal: Number(row.tax_total || 0),
  grandTotal: Number(row.grand_total || 0),
  cancelReason: row.cancel_reason || "",
  createdAt: row.created_at,
  lines,
});

/** Trade documents with their lines, or null when migration 081 has not been run. */
export const loadTradeDocuments = token => ignoreMissing(Promise.all([
  accQuery(`/rest/v1/acc_trade_documents?select=id,doc_type,doc_number,doc_date,valid_until,party_id,status,reference,notes,terms,source_document_id,stock_posted,taxable_total,tax_total,grand_total,cancel_reason,created_at&order=doc_date.desc,doc_number.desc&limit=5000${companyEq()}`, token),
  accQuery(`/rest/v1/acc_trade_document_lines?select=id,document_id,line_no,item_id,item_name,item_sku,item_type,unit,quantity,rate,amount,discount_amount,gst_rate,hsn_sac,taxable_amount,cgst_amount,sgst_amount,igst_amount,source_line_id&order=line_no.asc&limit=50000${companyEq()}`, token),
]).then(([docs, lines]) => {
  const linesBy = groupByKey((lines || []).map(mapTradeDocumentLine), "documentId");
  return (docs || []).map(row => mapTradeDocument(row, linesBy.get(row.id) || []));
}));

export const saveTradeDocument = (token, draft) =>
  accRpc("acc_save_trade_document", {
    input_id: draft.id || null,
    input_doc_type: draft.docType,
    input_doc_date: draft.docDate,
    input_party_id: draft.partyId,
    input_lines: draft.lines,
    input_valid_until: draft.validUntil || null,
    input_reference: draft.reference || null,
    input_notes: draft.notes || null,
    input_terms: draft.terms || null,
    input_source_document_id: draft.sourceDocumentId || null,
  }, token).catch(err => { throw migration081Error(err); });

export const setTradeDocumentStatus = (token, id, status, reason = "") =>
  accRpc("acc_set_trade_document_status", {
    input_id: id,
    input_status: status,
    input_reason: reason || null,
  }, token).catch(err => { throw migration081Error(err); });

const DOCUMENT_SETTING_FIELDS = [
  ["businessAddress", "business_address"],
  ["businessPhone", "business_phone"],
  ["businessEmail", "business_email"],
  ["logoDataUrl", "logo_data_url"],
  ["upiId", "upi_id"],
  ["upiPayeeName", "upi_payee_name"],
  ["bankName", "bank_name"],
  ["bankAccountNumber", "bank_account_number"],
  ["bankIfsc", "bank_ifsc"],
  ["invoiceTemplate", "invoice_template"],
  ["showUpiQr", "show_upi_qr"],
  ["invoiceTerms", "invoice_terms"],
  ["quotationTerms", "quotation_terms"],
  ["creditControl", "credit_control"],
  ["overdueBlockDays", "overdue_block_days"],
];

export const DEFAULT_DOCUMENT_SETTINGS = {
  businessAddress: "",
  businessPhone: "",
  businessEmail: "",
  logoDataUrl: "",
  upiId: "",
  upiPayeeName: "",
  bankName: "",
  bankAccountNumber: "",
  bankIfsc: "",
  invoiceTemplate: "a4",
  showUpiQr: true,
  invoiceTerms: "",
  quotationTerms: "",
  creditControl: "warn",
  overdueBlockDays: 0,
};

export const loadDocumentSettings = token =>
  ignoreMissing(accQuery(`/rest/v1/acc_document_settings?select=${DOCUMENT_SETTING_FIELDS.map(([, column]) => column).join(",")}${companyEq()}&limit=1`, token))
    .then(rows => {
      const row = rows?.[0] || {};
      const settings = { ...DEFAULT_DOCUMENT_SETTINGS, available: rows !== null };
      for (const [key, column] of DOCUMENT_SETTING_FIELDS) {
        if (row[column] !== null && row[column] !== undefined) settings[key] = row[column];
      }
      settings.overdueBlockDays = Number(settings.overdueBlockDays || 0);
      settings.showUpiQr = settings.showUpiQr !== false;
      return settings;
    });

export const saveDocumentSettings = (token, settings) => {
  const payload = {};
  for (const [key, column] of DOCUMENT_SETTING_FIELDS) payload[column] = settings[key] ?? DEFAULT_DOCUMENT_SETTINGS[key];
  payload.overdue_block_days = Number(payload.overdue_block_days || 0);
  payload.show_upi_qr = payload.show_upi_qr !== false;
  return accRpc("acc_save_document_settings", { input_settings: payload }, token)
    .catch(err => { throw migration081Error(err); });
};

export const upsertItemCategory = (token, { id = null, name, parentId = null }) => {
  const args = { input_id: id, input_name: name };
  if (parentId) args.input_parent_id = parentId;
  return wrap(accRpc("acc_upsert_item_category", args, token));
};

export const deleteItemCategory = (token, id) =>
  wrap(accRpc("acc_delete_item_category", { input_id: id }, token));

export const upsertItem = (token, form) => {
  const packQtyText = String(form.packContainsQty ?? "").trim();
  const packUnit = String(form.packContainsUnit || "").trim();
  const packEnabled = form.itemType !== "service" && packQtyText && packUnit;
  const baseArgs = {
    input_id: form.id || null,
    input_item_type: form.itemType || "product",
    input_name: form.name,
    input_sku: form.sku,
    input_category_id: form.categoryId || null,
    input_unit: form.unit || "Nos",
    input_description: form.description || null,
    input_selling_price: Number(form.sellingPrice || 0),
    input_purchase_price: Number(form.purchasePrice || 0),
    input_gst_rate: Number(form.gstRate || 0),
    input_hsn_sac: form.hsnSac || null,
    input_opening_stock: Number(form.openingStock || 0),
    input_opening_stock_date: form.openingStockDate || null,
    input_reorder_level: Number(form.reorderLevel || 0),
    input_is_active: form.isActive !== false,
    input_brand: form.brand || null,
    input_barcode: form.barcode || null,
    input_batch_no: form.batchNo || null,
    input_expiry_date: form.expiryDate || null,
  };
  const withPack = {
    ...baseArgs,
    input_pack_contains_qty: packEnabled ? Number(packQtyText) : null,
    input_pack_contains_unit: packEnabled ? packUnit : null,
  };
  const packMigrationError = err => {
    const error = new Error("Run migration 119_accounts_item_pack_contains.sql in the Supabase SQL editor to enable bag ↔ kg pack contents.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    return error;
  };
  const duplicateSku = err => {
    const text = `${err?.message || ""} ${err?.details || ""}`;
    if (!/acc_items_company_id_sku_key/i.test(text)) return err;
    const sku = String(form.sku || "").trim().toUpperCase();
    const error = new Error(`Item code / SKU ${sku} is already used by another item in this company (it may be inactive). Search for ${sku} in Items, or use a different code.`);
    error.code = "DUPLICATE_SKU";
    error.cause = err;
    return error;
  };
  return wrap(accRpc("acc_upsert_item", withPack, token)).catch(err => {
    const message = String(err?.message || err?.details || "");
    if (/acc_items_company_id_sku_key/i.test(`${message} ${err?.details || ""}`)) throw duplicateSku(err);
    if (!/pack_contains|input_pack_contains|Could not find the function.*acc_upsert_item/i.test(message)) throw err;
    if (packEnabled) throw packMigrationError(err);
    // DBs without 119 still accept the older signature when pack contents are unused.
    return wrap(accRpc("acc_upsert_item", baseArgs, token)).catch(inner => { throw duplicateSku(inner); });
  });
};

export const setItemActive = (token, id, isActive) =>
  wrap(accRpc("acc_set_item_active", { input_id: id, input_active: isActive !== false }, token));

export const deleteItem = (token, id) =>
  wrap(accRpc("acc_delete_item", { input_id: id }, token));

export const adjustStock = (token, { itemId, date, quantityDelta, reasonNote }) =>
  wrap(accRpc("acc_adjust_stock", {
    input_item_id: itemId,
    input_date: date,
    input_quantity_delta: Number(quantityDelta),
    input_reason_note: reasonNote,
  }, token));

export const saveVoucherItemLines = async (token, voucherId, lines) => {
  try {
    return await accRpc("acc_save_voucher_item_lines", {
      input_voucher_id: voucherId,
      input_lines: mapVoucherItemLinesForRpc(lines),
    }, token);
  } catch (err) {
    const schemaHint = migrationHintForSchemaError(err);
    if (schemaHint) {
      const error = new Error(schemaHint);
      error.code = "MIGRATION_REQUIRED";
      error.cause = err;
      error.details = err?.message || null;
      throw error;
    }
    if (isMissing(err)) {
      const error = new Error("Run migrations 052–076 in the Supabase SQL editor to enable MyFinTracker Accounts companies, GST, attachments, items, QA hardening, bill-wise settlements, team invites, and recurring templates.");
      error.code = "MIGRATION_REQUIRED";
      error.cause = err;
      error.details = err?.details || err?.message || null;
      throw error;
    }
    throw err;
  }
};

export const claimTeamInvites = token =>
  ignoreMissing(supabase.rpc("acc_claim_team_invites", {}, token))
    .then(result => result || { claimed: 0 });

export const inviteTeamMember = (token, { email, role, note } = {}) =>
  wrap(supabase.rpc("acc_invite_team_member", {
    input_email: email,
    input_role: role || "viewer",
    input_note: note || null,
  }, token));

/** Create a CA / Accounts-team login inside the owner's organization (API + service role). */
export async function createAccountsTeamUser(token, { fullName, email, role, companyIds } = {}) {
  const response = await fetch("/api/accounts/team-user", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fullName, email, role, companyIds }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not create the Accounts login.");
  return body;
}

export async function listAccountsTeamUsers(token) {
  const response = await fetch("/api/accounts/team-user", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not load Accounts logins.");
  return Array.isArray(body.members) ? body.members : [];
}

export async function updateAccountsTeamUser(token, { userId, active, role, companyIds } = {}) {
  const response = await fetch("/api/accounts/team-user", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ userId, active, role, companyIds }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Could not update the Accounts login.");
  return body;
}

export const listTeamInvites = token =>
  ignoreMissing(supabase.rpc("acc_list_team_invites", {}, token))
    .then(rows => {
      if (Array.isArray(rows)) return rows;
      if (typeof rows === "string") {
        try {
          const parsed = JSON.parse(rows);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
      if (rows == null) return [];
      return [];
    });

export const revokeTeamInvite = (token, inviteId) =>
  wrap(supabase.rpc("acc_revoke_team_invite", { input_invite_id: inviteId }, token));

const mapRecurringTemplate = row => ({
  id: row.id,
  companyId: row.company_id,
  name: row.name,
  kind: row.kind,
  frequency: row.frequency,
  nextRunOn: row.next_run_on,
  amount: Number(row.amount || 0),
  partyId: row.party_id || null,
  narration: row.narration || "",
  mode: row.mode || "cash",
  isActive: row.is_active !== false,
  lastRunOn: row.last_run_on || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const loadRecurringTemplates = token =>
  ignoreMissing(
    accQuery(
      `/rest/v1/acc_recurring_templates?select=id,company_id,name,kind,frequency,next_run_on,amount,party_id,narration,mode,is_active,last_run_on,created_at,updated_at&order=next_run_on.asc${companyEq()}`,
      token,
    ),
  ).then(rows => (rows || []).map(mapRecurringTemplate));

export const upsertRecurringTemplate = (token, form) =>
  wrap(accRpc("acc_upsert_recurring_template", {
    input_id: form.id || null,
    input_name: form.name,
    input_kind: form.kind || "sale",
    input_frequency: form.frequency || "monthly",
    input_next_run_on: form.nextRunOn,
    input_amount: Number(form.amount || 0),
    input_party_id: form.partyId || null,
    input_narration: form.narration || null,
    input_mode: form.mode || "cash",
    input_is_active: form.isActive !== false,
  }, token));

export const deleteRecurringTemplate = (token, id) =>
  wrap(accRpc("acc_delete_recurring_template", { input_id: id }, token));

export const markRecurringRun = (token, id, runOn = null) =>
  wrap(accRpc("acc_mark_recurring_run", {
    input_id: id,
    input_run_on: runOn || null,
  }, token));

const migration082Error = err => {
  if (!isMissing(err)) return err;
  const error = new Error("Run migration 082_accounts_route_collections_gst_filings.sql in the Supabase SQL editor to enable collection routes and GST filing tracking.");
  error.code = "MIGRATION_REQUIRED";
  return error;
};

/** Routes with their stops, or null when migration 082 has not been run. */
export const loadCollectionRoutes = token => ignoreMissing(Promise.all([
  accQuery(`/rest/v1/acc_collection_routes?select=id,name,agent_id,weekdays,notes,is_active,updated_at&order=name.asc${companyEq()}`, token),
  accQuery(`/rest/v1/acc_collection_route_stops?select=route_id,party_id,stop_order&order=stop_order.asc&limit=20000${companyEq()}`, token),
]).then(([routes, stops]) => ({ routes: routes || [], stops: stops || [] })));

const companyRequest = (companyId, token, path) => supabase.query(path, token, { headers: { "x-acc-company-id": companyId } });

/** Route stops for one Accounts-company agent. Same company load the Routes screen uses. */
export async function loadAgentRouteCustomers(token, agent) {
  const companyId = agent?.accounts_company_id;
  if (!token || !agent?.id || !companyId) return { routes: [], stops: [], parties: [] };
  const previous = getActiveAccountsCompanyId();
  setActiveAccountsCompanyId(companyId);
  try {
    const [data, parties] = await Promise.all([
      loadCollectionRoutes(token),
      loadParties(token).catch(() => []),
    ]);
    return {
      routes: data?.routes || [],
      stops: data?.stops || [],
      parties: parties || [],
      agentId: agent.id,
    };
  } finally {
    setActiveAccountsCompanyId(previous);
  }
}

/** How many route customers each agent has, grouped by the Accounts company those routes belong to. */
export async function loadRouteCustomerCounts(token, agents = []) {
  const companyIds = [...new Set(agents.filter(agent => agent.collection_scope === "accounts" && agent.accounts_company_id).map(agent => agent.accounts_company_id))];
  const counts = {};
  await Promise.all(companyIds.map(async companyId => {
    const [routes, stops] = await Promise.all([
      companyRequest(companyId, token, `/rest/v1/acc_collection_routes?select=id,agent_id&company_id=eq.${encodeURIComponent(companyId)}`),
      companyRequest(companyId, token, `/rest/v1/acc_collection_route_stops?select=route_id&company_id=eq.${encodeURIComponent(companyId)}&limit=20000`),
    ]);
    const agentByRoute = new Map((routes || []).filter(route => route.agent_id).map(route => [route.id, route.agent_id]));
    for (const stop of stops || []) {
      const agentId = agentByRoute.get(stop.route_id);
      if (!agentId) continue;
      counts[agentId] = (counts[agentId] || 0) + 1;
    }
  }));
  return counts;
}

export const loadCollectionAgents = token =>
  supabase.rpc("acc_list_collection_agents", {}, token, companyHeaders())
    .then(rows => (Array.isArray(rows) ? rows : []))
    .catch(err => { throw migration082Error(err); });

export const saveCollectionRoute = (token, route) =>
  accRpc("acc_save_collection_route", {
    input_id: route.id || null,
    input_name: route.name,
    input_agent_id: route.agentId || null,
    input_weekdays: (route.weekdays || []).map(Number),
    input_notes: route.notes || null,
    input_is_active: route.isActive !== false,
  }, token).catch(err => { throw migration082Error(err); });

export const deleteCollectionRoute = (token, id) =>
  accRpc("acc_delete_collection_route", { input_id: id }, token).catch(err => { throw migration082Error(err); });

export const setRouteStops = (token, routeId, partyIds) =>
  accRpc("acc_set_route_stops", { input_route_id: routeId, input_party_ids: partyIds || [] }, token)
    .catch(err => { throw migration082Error(err); });

export const loadRouteCollectionsReport = (token, from, to) =>
  ignoreMissing(accRpc("acc_route_collections_report", { input_from: from, input_to: to }, token))
    .then(rows => (rows === null ? null : Array.isArray(rows) ? rows : []));

/** GST returns marked filed, or null when migration 082 has not been run. */
export const loadComplianceFilings = token =>
  ignoreMissing(accQuery(`/rest/v1/acc_compliance_filings?select=return_code,period,filed_on,reference&order=period.desc&limit=500${companyEq()}`, token))
    .then(rows => (rows === null ? null : rows.map(row => ({
      returnCode: row.return_code,
      period: row.period,
      filedOn: row.filed_on,
      reference: row.reference || "",
    }))));

export const setComplianceFiling = (token, { returnCode, period, filedOn = null, reference = "", clear = false }) =>
  accRpc("acc_set_compliance_filing", {
    input_return_code: returnCode,
    input_period: period,
    input_filed_on: filedOn || null,
    input_reference: reference || null,
    input_clear: Boolean(clear),
  }, token).catch(err => { throw migration082Error(err); });

const payrollMigration = err => {
  if (!isMissing(err)) return err;
  const error = new Error("Run migration 101_accounts_payroll.sql in the Supabase SQL editor to use Payroll.");
  error.code = "MIGRATION_REQUIRED";
  return error;
};

const payrollCall = promise => promise.catch(err => { throw payrollMigration(err); });

const mapPayrollProfile = row => ({
  partyId: row.party_id,
  basic: Number(row.basic || 0),
  hra: Number(row.hra || 0),
  allowance: Number(row.allowance || 0),
  dayBasis: Number(row.day_basis || 0),
  payType: row.pay_type || "monthly",
  rate: Number(row.rate || 0),
  overtimeRate: Number(row.overtime_rate || 0),
  paidLeaveQuota: Number(row.paid_leave_quota || 0),
  sickLeaveQuota: Number(row.sick_leave_quota || 0),
  pf: Number(row.pf || 0),
  esi: Number(row.esi || 0),
  professionalTax: Number(row.professional_tax || 0),
  tds: Number(row.tds || 0),
  otherDeduction: Number(row.other_deduction || 0),
});

const mapPayrollBundle = data => {
  let body = data;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { phase: 0, profiles: [], days: [], leave: [], leaveUsed: [], holidays: [], advances: [], run: null };
  }
  const run = body.run && typeof body.run === "object" ? body.run : null;
  return {
    profiles: (body.profiles || []).map(mapPayrollProfile),
    // 1 once migration 149 is in: advances, holidays, hours and leave balances are available.
    phase: Number(body.phase || 0),
    days: (body.days || []).map(row => ({
      partyId: row.party_id,
      workDate: row.work_date,
      status: row.status,
      hours: Number(row.hours || 0),
      overtimeHours: Number(row.overtime_hours || 0),
    })),
    leaveUsed: (body.leave_used || []).map(row => ({ partyId: row.party_id, leaveType: row.leave_type, days: Number(row.days || 0) })),
    holidays: (body.holidays || []).map(row => ({ date: row.date, name: row.name || "Holiday" })),
    advances: (body.advances || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      kind: row.kind || "advance",
      givenOn: row.given_on,
      amount: Number(row.amount || 0),
      emi: Number(row.emi || 0),
      note: row.note || "",
      postToBooks: row.post_to_books !== false,
      voucherId: row.voucher_id || null,
      status: row.status || "open",
      recovered: Number(row.recovered || 0),
    })),
    leave: (body.leave || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      leaveType: row.leave_type,
      fromDate: row.from_date,
      toDate: row.to_date,
      note: row.note || "",
    })),
    run: run ? {
      id: run.id,
      periodMonth: run.period_month,
      status: run.status,
      payDate: run.pay_date || "",
      payMode: run.pay_mode || "bank",
      payAccountId: run.pay_account_id || "",
      lines: Array.isArray(run.lines) ? run.lines : [],
      postedAt: run.posted_at || "",
    } : null,
  };
};

const migrationNeeded = (file, feature, cause) => {
  const error = new Error(`Run migration ${file} in the Supabase SQL editor to use ${feature}.`, cause ? { cause } : undefined);
  error.code = "MIGRATION_REQUIRED";
  return error;
};
const phaseMigration = (file, feature) => err => {
  if (!isMissing(err)) throw err;
  throw migrationNeeded(file, feature, err);
};
const PHASE1_FILE = "149_accounts_payroll_phase1.sql";
const PHASE1_FEATURE = "advances, overtime, holidays and wage staff";
const phase1Call = promise => promise.catch(phaseMigration(PHASE1_FILE, PHASE1_FEATURE));
const phase3Call = promise => promise.catch(phaseMigration("150_accounts_payroll_phase3.sql", "staff details, the staff app and settlements"));

const emptyPhase3 = () => ({ ready: false, staff: [], revisions: [], settlements: [], logins: [], punches: [], requests: [] });

const mapPhase3 = data => {
  let body = data;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return emptyPhase3();
  return {
    ready: true,
    staff: (body.staff || []).map(row => ({
      partyId: row.party_id,
      joinedOn: row.joined_on || "",
      leftOn: row.left_on || "",
      fixedTerm: Boolean(row.fixed_term),
      bankHolder: row.bank_holder || "",
      bankAccount: row.bank_account || "",
      bankIfsc: row.bank_ifsc || "",
      bankName: row.bank_name || "",
    })),
    revisions: (body.revisions || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      effectiveFrom: row.effective_from,
      payType: row.pay_type || "monthly",
      basic: Number(row.basic || 0),
      hra: Number(row.hra || 0),
      allowance: Number(row.allowance || 0),
      rate: Number(row.rate || 0),
      note: row.note || "",
      createdAt: row.created_at || "",
    })),
    settlements: (body.settlements || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      name: row.party_name || "Employee",
      lastDay: row.last_day,
      payDate: row.pay_date || "",
      unpaidSalary: Number(row.unpaid_salary || 0),
      leaveDays: Number(row.leave_days || 0),
      leaveEncashment: Number(row.leave_encashment || 0),
      gratuity: Number(row.gratuity || 0),
      otherPay: Number(row.other_pay || 0),
      advanceRecovery: Number(row.advance_recovery || 0),
      otherDeduction: Number(row.other_deduction || 0),
      net: Number(row.net || 0),
      note: row.note || "",
      voucherId: row.voucher_id || null,
      status: row.status || "draft",
    })),
    logins: (body.logins || []).map(row => ({ partyId: row.party_id, staffId: row.staff_id, enabled: row.enabled !== false, locked: Boolean(row.locked) })),
    punches: (body.punches || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      workDate: row.work_date,
      inAt: row.in_at || "",
      inLat: row.in_lat,
      inLng: row.in_lng,
      outAt: row.out_at || "",
      outLat: row.out_lat,
      outLng: row.out_lng,
      hasInPhoto: Boolean(row.has_in_photo),
      hasOutPhoto: Boolean(row.has_out_photo),
    })),
    requests: (body.requests || []).map(row => ({
      id: row.id,
      partyId: row.party_id,
      leaveType: row.leave_type,
      fromDate: row.from_date,
      toDate: row.to_date,
      note: row.note || "",
      status: row.status || "pending",
    })),
  };
};

// Payroll opens on the 101 schema alone. `phase` and `extra.ready` say which newer parts are installed.
export const loadPayroll = async (token, month) => {
  const [bundle, extra] = await Promise.all([
    payrollCall(accRpc("acc_payroll_bundle", { input_month: month }, token)).then(mapPayrollBundle),
    accRpc("acc_payroll_phase3_bundle", { input_month: month }, token).then(mapPhase3).catch(err => {
      if (isMissing(err)) return emptyPhase3();
      throw err;
    }),
  ]);
  return { ...bundle, extra };
};

const profileArgs = profile => ({
  pay_type: profile.payType || "monthly",
  basic: Number(profile.basic || 0),
  hra: Number(profile.hra || 0),
  allowance: Number(profile.allowance || 0),
  rate: Number(profile.rate || 0),
  overtime_rate: Number(profile.overtimeRate || 0),
  day_basis: Number(profile.dayBasis || 0),
  paid_leave_quota: Number(profile.paidLeaveQuota || 0),
  sick_leave_quota: Number(profile.sickLeaveQuota || 0),
  pf: Number(profile.pf || 0),
  esi: Number(profile.esi || 0),
  professional_tax: Number(profile.professionalTax || 0),
  tds: Number(profile.tds || 0),
  other_deduction: Number(profile.otherDeduction || 0),
  effective_from: profile.effectiveFrom || null,
  revision_note: profile.revisionNote || null,
});

// Before 149 only a plain monthly salary can be saved, through the original call.
export const savePayrollProfile = (token, profile, { phase = 0 } = {}) => {
  if (phase >= 1) {
    return phase1Call(accRpc("acc_save_payroll_profile_v2", { input_party_id: profile.partyId, input_profile: profileArgs(profile) }, token));
  }
  if ((profile.payType || "monthly") !== "monthly" || Number(profile.overtimeRate || 0) > 0
    || Number(profile.paidLeaveQuota || 0) > 0 || Number(profile.sickLeaveQuota || 0) > 0) {
    return Promise.reject(migrationNeeded(PHASE1_FILE, PHASE1_FEATURE));
  }
  return payrollCall(accRpc("acc_save_payroll_profile", {
    input_party_id: profile.partyId,
    input_basic: Number(profile.basic || 0),
    input_hra: Number(profile.hra || 0),
    input_allowance: Number(profile.allowance || 0),
    input_day_basis: Number(profile.dayBasis || 0),
    input_pf: Number(profile.pf || 0),
    input_esi: Number(profile.esi || 0),
    input_professional_tax: Number(profile.professionalTax || 0),
    input_tds: Number(profile.tds || 0),
    input_other_deduction: Number(profile.otherDeduction || 0),
  }, token));
};

export const savePayrollHoliday = (token, { date, name }) =>
  phase1Call(accRpc("acc_save_payroll_holiday", { input_date: date, input_name: name }, token));

export const deletePayrollHoliday = (token, date) =>
  phase1Call(accRpc("acc_delete_payroll_holiday", { input_date: date }, token));

export const savePayrollAdvance = (token, advance) =>
  phase1Call(accRpc("acc_save_payroll_advance", {
    input_advance: {
      id: advance.id,
      party_id: advance.partyId,
      kind: advance.kind || "advance",
      given_on: advance.givenOn,
      amount: Number(advance.amount || 0),
      emi: Number(advance.emi || 0),
      note: advance.note || "",
      post_to_books: advance.postToBooks !== false,
      voucher_id: advance.voucherId || null,
    },
  }, token));

export const cancelPayrollAdvance = (token, id) =>
  phase1Call(accRpc("acc_cancel_payroll_advance", { input_id: id }, token));

export const setAdvanceRecovery = (token, { advanceId, month, amount, source = "salary" }) =>
  phase1Call(accRpc("acc_set_advance_recovery", {
    input_advance_id: advanceId,
    input_month: month,
    input_amount: Number(amount || 0),
    input_source: source,
  }, token));

export const savePayrollStaff = (token, staff) =>
  phase3Call(accRpc("acc_save_payroll_staff", {
    input_party_id: staff.partyId,
    input_staff: {
      joined_on: staff.joinedOn || null,
      fixed_term: Boolean(staff.fixedTerm),
      bank_holder: staff.bankHolder || "",
      bank_account: staff.bankAccount || "",
      bank_ifsc: staff.bankIfsc || "",
      bank_name: staff.bankName || "",
    },
  }, token));

export const savePayrollSettlement = (token, settlement) =>
  phase3Call(accRpc("acc_save_payroll_settlement", {
    input_settlement: {
      id: settlement.id,
      party_id: settlement.partyId,
      last_day: settlement.lastDay,
      pay_date: settlement.payDate || null,
      unpaid_salary: Number(settlement.unpaidSalary || 0),
      leave_days: Number(settlement.leaveDays || 0),
      leave_encashment: Number(settlement.leaveEncashment || 0),
      gratuity: Number(settlement.gratuity || 0),
      other_pay: Number(settlement.otherPay || 0),
      advance_recovery: Number(settlement.advanceRecovery || 0),
      other_deduction: Number(settlement.otherDeduction || 0),
      net: Number(settlement.net || 0),
      note: settlement.note || "",
      voucher_id: settlement.voucherId || null,
      finish: Boolean(settlement.finish),
    },
  }, token));

export const issueStaffPortal = (token, partyId) =>
  phase3Call(accRpc("acc_issue_staff_portal", { input_party_id: partyId }, token))
    .then(body => ({ staffId: body?.staff_id || "", pin: body?.pin || "" }));

export const disableStaffPortal = (token, partyId) =>
  phase3Call(accRpc("acc_disable_staff_portal", { input_party_id: partyId }, token));

export const loadPunchPhoto = (token, punchId, kind) =>
  phase3Call(accRpc("acc_punch_photo", { input_punch_id: punchId, input_kind: kind }, token));

export const decideLeaveRequest = (token, id, approve) =>
  phase3Call(accRpc("acc_decide_leave_request", { input_id: id, input_approve: Boolean(approve) }, token));

export const savePayrollDays = (token, { partyId, month, days }) =>
  payrollCall(accRpc("acc_set_payroll_days", {
    input_party_id: partyId,
    input_month: month,
    input_days: days || [],
  }, token));

export const savePayrollLeave = (token, leave) =>
  payrollCall(accRpc("acc_save_payroll_leave", {
    input_party_id: leave.partyId,
    input_leave_type: leave.leaveType,
    input_from: leave.fromDate,
    input_to: leave.toDate,
    input_note: leave.note || null,
  }, token));

export const deletePayrollLeave = (token, id) =>
  payrollCall(accRpc("acc_delete_payroll_leave", { input_id: id }, token));

export const savePayrollRun = (token, run) =>
  payrollCall(accRpc("acc_save_payroll_run", {
    input_month: run.month,
    input_pay_date: run.payDate || null,
    input_pay_mode: run.payMode || "bank",
    input_pay_account_id: run.payAccountId || null,
    input_lines: run.lines || [],
    input_status: run.status || "draft",
  }, token));

const dayCloseMigrationError = err => {
  const message = String(err?.message || err?.details || "");
  if (/acc_upsert_counter_day_close|acc_list_counter_day_closes|acc_counter_day_closes/i.test(message)) {
    const error = new Error("Run migration 120_accounts_counter_day_close.sql in the Supabase SQL editor to save day-close on the server.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    return error;
  }
  return err;
};

/** Persist Counter day-close / Z snapshot for a company till. Falls back to caller local save if migration missing. */
// Counter supervisor PIN (migration 144). Overrides return { error } on a wrong PIN.
export const setCounterSupervisorPin = (token, pin) =>
  wrap(accRpc("acc_set_counter_supervisor_pin", { input_pin: String(pin || "") }, token));

export const loadCounterSupervisorPinStatus = token =>
  accRpc("acc_counter_supervisor_pin_status", {}, token).catch(() => ({ set: false, unavailable: true }));

export const requestCounterOverride = async (token, { pin, action, voucherId = null, reason = null }) => {
  const result = await wrap(accRpc("acc_counter_override", {
    input_pin: String(pin || ""),
    input_action: action,
    input_voucher_id: voucherId,
    input_reason: reason,
  }, token));
  if (result && typeof result === "object" && typeof result.error === "string") throw new Error(result.error);
  return result?.overrideId || null;
};

export const upsertCounterDayClose = (token, payload = {}) =>
  wrap(accRpc("acc_upsert_counter_day_close", {
    input_company_id: payload.companyId || activeCompanyId,
    input_close_date: payload.date,
    input_till_id: payload.tillId || "till-1",
    input_till_label: payload.tillLabel || "Till 1",
    input_cashier_name: payload.cashierName || "",
    input_opening_float: Number(payload.openingFloat || 0),
    input_expected_cash: Number(payload.expectedCash || 0),
    input_counted_cash: Number(payload.countedCash || 0),
    input_variance: Number(payload.variance || 0),
    input_reason: payload.reason || "",
    input_bill_count: Number(payload.billCount || 0),
    input_report_json: payload.reportJson || {},
  }, token)).catch(err => { throw dayCloseMigrationError(err); });

// Counter cash in / out (migration 148). A till record, not a voucher: see counterCashMovements.js.
const cashMovementMigrationError = err => {
  const message = String(err?.message || err?.details || err?.cause?.message || "");
  if (err?.code === "MIGRATION_REQUIRED" || /acc_(record|list|cancel|mark)_counter_cash_movement|acc_counter_cash_movements/i.test(message)) {
    const error = new Error("Run migration 148_counter_cash_movements.sql in the Supabase SQL editor to use Counter cash in / out.");
    error.code = "MIGRATION_REQUIRED";
    error.cause = err;
    return error;
  }
  return err;
};

export const recordCounterCashMovement = (token, payload = {}) =>
  wrap(accRpc("acc_record_counter_cash_movement", {
    input_direction: payload.direction,
    input_amount: Number(payload.amount || 0),
    input_reason: payload.reason || "",
    input_note: payload.note || "",
    input_till_id: payload.tillId || "till-1",
    input_till_label: payload.tillLabel || "Till 1",
    input_cashier_name: payload.cashierName || "",
    input_movement_date: payload.date,
    input_client_request_id: payload.clientRequestId || null,
  }, token)).catch(err => { throw cashMovementMigrationError(err); });

export const listCounterCashMovements = (token, { from = null, to = null } = {}) =>
  wrap(accRpc("acc_list_counter_cash_movements", {
    input_from: from,
    input_to: to,
  }, token)).catch(err => { throw cashMovementMigrationError(err); });

export const cancelCounterCashMovement = (token, { id, reason = null } = {}) =>
  wrap(accRpc("acc_cancel_counter_cash_movement", {
    input_id: id,
    input_reason: reason,
  }, token)).catch(err => { throw cashMovementMigrationError(err); });

export const markCounterCashMovementPosted = (token, { id, voucherId } = {}) =>
  wrap(accRpc("acc_mark_counter_cash_movement_posted", {
    input_id: id,
    input_voucher_id: voucherId,
  }, token)).catch(err => { throw cashMovementMigrationError(err); });

export const listCounterDayCloses = (token, { companyId = null, from = null, to = null } = {}) =>
  wrap(accRpc("acc_list_counter_day_closes", {
    input_company_id: companyId || activeCompanyId,
    input_from: from,
    input_to: to,
  }, token)).catch(err => { throw dayCloseMigrationError(err); });

// Counter cashier name on the signed-in user's account (Auth user metadata), so it follows the
// login to another device. Keyed per company; best-effort — the device copy is the main one.
const cashierMetaKey = companyId => `counter_cashier_${String(companyId || "").replace(/-/g, "")}`;

export async function loadCounterCashierName(token, companyId) {
  if (!token || !companyId) return null;
  try {
    const user = await supabase.query("/auth/v1/user", token);
    const value = user?.user_metadata?.[cashierMetaKey(companyId)];
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

export async function saveCounterCashierName(token, companyId, name) {
  if (!token || !companyId) return;
  try {
    await supabase.query("/auth/v1/user", token, {
      method: "PUT",
      body: JSON.stringify({ data: { [cashierMetaKey(companyId)]: String(name || "").trim() } }),
    });
  } catch { /* offline or blocked — the device copy still has it */ }
}
