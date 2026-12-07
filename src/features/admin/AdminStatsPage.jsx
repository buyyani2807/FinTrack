import { useEffect, useState } from "react";
import { useOutletContext } from "react-router";
import { loadAdminPilotActivity, loadAdminSignupStats } from "./adminRepository.js";
import { ENGAGEMENT_LABELS, MODULE_COLUMNS, daysSince, daysUntil, engagement, engagementCounts, filterWorkspaces, relativeDays } from "./pilotActivity.js";

function PilotActivity({ token }) {
  const [data, setData] = useState(null);
  const [state, setState] = useState("loading"); // loading | ok | error
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    let cancelled = false;
    loadAdminPilotActivity(token)
      .then(result => { if (!cancelled) { setData(result); setState("ok"); } })
      .catch(() => { if (!cancelled) setState("error"); });
    return () => { cancelled = true; };
  }, [token]);
  if (state === "loading") return <p>Loading pilot activity…</p>;
  if (state === "error" || !data) return <p className="admin-pilots-note">Pilot activity could not be loaded. If this is the first time, run supabase/159_admin_pilot_activity.sql in the Supabase SQL editor.</p>;
  const now = new Date(data.generated_at).getTime();
  const rows = Array.isArray(data.workspaces) ? data.workspaces : [];
  const counts = engagementCounts(rows, now);
  const shown = filterWorkspaces(rows, { query, state: filter }, now);
  return <>
    <p className="admin-stats-asof">Records counted: Finance accounts and payments, Chit schemes, members and paid installments, Cashbook entries, Accounts entries and Counter bills. Module columns are the last 30 days.</p>
    <div className="admin-pilots-filters">
      <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All <strong>{rows.length}</strong></button>
      {Object.entries(ENGAGEMENT_LABELS).map(([key, label]) => <button key={key} type="button" className={filter === key ? "active" : ""} onClick={() => setFilter(key)}><span className={`admin-pilots-dot ${key}`} />{label} <strong>{counts[key]}</strong></button>)}
      <input type="search" placeholder="Search workspace or email" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    <div className="admin-pilots-table-wrap">
      <table className="admin-stats-trend admin-pilots-table">
        <thead><tr><th>Workspace</th><th>Status</th><th>Last sign-in</th><th>Last entry</th><th>Entries 7d</th><th>Entries 30d</th>{MODULE_COLUMNS.map(([, label]) => <th key={label}>{label}</th>)}<th>Total</th><th>Users</th><th>Signed up</th><th>Trial</th></tr></thead>
        <tbody>
          {shown.length ? shown.map(row => {
            const key = engagement(row, now);
            const trialDays = daysUntil(row.trial_ends_at, now);
            return <tr key={row.organization_id}>
              <td><strong>{row.name || "—"}</strong><div className="admin-pilots-sub">{row.owner_emails || "No owner email"}</div></td>
              <td><span className={`admin-pilots-dot ${key}`} />{ENGAGEMENT_LABELS[key]}</td>
              <td>{relativeDays(daysSince(row.last_sign_in_at, now))}</td>
              <td>{relativeDays(daysSince(row.last_record_at, now))}</td>
              <td>{row.records_7d}</td>
              <td>{row.records_30d}</td>
              {MODULE_COLUMNS.map(([field, label]) => <td key={label} className={Number(row[field]) ? "" : "admin-pilots-zero"}>{row[field]}</td>)}
              <td>{row.records_total}</td>
              <td>{row.user_count}</td>
              <td>{row.signed_up_at ? new Date(row.signed_up_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td>
              <td>{trialDays === null ? (row.subscription_status || "—").replace(/_/g, " ") : trialDays < 0 ? "Ended" : `${trialDays} days left`}</td>
            </tr>;
          }) : <tr><td colSpan={13}>No workspaces match.</td></tr>}
        </tbody>
      </table>
    </div>
  </>;
}

// Not linked from any menu. Visible at /admin/platform-stats, but the data call
// itself is restricted server-side to one operator account (see
// supabase/153_admin_platform_stats.sql) — anyone else signed in sees the
// same "not available" state below, same as if the route didn't exist.
export function AdminStatsPage() {
  const { token } = useOutletContext();
  const [stats, setStats] = useState(null);
  const [state, setState] = useState("loading"); // loading | ok | denied

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    loadAdminSignupStats(token)
      .then(result => {
        if (cancelled) return;
        setStats(result);
        setState("ok");
      })
      .catch(() => {
        if (cancelled) return;
        setState("denied");
      });
    return () => { cancelled = true; };
  }, [token]);

  if (state === "loading") {
    return <div className="shell"><p>Loading…</p></div>;
  }
  if (state === "denied" || !stats) {
    return <div className="shell"><p>This page isn't available.</p></div>;
  }

  const byStatus = stats.by_subscription_status || {};
  const trend = Array.isArray(stats.signups_last_30_days) ? stats.signups_last_30_days : [];

  return (
    <div className="shell admin-stats">
      <h1>Platform signups</h1>
      <p className="admin-stats-asof">As of {new Date(stats.generated_at).toLocaleString("en-IN")}</p>

      <div className="admin-stats-cards">
        <div className="admin-stats-card">
          <span className="admin-stats-card-label">Total signups</span>
          <span className="admin-stats-card-value">{stats.total_organizations}</span>
        </div>
        <div className="admin-stats-card">
          <span className="admin-stats-card-label">Confirmed email</span>
          <span className="admin-stats-card-value">{stats.confirmed_users}</span>
        </div>
        <div className="admin-stats-card">
          <span className="admin-stats-card-label">Unconfirmed email</span>
          <span className="admin-stats-card-value">{stats.unconfirmed_users}</span>
        </div>
        <div className="admin-stats-card">
          <span className="admin-stats-card-label">Set up Accounts/POS</span>
          <span className="admin-stats-card-value">{stats.organizations_with_accounts_setup}</span>
        </div>
      </div>

      <h2>By subscription status</h2>
      <ul className="admin-stats-status-list">
        {Object.entries(byStatus).map(([status, count]) => (
          <li key={status}><span>{status.replace(/_/g, " ")}</span><strong>{count}</strong></li>
        ))}
      </ul>

      <h2>Signups — last 30 days</h2>
      {trend.length ? (
        <table className="admin-stats-trend">
          <thead><tr><th>Day</th><th>Signups</th></tr></thead>
          <tbody>
            {trend.map(row => (
              <tr key={row.day}>
                <td>{new Date(row.day).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p>No signups in the last 30 days.</p>}

      <h2>Pilot activity</h2>
      <PilotActivity token={token} />
    </div>
  );
}
