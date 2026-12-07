import { useEffect, useState } from "react";
import { Select } from "../../components/Select.jsx";
import { Button, Field, Metric, Modal, SegmentedControl, Spinner, badgeLabel } from "../../components/ui.jsx";
import { loadChitSchemeDetails, loadChitSchemes } from "../../lib/financeRepository";
import { formatInr as money } from "../../lib/formatMoney.js";
import { buildChitMonthStatement, currentSchemeMonth, monthLabel as chitMonthLabel } from "../chitFund/model/monthStatement";
import { downloadChitMonthStatementPdf } from "../chitFund/io/monthStatementPdf";
import { financeKindLabel } from "./model/collectionStaff";
import { annualRate, loanBalance, loanPaid, loanStatus, monthlyBalance, today } from "./model/loanState.js";
import { paymentValue } from "./model/paymentFormat.js";
import { investedAmount, realizedLoss, realizedProfit } from "./model/pnl.js";
import { downloadCollectionPeriodReport, downloadCustomerReport, downloadDailyReport, downloadProfitLossPeriodReport, downloadProfitLossReport } from "./io/reportDownloads.js";
import { REPORT_PERIOD_PRESETS, collectionPeriodSummary, filterCollectionPeriodAccounts, filterProfitLossPeriodAccounts, periodError, presetRange, profitLossPeriodRow } from "./model/reportPeriod.js";
import { accountStatusLabel, filterCollectionReportAccounts, filterProfitLossAccounts } from "./model/reports.js";

