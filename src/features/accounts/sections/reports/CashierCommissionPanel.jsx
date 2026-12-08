import { useState } from "react";
import { AccTable } from "../../components/AccUi.jsx";
import { money, qty } from "../../accountsFormat.js";
import { downloadAccountsCsv } from "../../io/accountingExport.js";
import { cashierCommissionCsvRows, commissionItemsShown } from "../../model/cashierCommission.js";

/** Reports › Sales: one cashier's commission, item by item (owner only). */
export function CashierCommissionPanel({ rows = [], chosen = null, range = {}, anyItemHasCommission = false }) {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const view = commissionItemsShown(chosen?.items || [], { search, showAll });
  const period = [range.from, range.to].filter(Boolean).join(" to ");
  const total = rows.reduce((sum, row) => sum + row.commission, 0);
  const download = () => downloadAccountsCsv(
    `fintrack-cashier-commission${range.from ? `-${range.from}` : ""}${range.to ? `-to-${range.to}` : ""}.csv`,
    cashierCommissionCsvRows(rows, { period }),
  );

  if (!anyItemHasCommission && !(total > 0)) {
    return (
      <p className="small spacer">
        Cashier commission: none set yet. Open Inventory › Items, edit an item and choose a cashier commission
        (% of sale value or fixed ₹ per unit). It is then worked out here for every cashier.
      </p>
    );
  }

  return (
    <div className="spacer">
      <div className="accounts-action-row">
        <strong>{chosen ? `Commission · ${chosen.cashier}` : "Cashier commission"}</strong>
        <button type="button" className="btn" onClick={download} disabled={!rows.length}>Download commission CSV</button>
      </div>
      {!chosen ? (
        <p className="small">
          Pick a cashier above to see their commission item by item. Commission is on sale value after discount,
          before GST. Returns take it back; voided bills earn nothing.
        </p>
      ) : chosen.items.length === 0 ? (
        <p className="small">No items on {chosen.cashier}'s bills in this period.</p>
      ) : (
        <>
          {chosen.items.length > view.limit ? (
            <div className="accounts-action-row">
              <input
                type="search"
                className="acc-commission-search"
                aria-label="Search items in this cashier's commission"
                placeholder={`Search ${chosen.items.length} items`}
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
            </div>
          ) : null}
          <AccTable columns={["Item", { label: "Qty sold (net)", num: true }, { label: "Sale value", num: true }, "Rate", { label: "Commission", num: true }]}>
            {view.items.map(item => (
              <tr key={item.itemId || item.itemName}>
                <td>{item.itemName}</td>
                <td className="acc-num">{qty(item.quantity, item.unit)}</td>
                <td className="acc-num">{money(item.saleValue)}</td>
                <td>{item.rates}</td>
                <td className="acc-num">{item.commission ? money(item.commission) : "—"}</td>
              </tr>
            ))}
            {view.hidden > 0 ? (
              <tr>
                <td colSpan={5}>
                  <button type="button" className="btn" onClick={() => setShowAll(true)}>
                    Show all {view.matched} items ({view.hidden} more)
                  </button>
                  <span className="small"> The commission CSV always has every item.</span>
                </td>
              </tr>
            ) : null}
            {search && !view.matched ? (
              <tr><td colSpan={5} className="small">No item matches "{search}".</td></tr>
            ) : null}
            <tr>
              <td><strong>Total · all items</strong></td>
              <td />
              <td className="acc-num"><strong>{money(chosen.saleValue)}</strong></td>
              <td />
              <td className="acc-num"><strong>{money(chosen.commission)}</strong></td>
            </tr>
          </AccTable>
          <p className="small">
            {chosen.bills} bill{chosen.bills === 1 ? "" : "s"}
            {chosen.returns ? ` · ${chosen.returns} return${chosen.returns === 1 ? "" : "s"} (commission taken back)` : ""}
            {chosen.uncommissionedValue > 0 ? ` · ${money(chosen.uncommissionedValue)} of sales on items with no commission` : ""}.
            {" "}A rate changed on an item applies to bills made after the change.
          </p>
        </>
      )}
    </div>
  );
}
