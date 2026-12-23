import { test, expect } from "@playwright/test";
import { mockAccountsWorkspace } from "./fixtures/accountsMocks.js";

const SETTINGS_KEY = "fintrack-accounts-counter-settings-v1:co1";

// The PWA service worker would answer requests before the mocks see them.
test.use({ serviceWorkers: "block" });

async function openCounterWithOil(page, savedSettings, quantity) {
  await mockAccountsWorkspace(page);
  // Counter posts to the standard sales ledger, which the shared mock books do not have.
  await page.route("**/rest/v1/acc_coa?*", async route => {
    const rows = /[?&]offset=[1-9]/.test(route.request().url()) ? [] : [
      { id: "cash", code: "1000", name: "Cash", group_type: "asset", account_type: "cash", is_system: true, is_active: true, opening_balance: 0, opening_side: "dr", parent_id: null },
      { id: "sales", code: "4300", name: "Sales", group_type: "income", account_type: "income", is_system: true, is_active: true, opening_balance: 0, opening_side: "cr", parent_id: null },
    ];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) });
  });
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [SETTINGS_KEY, JSON.stringify(savedSettings)]);
  await page.goto("/accounting/counter");
  await page.getByRole("button", { name: "Add Sunflower Oil 1L to bill" }).first().click();
  await page.locator(".counter-workspace").getByLabel(/^(qty|quantity)/i).first().fill(String(quantity));
  await page.getByLabel("Cash tendered", { exact: true }).last().fill("5000");
}

test("short stock warns and the bill still posts", async ({ page }) => {
  const posted = [];
  page.on("request", request => {
    if (request.url().includes("/rpc/acc_post_voucher")) posted.push(request.postDataJSON());
  });
  // The old default was saved on existing tills; it must not keep blocking.
  await openCounterWithOil(page, { blockOversell: true }, 5);
  await expect(page.locator(".counter-stock-warning")).toContainText("billing 5, only 3 in stock");
  const charge = page.locator(".counter-charge");
  await expect(charge).toBeEnabled();
  await charge.click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0].input_source_type).toBe("pos_counter");
  expect(Number(posted[0].input_item_lines[0].quantity)).toBe(5);
});

test("a till set to block short stock keeps Charge off", async ({ page }) => {
  await openCounterWithOil(page, { stockRule: "block" }, 5);
  await expect(page.locator(".counter-charge")).toBeDisabled();
  await expect(page.locator(".counter-charge-reason").first()).toContainText("Fix the short stock lines");
});
