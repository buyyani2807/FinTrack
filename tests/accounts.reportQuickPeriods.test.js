import test from "node:test";
import assert from "node:assert/strict";
import { quickReportPeriods } from "../src/features/accounts/model/reportQuickPeriods.js";

test("today, this week from Monday, this month, last month", () => {
  const byId = Object.fromEntries(quickReportPeriods("2026-12-08").map(p => [p.id, [p.from, p.to]]));
  assert.deepEqual(byId.today, ["2026-12-08", "2026-12-08"]);
  assert.deepEqual(byId.week, ["2026-12-07", "2026-12-08"]); // 8 Dec 2026 is a Tuesday
  assert.deepEqual(byId.month, ["2026-12-01", "2026-12-08"]);
  assert.deepEqual(byId.last_month, ["2026-11-01", "2026-11-30"]);
});

test("week on a Sunday starts the Monday before; January's last month is December", () => {
  const byId = Object.fromEntries(quickReportPeriods("2027-01-03").map(p => [p.id, [p.from, p.to]]));
  assert.deepEqual(byId.week, ["2026-12-28", "2027-01-03"]);
  assert.deepEqual(byId.last_month, ["2026-12-01", "2026-12-31"]);
});
