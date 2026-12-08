import { useMemo, useState } from "react";
import { TabScroller } from "../../../components/TabScroller.jsx";
import { useActiveTabInView } from "./useActiveTabInView.js";
import { todayIso } from "../../../lib/dates.js";
import { downloadAccountsCsv } from "../io/accountingExport.js";
import { expiredStockReport, expiryReportAsOf, stockMovementReport } from "../model/inventoryModel.js";
import { STOCK_AGE_BUCKETS, physicalCountVariances, stockAgeing, stockValuation } from "../model/inventoryValuation.js";
import { mapItemTable, planItemImport, readItemImport } from "../io/itemCsvImport.js";
import { StockSummaryTab } from "./inventory/StockSummaryTab.jsx";
import { InventoryProfitStrip } from "./inventory/InventoryProfitStrip.jsx";
import { itemProfitability } from "../model/itemProfitability.js";
import { StockMovementsTab } from "./inventory/StockMovementsTab.jsx";
import { PhysicalCountTab } from "./inventory/PhysicalCountTab.jsx";
import { StockAgeingTab } from "./inventory/StockAgeingTab.jsx";
import { ExpiredStockTab } from "./inventory/ExpiredStockTab.jsx";
import { ItemImportTab } from "./inventory/ItemImportTab.jsx";
import { InventorySettingsTab } from "./inventory/InventorySettingsTab.jsx";


const TABS = [
  { id: "summary", label: "Stock summary" },
  { id: "items", label: "Items" },
  { id: "movements", label: "Movements" },
  { id: "count", label: "Physical count" },
  { id: "ageing", label: "Ageing" },
  { id: "expired", label: "Expired stock" },
  { id: "import", label: "Import items" },
  { id: "settings", label: "Settings" },
];


