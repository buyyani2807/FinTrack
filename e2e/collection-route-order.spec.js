import { test, expect } from "@playwright/test";
import { mockAccountsWorkspace } from "./fixtures/accountsMocks.js";

test.use({ serviceWorkers: "block" });

const ROWS = ".collection-section:not([hidden]) tr[data-account-id]";
const order = page => page.locator(ROWS).evaluateAll(rows => rows.map(row => row.dataset.accountId));

async function open(page, kind, count) {
  const saves = [];
  page.on("request", request => {
    if (request.url().includes("/rpc/set_collection_order") && request.method() === "POST") saves.push(request.postDataJSON().account_ids);
  });
  await mockAccountsWorkspace(page);
  // A route of `count` customers of one kind. Customers 2 and 3 are overdue (daily: past 100 days;
  // monthly: every row has interest pending) and must move like the others.
  await page.route("**/rest/v1/finance_accounts?*", route => {
    const rows = /[?&]offset=[1-9]/.test(route.request().url()) ? [] : Array.from({ length: count }, (_, i) => ({
      id: `r${i + 1}`, customer_id: `c${i + 1}`, customers: { full_name: `Customer ${i + 1}`, phone: "9876543210", address: "" }, kind,
      start_date: kind === "daily" && (i === 1 || i === 2) ? "2026-05-01" : "2026-08-20", status: "active", collection_order: i + 1, disbursement_mode: "cash", payments: [], rate_changes: [],
      customer_portal_credentials: [], created_at: "2026-08-20T09:00:00Z",
      collection_amount: 12000, disbursed_amount: 10000, daily_collection: 120, principal: 50000, monthly_interest_rate: 2,
    }));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) });
  });
  await page.goto(`/${kind}-finance/todays-collections`);
  await expect(page.locator(ROWS)).toHaveCount(count);
  return saves;
}

for (const kind of ["daily", "monthly"]) {
  test(`${kind}: dragging a customer changes the route order at once and saves it`, async ({ page }) => {
    const saves = await open(page, kind, 4);
    await page.locator(ROWS).nth(0).locator(".route-handle").dragTo(page.locator(ROWS).nth(2));
    await expect.poll(() => order(page)).toEqual(["r2", "r3", "r1", "r4"]);
    expect(saves).toEqual([["r2", "r3", "r1", "r4"]]);
    // Upwards, and starting from an overdue customer.
    await page.locator(ROWS).nth(1).locator(".route-handle").dragTo(page.locator(ROWS).nth(0));
    await expect.poll(() => order(page)).toEqual(["r3", "r2", "r1", "r4"]);
  });
}

test("a failed save says so and puts the saved order back", async ({ page }) => {
  await open(page, "daily", 3);
  await page.route("**/rpc/set_collection_order", route => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "Only a financier can change collection order" }) }));
  await page.locator(ROWS).nth(0).locator(".route-handle").dragTo(page.locator(ROWS).nth(2));
  await expect(page.getByRole("alert").filter({ hasText: "The new order was not saved" })).toBeVisible();
  await expect.poll(() => order(page)).toEqual(["r1", "r2", "r3"]);
});

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("holding a customer near the bottom scrolls a long route", async ({ page }) => {
    const saves = await open(page, "daily", 20);
    await page.waitForTimeout(800); // page reveal animation
    const handle = page.locator(ROWS).nth(0).locator(".route-handle");
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    const before = await page.evaluate(() => window.scrollY);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + 10, y }] });
    await touch("touchStart", box.y + 10);
    await touch("touchMove", 700);
    await touch("touchMove", 800);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 700);
    await expect(page.locator("tr[data-drop]")).toHaveCount(1);
    await touch("touchEnd");
    await expect.poll(() => saves.length).toBe(1);
    expect((await order(page)).indexOf("r1")).toBeGreaterThan(7);
    await expect(page.locator("tr[data-drop]")).toHaveCount(0);
  });
});
