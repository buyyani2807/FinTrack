import { Link } from "react-router";
import { workspacePaths } from "../../../workspace/paths.js";
import { saveAccountingSettings } from "../../data/accountingRepository.js";
import { Field, AccSetupSection, AccReveal } from "../../components/AccUi.jsx";
import { Select } from "../../../../components/Select.jsx";
import { todayIso } from "../../../../lib/dates.js";
import { gstStatusLabel } from "../../accountsFormat.js";
import { COUNTER_PRINT_FORMATS, DEFAULT_COUNTER_PRINT_FORMAT, emptyCounterSettings } from "../../model/counterSettings.js";
import { CounterSupervisorPinSetup } from "./CounterSupervisorPinSetup.jsx";

function companyDetailsChanged(form, company) {
  if (!company?.id) return true;
  const name = String(form?.companyName || "").trim();
  const savedName = String(company.name || "").trim();
  const started = String(form?.booksStartedOn || "").slice(0, 10);
  const savedStarted = String(company.booksStartedOn || "").slice(0, 10);
  return name !== savedName || started !== savedStarted;
}

export function CompanySetupPanel({
  setupForm,
  setSetupForm,
  canAdmin,
  saving,
  setError,
  run,
  token,
  downloadCompanyBackup,
  previewCompanyRestore,
  restoreDraft,
  restoreBusy,
  confirmCompanyRestore,
  activeCompany,
  setRestoreDraft,
  companies,
  activeCompanyId,
  switchCompany,
  archiveCompany,
  reopenCompany,
  setCompanyDraft,
  setShowCreateCompany,
  counterEnabled = false,
  counterInPlan = true,
  onCounterEnabledChange = null,
  counterSettings = null,
  onCounterSettingsChange = null,
  moneyAccounts = [],
}) {
  const settings = counterSettings || emptyCounterSettings();
  const cashAccounts = (moneyAccounts || []).filter(account => account.accountType === "cash");
  const upiAccounts = (moneyAccounts || []).filter(account => account.accountType === "upi");
  const bankAccounts = (moneyAccounts || []).filter(account => account.accountType === "bank");
  const patchSettings = patch => onCounterSettingsChange?.({ ...settings, ...patch, paymentMap: { ...settings.paymentMap, ...(patch.paymentMap || {}) } });
  const companyChanged = companyDetailsChanged(setupForm, activeCompany);
  const activeCount = (companies || []).filter(company => company.status !== "archived").length;
  const listSummary = `${activeCount} ${activeCount === 1 ? "company" : "companies"}`;

  return (
    <AccSetupSection icon="FY" title="Company / financial year" copy="Indian financial year is 1 April to 31 March. Saving the name here updates the current Accounts company, not Finance.">
      <div className="form">
        <Field label="Business name"><input value={setupForm.companyName} onChange={event => setSetupForm(current => ({ ...current, companyName: event.target.value }))} /></Field>
        <Field label="Books start date"><input type="date" value={setupForm.booksStartedOn} onChange={event => setSetupForm(current => ({ ...current, booksStartedOn: event.target.value }))} /></Field>
      </div>
      <div className="acc-form-actions">
        <button type="button" className="btn primary" disabled={!canAdmin || saving || !companyChanged} title={canAdmin && !companyChanged ? "No company changes to save" : undefined} onClick={() => {
          if (!canAdmin) {
            setError("Only the business owner can change company settings.");
            return;
          }
          run(() => saveAccountingSettings(token, { ...setupForm, fyStartMonth: 4 }), "Company details saved.");
        }}>{saving ? "Saving…" : "Save company"}</button>
        <button type="button" className="btn" onClick={downloadCompanyBackup}>Download company backup</button>
        {canAdmin && <label className="btn">
          Choose restore file
          <input type="file" accept="application/json,.json" hidden onChange={previewCompanyRestore} />
        </label>}
        {canAdmin && restoreDraft && (
          <button type="button" className="btn primary" disabled={saving || restoreBusy} onClick={confirmCompanyRestore}>
            {restoreBusy ? "Restoring…" : `Confirm restore into ${activeCompany?.name || "this company"}`}
          </button>
        )}
        {canAdmin && restoreDraft && (
          <button type="button" className="btn" disabled={restoreBusy} onClick={() => setRestoreDraft(null)}>Cancel restore</button>
        )}
      </div>
      {!canAdmin && <p className="small">Only the business owner can change company name / books start settings.</p>}
      {onCounterEnabledChange && !counterInPlan ? (
        <label className="acc-counter-enable">
          <input type="checkbox" checked={false} disabled readOnly />
          <span>
            <strong>Enable Counter (POS billing)</strong>
            <span className="small">
              The Counter is part of <strong>Accounts + POS</strong>, not Accounts on its own.{" "}
              {canAdmin ? <Link to={workspacePaths.moduleStore}>Upgrade to Accounts + POS</Link> : "Ask the business owner to upgrade."}
            </span>
          </span>
        </label>
      ) : onCounterEnabledChange ? (
        <label className="acc-counter-enable">
          <input
            type="checkbox"
            checked={Boolean(counterEnabled)}
            disabled={!canAdmin}
            onChange={event => onCounterEnabledChange(event.target.checked)}
          />
          <span>
            <strong>Enable Counter (POS billing)</strong>
            <span className="small">Shows a till under Accounts. Charged bills post as sales and update stock in this company. Retail industries default this on. Add cashiers under Access roles for Counter-only logins.</span>
          </span>
        </label>
      ) : null}
      {counterEnabled && onCounterSettingsChange ? (
        <div className="acc-counter-setup">
          <p className="small"><strong>Tills & payment ledgers</strong> — each till has its own day-close. Cashiers never pick ledgers; Charge uses these money accounts.</p>
          <div className="form">
            <Field className="span" label="Tills">
              <div className="acc-counter-tills">
                {(settings.tills || []).map(till => (
                  <div key={till.id} className="acc-counter-till-row">
                    <input
                      value={till.label}
                      disabled={!canAdmin}
                      aria-label={`Label for ${till.label}`}
                      onChange={event => {
                        const label = event.target.value;
                        patchSettings({
                          tills: (settings.tills || []).map(row => (row.id === till.id ? { ...row, label } : row)),
                        });
                      }}
                    />
                    <label className="small">
                      <input
                        type="radio"
                        name="active-till"
                        checked={settings.activeTillId === till.id}
                        disabled={!canAdmin}
                        onChange={() => patchSettings({ activeTillId: till.id })}
                      />
                      {" "}This device
                    </label>
                    {canAdmin && (settings.tills || []).length > 1 ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => patchSettings({
                          tills: (settings.tills || []).filter(row => row.id !== till.id),
                          activeTillId: settings.activeTillId === till.id
                            ? (settings.tills || []).find(row => row.id !== till.id)?.id
                            : settings.activeTillId,
                        })}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ))}
                {canAdmin ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const id = `till-${Date.now().toString(36)}`;
                      patchSettings({
                        tills: [...(settings.tills || []), { id, label: `Till ${(settings.tills || []).length + 1}` }],
                        activeTillId: id,
                      });
                    }}
                  >
                    + Add till
                  </button>
                ) : null}
              </div>
            </Field>
            <Field label="Cash ledger">
              <Select
                value={settings.paymentMap.cash || ""}
                disabled={!canAdmin}
                onChange={event => patchSettings({ paymentMap: { cash: event.target.value } })}
              >
                <option value="">Default cash account</option>
                {cashAccounts.map(account => (
                  <option key={account.id} value={account.id}>{account.code} · {account.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="UPI ledger">
              <Select
                value={settings.paymentMap.upi || ""}
                disabled={!canAdmin}
                onChange={event => patchSettings({ paymentMap: { upi: event.target.value } })}
              >
                <option value="">Default UPI account</option>
                {upiAccounts.map(account => (
                  <option key={account.id} value={account.id}>{account.code} · {account.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Bank / card terminal ledger">
              <Select
                value={settings.paymentMap.bank || ""}
                disabled={!canAdmin}
                onChange={event => patchSettings({ paymentMap: { bank: event.target.value } })}
              >
                <option value="">Default bank account</option>
                {bankAccounts.map(account => (
                  <option key={account.id} value={account.id}>{account.code} · {account.name}</option>
                ))}
              </Select>
            </Field>
            <label className="acc-counter-enable span">
              <input
                type="checkbox"
                checked={Boolean(settings.blockOversell)}
                disabled={!canAdmin}
                onChange={event => patchSettings({ blockOversell: event.target.checked })}
              />
              <span>
                <strong>Block Charge when stock is short</strong>
                <span className="small">Off: the till shows a warning and the bill can still be charged; stock goes below zero. On: Charge stays off until the quantity fits the stock. Applies to this device.</span>
              </span>
            </label>
            <Field className="span" label="Counter printer">
              <Select
                value={settings.printFormat || DEFAULT_COUNTER_PRINT_FORMAT}
                disabled={!canAdmin}
                onChange={event => patchSettings({ printFormat: event.target.value })}
              >
                {COUNTER_PRINT_FORMATS.map(format => (
                  <option key={format.id} value={format.id}>{format.label}</option>
                ))}
              </Select>
              <span className="small">
                Thermal prints a narrow ESC/POS slip; Regular prints the same bill as a PDF on an A4/A5 inkjet or laser printer. This device remembers your choice next time you print from the till.
              </span>
            </Field>
            <CounterSupervisorPinSetup token={token} canAdmin={canAdmin} companyId={activeCompanyId} setError={setError} />
          </div>
        </div>
      ) : null}
      <p className="small">Backups are company-isolated. Restore only works into the same company when it has no vouchers yet. Cross-company overwrite is blocked.</p>
      <p className="small">Current company: <strong>{activeCompany?.name || "None"}</strong>{activeCompany ? ` · ${gstStatusLabel(activeCompany)}` : ""}</p>
      <AccReveal summary={listSummary}>
        <div className="acc-company-setup-list">
          <p className="small">Each company has its own books. Switching never mixes vouchers.</p>
          {companies.map(company => (
            <div
              key={company.id}
              className={`acc-company-setup-item${company.id === activeCompanyId ? " current" : ""}${company.status === "archived" ? " archived" : ""}`}
            >
              <button
                type="button"
                className="acc-company-setup-pick"
                disabled={company.status === "archived"}
                onClick={() => company.id !== activeCompanyId && company.status !== "archived" && switchCompany(company.id)}
              >
                <strong>{company.name}</strong>
                <span className="small">
                  {company.isPrimary ? "Primary" : "Company"}
                  {company.status === "archived" ? " · closed" : ""}
                  {company.id === activeCompanyId ? " · current" : ""}
                  {` · ${gstStatusLabel(company)}`}
                </span>
              </button>
              {canAdmin && company.status !== "archived" && !company.isPrimary && (
                <button type="button" className="btn" disabled={saving} onClick={() => archiveCompany(company)}>Close</button>
              )}
              {canAdmin && company.status === "archived" && (
                <button type="button" className="btn" disabled={saving} onClick={() => reopenCompany?.(company)}>Reopen</button>
              )}
            </div>
          ))}
          {canAdmin && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setCompanyDraft({
                  name: "",
                  booksStartedOn: todayIso(),
                  industry: "retail",
                  pan: "",
                  copyFromExisting: false,
                  sourceCompanyId: "",
                  asOf: "",
                  copyCoa: true,
                  copyParties: true,
                  copyItems: true,
                  copyDocumentSettings: true,
                  copyOpenings: true,
                });
                setShowCreateCompany(true);
              }}
            >
              + Create company
            </button>
          )}
          {!canAdmin && <p className="small">Only the owner can create or close Accounts companies.</p>}
        </div>
      </AccReveal>
    </AccSetupSection>
  );
}