export function AccInventoryWorkspace({
  items = [],
  movements = [],
  voucherItemLines = [],
  range = {},
  saving = false,
  canEdit = true,
  itemsSetup = null,
  inventorySettings = { available: false, allowNegativeStock: false },
  onSaveInventorySettings,
  canManageCommission = false,
  onImportItems,
  onApplyCount,
  tab: routeTab = null,
  onTabChange,
  vouchers = [],
  salesLines = [],
  onOpenItemProfit,
  industry = "",
}) {
  // The open tab is the URL (/accounting/inventory/:tab).
  const tab = TABS.some(item => item.id === routeTab) ? routeTab : "summary";
  const setTab = next => onTabChange?.(next);
  const tabsRef = useActiveTabInView([tab]);
  const [asOf, setAsOf] = useState(todayIso());
  const [search, setSearch] = useState("");
  const [moveFrom, setMoveFrom] = useState(range.from || "");
  const [moveTo, setMoveTo] = useState(range.to || "");
  const [moveItemId, setMoveItemId] = useState("");
  const [countDate, setCountDate] = useState(todayIso());
  const [counts, setCounts] = useState({});
  const [countError, setCountError] = useState("");
  const [importPlan, setImportPlan] = useState(null);
  const [importStatus, setImportStatus] = useState("");
  // What was read from the uploaded file (sheet, header row, column mapping) so the mapping can be changed.
  const [importSource, setImportSource] = useState(null);
  const [importProgress, setImportProgress] = useState(null);
  const [fixUnits, setFixUnits] = useState(true);

  const products = useMemo(() => items.filter(item => item.itemType !== "service"), [items]);
  const valuation = useMemo(
    () => (tab === "summary" ? stockValuation({ items: products, movements, voucherItemLines, asOf }) : null),
    [tab, products, movements, voucherItemLines, asOf],
  );
  const ageing = useMemo(
    () => (tab === "ageing" ? stockAgeing({ items: products, movements, voucherItemLines, asOf }) : null),
    [tab, products, movements, voucherItemLines, asOf],
  );
  const expiryAsOf = expiryReportAsOf(asOf, todayIso());
  const expiryRows = useMemo(
    () => (tab === "expired" ? expiredStockReport(items, movements, { asOf: expiryAsOf }) : []),
    [tab, items, movements, expiryAsOf],
  );
  const moveRows = useMemo(
    () => (tab === "movements" ? stockMovementReport(movements, items, { from: moveFrom, to: moveTo, itemId: moveItemId }).slice(0, 500) : []),
    [tab, movements, items, moveFrom, moveTo, moveItemId],
  );
  const countBook = useMemo(
    () => (tab === "count" ? stockValuation({ items: products.filter(item => item.isActive !== false), movements, voucherItemLines, asOf: countDate }) : null),
    [tab, products, movements, voucherItemLines, countDate],
  );
  // Blank counted = skip that item. Only rows the user typed are considered for adjustments.
  const variances = useMemo(() => {
    if (tab !== "count") return [];
    try {
      return physicalCountVariances({ items: products, movements, voucherItemLines, counts, date: countDate });
    } catch {
      return [];
    }
  }, [tab, products, movements, voucherItemLines, counts, countDate]);

  const profitRows = useMemo(
    () => (tab === "summary"
      ? itemProfitability({ items: products, movements, voucherItemLines: salesLines, costLines: voucherItemLines, vouchers, from: range.from, to: range.to }).rows
      : []),
    [tab, products, movements, salesLines, voucherItemLines, vouchers, range.from, range.to],
  );
  const q = search.trim().toLowerCase();
  const matches = row => !q || `${row.name} ${row.sku || ""}`.toLowerCase().includes(q);

  const exportSummary = () => downloadAccountsCsv(`fintrack-stock-summary-${asOf}.csv`, [
    ["Item", "SKU", "Unit", "Quantity", "Average cost", "Value", "Last received"],
    ...valuation.rows.map(row => [row.name, row.sku, row.unit, row.quantity, row.averageCost, row.value, row.lastInDate || ""]),
    ["Total", "", "", "", "", valuation.totalValue, ""],
  ]);

  const exportAgeing = () => downloadAccountsCsv(`fintrack-stock-ageing-${asOf}.csv`, [
    ["Item", "SKU", "Quantity", "Value", "Oldest (days)", ...STOCK_AGE_BUCKETS.map(bucket => bucket.label)],
    ...ageing.rows.map(row => [row.name, row.sku, row.quantity, row.value, row.oldestDays, ...STOCK_AGE_BUCKETS.map(bucket => row[bucket.id])]),
  ]);

  const exportExpired = () => downloadAccountsCsv(`fintrack-expired-stock-${expiryAsOf}.csv`, [
    ["Expired stock"],
    [`As of: ${expiryAsOf}`],
    [],
    ["Status", "Item", "SKU", "Batch", "Expiry", "On hand", "Unit"],
    ...expiryRows.map(row => [row.statusLabel, row.name, row.sku || "", row.batchNo || "", row.expiryDate, row.stock, row.unit]),
  ]);

  const readImportFile = async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setImportStatus("");
    if (!file) return;
    try {
      const read = await readItemImport(file);
      setImportSource(read.kind === "table" ? { fileName: file.name, table: read.table, mapping: read.mapping } : { fileName: file.name, tally: true });
      if (!read.rows.length) {
        setImportPlan(null);
        setImportStatus(read.kind === "table"
          ? "No item rows found. Check that one column holds the item name, or pick it under “Columns we matched”."
          : "No stock items found in this file.");
        return;
      }
      setImportPlan(planItemImport(read.rows, items));
    } catch (err) {
      setImportPlan(null);
      setImportSource(null);
      setImportStatus(err?.message || "Could not read this file. Export CSV, Excel (.xlsx) or Tally XML and try again.");
    }
  };

  const remapImport = (fieldId, column) => {
    if (!importSource?.table) return;
    const mapping = { ...importSource.mapping };
    // A column feeds one field: taking it here frees it elsewhere.
    if (column >= 0) for (const key of Object.keys(mapping)) if (mapping[key] === column) mapping[key] = -1;
    mapping[fieldId] = column;
    setImportSource({ ...importSource, mapping });
    const rows = mapItemTable(importSource.table, mapping);
    setImportPlan(rows.length ? planItemImport(rows, items) : null);
    setImportStatus(rows.length ? "" : "No item rows with this mapping. Choose the column that holds the item name.");
  };

  const clearImport = () => {
    setImportPlan(null);
    setImportSource(null);
    setImportStatus("");
  };

  const runImport = async () => {
    const unitChanges = fixUnits ? (importPlan?.unitChanges || []) : [];
    if (!importPlan?.toCreate.length && !unitChanges.length) return;
    const status = await onImportItems(importPlan.toCreate, setImportProgress, unitChanges);
    setImportStatus(status || "");
    setImportPlan(null);
    setImportSource(null);
  };

  const applyCount = async () => {
    setCountError("");
    if (!onApplyCount) {
      setCountError("Posting is not available on this screen.");
      return;
    }
    let rows;
    try {
      rows = physicalCountVariances({ items: products, movements, voucherItemLines, counts, date: countDate });
    } catch (err) {
      setCountError(err.message || "Could not read the count.");
      return;
    }
    if (!rows.length) {
      setCountError("Enter a counted quantity that differs from book qty, then post.");
      return;
    }
    try {
      const ok = await onApplyCount({ date: countDate, variances: rows });
      if (ok) {
        // Drop posted rows from the form so only unfinished counts stay.
        setCounts(current => {
          const next = { ...current };
          for (const row of rows) delete next[row.itemId];
          return next;
        });
      } else setCountError("Adjustments were not posted. Check the error toast, then try again.");
    } catch (err) {
      setCountError(err?.message || "Could not post adjustments.");
    }
  };

  return (
    <section className="acc-inventory" ref={tabsRef}>
      <TabScroller className="is-sub"><nav className="accounts-section-nav" aria-label="Inventory pages">
        {TABS.map(item => (
          <button key={item.id} type="button" className={`accounts-section-tab ${tab === item.id ? "active" : ""}`} onClick={() => setTab(item.id)}>{item.label}</button>
        ))}
      </nav></TabScroller>

      {tab === "summary" && valuation && <StockSummaryTab
        asOf={asOf}
        setAsOf={setAsOf}
        search={search}
        setSearch={setSearch}
        exportSummary={exportSummary}
        valuation={valuation}
        matches={matches}
        profitStrip={<InventoryProfitStrip rows={profitRows} onOpen={onOpenItemProfit} />}
      />}

      {tab === "items" && itemsSetup}

      {tab === "movements" && <StockMovementsTab
        moveFrom={moveFrom}
        setMoveFrom={setMoveFrom}
        moveTo={moveTo}
        setMoveTo={setMoveTo}
        moveItemId={moveItemId}
        setMoveItemId={setMoveItemId}
        products={products}
        moveRows={moveRows}
      />}

      {tab === "count" && countBook && <PhysicalCountTab
        countDate={countDate}
        setCountDate={setCountDate}
        search={search}
        setSearch={setSearch}
        countBook={countBook}
        matches={matches}
        variances={variances}
        counts={counts}
        canEdit={canEdit}
        setCounts={setCounts}
        countError={countError}
        saving={saving}
        applyCount={applyCount}
      />}

      {tab === "ageing" && ageing && <StockAgeingTab
        asOf={asOf}
        setAsOf={setAsOf}
        exportAgeing={exportAgeing}
        ageing={ageing}
      />}

      {tab === "expired" && <ExpiredStockTab
        asOf={expiryAsOf}
        setAsOf={setAsOf}
        rows={expiryRows}
        exportExpired={exportExpired}
      />}

      {tab === "import" && <ItemImportTab
        canEdit={canEdit}
        saving={saving}
        readImportFile={readImportFile}
        importPlan={importPlan}
        setImportPlan={setImportPlan}
        importSource={importSource}
        importProgress={importProgress}
        fixUnits={fixUnits}
        setFixUnits={setFixUnits}
        remapImport={remapImport}
        clearImport={clearImport}
        runImport={runImport}
        importStatus={importStatus}
        items={items}
        industry={industry}
      />}

      {tab === "settings" && <InventorySettingsTab
        inventorySettings={inventorySettings}
        saving={saving}
        canEdit={canEdit}
        onSaveInventorySettings={onSaveInventorySettings}
        canManageCommission={canManageCommission}
      />}
    </section>
  );
}
