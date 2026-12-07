import test from "node:test";
import assert from "node:assert/strict";
import {
  financeRolesAligned,
  ownerChromeAllowed,
  sessionNeedsFinanceBooks,
  sessionUserRole,
  workspaceAccess,
  workspaceChromeAllowed,
  workspaceSessionAllowed,
} from "../src/features/finance/model/workspaceAccess.js";
import { workspaceModuleAccess } from "../src/features/workspace/paths.js";

test("accounts-team users are financiers for session role", () => {
  assert.equal(sessionUserRole("accounts"), "financier");
  assert.equal(sessionUserRole("owner"), "financier");
  assert.equal(sessionUserRole("staff"), "agent");
});

test("financier session aligns with owner and accounts workspace roles", () => {
  assert.equal(financeRolesAligned("financier", "owner"), true);
  assert.equal(financeRolesAligned("financier", "accounts"), true);
  assert.equal(financeRolesAligned("financier", "staff"), false);
  assert.equal(financeRolesAligned("agent", "accounts"), false);
});

test("owner chrome is owner-only; workspace chrome includes accounts-team", () => {
  assert.equal(ownerChromeAllowed("financier", "owner"), true);
  assert.equal(ownerChromeAllowed("financier", "accounts"), false);
  assert.equal(workspaceChromeAllowed("financier", "owner"), true);
  assert.equal(workspaceChromeAllowed("financier", "accounts"), true);
  assert.equal(workspaceChromeAllowed("agent", "staff"), false);
});

test("workspace access helpers recognize accounts role", () => {
  assert.deepEqual(workspaceAccess({ role: "accounts" }), {
    roleKnown: true,
    isOwner: false,
    isStaff: false,
    isAccountsUser: true,
    isFinancePartner: false,
    isBranchManager: false,
    canViewOwnerFinance: false,
    canWriteFinance: false,
  });
  assert.equal(workspaceSessionAllowed({ role: "accounts", active: true }), true);
  assert.equal(workspaceSessionAllowed({ role: "accounts", active: false }), false);
});

test("accounts-team module access is Accounts only", () => {
  const access = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "accounts" });
  assert.equal(access.isOwner, false);
  assert.equal(access.isAccountsUser, true);
  assert.equal(access.accounts, true);
  assert.equal(access.daily, false);
  assert.equal(access.monthly, false);
  assert.equal(access.chit, false);
  assert.equal(access.cashbook, false);
});

test("finance books load only for daily/monthly roles", () => {
  assert.equal(sessionNeedsFinanceBooks({ role: "owner" }), true);
  assert.equal(sessionNeedsFinanceBooks({ role: "finance_partner" }), true);
  assert.equal(sessionNeedsFinanceBooks({ role: "staff", collectionScope: "daily" }), true);
  assert.equal(sessionNeedsFinanceBooks({ role: "accounts" }), false);
  assert.equal(sessionNeedsFinanceBooks({ role: "staff", collectionScope: "accounts" }), false);
  assert.equal(sessionNeedsFinanceBooks(null), false);
});

test("finance collection agents can open Daily and Monthly to collect; route agents cannot", () => {
  const agent = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "staff", collectionScope: "finance" });
  assert.equal(agent.daily, true);
  assert.equal(agent.monthly, true);
  assert.equal(agent.chit, false);
  assert.equal(agent.cashbook, false);
  assert.equal(agent.canWriteFinance, false);
  const routeAgent = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "staff", collectionScope: "accounts" });
  assert.equal(routeAgent.daily, false);
  assert.equal(routeAgent.monthly, false);
});

test("branch manager: owner-like Daily / Monthly for one branch, nothing business-wide", () => {
  const access = workspaceAccess({ role: "branch_manager" });
  assert.equal(access.roleKnown, true);
  assert.equal(access.isBranchManager, true);
  assert.equal(access.canViewOwnerFinance, true);
  assert.equal(access.canWriteFinance, true);
  assert.equal(workspaceSessionAllowed({ role: "branch_manager", active: true }), true);
  assert.equal(workspaceChromeAllowed("financier", "branch_manager"), true);
  const modules = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "branch_manager", financeBranchId: "b2" });
  assert.equal(modules.daily, true);
  assert.equal(modules.monthly, true);
  assert.equal(modules.canWriteFinance, true);
  assert.equal(modules.chit, false);
  assert.equal(modules.cashbook, false);
  assert.equal(modules.accounts, false);
});

test("a partner limited to a branch loses cashbook, chits and Accounts; an unlimited partner keeps them", () => {
  const limited = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "finance_partner", financeBranchId: "b2" });
  assert.equal(limited.daily, true);
  assert.equal(limited.cashbook, false);
  assert.equal(limited.chit, false);
  assert.equal(limited.accounts, false);
  assert.equal(limited.canWriteFinance, false);
  const all = workspaceModuleAccess({ featurePacks: ["full"] }, { role: "finance_partner" });
  assert.equal(all.cashbook, true);
  assert.equal(all.accounts, true);
});
