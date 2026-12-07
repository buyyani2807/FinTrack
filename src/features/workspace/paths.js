import { isModuleEnabled } from "../commercial/entitlements.js";
import { isAppModuleOpen } from "../commercial/moduleAccess.js";

// URL paths for the financier workspace; each sidebar option is one route. The route table in src/app/AppRoutes.jsx uses
// these same paths, so change both together.
export const workspacePaths = {
  dashboard: "/dashboard",
  daily: "/daily-finance",
  monthly: "/monthly-finance",
  chit: "/chit-fund",
  cashbook: "/cashbook",
  accounts: "/accounting",
  collectionStaff: "/collection-staff",
  routeCollections: "/route-collections",
  settings: "/settings",
  profile: "/profile",
  subscribe: "/subscribe",
  moduleStore: "/subscribe/modules",
};

// Tabs of Daily / Monthly Finance; each is a child route, e.g. /daily-finance/customers (see src/app/AppRoutes.jsx).
export const FINANCE_SECTIONS = {
  overview: "overview",
  collections: "todays-collections",
  customers: "customers",
  users: "users",
  reports: "reports",
};

export const modulePath = kind => (kind === "daily" || kind === "monthly" ? workspacePaths[kind] : workspacePaths.dashboard);

export const financeSectionPath = (kind, section) => `${modulePath(kind)}/${FINANCE_SECTIONS[section] || FINANCE_SECTIONS.overview}`;

export const collectionsPath = kind => financeSectionPath(kind, "collections");

// One customer's account opens in its module's Users tab with that account chosen, e.g. /daily-finance/users?account=fa1.
export const accountPath = loan => `${financeSectionPath(loan.kind, "users")}?account=${encodeURIComponent(loan.id)}`;

// Chit Fund: /chit-fund/schemes, /chit-fund/reports, /chit-fund/schemes/:schemeId/:schemeTab and /chit-fund/schemes/:schemeId/members/:memberId.
export function chitPath({ tab = "schemes", schemeId = null, schemeTab = "overview", memberId = null } = {}) {
  if (!schemeId) {
    const home = tab === "reports" ? "reports" : "schemes";
    return `${workspacePaths.chit}/${home}`;
  }
  const scheme = `${workspacePaths.chit}/schemes/${encodeURIComponent(schemeId)}`;
  if (memberId) return `${scheme}/members/${encodeURIComponent(memberId)}`;
  return `${scheme}/${schemeTab}`;
}

export const chitSchemePath = schemeId => chitPath({ schemeId });

// Is `pathname` the route `target` or one of its child routes?
export const isWithin = (pathname, target) => pathname === target || pathname.startsWith(`${target}/`);

// Which workspace modules this user may open. Owner-only modules also need the owner role.
// When moduleState is provided (commerce), locked modules stay visible for owners but open=false.
export function workspaceModuleAccess(orgSettings = {}, workspace = {}, moduleState = null) {
  const isOwner = workspace?.role === "owner";
  const isAccountsUser = workspace?.role === "accounts";
  const isFinancePartner = workspace?.role === "finance_partner";
  const isBranchManager = workspace?.role === "branch_manager";
  // Limited to one branch (migration 160): branch managers, and partners the owner limited.
  // They get Daily / Monthly only; cashbook, chits and Accounts are business-wide.
  const branchLimited = isBranchManager || (isFinancePartner && Boolean(workspace?.financeBranchId));
  const canViewOwnerFinance = isOwner || isFinancePartner || isBranchManager;
  const packOpen = moduleId => (moduleState
    ? isAppModuleOpen(moduleState, moduleId)
    : isModuleEnabled(orgSettings, moduleId));
  // Finance collection agents open Daily / Monthly to collect from their assigned customers
  // (Accounts route agents use Route collections instead).
  const isFinanceAgent = workspace?.role === "staff" && workspace?.collectionScope !== "accounts";
  const dailyOpen = (canViewOwnerFinance || isFinanceAgent) && packOpen("daily");
  const monthlyOpen = (canViewOwnerFinance || isFinanceAgent) && packOpen("monthly");
  const chitOpen = canViewOwnerFinance && !branchLimited && packOpen("chit");
  const cashbookOpen = canViewOwnerFinance && !branchLimited && packOpen("cashbook");
  const accountsOpen = (isOwner || isAccountsUser || (isFinancePartner && !branchLimited)) && packOpen("accounts");
  return {
    isOwner,
    isAccountsUser,
    isFinancePartner,
    isBranchManager,
    branchLimited,
    canViewOwnerFinance,
    canWriteFinance: isOwner || isBranchManager,
    daily: dailyOpen,
    monthly: monthlyOpen,
    chit: chitOpen,
    cashbook: cashbookOpen,
    accounts: accountsOpen,
    // Owners see locked modules in nav. Partners only see modules the workspace has unlocked.
    showDaily: isOwner || dailyOpen,
    showMonthly: isOwner || monthlyOpen,
    showChit: isOwner || chitOpen,
    showCashbook: isOwner || cashbookOpen,
    showAccounts: isOwner || isAccountsUser || accountsOpen,
    locked: {
      daily: isOwner && !dailyOpen,
      monthly: isOwner && !monthlyOpen,
      chit: isOwner && !chitOpen,
      cashbook: isOwner && !cashbookOpen,
      accounts: (isOwner || isAccountsUser) && !accountsOpen,
      counter: isOwner && moduleState && !isAppModuleOpen(moduleState, "counter"),
    },
  };
}

/** Labels for modules a view-only partner inherits from this workspace's unlocked packs. */
export function partnerVisibleModuleLabels(access = {}) {
  const labels = [];
  if (access.daily) labels.push("Daily Finance");
  if (access.monthly) labels.push("Monthly Finance");
  if (access.cashbook) labels.push("Cashbook");
  if (access.chit) labels.push("Chit Fund");
  if (access.accounts) labels.push("Accounts");
  return labels;
}