export function PinResetModal({ title, currentPin, onSave, close }) {
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const save = () => {
    if (oldPin !== currentPin) return setError("Current PIN is incorrect.");
    if (!/^\d{4,}$/.test(newPin)) return setError("New PIN must be at least 4 digits.");
    if (newPin !== confirmPin) return setError("New PINs do not match.");
    onSave(newPin);
    close();
  };
  return <Modal close={close}><h2 className="title">Reset {title} PIN</h2><p className="copy">Choose a secure numeric PIN with at least four digits.</p><div className="tool-stack spacer"><Field label="Current PIN"><input type="password" value={oldPin} onChange={event => setOldPin(event.target.value)} /></Field><Field label="New PIN"><input type="password" value={newPin} onChange={event => setNewPin(event.target.value)} /></Field><Field label="Confirm new PIN"><input type="password" value={confirmPin} onChange={event => setConfirmPin(event.target.value)} /></Field></div>{error && <p className="red small">{error}</p>}<div className="row spacer"><Button className="primary" onClick={save}>Save new PIN</Button></div></Modal>;
}
export function ChitFundMonthReport({ token }) {
  const [schemes, setSchemes] = useState([]);
  const [schemeId, setSchemeId] = useState("");
  const [monthNumber, setMonthNumber] = useState(1);
  const [details, setDetails] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const scheme = schemes.find(item => item.id === schemeId);
  useEffect(() => {
    let ignore = false;
    loadChitSchemes(token).then(list => {
      if (ignore) return;
      setSchemes(list || []);
      const first = list?.[0];
      if (first) {
        setSchemeId(first.id);
        setMonthNumber(currentSchemeMonth(first));
      } else {
        setBusy(false);
      }
    }).catch(err => { if (!ignore) { setError(err.message || "Could not load Chit Fund schemes."); setBusy(false); } });
    return () => { ignore = true; };
  }, [token]);
  useEffect(() => {
    if (!schemeId) { setDetails(null); return; }
    let ignore = false;
    setBusy(true);
    loadChitSchemeDetails(token, schemeId).then(payload => {
      if (ignore) return;
      setDetails(payload);
      setError("");
      setBusy(false);
    }).catch(err => { if (!ignore) { setError(err.message || "Could not load scheme details."); setBusy(false); } });
    return () => { ignore = true; };
  }, [token, schemeId]);
  const statement = scheme && details ? buildChitMonthStatement({ scheme, details, monthNumber }) : null;
  const months = Array.from({ length: Number(scheme?.duration_months || 0) }, (_, index) => index + 1);
  const download = () => {
    try {
      setError("");
      downloadChitMonthStatementPdf({ scheme, details, monthNumber });
    } catch (err) {
      setError(err.message || "Could not download statement.");
    }
  };
  return <>
    <p className="copy spacer">Download a month statement for any Chit Fund scheme. Daily and Monthly reports are unchanged.</p>
    <div className="form spacer">
      <Field label="Scheme"><Select value={schemeId} onChange={event => { const next = schemes.find(item => item.id === event.target.value); setSchemeId(event.target.value); if (next) setMonthNumber(currentSchemeMonth(next)); }}>{schemes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      <Field label="Month"><Select value={monthNumber} onChange={event => setMonthNumber(Number(event.target.value))}>{months.map(month => <option key={month} value={month}>{chitMonthLabel(scheme.start_date, month)}</option>)}</Select></Field>
    </div>
    {error && <p className="red small">{error}</p>}
    {busy && <Spinner label="Loading Chit Fund statement" />}
    {statement && !busy && <>
      <div className="grid metrics">
        <Metric label="Expected" value={money(statement.expected)} color="gold" />
        <Metric label="Collected" value={money(statement.collected)} color="green" />
        <Metric label="Pending" value={money(statement.pending)} color="red" />
        <Metric label="Collection progress" value={`${statement.progress}%`} color="blue" />
      </div>
      <div className="row spacer">
        <span className="small">PDF includes auction/prize, member collections with payment mode and collected by, and outstanding dues for {statement.monthLabel}.</span>
        <Button className="primary" onClick={download}>Download PDF</Button>
      </div>
      <div className="table spacer"><table><thead><tr><th>Member</th><th>Ticket</th><th>Due</th><th>Paid</th><th>Payment mode</th><th>Collected by</th><th>Status</th></tr></thead><tbody>{statement.collections.map(row => <tr key={row.enrollmentId || `${row.ticket}-${row.name}`}><td>{row.name}</td><td>{row.ticket || "—"}</td><td>{money(row.due)}</td><td>{money(row.paid)}</td><td>{row.paymentMode}</td><td>{row.collectedBy}</td><td>{badgeLabel(row.status)}</td></tr>)}</tbody></table></div>
    </>}
    {!busy && !schemes.length && <p className="small spacer">No Chit Fund schemes yet.</p>}
  </>;
}
function PeriodFields({ period, from, to, onPeriod, onFrom, onTo, singleDay, allTime, dayLabel = "Report date", day, onDay }) {
  const max = today();
  return <>
    <Field label="Report period"><Select value={period} onChange={e => onPeriod(e.target.value)}>
      {singleDay && <option value="day">Single day</option>}
      {allTime && <option value="all">All time</option>}
      {REPORT_PERIOD_PRESETS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </Select></Field>
    {period === "day" ? <Field label={dayLabel}><input type="date" value={day} onChange={e => onDay(e.target.value)} /></Field>
      : period === "all" ? <Field label="Dates"><input value="Since the first account" disabled /></Field>
        : <div className="field"><label>From – To</label><div style={{ display: "flex", gap: 8 }}><input type="date" aria-label="From date" style={{ flex: 1, minWidth: 0 }} max={to || max} value={from} onChange={e => onFrom(e.target.value)} /><input type="date" aria-label="To date" style={{ flex: 1, minWidth: 0 }} min={from || undefined} max={max} value={to} onChange={e => onTo(e.target.value)} /></div></div>}
  </>;
}
const usePeriod = initial => {
  const [period, setPeriodId] = useState(initial);
  const [range, setRange] = useState(presetRange("this-month"));
  const setPeriod = next => { setPeriodId(next); const preset = presetRange(next); if (preset) setRange(preset); };
  return {
    period, from: range.from, to: range.to, setPeriod,
    setFrom: value => { setPeriodId(current => (current === "day" || current === "all" ? current : "custom")); setRange(current => ({ ...current, from: value })); },
    setTo: value => { setPeriodId(current => (current === "day" || current === "all" ? current : "custom")); setRange(current => ({ ...current, to: value })); },
  };
};
export function PortfolioReport({ loans, token, close, lockedKind, showChit = true, embedded = false, title = "Reports" }) {
  const [tab, setTab] = useState("collections"), [kind, setKind] = useState(lockedKind || "all"), [status, setStatus] = useState("all"), [customer, setCustomer] = useState(""), [reportDate, setReportDate] = useState(today()), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const collectionPeriod = usePeriod("day"), profitPeriod = usePeriod("all");
  useEffect(() => { if (lockedKind) setKind(lockedKind); }, [lockedKind]);
  const kindName = lockedKind === "monthly" ? "Monthly" : lockedKind === "daily" ? "Daily" : "Daily and Monthly";
  const singleDay = collectionPeriod.period === "day";
  const collectionRangeError = singleDay ? "" : periodError(collectionPeriod.from, collectionPeriod.to);
  const collectionAccounts = singleDay
    ? filterCollectionReportAccounts(loans, { kind, customer, statusOf: loanStatus, date: reportDate })
    : collectionRangeError ? [] : filterCollectionPeriodAccounts(loans, { kind, customer, statusOf: loanStatus, from: collectionPeriod.from, to: collectionPeriod.to });
  const rangeSummary = !singleDay && !collectionRangeError ? collectionPeriodSummary(collectionAccounts, collectionPeriod.from, collectionPeriod.to) : null;
  const allTime = profitPeriod.period === "all";
  const profitRangeError = allTime ? "" : periodError(profitPeriod.from, profitPeriod.to);
  const filteredProfitAccounts = filterProfitLossAccounts(loans, { kind, status, customer, statusOf: loanStatus });
  const profitAccounts = allTime ? filteredProfitAccounts : profitRangeError ? [] : filterProfitLossPeriodAccounts(filteredProfitAccounts, { from: profitPeriod.from, to: profitPeriod.to });
  const figures = loan => allTime
    ? { paidOut: investedAmount(loan), collected: loanPaid(loan), outstanding: loanBalance(loan), profit: realizedProfit(loan), loss: realizedLoss(loan) }
    : profitLossPeriodRow(loan, profitPeriod.from, profitPeriod.to);
  const profitRows = profitAccounts.map(loan => ({ loan, ...figures(loan) }));
  const sumOf = (rows, key) => rows.reduce((sum, row) => sum + Number(row[key] || 0), 0);
  const profitNet = sumOf(profitRows, "profit") - sumOf(profitRows, "loss");
  const dailyRows = profitRows.filter(row => row.loan.kind === "daily"), monthlyRows = profitRows.filter(row => row.loan.kind === "monthly");
  const periodText = range => `${range.from} to ${range.to}`;
  const downloadCollections = () => { try { setNotice(""); setError(""); if (singleDay) downloadDailyReport(collectionAccounts, reportDate); else downloadCollectionPeriodReport(collectionAccounts, { from: collectionPeriod.from, to: collectionPeriod.to, kind, customer }); setNotice("Collection report downloaded."); } catch (e) { setError(e.message); } };
  const downloadProfit = () => { try { setNotice(""); setError(""); if (allTime) downloadProfitLossReport(profitAccounts, { kind, status, customer, generatedOn: today() }); else downloadProfitLossPeriodReport(profitAccounts, { from: profitPeriod.from, to: profitPeriod.to, kind, status, customer, generatedOn: today() }); setNotice("Profit & Loss report downloaded."); } catch (e) { setError(e.message); } };
  const kindField = <Field label="Finance type"><Select value={kind} disabled={Boolean(lockedKind)} onChange={e => setKind(e.target.value)}><option value="all">Daily + Monthly</option><option value="daily">Daily finance</option><option value="monthly">Monthly finance</option></Select></Field>;
  const messages = <>{error && <p className="red small">{error}</p>}{notice && <p className="green small">{notice}</p>}</>;
  const collectionsTab = <>
    <p className="copy spacer">{singleDay
      ? `Review and download ${kindName} collection activity on a selected date: active customers, plus anyone who paid that day (including accounts closed that day).`
      : `Review and download ${kindName} collections for a period: what was due, what was collected (cash, UPI, bank), day by day and payment by payment.`}</p>
    <div className="form spacer">
      <PeriodFields singleDay period={collectionPeriod.period} from={collectionPeriod.from} to={collectionPeriod.to} onPeriod={next => { collectionPeriod.setPeriod(next); setError(""); setNotice(""); }} onFrom={collectionPeriod.setFrom} onTo={collectionPeriod.setTo} dayLabel="Collection report date" day={reportDate} onDay={setReportDate} />
      {kindField}
      <Field label="Customer"><input placeholder="Filter by customer name" value={customer} onChange={e => setCustomer(e.target.value)} /></Field>
    </div>
    {collectionRangeError && <p className="red small">{collectionRangeError}</p>}
    {singleDay ? <div className="grid metrics">
      <Metric label="Accounts in report" value={collectionAccounts.length} color="blue" />
      <Metric label="Expected collection" value={money(collectionAccounts.reduce((sum, loan) => sum + (loan.kind === "daily" ? loan.dailyCollection : Math.round(monthlyBalance(loan, reportDate) * annualRate(loan, reportDate) / 100)), 0))} color="gold" />
      <Metric label="Collected on selected date" value={money(collectionAccounts.reduce((sum, loan) => sum + (loan.transactions || []).filter(t => t.date === reportDate).reduce((value, t) => value + paymentValue(loan, t), 0), 0))} color="green" />
      <Metric label="Outstanding" value={money(collectionAccounts.reduce((sum, loan) => sum + loanBalance(loan), 0))} color="red" />
    </div> : rangeSummary && <div className="grid metrics">
      <Metric label="Accounts in report" value={collectionAccounts.length} color="blue" />
      <Metric label="Expected in period" value={money(rangeSummary.expected)} color="gold" />
      <Metric label="Collected in period" value={money(rangeSummary.collected)} color="green" />
      <Metric label="Outstanding at period end" value={money(rangeSummary.outstanding)} color="red" />
    </div>}
    {messages}
    <div className="row spacer"><span className="small">{singleDay
      ? "The download includes active customers and anyone who paid on this date, with expected and actual collection, notes, and Collected By."
      : `Covers ${periodText(collectionPeriod)}: customer summary, day-wise totals, and every payment with mode, Collected By and notes.`}</span><Button className="primary" disabled={Boolean(collectionRangeError)} onClick={downloadCollections}>Download collection report</Button></div>
  </>;
  const profitTab = <>
    <p className="copy spacer">{allTime
      ? "Financial position based on the saved Daily and Monthly finance transactions. Outstanding amounts are receivables, not losses."
      : `Profit and loss for ${periodText(profitPeriod)}: money paid out to accounts opened in the period, collections and profit earned in it, and the balance owed at its end. Outstanding amounts are receivables, not losses.`}</p>
    <div className="form spacer">
      <PeriodFields allTime period={profitPeriod.period} from={profitPeriod.from} to={profitPeriod.to} onPeriod={next => { profitPeriod.setPeriod(next); setError(""); setNotice(""); }} onFrom={profitPeriod.setFrom} onTo={profitPeriod.setTo} />
      {kindField}
      <Field label="Account status"><Select value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="closed">Closed</option><option value="bankrupt">Bankrupt</option></Select></Field>
      <Field label="Customer"><input placeholder="Filter by customer name" value={customer} onChange={e => setCustomer(e.target.value)} /></Field>
    </div>
    {profitRangeError && <p className="red small">{profitRangeError}</p>}
    <div className="grid metrics">
      <Metric label={allTime ? "Paid to customers" : "Paid to customers in period"} value={money(sumOf(profitRows, "paidOut"))} color="gold" />
      <Metric label={allTime ? "Total collected" : "Collected in period"} value={money(sumOf(profitRows, "collected"))} color="green" />
      <Metric label={allTime ? "Outstanding / receivable" : "Outstanding at period end"} value={money(sumOf(profitRows, "outstanding"))} color="red" />
      <Metric label={allTime ? "Realized profit" : "Profit earned in period"} value={money(sumOf(profitRows, "profit"))} color="green" />
      <Metric label={allTime ? "Loss / bankrupt" : "Loss / bankrupt in period"} value={money(sumOf(profitRows, "loss"))} color="red" />
      <Metric label="Net profit / loss" value={money(profitNet)} color={profitNet < 0 ? "red" : "green"} />
    </div>
    <div className="grid two spacer">{[["Daily finance", dailyRows], ["Monthly finance", monthlyRows]].map(([label, rows]) => <div className="card" key={label}><strong>{label}</strong><p className="small">Paid to customers: {money(sumOf(rows, "paidOut"))} · Collected: {money(sumOf(rows, "collected"))}</p><p className="small">Profit: {money(sumOf(rows, "profit"))} · Loss: {money(sumOf(rows, "loss"))} · Outstanding: {money(sumOf(rows, "outstanding"))}</p></div>)}</div>
    {messages}
    <div className="row spacer"><span className="small">{allTime ? `The download includes the selected filters, totals, and every account shown below. Generated on ${today()}.` : `The download covers ${periodText(profitPeriod)} with the selected filters, totals, and every account shown below.`}</span><Button className="primary" disabled={Boolean(profitRangeError)} onClick={downloadProfit}>Download Profit &amp; Loss report</Button></div>
    <div className="table spacer"><table><thead><tr><th>Customer</th><th>Finance type</th><th>Status</th><th>{allTime ? "Paid to customers" : "Paid out in period"}</th><th>{allTime ? "Total collected" : "Collected in period"}</th><th>{allTime ? "Outstanding" : "Outstanding at end"}</th><th>{allTime ? "Realized profit" : "Profit earned"}</th><th>Loss</th><th>Net profit / loss</th></tr></thead><tbody>{profitRows.length ? profitRows.map(row => <tr key={row.loan.id}><td>{row.loan.customerName}</td><td>{financeKindLabel(row.loan.kind)}</td><td>{accountStatusLabel(loanStatus(row.loan))}</td><td>{money(row.paidOut)}</td><td>{money(row.collected)}</td><td>{money(row.outstanding)}</td><td>{money(row.profit)}</td><td>{money(row.loss)}</td><td>{money(row.profit - row.loss)}</td></tr>) : <tr><td colSpan="9">No accounts match these filters.</td></tr>}</tbody></table></div>
  </>;
  const body = <><div className="row table-head"><h2 className="title">{title}</h2><SegmentedControl label="Report" options={[{ id: "collections", label: lockedKind === "monthly" ? "Collection report" : lockedKind === "daily" ? "Daily collection report" : "Collection Reports" }, { id: "profit", label: lockedKind === "monthly" ? "Monthly P&L" : lockedKind === "daily" ? "Daily P&L" : "Profit & Loss Report" }, ...(showChit ? [{ id: "chit", label: "Chit Fund" }] : [])]} value={tab} onChange={next => { setTab(next); setError(""); setNotice(""); }} /></div>{tab === "collections" ? collectionsTab : tab === "profit" ? profitTab : showChit ? <ChitFundMonthReport token={token} /> : null}</>;
  return embedded ? <div className="module-reports">{body}</div> : <Modal close={close}>{body}</Modal>;
}
export function CustomerReportDownload({ loan, onResetPin }) {
  const [reset, setReset] = useState(false);
  return <div className="customer-actions" style={{
    position: "fixed",
    right: 20,
    bottom: 20,
    zIndex: 5
  }}><div className="tabs">{onResetPin && <Button onClick={() => setReset(true)}>Reset PIN</Button>}<Button className="primary" onClick={() => downloadCustomerReport(loan)}>Download payment report</Button></div>{reset && onResetPin && <PinResetModal title="customer" currentPin={loan.pin} onSave={onResetPin} close={() => setReset(false)} />}</div>;
}
