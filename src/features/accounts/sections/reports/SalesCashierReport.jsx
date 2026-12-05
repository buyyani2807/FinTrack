import { useMemo, useState } from "react";
import { Select } from "../../../../components/Select.jsx";
import { AccTable, FilterField as Field } from "../../components/AccUi.jsx";
import { money } from "../../accountsFormat.js";
import { downloadAccountsCsv } from "../../io/accountingExport.js";
import { NO_CASHIER, filterSalesByCashier, salesByCashier } from "../../model/salesByCashier.js";
import { DateSortedVoucherTable } from "./DateSortedVoucherTable.jsx";

/** Reports › Sales: filter by cashier and totals per cashier (bills, cash, UPI, card, khata). */
export function SalesCashierReport({ rows = [], accounts = [], range = {}, onViewDocument, canEditBill = null, onEditBill = null }) {
  const [cashier, setCashier] = useState("");
  const summary = useMemo(() => salesByCashier(accounts, rows), [accounts, rows]);
  const shown = useMemo(() => filterSalesByCashier(rows, cashier), [rows, cashier]);
  const chosen = summary.find(row => (cashier === NO_CASHIER ? row.key === NO_CASHIER : row.cashier.toLowerCase() === cashier.toLowerCase()));
  const hasCashiers = summary.some(row => row.key !== NO_CASHIER);
  const period = [range.from, range.to].filter(Boolean).join(" to ");

  const download = () => downloadAccountsCsv(`fintrack-sales-by-cashier${range.from ? `-${range.from}` : ""}${range.to ? `-to-${range.to}` : ""}.csv`, [
    ["Sales by cashier"],
    period ? ["Period", period] : [],
    [],
    ["Cashier", "Bills", "Total sales", "Cash", "UPI", "Card", "Khata / credit"],
    ...summary.map(row => [row.cashier, row.bills, row.total, row.cash, row.upi, row.card, row.khata]),
    ["Total", summary.reduce((sum, row) => sum + row.bills, 0), summary.reduce((sum, row) => sum + row.total, 0),
      summary.reduce((sum, row) => sum + row.cash, 0), summary.reduce((sum, row) => sum + row.upi, 0),
      summary.reduce((sum, row) => sum + row.card, 0), summary.reduce((sum, row) => sum + row.khata, 0)],
  ]);

  return (
    <>
      {hasCashiers ? (
        <div className="card spacer">
          <div className="accounts-action-row">
            <strong>Sales by cashier</strong>
            <button type="button" className="btn" onClick={download}>Download CSV</button>
          </div>
          <AccTable columns={["Cashier", { label: "Bills", num: true }, { label: "Total sales", num: true }, { label: "Cash", num: true }, { label: "UPI", num: true }, { label: "Card", num: true }, { label: "Khata / credit", num: true }]}>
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
              <p className="small">{chosen.cashier}: {chosen.bills} bill{chosen.bills === 1 ? "" : "s"} · {money(chosen.total)}</p>
            ) : null}
          </div>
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
