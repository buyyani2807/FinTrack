import { useCallback, useEffect, useState } from "react";
import { Select } from "../../../components/Select.jsx";
import { Button, Field, Modal } from "../../../components/ui.jsx";
import {
  createFinancePartner,
  listFinancePartners,
  loadFinanceBranches,
  saveFinanceBranch,
  setMemberBranch,
  updateFinancePartner,
} from "../../../lib/financeRepository.js";
import { branchName } from "../model/branches.js";

const EMPTY_BRANCH = { id: "", name: "", code: "", address: "", phone: "", active: true };

/**
 * Settings › Branches (migration 160): the branch list, and branch manager logins. A branch manager
 * runs Daily and Monthly Finance like the owner, for their branch only; the database enforces it.
 */
export function BranchesPanel({ token }) {
  const [branches, setBranches] = useState([]);
  const [managers, setManagers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState({ fullName: "", email: "", branchId: "" });
  const [created, setCreated] = useState(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [rows, people] = await Promise.all([
        loadFinanceBranches(token),
        listFinancePartners(token, "branch_manager").catch(() => []),
      ]);
      setBranches(rows);
      setManagers(people);
    } catch (err) {
      setError(err.message || "Could not load branches.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    // Loading on open sets state from the request, as the partners panel does.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    return undefined;
  }, [token, refresh]);

  const run = async (work, done = "") => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      if (done) setNotice(done);
      await refresh();
      return true;
    } catch (err) {
      setError(err.message || "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveBranch = async () => {
    const ok = await run(() => saveFinanceBranch(token, editing), editing.id ? "Branch saved." : "Branch added.");
    if (ok) setEditing(null);
  };

  const activeBranches = branches.filter(branch => branch.active);
  const addManager = () => run(async () => {
    const result = await createFinancePartner(token, { ...draft, role: "branch_manager" });
    setCreated(result);
    setDraft({ fullName: "", email: "", branchId: "" });
  });

  return (
    <section className="card settings-section">
      <header className="settings-section-head">
        <div>
          <h2>Branches</h2>
          <p>
            Each Daily and Monthly Finance customer belongs to one branch. Pick the branch when you add a customer, or move them later.
            With more than one branch, the Finance pages get a branch switcher and reports compare branches.
          </p>
        </div>
        <Button className="primary" disabled={busy} onClick={() => setEditing({ ...EMPTY_BRANCH })}>+ Add branch</Button>
      </header>
      {error ? <p className="red small" role="alert">{error}</p> : null}
      {notice ? <p className="green small" role="status">{notice}</p> : null}
      {loading ? <p className="small">Loading branches…</p> : null}
      {!loading && !branches.length ? <p className="small">Your first customer creates Main branch. Add more branches here.</p> : null}
      {branches.length ? (
        <div className="table spacer">
          <table>
            <thead><tr><th>Branch</th><th>Code</th><th>Address</th><th>Phone</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {branches.map(branch => (
                <tr key={branch.id}>
                  <td><strong>{branch.name}</strong>{branch.isMain ? <span className="small"> · Main</span> : null}</td>
                  <td>{branch.code || "—"}</td>
                  <td>{branch.address || "—"}</td>
                  <td>{branch.phone || "—"}</td>
                  <td>{branch.active ? "Active" : "Switched off"}</td>
                  <td><Button disabled={busy} onClick={() => setEditing({ ...branch })}>Edit</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <header className="settings-section-head spacer">
        <div>
          <h2>Branch managers</h2>
          <p>
            A branch manager signs in with Owner sign-in and runs Daily and Monthly Finance for their branch only:
            add customers, record and correct payments, assign agents. They cannot see other branches, the cash book,
            chits or Accounts, and cannot delete accounts or payments.
          </p>
        </div>
      </header>
      {activeBranches.length < 2 ? (
        <p className="small">Add a second branch first. With one branch the owner runs everything.</p>
      ) : (
        <div className="form spacer">
          <Field label="Manager name"><input value={draft.fullName} onChange={event => setDraft(current => ({ ...current, fullName: event.target.value }))} placeholder="e.g. Suresh" /></Field>
          <Field label="Email"><input type="email" value={draft.email} onChange={event => setDraft(current => ({ ...current, email: event.target.value }))} placeholder="manager@example.com" /></Field>
          <Field label="Branch">
            <Select aria-label="Manager's branch" value={draft.branchId} onChange={event => setDraft(current => ({ ...current, branchId: event.target.value }))}>
              <option value="">Choose a branch</option>
              {activeBranches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select>
          </Field>
          <div className="row">
            <Button className="primary" disabled={busy || !draft.fullName.trim() || !draft.email.trim() || !draft.branchId} onClick={addManager}>
              {busy ? "Creating…" : "Add branch manager"}
            </Button>
          </div>
        </div>
      )}
      {managers.length ? (
        <div className="table spacer">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Branch</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {managers.map(member => (
                <tr key={member.userId}>
                  <td>{member.fullName || "—"}</td>
                  <td>{member.email || "—"}</td>
                  <td>
                    <Select
                      aria-label={`Branch for ${member.fullName}`}
                      value={member.branchId}
                      disabled={busy}
                      onChange={event => run(() => setMemberBranch(token, member.userId, event.target.value), "Branch changed.")}
                    >
                      {branches.filter(branch => branch.active || branch.id === member.branchId).map(branch => (
                        <option key={branch.id} value={branch.id}>{branch.name}</option>
                      ))}
                    </Select>
                  </td>
                  <td>{member.active ? "Active" : "Disabled"}</td>
                  <td>
                    <Button disabled={busy} onClick={() => run(() => updateFinancePartner(token, { userId: member.userId, active: !member.active, role: "branch_manager" }))}>
                      {member.active ? "Disable" : "Enable"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {editing ? (
        <Modal close={() => !busy && setEditing(null)}>
          <h2 className="title">{editing.id ? `Edit ${editing.name || "branch"}` : "Add a branch"}</h2>
          <p className="copy">Name, address and phone print on this branch's receipts.</p>
          <div className="form spacer">
            <Field label="Branch name *"><input value={editing.name} onChange={event => setEditing(current => ({ ...current, name: event.target.value }))} placeholder="e.g. KPHB" /></Field>
            <Field label="Short code"><input value={editing.code} maxLength={12} onChange={event => setEditing(current => ({ ...current, code: event.target.value }))} placeholder="e.g. KPHB" /></Field>
            <Field className="span" label="Address"><input value={editing.address} onChange={event => setEditing(current => ({ ...current, address: event.target.value }))} /></Field>
            <Field label="Phone"><input value={editing.phone} onChange={event => setEditing(current => ({ ...current, phone: event.target.value }))} /></Field>
            {editing.id && !editing.isMain ? (
              <Field label="Status">
                <Select value={editing.active ? "on" : "off"} onChange={event => setEditing(current => ({ ...current, active: event.target.value === "on" }))}>
                  <option value="on">Active</option>
                  <option value="off">Switched off (no new customers)</option>
                </Select>
              </Field>
            ) : null}
          </div>
          {error ? <p className="red small" role="alert">{error}</p> : null}
          <div className="row spacer">
            <Button disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
            <Button className="primary" disabled={busy || !editing.name.trim()} onClick={saveBranch}>{busy ? "Saving…" : "Save branch"}</Button>
          </div>
        </Modal>
      ) : null}

      {created?.temporaryPassword ? (
        <Modal close={() => setCreated(null)}>
          <h2 className="title">Branch manager login created</h2>
          <p className="copy">Share these privately. {created.fullName || "The manager"} uses Owner sign-in.</p>
          <p className="small"><strong>Email</strong><br />{created.email}</p>
          <p className="small"><strong>Temporary password</strong><br />{created.temporaryPassword}</p>
          <p className="notice">{created.message}</p>
          <div className="row spacer"><Button className="primary" onClick={() => setCreated(null)}>Done</Button></div>
        </Modal>
      ) : null}
    </section>
  );
}

/** Branch picker for a partner or agent login: All branches, or one. */
export function MemberBranchSelect({ branches = [], value = "", disabled = false, onChange, label = "Branch" }) {
  if (branches.length < 2) return <span className="small">{branchName(branches, value) || "All branches"}</span>;
  return (
    <Select aria-label={label} value={value || ""} disabled={disabled} onChange={event => onChange?.(event.target.value)}>
      <option value="">All branches</option>
      {branches.filter(branch => branch.active || branch.id === value).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
    </Select>
  );
}
