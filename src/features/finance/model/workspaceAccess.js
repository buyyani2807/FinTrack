export function workspaceAccess(workspace) {
  const role = workspace?.role;
  return {
    roleKnown: role === "owner" || role === "staff" || role === "accounts" || role === "finance_partner" || role === "branch_manager",
    isOwner: role === "owner",
    isStaff: role === "staff",
    isAccountsUser: role === "accounts",
    isFinancePartner: role === "finance_partner",
    // Branch manager (migration 160): owner-like Daily / Monthly Finance for one branch.
    isBranchManager: role === "branch_manager",
    canViewOwnerFinance: role === "owner" || role === "finance_partner" || role === "branch_manager",
    canWriteFinance: role === "owner" || role === "branch_manager",
  };
}

export function sessionUserRole(workspaceRole) {
  if (workspaceRole === "staff") return "agent";
  // Owner, Accounts team (CA), and finance partners use email/password Owner sign-in.
  return "financier";
}

export function financeRolesAligned(userRole, workspaceRole) {
  if (userRole === "agent") return workspaceRole === "staff";
  if (userRole === "financier") {
    return workspaceRole === "owner" || workspaceRole === "accounts" || workspaceRole === "finance_partner" || workspaceRole === "branch_manager";
  }
  return true;
}

export function ownerChromeAllowed(userRole, workspaceRole) {
  return userRole === "financier" && workspaceRole === "owner";
}

/** Owner full chrome, Accounts-team chrome, or finance partner chrome (Daily/Monthly view-only). */
export function workspaceChromeAllowed(userRole, workspaceRole) {
  return ownerChromeAllowed(userRole, workspaceRole)
    || (userRole === "financier" && workspaceRole === "accounts")
    || (userRole === "financier" && (workspaceRole === "finance_partner" || workspaceRole === "branch_manager"));
}

/** The limited finance chrome (Daily / Monthly only): view-only partners and branch managers. */
export function financePartnerChromeAllowed(userRole, workspaceRole) {
  return userRole === "financier" && (workspaceRole === "finance_partner" || workspaceRole === "branch_manager");
}

export function collectionDetailVisibility(canViewOwnerFinance) {
  return {
    showDisbursedAmount: Boolean(canViewOwnerFinance),
    showCustomerStatement: Boolean(canViewOwnerFinance),
  };
}

export function workspaceSessionAllowed(workspace) {
  if (!workspace || workspace.active === false) return false;
  return workspace.role === "owner"
    || workspace.role === "staff"
    || workspace.role === "accounts"
    || workspace.role === "finance_partner"
    || workspace.role === "branch_manager";
}

/** Daily/Monthly loan books. Skip for Accounts-team and route-collection staff. */
export function sessionNeedsFinanceBooks(workspace) {
  const role = workspace?.role;
  if (role === "accounts") return false;
  if (role === "staff" && workspace?.collectionScope === "accounts") return false;
  return role === "owner" || role === "staff" || role === "finance_partner" || role === "branch_manager";
}
