import { useMemo, useRef, useState } from "react";
import { TriangleAlert, X } from "lucide-react";
import { FilterSelect, SearchInput } from "../../../components/ui.jsx";
import { todayIso } from "../../../lib/dates.js";
import { defaultUnitForIndustry, emptyItemForm, itemToForm, stockMovementReport, stockOnHandByItem, validateItemForm } from "../model/inventoryModel.js";
import { RESTOCK_INLINE_LIMIT, dismissRestock, restockDismissed, restockGroups, restockSummary, stockFilterIds } from "../model/restockAlert.js";
import { findSkuConflict } from "./items/ItemFormDialog.jsx";
import { costItemMovements } from "../model/inventoryValuation.js";
import { AccPager } from "./AccUi.jsx";
import { usePagedList } from "../model/usePagedList.js";
import { ItemsTable } from "./items/ItemsTable.jsx";
import { ItemCards } from "./items/ItemCards.jsx";
import { ItemsSidePanels } from "./items/ItemsSidePanels.jsx";
import { ItemFormDialog } from "./items/ItemFormDialog.jsx";
import { ItemDetailDialog } from "./items/ItemDetailDialog.jsx";
import { printItemLabels } from "../model/barcodeLabelPrint.js";

export function AccItemsSetup({
  items = [],
  categories = [],
  movements = [],
  voucherItemLines = [],
  vouchers = [],
  saving = false,
  companyName = "",
  industry = "",
  canSetCommission = false,
  onSaveItem,
  onDeleteItem,
  onSetItemActive,
  onSaveCategory,
  onDeleteCategory,
  onAdjustStock,
}) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [activeFilter, setActiveFilter] = useState("active");
  const [stockFilter, setStockFilter] = useState("all");
  const [restockHidden, setRestockHidden] = useState(false);
  const listRef = useRef(null);
  const [form, setForm] = useState(emptyItemForm);
  const [showForm, setShowForm] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryError, setCategoryError] = useState("");
  const [adjust, setAdjust] = useState({ itemId: "", date: todayIso(), quantityDelta: "", reasonNote: "" });
  const [error, setError] = useState("");

  const stockByItem = useMemo(() => stockOnHandByItem(items, movements), [items, movements]);

  const restock = useMemo(() => restockGroups(items, stockByItem, movements), [items, stockByItem, movements]);
  const urgentIds = useMemo(() => restock.urgent.map(item => item.id), [restock]);
  const showRestock = urgentIds.length > 0 && !restockHidden && !restockDismissed(urgentIds, todayIso());
  const stockIds = useMemo(() => stockFilterIds(restock, stockFilter), [restock, stockFilter]);
  const showRestockList = () => {
    setStockFilter("restock");
    setActiveFilter("active");
    listRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(item => {
      if (typeFilter !== "all" && item.itemType !== typeFilter) return false;
      if (activeFilter === "active" && item.isActive === false) return false;
      if (activeFilter === "inactive" && item.isActive !== false) return false;
      if (stockIds && !stockIds.has(item.id)) return false;
      if (!q) return true;
      return [item.name, item.sku, item.barcode, item.brand, item.hsnSac, item.description].join(" ").toLowerCase().includes(q);
    });
  }, [items, search, typeFilter, activeFilter, stockIds]);
  const pagedItems = usePagedList(filtered, `${search}|${typeFilter}|${activeFilter}|${stockFilter}`);

  const detail = items.find(item => item.id === detailId) || null;
  const detailValue = detail && detail.itemType === "product" ? costItemMovements(detail, movements, voucherItemLines) : null;
  const detailMoves = detail ? stockMovementReport(movements, items, { itemId: detail.id }).slice(0, 12) : [];
  const detailSales = detail
    ? voucherItemLines.filter(line => line.itemId === detail.id && vouchers.find(v => v.id === line.voucherId)?.voucherType === "sales")
    : [];
  const detailPurchases = detail
    ? voucherItemLines.filter(line => line.itemId === detail.id && vouchers.find(v => v.id === line.voucherId)?.voucherType === "purchase")
    : [];

  const openCreate = () => {
    setForm({ ...emptyItemForm(), unit: defaultUnitForIndustry(industry, "product") });
    setShowForm(true);
    setError("");
  };

  const openEdit = item => {
    setForm(itemToForm(item));
    setShowForm(true);
    setError("");
  };

  const saveItem = async () => {
    const message = validateItemForm(form);
    if (message) {
      setError(message);
      return;
    }
    const conflict = findSkuConflict(items, form.sku, form.id || null);
    if (conflict) {
      setError(`SKU ${String(form.sku || "").trim().toUpperCase()} is already used by ${conflict.name}.`);
      return;
    }
    setError("");
    await onSaveItem(form);
    setShowForm(false);
    setForm(emptyItemForm());
  };

  return (
    <section className="acc-items-setup">
      {showRestock && (
        <div className="acc-low-stock acc-restock" role="status">
          <span className="acc-low-stock-icon" aria-hidden="true"><TriangleAlert size={18} /></span>
          <div className="acc-low-stock-body">
            <div className="acc-restock-head">
              <strong>{restockSummary(restock)}</strong>
              <button type="button" className="btn" onClick={showRestockList}>Show them</button>
            </div>
            {/* The most urgent few, so a short list needs no extra click. */}
            <ul>
              {restock.urgent.slice(0, RESTOCK_INLINE_LIMIT).map(item => (
                <li key={item.id}>
                  <button type="button" className="acc-low-stock-chip" onClick={() => setDetailId(item.id)}>
                    {item.name}<b>{Number(stockByItem[item.id]) <= 0 ? "Out of stock" : `${stockByItem[item.id]} ${item.unit} left`}</b>
                  </button>
                </li>
              ))}
              {restock.urgent.length > RESTOCK_INLINE_LIMIT ? (
                <li>
                  <button type="button" className="acc-low-stock-more" onClick={showRestockList}>
                    +{restock.urgent.length - RESTOCK_INLINE_LIMIT} more
                  </button>
                </li>
              ) : null}
            </ul>
            {restock.neverStocked.length ? (
              <p className="small acc-restock-note">
                {restock.neverStocked.length} item{restock.neverStocked.length === 1 ? " has" : "s have"} not been stocked yet (no opening stock or purchase) and {restock.neverStocked.length === 1 ? "is" : "are"} not counted.{" "}
                <button type="button" className="acc-link-btn" onClick={() => { setStockFilter("never"); setActiveFilter("active"); listRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }); }}>View</button>
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="acc-restock-dismiss"
            aria-label="Hide for today"
            title="Hide for today (comes back if another item runs low)"
            onClick={() => { dismissRestock(urgentIds, todayIso()); setRestockHidden(true); }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {!showRestock && !urgentIds.length && restock.neverStocked.length ? (
        <p className="small acc-restock-note">
          {restock.neverStocked.length} item{restock.neverStocked.length === 1 ? " has" : "s have"} not been stocked yet.{" "}
          <button type="button" className="acc-link-btn" onClick={() => { setStockFilter("never"); setActiveFilter("active"); }}>View</button>
        </p>
      ) : null}

      <div className="acc-list-toolbar acc-items-toolbar" ref={listRef}>
        <SearchInput label="Search items" className="acc-list-search" placeholder="Search name, SKU, HSN" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="acc-list-filters">
          <FilterSelect label="Type" value={typeFilter} onChange={setTypeFilter}>
            <option value="all">All</option>
            <option value="product">Products</option>
            <option value="service">Services</option>
          </FilterSelect>
          <FilterSelect label="Stock" value={stockFilter} onChange={setStockFilter}>
            <option value="all">All</option>
            <option value="restock">Needs restocking</option>
            <option value="out">Out of stock</option>
            <option value="low">Running low</option>
            <option value="never">Not stocked yet</option>
          </FilterSelect>
          <FilterSelect label="Status" value={activeFilter} onChange={setActiveFilter} allValue="active">
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </FilterSelect>
        </div>
        <button
          type="button"
          className="btn"
          disabled={!filtered.length}
          onClick={() => {
            try {
              printItemLabels(filtered, { companyName });
            } catch (err) {
              setError(err?.message || "Could not print labels.");
            }
          }}
        >
          Print labels
        </button>
        <button type="button" className="btn primary acc-list-new" onClick={openCreate}>+ Item</button>
      </div>

      <ItemsTable
        filtered={pagedItems.items}
        restock={restock}
        stockByItem={stockByItem}
        setDetailId={setDetailId}
        saving={saving}
        openEdit={openEdit}
        onSetItemActive={onSetItemActive}
        onDeleteItem={onDeleteItem}
      />
      <ItemCards
        filtered={pagedItems.items}
        restock={restock}
        stockByItem={stockByItem}
        setDetailId={setDetailId}
        saving={saving}
        openEdit={openEdit}
        onSetItemActive={onSetItemActive}
        onDeleteItem={onDeleteItem}
      />
      <AccPager page={pagedItems.page} pages={pagedItems.pages} total={pagedItems.total} from={pagedItems.from} to={pagedItems.to} onPage={pagedItems.setPage} noun="items" />

      <ItemsSidePanels
        categoryName={categoryName}
        setCategoryName={setCategoryName}
        setCategoryError={setCategoryError}
        saving={saving}
        onSaveCategory={onSaveCategory}
        categoryError={categoryError}
        categories={categories}
        onDeleteCategory={onDeleteCategory}
        adjust={adjust}
        setAdjust={setAdjust}
        items={items}
        stockByItem={stockByItem}
        onAdjustStock={onAdjustStock}
      />

      {showForm && (
        <ItemFormDialog
          form={form}
          setShowForm={setShowForm}
          error={error}
          setForm={setForm}
          categories={categories}
          saving={saving}
          saveItem={saveItem}
          industry={industry}
          items={items}
          onEditItem={openEdit}
          canSetCommission={canSetCommission}
        />
      )}

      {detail && (
        <ItemDetailDialog
          detail={detail}
          companyName={companyName}
          setDetailId={setDetailId}
          stockByItem={stockByItem}
          detailValue={detailValue}
          detailMoves={detailMoves}
          detailSales={detailSales}
          detailPurchases={detailPurchases}
          openEdit={openEdit}
        />
      )}
    </section>
  );
}
