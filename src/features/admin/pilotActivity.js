/** Pure helpers for the admin Pilot activity table (see supabase/159_admin_pilot_activity.sql). */

const DAY = 86400000;

export const daysSince = (value, now = Date.now()) => {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now - time) / DAY));
};

export const daysUntil = (value, now = Date.now()) => {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return null;
  return Math.ceil((time - now) / DAY);
};

/**
 * How engaged a workspace is:
 *  active      – created records in the last 7 days
 *  browsing    – signed in during the last 7 days but created nothing
 *  quiet       – last sign-in or record 8–21 days ago
 *  inactive    – nothing for more than 21 days
 *  not_started – no records ever
 */
export function engagement(row, now = Date.now()) {
  const signIn = daysSince(row.last_sign_in_at, now);
  const record = daysSince(row.last_record_at, now);
  if (Number(row.records_7d) > 0) return "active";
  if (!Number(row.records_total)) return "not_started";
  if (signIn !== null && signIn <= 7) return "browsing";
  const latest = [signIn, record].filter(value => value !== null);
  const recent = latest.length ? Math.min(...latest) : null;
  if (recent !== null && recent <= 21) return "quiet";
  return "inactive";
}

export const ENGAGEMENT_LABELS = {
  active: "Active",
  browsing: "Signing in, no new entries",
  quiet: "Quiet",
  inactive: "Inactive",
  not_started: "Not started",
};

export const MODULE_COLUMNS = [
  ["finance_30d", "Finance"],
  ["chit_30d", "Chit"],
  ["cashbook_30d", "Cashbook"],
  ["accounts_30d", "Accounts"],
  ["counter_30d", "Counter"],
];

export const relativeDays = days => days === null ? "Never" : days === 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;

export function filterWorkspaces(rows, { query = "", state = "all" } = {}, now = Date.now()) {
  const q = String(query || "").trim().toLowerCase();
  return (rows || []).filter(row => {
    if (state !== "all" && engagement(row, now) !== state) return false;
    if (!q) return true;
    return `${row.name || ""} ${row.owner_emails || ""}`.toLowerCase().includes(q);
  });
}

export function engagementCounts(rows, now = Date.now()) {
  const counts = Object.fromEntries(Object.keys(ENGAGEMENT_LABELS).map(key => [key, 0]));
  for (const row of rows || []) counts[engagement(row, now)] += 1;
  return counts;
}
