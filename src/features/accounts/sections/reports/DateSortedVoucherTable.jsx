import { AccPager, AccTable, DateSortTh } from "../../components/AccUi.jsx";
import { usePagedList } from "../../model/usePagedList.js";
import { money } from "../../accountsFormat.js";
import { useDateSort } from "../../model/useDateSort.js";
import { VoucherNumberLink } from "../../components/SalesInvoiceActions.jsx";
import { formatIstTime } from "../../../../lib/dates.js";
import { rowInstant } from "../../model/dateSort.js";

/** Sales / Purchases report table with clickable date sort (latest first by default), 50 a page. */
export function DateSortedVoucherTable({ rows, voucherType, empty, onViewDocument, canEditBill = null, onEditBill = null }) {
  const { sorted, direction, toggle } = useDateSort(rows, "date");
  // A busy shop bills hundreds a day: page the list so the report stays quick.
  const paged = usePagedList(sorted, `${rows.length}|${rows[0]?.id || ""}|${direction}`);
  return (
    <>
    <AccTable
      columns={[
        { label: <DateSortTh label="Date" direction={direction} onToggle={toggle} /> },
        "Number",
        "Narration",
        { label: "Amount", num: true },
        onEditBill ? "Actions" : "View",
      ]}
      empty={!rows.length && empty}
    >
      {paged.items.map(row => {
        const time = formatIstTime(rowInstant(row));
        return (
          <tr key={row.id}>
            <td>{time ? `${row.date} · ${time}` : row.date}</td>
            <td>
              <VoucherNumberLink
                number={row.voucherNumber}
                voucherType={voucherType}
                onView={onViewDocument ? () => onViewDocument(row) : null}
              />
            </td>
            <td>{row.narration}</td>
            <td className="acc-num">{money(row.debit)}</td>
            <td>
              <div className="accounts-action-row">
                {onViewDocument ? <button type="button" className="btn" onClick={() => onViewDocument(row)}>View</button> : null}
                {onEditBill && canEditBill?.(row) ? (
                  <button type="button" className="btn" onClick={() => onEditBill(row)} title="Open this bill on the Counter to add or change items (same bill number)">Edit</button>
                ) : null}
              </div>
            </td>
          </tr>
        );
      })}
    </AccTable>
    <AccPager page={paged.page} pages={paged.pages} total={paged.total} from={paged.from} to={paged.to} onPage={paged.setPage} noun={voucherType === "purchase" ? "purchases" : "bills"} />
    </>
  );
}
