import { useState } from "react";
import { downloadAccountsCsv } from "../../io/accountingExport.js";
import { ITEM_CSV_TEMPLATE, ITEM_IMPORT_FIELDS, ITEM_IMPORT_SOURCES, planItemImport } from "../../io/itemCsvImport.js";
import { Select } from "../../../../components/Select.jsx";
import { AccTable, FilterField as Field } from "../AccUi.jsx";
import { StarterCatalogPicker } from "./StarterCatalogPicker.jsx";

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xml,text/csv,text/tab-separated-values,text/xml,application/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const importLabel = (plan, fixUnits) => {
  const fixes = fixUnits ? plan.unitChanges?.length || 0 : 0;
  if (!plan.toCreate.length) return `Fix ${plural(fixes, "unit")}`;
  return fixes ? `Import ${plan.toCreate.length} · fix ${plural(fixes, "unit")}` : `Import ${plan.toCreate.length}`;
};

function ColumnMapping({ importSource, remapImport, saving }) {
  const { table, mapping } = importSource;
  const columnLabel = index => table.headers[index] || `Column ${index + 1}`;
  const sample = index => table.body.find(row => String(row[index] ?? "").trim())?.[index] || "";
  return (
    <details className="spacer" open={mapping.name < 0}>
      <summary className="small">
        Columns we matched · {importSource.fileName}{table.sheetName ? ` › ${table.sheetName}` : ""}
        {table.headerRow > 0 ? ` · header found on row ${table.headerRow + 1}` : ""}
      </summary>
      <p className="small">Change a column if something landed in the wrong field. A column can feed only one field.</p>
      <div className="accounts-action-row">
        {ITEM_IMPORT_FIELDS.map(field => (
          <Field key={field.id} label={field.id === "name" ? `${field.label} (required)` : field.label}>
            <Select
              aria-label={`Column for ${field.label}`}
              value={String(mapping[field.id] ?? -1)}
              disabled={saving}
              onChange={event => remapImport(field.id, Number(event.target.value))}
            >
              <option value="-1">— Not in file —</option>
              {table.headers.map((header, index) => (
                <option key={`${index}-${header}`} value={String(index)}>
                  {columnLabel(index)}{sample(index) ? ` (e.g. ${String(sample(index)).slice(0, 24)})` : ""}
                </option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
    </details>
  );
}

export function ItemImportTab({
  canEdit, saving, readImportFile, importPlan, setImportPlan, runImport, importStatus, items = [], industry = "",
  importSource = null, remapImport, clearImport, importProgress = null, fixUnits = true, setFixUnits,
}) {
  const [sourceId, setSourceId] = useState("");
  const source = ITEM_IMPORT_SOURCES.find(entry => entry.id === sourceId);
  const cancel = () => (clearImport ? clearImport() : setImportPlan(null));
  return (
    <>
      {!importPlan && !importSource && <StarterCatalogPicker
        industry={industry}
        items={items}
        canEdit={canEdit}
        saving={saving}
        onPrepare={rows => setImportPlan(planItemImport(rows, items))}
      />}

      <div className="card spacer">
        <strong>Bring your item list from another billing app</strong>
        <p className="copy">
          Upload the item or stock list exported from Vyapar, Tally, Zoho, myBillBook, Marg, Busy or any POS — Excel (.xlsx), CSV or Tally XML.
          MyFinTracker finds the header row and matches name, code, barcode, prices, GST, HSN, unit, category and opening stock on its own;
          you can correct any column before importing. Items already in your list (same code, barcode or name) are skipped.
        </p>
        <div className="accounts-action-row">
          <Field label="Moving from">
            <Select aria-label="App you are moving from" value={sourceId} onChange={event => setSourceId(event.target.value)}>
              <option value="">Choose an app to see export steps</option>
              {ITEM_IMPORT_SOURCES.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </Select>
          </Field>
        </div>
        {source && <p className="small spacer"><strong>How to export from {source.label}:</strong> {source.steps}</p>}
        <div className="accounts-action-row spacer">
          <button type="button" className="btn" onClick={() => downloadAccountsCsv("fintrack-items-template.csv", ITEM_CSV_TEMPLATE.split("\n").map(line => line.split(",")))}>Download template</button>
          <label className={`btn primary ${!canEdit || saving ? "disabled" : ""}`.trim()}>
            Upload item list
            <input type="file" accept={ACCEPT} hidden disabled={!canEdit || saving} onChange={readImportFile} />
          </label>
        </div>
        {!canEdit && <p className="small">You need edit access to import items.</p>}
      </div>

      {importSource?.table && remapImport && <ColumnMapping importSource={importSource} remapImport={remapImport} saving={saving} />}
      {importSource?.tally && <p className="small spacer">Read stock items from Tally file {importSource.fileName}.</p>}

      {importPlan && <div className="card spacer">
        <strong>{plural(importPlan.toCreate.length, "new item")} ready</strong>
        <p className="small">{plural(importPlan.duplicates.length, "item")} already in your list skipped · {plural(importPlan.invalid.length, "row")} with errors</p>
        {importPlan.unitChanges?.length > 0 && setFixUnits && <label className="small spacer" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={fixUnits} disabled={Boolean(importProgress)} onChange={event => setFixUnits(event.target.checked)} />
          <span>
            Also fix the unit on {plural(importPlan.unitChanges.length, "item")} already in your list, to match this file
            {" "}(e.g. {importPlan.unitChanges.slice(0, 3).map(change => `${change.item.name}: ${change.from} → ${change.to}`).join(", ")}).
            Only the unit changes; prices, stock and bills stay as they are.
          </span>
        </label>}
        {importPlan.invalid.length > 0 && <ul className="small">
          {importPlan.invalid.slice(0, 8).map(row => <li key={row.rowNumber}>Row {row.rowNumber}{row.name ? ` (${row.name})` : ""}: {row.error}</li>)}
        </ul>}
        {importPlan.toCreate.length > 0 && <AccTable columns={["Name", "SKU", "Category", "Unit", "HSN", { label: "GST %", num: true }, { label: "Sale", num: true }, { label: "Purchase", num: true }, { label: "Opening", num: true }]}>
          {importPlan.toCreate.slice(0, 20).map(row => <tr key={`${row.rowNumber}-${row.sku}`}><td>{row.name}</td><td>{row.sku}</td><td>{row.categoryName || "—"}</td><td>{row.unit}</td><td>{row.hsnSac || "—"}</td><td className="acc-num">{row.gstRate}</td><td className="acc-num">{row.sellingPrice}</td><td className="acc-num">{row.purchasePrice}</td><td className="acc-num">{row.openingStock}</td></tr>)}
        </AccTable>}
        {importPlan.toCreate.length > 20 && <p className="small">Showing the first 20 of {importPlan.toCreate.length}.</p>}
        <div className="tabs spacer">
          <button type="button" className="btn" onClick={cancel} disabled={Boolean(importProgress)}>Cancel</button>
          <button type="button" className="btn primary" disabled={saving || !(importPlan.toCreate.length || (fixUnits && importPlan.unitChanges?.length))} onClick={runImport}>{importProgress ? `Importing ${importProgress.done} of ${importProgress.total}…` : saving ? "Importing…" : importLabel(importPlan, fixUnits)}</button>
        </div>
        {importProgress && <p className="small" role="status">Keep this tab open until the import finishes.</p>}
      </div>}
      {importStatus && <p className="small spacer">{importStatus}</p>}
    </>
  );
}
