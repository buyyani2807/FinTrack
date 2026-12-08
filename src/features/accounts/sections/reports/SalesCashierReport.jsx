import { useMemo, useState } from "react";
import { Select } from "../../../../components/Select.jsx";
import { AccTable, FilterField as Field } from "../../components/AccUi.jsx";
import { money } from "../../accountsFormat.js";
import { downloadAccountsCsv } from "../../io/accountingExport.js";
import { NO_CASHIER, filterSalesByCashier, salesByCashier } from "../../model/salesByCashier.js";
import { cashierCommission, commissionForCashier } from "../../model/cashierCommission.js";
import { CashierCommissionPanel } from "./CashierCommissionPanel.jsx";
import { DateSortedVoucherTable } from "./DateSortedVoucherTable.jsx";

/**
 * Reports › Sales: filter by cashier and totals per cashier (bills, cash, UPI, card, khata).
 * The owner also sees each cashier's commission, worked out item by item.
 */
export function SalesCashierReport({
  rows = [],
  accounts = [],
  range = {},
  onViewDocument,
  canEditBill = null,
  onEditBill = null,
  showCommission = false,
  vouchers = [],
  voucherItemLines = [],
  items = [],
}) {
  const [cashier, setCashier] = useState("");
  const summary = useMemo(() => salesByCashier(accounts, rows), [accounts, rows]);
  const shown = useMemo(() => filterSalesByCashier(rows, cashier), [rows, cashier]);
  const chosen = summary.find(row => (cashier === NO_CASHIER ? row.key === NO_CASHIER : row.cashier.toLowerCase() === cashier.toLowerCase()));
  const hasCashiers = summary.some(row => row.key !== NO_CASHIER);
  const period = [range.from, range.to].filter(Boolean).join(" to ");
  const commissionRows = useMemo(
    () => (showCommission ? cashierCommission({ vouchers, voucherItemLines, items, from: range.from, to: range.to }) : []),
    [showCommission, vouchers, voucherItemLines, items, range.from, range.to],
  );
  const anyItemHasCommission = useMemo(() => (items || []).some(item => item.commissionType), [items]);
  const commissionShown = showCommission && (anyItemHasCommission || commissionRows.some(row => row.commission));
  const commissionOf = row => commissionForCashier(commissionRows, row.key === NO_CASHIER ? NO_CASHIER : row.cashier);
  const chosenCommission = cashier ? commissionForCashier(commissionRows, cashier) : null;

  const download = () => downloadAccountsCsv(`fintrack-sales-by-cashier${range.from ? `-${range.from}` : ""}${range.to ? `-to-${range.to}` : ""}.csv`, [
    ["Sales by cashier"],
    period ? ["Period", period] : [],
    [],
    ["Cashier", "Bills", "Total sales", "Cash", "UPI", "Card", "Khata / credit", ...(commissionShown ? ["Commission"] : [])],
    ...summary.map(row => [row.cashier, row.bills, row.total, row.cash, row.upi, row.card, row.khata,
      ...(commissionShown ? [commissionOf(row)?.commission || 0] : [])]),
    ["Total", summary.reduce((sum, row) => sum + row.bills, 0), summary.reduce((sum, row) => sum + row.total, 0),
      summary.reduce((sum, row) => sum + row.cash, 0), summary.reduce((sum, row) => sum + row.upi, 0),
      summary.reduce((sum, row) => sum + row.card, 0), summary.reduce((sum, row) => sum + row.khata, 0),
      ...(commissionShown ? [commissionRows.reduce((sum, row) => sum + row.commission, 0)] : [])],
  ]);

  return (
    <>
      {hasCashiers ? (
        <div className="card spacer">
          <div className="accounts-action-row">
            <strong>Sales by cashier</strong>
            <button type="button" className="btn" onClick={download}>Download CSV</button>
          </div>
          <AccTable columns={["Cashier", { label: "Bills", num: true }, { label: "Total sales", num: true }, { label: "Cash", num: true }, { label: "UPI", num: true }, { label: "Card", num: true }, { label: "Khata / credit", num: true }, ...(commissionShown ? [{ label: "Commission", num: true }] : [])]}>
            {summary.map(row => (
              <tr key={row.key} className={cashier && chosen?.key === row.key ? "is-selected" : ""}>
                <td>
                  <button type="button" className="acc-invoice-ref-btn" onClick={() => setCashier(row.key === NO_CASHIER ? NO_CASHIER : row.cashier)}>{row.cashier}</button>
                </td>
                <td className="acc-num">{row.bills}</td>
                <td className="acc-num"><strong>{money(row.total)}</strong></td>
                <td className="acc-num">{money(row.cash)}</td>
                <td className="acc-num">{money(row.upi)}</td>
                <td className="acc-num">{money(row.card)}</td>
                <td className="acc-num">{money(row.khata)}</td>
                {commissionShown ? <td className="acc-num">{row.key === NO_CASHIER ? "—" : money(commissionOf(row)?.commission || 0)}</td> : null}
              </tr>
            ))}
          </AccTable>
          <div className="accounts-action-row spacer">
            <Field label="Show sales by">
              <Select aria-label="Filter sales by cashier" value={cashier} onChange={event => setCashier(event.target.value)}>
                <option value="">All cashiers</option>
                {summary.map(row => (
                  <option key={row.key} value={row.key === NO_CASHIER ? NO_CASHIER : row.cashier}>{row.cashier}</option>
                ))}
              </Select>
            </Field>
            {cashier && chosen ? (
              <p className="small">
                {chosen.cashier}: {chosen.bills} bill{chosen.bills === 1 ? "" : "s"} · {money(chosen.total)}
                {commissionShown && chosenCommission ? ` · commission ${money(chosenCommission.commission)}` : ""}
              </p>
            ) : null}
          </div>
          {showCommission ? (
            <CashierCommissionPanel
              key={cashier || "all"}
              rows={commissionRows}
              chosen={cashier && cashier !== NO_CASHIER ? chosenCommission || { cashier: chosen?.cashier || cashier, items: [], bills: 0, returns: 0, saleValue: 0, commission: 0, uncommissionedValue: 0 } : null}
              range={range}
              anyItemHasCommission={anyItemHasCommission}
            />
          ) : null}
        </div>
      ) : null}
      <DateSortedVoucherTable
        rows={shown}
        voucherType="sales"
        empty={cashier ? "No sales by this cashier in this period." : "No sales vouchers in this period."}
        onViewDocument={onViewDocument}
        canEditBill={canEditBill}
        onEditBill={onEditBill}
      />
    </>
  );
}
