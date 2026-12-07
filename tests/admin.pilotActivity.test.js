import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { engagement, engagementCounts, filterWorkspaces, relativeDays } from "../src/features/admin/pilotActivity.js";

const now = new Date("2026-12-07T08:00:00Z").getTime();
const ago = days => new Date(now - days * 86400000).toISOString();

test("engagement buckets workspaces by recent sign-ins and entries", () => {
  assert.equal(engagement({ records_7d: 3, records_total: 40, last_sign_in_at: ago(1), last_record_at: ago(1) }, now), "active");
  assert.equal(engagement({ records_7d: 0, records_total: 40, last_sign_in_at: ago(2), last_record_at: ago(12) }, now), "browsing");
  assert.equal(engagement({ records_7d: 0, records_total: 40, last_sign_in_at: ago(15), last_record_at: ago(10) }, now), "quiet");
  assert.equal(engagement({ records_7d: 0, records_total: 40, last_sign_in_at: ago(30), last_record_at: ago(25) }, now), "inactive");
  assert.equal(engagement({ records_7d: 0, records_total: 0, last_sign_in_at: ago(1), last_record_at: null }, now), "not_started");
});

test("filter by status and by name or owner email", () => {
  const rows = [
    { organization_id: "a", name: "Lakshmi Finance", owner_emails: "lakshmi@example.com", records_7d: 5, records_total: 9 },
    { organization_id: "b", name: "Ravi Traders", owner_emails: "ravi@example.com", records_7d: 0, records_total: 0 },
  ];
  assert.deepEqual(filterWorkspaces(rows, { state: "active" }, now).map(row => row.organization_id), ["a"]);
  assert.deepEqual(filterWorkspaces(rows, { query: "RAVI@" }, now).map(row => row.organization_id), ["b"]);
  assert.deepEqual(engagementCounts(rows, now), { active: 1, browsing: 0, quiet: 0, inactive: 0, not_started: 1 });
  assert.equal(relativeDays(null), "Never");
  assert.equal(relativeDays(0), "Today");
  assert.equal(relativeDays(4), "4 days ago");
});

test("admin_pilot_activity is restricted to the platform admin and returns no record contents", () => {
  const sql = readFileSync(new URL("../supabase/159_admin_pilot_activity.sql", import.meta.url), "utf8");
  assert.match(sql, /if not public\.is_platform_admin\(\) then\s*\n\s*raise exception 'Not authorized';/);
  assert.match(sql, /revoke all on function public\.admin_pilot_activity\(\) from public, anon;/);
  assert.doesNotMatch(sql, /\.(customer_name|phone|mobile|total_amount|amount_paid|notes)\b/);
});
