import { useMemo, useState } from "react";
import { Select } from "../../../components/Select.jsx";
import { Button, Field, Modal } from "../../../components/ui.jsx";
import { formatInr as money } from "../../../lib/formatMoney.js";
import { ALL_BRANCHES, branchComparison, branchName } from "../model/branches.js";

/** Branch picker for the owner (All branches or one); a plain label for a branch-limited login. */
export function BranchSwitcher({ branches = [], value = ALL_BRANCHES, locked = false, onChange }) {
  if (locked) {
    const name = branchName(branches, value);
    return <p className="finance-branch-label small">Branch: <strong>{name || "your branch"}</strong></p>;
  }
  return (
    <label className="finance-branch-switcher">
      <span className="small">Branch</span>
      <Select aria-label="Show branch" value={value} onChange={event => onChange?.(event.target.value)}>
        <option value={ALL_BRANCHES}>All branches</option>
        {branches.map(branch => (
          <option key={branch.id} value={branch.id}>{branch.name}{branch.active === false ? " (switched off)" : ""}</option>
        ))}
      </Select>
    </label>
  );
}

/** Branch-by-branch figures: who to expect money from today, and where the book stands. */
export function BranchComparisonCard({ loans = [], branches = [], title = "Branches", compact = false }) {
  const rows = useMemo(() => branchComparison(loans, branches), [loans, branches]);
  const totals = rows.reduce((sum, row) => ({
    customers: sum.customers + row.customers,
    activeAccounts: sum.activeAccounts + row.activeAccounts,
    financed: sum.financed + row.financed,
    collected: sum.collected + row.collected,
    outstanding: sum.outstanding + row.outstanding,
    receivedToday: sum.receivedToday + row.receivedToday,
    cashToday: sum.cashToday + row.cashToday,
    upiToday: sum.upiToday + row.upiToday,
  }), { customers: 0, activeAccounts: 0, financed: 0, collected: 0, outstanding: 0, receivedToday: 0, cashToday: 0, upiToday: 0 });
  return (
    <section className="card spacer finance-branch-comparison">
      <div className="toolbar">
        <div>
          <strong>{title}</strong>
          <p className="small">Cash and UPI received today show what each branch should hand over.</p>
        </div>
      </div>
      <div className="table">
        <table>
          <thead>
            <tr>
              <th>Branch</th>
              {!compact && <th>Customers</th>}
              <th>Active accounts</th>
              {!compact && <th>Amount financed</th>}
              {!compact && <th>Collected</th>}
              <th>Outstanding</th>
              <th>Received today</th>
              <th>Cash today</th>
              <th>UPI today</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id}>
                <td>{row.name}{row.active ? "" : <span className="small"> · switched off</span>}</td>
                {!compact && <td>{row.customers}</td>}
                <td>{row.activeAccounts}</td>
                {!compact && <td>{money(row.financed)}</td>}
                {!compact && <td className="green">{money(row.collected)}</td>}
                <td className="red">{money(row.outstanding)}</td>
                <td><strong>{money(row.receivedToday)}</strong></td>
                <td>{money(row.cashToday)}</td>
                <td>{money(row.upiToday)}</td>
              </tr>
            ))}
            <tr className="finance-branch-total">
              <td><strong>All branches</strong></td>
              {!compact && <td>{totals.customers}</td>}
              <td>{totals.activeAccounts}</td>
              {!compact && <td>{money(totals.financed)}</td>}
              {!compact && <td className="green">{money(totals.collected)}</td>}
              <td className="red">{money(totals.outstanding)}</td>
              <td><strong>{money(totals.receivedToday)}</strong></td>
              <td>{money(totals.cashToday)}</td>
              <td>{money(totals.upiToday)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Owner: move a customer (all their accounts) to another branch, with a note for the history. */
export function MoveBranchDialog({ loan, branches = [], close, save }) {
  const choices = branches.filter(branch => branch.active !== false && branch.id !== loan.branchId);
  const [branchId, setBranchId] = useState(choices[0]?.id || "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (!branchId || busy) return;
    setBusy(true);
    setError("");
    try {
      await save(branchId, note.trim());
      close();
    } catch (err) {
      setError(err?.message || "Could not move the customer.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal close={close}>
      <h2 className="title">Move {loan.customerName} to another branch</h2>
      <p className="copy">
        All of this customer's accounts and payments move to the new branch. They are now in <strong>{branchName(branches, loan.branchId) || "Main branch"}</strong>.
        A collection agent limited to the old branch is unassigned.
      </p>
      {choices.length ? (
        <div className="form spacer">
          <Field label="New branch">
            <Select value={branchId} onChange={event => setBranchId(event.target.value)}>
              {choices.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select>
          </Field>
          <Field className="span" label="Reason (kept in the history)">
            <input value={note} placeholder="e.g. Shifted house to KPHB" onChange={event => setNote(event.target.value)} />
          </Field>
        </div>
      ) : <p className="small spacer">There is no other active branch to move to. Add one in Settings › Branches.</p>}
      {error ? <p className="red small" role="alert">{error}</p> : null}
      <div className="row spacer">
        <Button onClick={close} disabled={busy}>Cancel</Button>
        <Button className="primary" disabled={busy || !branchId} onClick={submit}>{busy ? "Moving…" : "Move customer"}</Button>
      </div>
    </Modal>
  );
}
