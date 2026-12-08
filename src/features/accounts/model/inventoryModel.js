import { applyRoundOffToLines, prepareGstAmount, roundMoney, gstDocumentLine, saleLines, purchaseLines, creditNoteLines, debitNoteLines, assertVoucherDateNotFuture, addDaysIso, assertMoneyModeSplit, entryPartyId } from "./accountingModel.js";

export const ITEMIZED_KINDS = {
  sale: { voucherType: "sales", partyLabel: "customer", returnKind: false },
  purchase: { voucherType: "purchase", partyLabel: "supplier", returnKind: false },
  credit_note: { voucherType: "credit_note", partyLabel: "customer", returnKind: true },
  debit_note: { voucherType: "debit_note", partyLabel: "supplier", returnKind: true },
};

export const supportsItemLines = kind => Boolean(ITEMIZED_KINDS[kind]);

/** Sales/purchases default to line items; credit/debit notes default to a single amount (price adjustments). */
export function usesItemLines(kind, form = {}) {
  const config = ITEMIZED_KINDS[kind];
  if (!config) return false;
  return config.returnKind ? form.noteEntryMode === "items" : form.entryMode !== "amount";
}

// GST unit quantity codes, written the way a bill is read. Nos, Kg, Gram, Litre, Meter,
// Box, Pack, Bag, Piece, Set, Carton and Quintal stay spelled as already saved items.
// Hour and Day cover a service sold on the same invoice.
export const PRODUCT_UNITS = [
  "Bag",
  "Bale",
  "Billion units",
  "Bottle",
  "Box",
  "Buckle",
  "Bunch",
  "Bundle",
  "Can",
  "Carton",
  "Centimeter",
  "Cubic centimeter",
  "Cubic meter",
  "Day",
  "Dozen",
  "Drum",
  "Gram",
  "Great gross",
  "Gross",
  "Gross yards",
  "Hour",
  "Kg",
  "Kilolitre",
  "Kilometre",
  "Litre",
  "M3",
  "Meter",
  "Metric ton",
  "Millilitre",
  "Nos",
  "Others",
  "Pack",
  "Pair",
  "Piece",
  "Quintal",
  "Roll",
  "Set",
  "Square feet",
  "Square meter",
  "Square yard",
  "Tablet",
  "Ten gross",
  "Thousand",
  "Tonne",
  "Tube",
  "Unit",
  "US gallon",
  "Yard",
];

export const SERVICE_UNITS = ["Nos", "Hour", "Day"];

/** Grocery / kirana item form — skip industrial length/volume GST codes cashiers never use. */
export const KIRANA_PRODUCT_UNITS = [
  "Bag",
  "Bottle",
  "Box",
  "Bundle",
  "Can",
  "Carton",
  "Dozen",
  "Gram",
  "Kg",
  "Litre",
  "Millilitre",
  "Nos",
  "Pack",
  "Piece",
  "Quintal",
  "Roll",
  "Set",
  "Tube",
  "Unit",
];

export const ITEM_UNITS = [...PRODUCT_UNITS, ...SERVICE_UNITS.filter(unit => !PRODUCT_UNITS.includes(unit))];

export function unitsForItemType(itemType, industry = "") {
  if (itemType === "service") return SERVICE_UNITS;
  if (String(industry || "").toLowerCase() === "kirana") return KIRANA_PRODUCT_UNITS;
  return PRODUCT_UNITS;
}

export function defaultUnitForIndustry(industry = "", itemType = "product") {
  if (itemType === "service") return "Nos";
  if (String(industry || "").toLowerCase() === "kirana") return "Kg";
  return "Nos";
}

/** Every unit for a sale or purchase line, plus a saved unit that is not in the list. */
export function unitChoices(current = "", industry = "") {
  const pool = String(industry || "").toLowerCase() === "kirana"
    ? [...KIRANA_PRODUCT_UNITS, ...SERVICE_UNITS.filter(unit => !KIRANA_PRODUCT_UNITS.includes(unit))]
    : ITEM_UNITS;
  const units = [...pool].sort((a, b) => a.localeCompare(b, "en"));
  const extra = String(current || "").trim();
  if (extra && !units.includes(extra)) return [extra, ...units];
  return units;
}

/** Top-level categories, then each subcategory labelled "Parent / Child". */
export function itemCategoryChoices(categories = []) {
  const parents = categories.filter(category => !category.parentId);
  const rows = [];
  for (const parent of parents) {
    rows.push({ ...parent, label: parent.name, depth: 0 });
    for (const child of categories.filter(category => category.parentId === parent.id)) {
      rows.push({ ...child, label: `${parent.name} / ${child.name}`, depth: 1 });
    }
  }
  const seen = new Set(rows.map(row => row.id));
  for (const category of categories) {
    if (!seen.has(category.id)) rows.push({ ...category, label: category.name, depth: category.parentId ? 1 : 0 });
  }
  return rows;
}

export const ITEM_TYPES = [
  { id: "product", label: "Product" },
  { id: "service", label: "Service" },
];

export const emptyItemForm = () => ({
  id: null,
  itemType: "product",
  name: "",
  sku: "",
  barcode: "",
  brand: "",
  batchNo: "",
  expiryDate: "",
  categoryId: "",
  unit: "Nos",
  description: "",
  sellingPrice: "",
  purchasePrice: "",
  gstRate: "18",
  hsnSac: "",
  openingStock: "0",
  openingStockDate: "",
  openingRate: "",
  reorderLevel: "0",
  packContainsQty: "",
  packContainsUnit: "",
  commissionType: "",
  commissionValue: "",
  isActive: true,
});

/** Map a saved item into the shared Inventory / Counter create-edit form. */
export function itemToForm(item = {}, patch = {}) {
  return {
    ...emptyItemForm(),
    id: item.id || null,
    itemType: item.itemType || "product",
    name: item.name || "",
    sku: item.sku || "",
    barcode: item.barcode || "",
    brand: item.brand || "",
    batchNo: item.batchNo || "",
    expiryDate: item.expiryDate || "",
    categoryId: item.categoryId || "",
    unit: item.unit || "Nos",
    description: item.description || "",
    sellingPrice: String(item.sellingPrice ?? ""),
    purchasePrice: String(item.purchasePrice ?? ""),
    gstRate: String(item.gstRate ?? "0"),
    hsnSac: item.hsnSac || "",
    openingStock: String(item.openingStock ?? "0"),
    openingStockDate: item.openingStockDate || "",
    openingRate: item.openingRate == null ? "" : String(item.openingRate),
    reorderLevel: String(item.reorderLevel ?? "0"),
    packContainsQty: item.packContainsQty == null || item.packContainsQty === "" ? "" : String(item.packContainsQty),
    packContainsUnit: item.packContainsUnit || "",
    commissionType: item.commissionType === "percent" || item.commissionType === "fixed" ? item.commissionType : "",
    commissionValue: item.commissionValue == null ? "" : String(item.commissionValue),
    isActive: item.isActive !== false,
    ...patch,
  };
}

/** Count/pack units stay whole. Weight/volume/length may use decimals (kirana kg/g, L/ml). */
export const FRACTIONAL_ITEM_UNITS = new Set([
  "Centimeter",
  "Cubic centimeter",
  "Cubic meter",
  "Gram",
  "Kg",
  "Kilolitre",
  "Kilometre",
  "Litre",
  "M3",
  "Meter",
  "Metric ton",
  "Millilitre",
  "Quintal",
  "Square feet",
  "Square meter",
  "Square yard",
  "Tonne",
]);

/** Sell-unit switches that still post in the item's stock unit (rate stays per base unit). */
export const SELL_UNIT_ALTERNATES = {
  Kg: [
    { id: "Kg", label: "Kg", factorToBase: 1 },
    { id: "Gram", label: "g", factorToBase: 0.001 },
  ],
  Gram: [
    { id: "Gram", label: "g", factorToBase: 1 },
    { id: "Kg", label: "Kg", factorToBase: 1000 },
  ],
  Litre: [
    { id: "Litre", label: "L", factorToBase: 1 },
    { id: "Millilitre", label: "ml", factorToBase: 0.001 },
  ],
  Millilitre: [
    { id: "Millilitre", label: "ml", factorToBase: 1 },
    { id: "Litre", label: "L", factorToBase: 1000 },
  ],
};

/** Loose units you can declare inside a Bag / Pack / Box (1 Bag = 25 Kg). */
export const PACK_CONTAINS_UNITS = ["Kg", "Gram", "Litre", "Millilitre"];

function sellUnitLabel(unit = "") {
  const id = String(unit || "").trim();
  if (id === "Gram") return "g";
  if (id === "Millilitre") return "ml";
  if (id === "Litre") return "L";
  return id;
}

/** 1 stock unit contains N of packContainsUnit (e.g. Bag → 25 Kg). */
export function itemPackMeta(itemOrLine = null) {
  const qty = Number(itemOrLine?.packContainsQty ?? 0);
  const unit = String(itemOrLine?.packContainsUnit || "").trim();
  if (!(qty > 0) || !unit) return null;
  return { qty, unit };
}

/** Pack breakdown only when the stock unit is not already a weight/volume alternate. */
export function canSetPackContains(unit = "Nos") {
  const base = String(unit || "Nos").trim() || "Nos";
  return !SELL_UNIT_ALTERNATES[base];
}

export function allowsFractionalQuantity(unit = "Nos") {
  return FRACTIONAL_ITEM_UNITS.has(String(unit || "").trim());
}

/**
 * Sell-unit dropdown for Counter. Rate stays per stock unit.
 * With pack meta (1 Bag = 25 Kg), returns Bag / Kg / g so loose kg can be sold from bag stock.
 */
export function sellUnitChoices(baseUnit = "Nos", itemOrLine = null) {
  const base = String(baseUnit || "Nos").trim() || "Nos";
  const pack = itemPackMeta(itemOrLine);
  if (pack && pack.unit !== base && canSetPackContains(base)) {
    const choices = [
      { id: base, label: sellUnitLabel(base) || base, factorToBase: 1 },
      { id: pack.unit, label: sellUnitLabel(pack.unit), factorToBase: 1 / pack.qty },
    ];
    if (pack.unit === "Kg") {
      choices.push({ id: "Gram", label: "g", factorToBase: 1 / (pack.qty * 1000) });
    } else if (pack.unit === "Litre") {
      choices.push({ id: "Millilitre", label: "ml", factorToBase: 1 / (pack.qty * 1000) });
    } else if (pack.unit === "Gram") {
      choices.push({ id: "Kg", label: "Kg", factorToBase: 1000 / pack.qty });
    } else if (pack.unit === "Millilitre") {
      choices.push({ id: "Litre", label: "L", factorToBase: 1000 / pack.qty });
    }
    return choices;
  }
  return SELL_UNIT_ALTERNATES[base] || null;
}

/** Item quantities for count units are whole. A typed decimal is dropped; a pasted 1.5 becomes 1. */
export function wholeQuantity(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/[.,]/.test(text)) {
    const amount = Number(text.replace(/,/g, ""));
    if (Number.isFinite(amount) && amount >= 0) return String(Math.trunc(amount));
  }
  return text.replace(/\D/g, "");
}

/** Parse a quantity string for the given unit (decimals allowed for weight/volume). */
export function parseItemQuantity(value, unit = "Nos") {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (!allowsFractionalQuantity(unit)) return wholeQuantity(text);
  const cleaned = text.replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!cleaned) return "";
  const firstDot = cleaned.indexOf(".");
  const normalized = firstDot < 0
    ? cleaned
    : `${cleaned.slice(0, firstDot + 1)}${cleaned.slice(firstDot + 1).replace(/\./g, "")}`;
  if (normalized === "." || normalized === "") return "";
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) return "";
  // Keep up to 3 decimals while typing (0.5 kg = 500 g).
  if (normalized.includes(".")) {
    const [whole, frac = ""] = normalized.split(".");
    return `${whole || "0"}.${frac.slice(0, 3)}`;
  }
  return normalized;
}

export function normalizeQuantityNumber(value, unit = "Nos") {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  if (!allowsFractionalQuantity(unit)) return Math.trunc(amount);
  return Math.round(amount * 1000) / 1000;
}

export function quantityInBaseUnit(quantity, baseUnit = "Nos", sellUnit = null, itemOrLine = null) {
  const base = String(baseUnit || "Nos").trim() || "Nos";
  const sell = String(sellUnit || base).trim() || base;
  const alts = sellUnitChoices(base, itemOrLine);
  const factor = alts?.find(row => row.id === sell)?.factorToBase ?? 1;
  const raw = Number(quantity || 0) * factor;
  if (!Number.isFinite(raw) || raw < 0) return 0;
  // Loose sell from a pack (5 Kg out of a 25 Kg bag) needs fractional stock units.
  if (alts && sell !== base) return Math.round(raw * 1000) / 1000;
  return normalizeQuantityNumber(raw, base);
}

/** Map a Counter/UI line (optional sellUnit) onto the item's stock unit for posting. */
export function lineForStockPosting(line = {}) {
  const baseUnit = String(line.unit || "Nos").trim() || "Nos";
  const quantity = quantityInBaseUnit(line.quantity, baseUnit, line.sellUnit || baseUnit, line);
  return {
    ...line,
    unit: baseUnit,
    quantity,
    sellUnit: undefined,
    packContainsQty: undefined,
    packContainsUnit: undefined,
  };
}

export const emptyItemLine = () => ({
  itemId: "",
  itemName: "",
  itemSku: "",
  itemType: "product",
  unit: "Nos",
  quantity: "1",
  rate: "",
  discount: "",
  gstRate: "18",
  hsnSac: "",
  rateTouched: false,
});

/** Discount input is a rupee amount ("50") or a percent of quantity x rate ("10%"). */
export function parseLineDiscount(input, grossAmount) {
  const text = String(input ?? "").trim();
  if (!text) return 0;
  const gross = Number(grossAmount || 0);
  if (text.endsWith("%")) {
    const percent = Number(text.slice(0, -1).trim());
    if (!Number.isFinite(percent)) return Number.NaN;
    return roundMoney((gross * percent) / 100);
  }
  const value = Number(text);
  return Number.isFinite(value) ? roundMoney(value) : Number.NaN;
}

export const COMMISSION_TYPES = [
  { id: "", label: "No commission" },
  { id: "percent", label: "% of sale value" },
  { id: "fixed", label: "Fixed ₹ per unit" },
];

/** Cashier commission on an item: "" (none), percent (0–100] or fixed amount per unit (> 0). */
export function validateItemCommission(form = {}) {
  const type = form.commissionType || "";
  if (!type) return "";
  if (type !== "percent" && type !== "fixed") return "Choose a commission type.";
  const text = String(form.commissionValue ?? "").trim();
  const value = Number(text);
  if (!text || !Number.isFinite(value) || value <= 0) {
    return type === "percent" ? "Enter the commission percent (more than 0), or choose No commission." : "Enter the commission amount per unit (more than 0), or choose No commission.";
  }
  if (type === "percent" && value > 100) return "Commission percent cannot be more than 100.";
  return "";
}

/** The commission saved on an item, in the shape the save call takes. */
export function itemCommissionOf(itemOrForm = {}) {
  const type = itemOrForm.commissionType === "percent" || itemOrForm.commissionType === "fixed" ? itemOrForm.commissionType : "";
  const raw = itemOrForm.commissionValue;
  const value = type && raw !== "" && raw != null ? Math.round(Number(raw) * 10000) / 10000 : null;
  return { type: value > 0 ? type : "", value: value > 0 ? value : null };
}

export function validateItemForm(form = {}) {
  if (!String(form.name || "").trim()) return "Item name is required.";
  // Barcoded shop goods only have a barcode; loose / unbranded goods only have an SKU. Either works.
  if (!String(form.sku || "").trim() && !String(form.barcode || "").trim()) {
    return "Enter a barcode or an item code / SKU.";
  }
  if (!ITEM_TYPES.some(type => type.id === form.itemType)) return "Choose product or service.";
  if (!ITEM_UNITS.includes(form.unit) && !String(form.unit || "").trim()) return "Unit is required.";
  if (Number(form.sellingPrice || 0) < 0 || Number(form.purchasePrice || 0) < 0) return "Prices cannot be negative.";
  if (Number(form.gstRate || 0) < 0 || Number(form.gstRate || 0) > 100) return "GST rate must be between 0 and 100.";
  const commissionMessage = validateItemCommission(form);
  if (commissionMessage) return commissionMessage;
  if (form.itemType === "product" && !isValidQuantityInput(form.openingStock, form.unit)) {
    return allowsFractionalQuantity(form.unit)
      ? "Opening stock must be zero or more (up to 3 decimals)."
      : "Opening stock must be a whole number.";
  }
  if (form.itemType === "product" && Number(form.openingStock || 0) < 0) return "Opening stock cannot be negative.";
  if (form.itemType === "product" && !isValidQuantityInput(form.reorderLevel, form.unit)) {
    return allowsFractionalQuantity(form.unit)
      ? "Reorder level must be zero or more (up to 3 decimals)."
      : "Reorder level must be a whole number.";
  }
  if (form.itemType === "product" && String(form.openingRate ?? "").trim() !== "" && !(Number(form.openingRate) >= 0)) {
    return "Opening rate must be zero or more.";
  }
  if (form.itemType === "product" && canSetPackContains(form.unit)) {
    const packQtyText = String(form.packContainsQty ?? "").trim();
    const packUnit = String(form.packContainsUnit || "").trim();
    if (packQtyText || packUnit) {
      if (!packQtyText || !packUnit) return "Set both pack contents quantity and unit, or leave both blank.";
      const packQty = Number(packQtyText);
      if (!(packQty > 0) || !/^\d+(\.\d{1,3})?$/.test(packQtyText.replace(/,/g, ""))) {
        return "Pack contents must be greater than zero (up to 3 decimals).";
      }
      if (!PACK_CONTAINS_UNITS.includes(packUnit)) return "Choose Kg, g, Litre, or ml for pack contents.";
      if (packUnit === String(form.unit || "").trim()) return "Pack contents unit must differ from the item unit.";
    }
  }
  return "";
}

const isWholeQuantity = value => {
  const text = String(value ?? "").trim();
  return text === "" || /^\d+$/.test(text);
};

const isValidQuantityInput = (value, unit = "Nos") => {
  const text = String(value ?? "").trim();
  if (text === "") return true;
  if (!allowsFractionalQuantity(unit)) return isWholeQuantity(text);
  return /^\d+(\.\d{1,3})?$/.test(text.replace(/,/g, ""));
};

export function normalizeItemLine(line = {}) {
  const posted = lineForStockPosting(line);
  const unit = String(posted.unit || "Nos").trim() || "Nos";
  // quantityInBaseUnit already applied whole/fractional rules (incl. fractional bags from kg).
  const quantity = Math.round(Number(posted.quantity || 0) * 1000) / 1000;
  const rate = Number(line.rate || 0);
  const computed = roundMoney(quantity * rate);
  // A scanned bill can print a taxable value a few paise away from quantity × rate.
  const billed = line.billedAmount == null || line.billedAmount === "" ? null : roundMoney(line.billedAmount);
  const amount = billed != null && billed > 0 && Math.abs(billed - computed) <= 1 ? billed : computed;
  const discountAmount = line.discountAmount != null && line.discount == null
    ? roundMoney(Number(line.discountAmount || 0))
    : parseLineDiscount(line.discount, amount);
  return {
    itemId: line.itemId || null,
    itemName: String(line.itemName || "").trim(),
    itemSku: String(line.itemSku || "").trim(),
    itemType: line.itemType === "service" ? "service" : "product",
    unit,
    quantity,
    rate,
    amount,
    discountAmount,
    netAmount: Number.isFinite(discountAmount) ? roundMoney(amount - discountAmount) : amount,
    gstRate: Number(line.gstRate || 0),
    hsnSac: String(line.hsnSac || "").trim(),
    sourceDocumentLineId: line.sourceDocumentLineId || null,
  };
}

export function mapVoucherItemLinesForRpc(lines = []) {
  return (lines || []).map(line => ({
    item_id: line.itemId || line.item_id || null,
    item_name: line.itemName || line.item_name || line.name || "",
    item_sku: line.itemSku || line.item_sku || line.sku || "",
    item_type: line.itemType || line.item_type || "product",
    unit: line.unit || "Nos",
    quantity: Number(line.quantity || 0),
    rate: Number(line.rate || 0),
    amount: Number(line.amount || line.taxableAmount || line.taxable_amount || 0),
    discount_amount: Number(line.discountAmount ?? line.discount_amount ?? 0),
    gst_rate: Number(line.gstRate ?? line.gst_rate ?? 0),
    hsn_sac: line.hsnSac || line.hsn_sac || "",
    taxable_amount: Number(line.taxableAmount ?? line.taxable_amount ?? line.amount ?? 0),
    cgst_amount: Number(line.cgstAmount ?? line.cgst_amount ?? 0),
    sgst_amount: Number(line.sgstAmount ?? line.sgst_amount ?? 0),
    igst_amount: Number(line.igstAmount ?? line.igst_amount ?? 0),
    ...(line.sourceDocumentLineId ? { source_document_line_id: line.sourceDocumentLineId } : {}),
  })).filter(line => String(line.item_name || "").trim() || line.item_id);
}

export function validateItemLines(lines = []) {
  if (!lines.length) return "Add at least one item.";
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] || {};
    const line = normalizeItemLine(raw);
    if (!line.itemId && !line.itemName) return `Choose an item on line ${index + 1}.`;
    // Validate the qty the cashier typed (Kg/g), not the converted stock qty (fractional Bag).
    const sellUnit = String(raw.sellUnit || "").trim();
    const baseUnit = String(raw.unit || line.unit || "Nos").trim() || "Nos";
    const qtyUnit = sellUnit || baseUnit;
    const typedOk = isValidQuantityInput(raw.quantity, qtyUnit);
    const packAlt = Boolean(sellUnit && sellUnit !== baseUnit && sellUnitChoices(baseUnit, raw));
    const convertedOk = packAlt && /^\d+(\.\d{1,3})?$/.test(String(raw.quantity ?? "").trim().replace(/,/g, ""));
    if (!typedOk && !convertedOk && !isValidQuantityInput(raw.quantity, baseUnit)) {
      return allowsFractionalQuantity(baseUnit) || allowsFractionalQuantity(qtyUnit) || packAlt
        ? `Quantity must be greater than zero (up to 3 decimals) on line ${index + 1}.`
        : `Quantity must be a whole number on line ${index + 1}.`;
    }
    if (!(line.quantity > 0)) return `Quantity must be greater than zero on line ${index + 1}.`;
    if (line.rate < 0) return `Rate cannot be negative on line ${index + 1}.`;
    if (!Number.isFinite(line.discountAmount)) return `Enter the discount as an amount or a percent (e.g. 10%) on line ${index + 1}.`;
    if (line.discountAmount < 0) return `Discount cannot be negative on line ${index + 1}.`;
    if (line.discountAmount > line.amount) return `Discount cannot be more than the line amount on line ${index + 1}.`;
  }
  return "";
}

export function aggregateItemizedGst(lines = [], { intra = true, taxInclusive = false } = {}) {
  const gstLines = [];
  let taxable = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  const enriched = [];
  lines.forEach((raw, index) => {
    const line = normalizeItemLine(raw);
    const prepared = prepareGstAmount(line.netAmount, {
      enabled: line.gstRate > 0,
      rate: line.gstRate,
      intra,
      taxInclusive,
      hsnSac: line.hsnSac,
      itcEligible: true,
    });
    taxable = roundMoney(taxable + prepared.taxable);
    cgst = roundMoney(cgst + prepared.cgst);
    sgst = roundMoney(sgst + prepared.sgst);
    igst = roundMoney(igst + prepared.igst);
    const doc = gstDocumentLine(prepared, line.itemName);
    if (doc) gstLines.push({ ...doc, line_no: gstLines.length + 1 });
    enriched.push({
      ...line,
      taxableAmount: prepared.taxable,
      cgstAmount: prepared.cgst,
      sgstAmount: prepared.sgst,
      igstAmount: prepared.igst,
      lineNo: index + 1,
    });
  });
  return {
    lines: enriched,
    taxable,
    cgst,
    sgst,
    igst,
    tax: roundMoney(cgst + sgst + igst),
    total: roundMoney(taxable + cgst + sgst + igst),
    gstLines,
    prepared: {
      taxable,
      cgst,
      sgst,
      igst,
      total: roundMoney(taxable + cgst + sgst + igst),
      rate: 0,
      supplyType: igst > 0 ? "inter" : cgst > 0 || sgst > 0 ? "intra" : "none",
      hsnSac: "",
      itcEligible: true,
    },
  };
}

export function itemizedEntryDraft({
  kind,
  accounts,
  date,
  partyId = null,
  moneyMode = "cash",
  moneyParts = null,
  settlement = "credit",
  dueDate = null,
  narration = "",
  today,
  itemLines = [],
  intra = true,
  taxInclusive = false,
  gstEnabled = false,
  roundOffAdjustment = 0,
} = {}) {
  partyId = entryPartyId(partyId);
  assertVoucherDateNotFuture(date, today);
  const config = ITEMIZED_KINDS[kind];
  if (!config) throw new Error("Itemized entry supports sale, purchase, credit note and debit note only");
  const lineError = validateItemLines(itemLines);
  if (lineError) throw new Error(lineError);
  const cashRefundReturn = kind === "credit_note" && settlement === "paid";
  if (config.returnKind && !cashRefundReturn && !partyId) {
    throw new Error(`Choose the ${config.partyLabel}`);
  }
  if (!config.returnKind && settlement === "credit" && !partyId) {
    throw new Error(`Choose the ${config.partyLabel}`);
  }
  // A company that is not GST registered cannot charge GST: items keep their rate in the
  // catalogue, but the bill carries no tax (the voucher already posts only the taxable
  // value). Without this, item lines kept CGST/SGST/IGST amounts and the bill printed
  // "IGST Rs.414" under a total that did not include it.
  const taxableLines = gstEnabled ? itemLines : (itemLines || []).map(line => ({ ...line, gstRate: 0 }));
  const aggregate = aggregateItemizedGst(taxableLines, { intra, taxInclusive: gstEnabled ? taxInclusive : false });
  if (!(aggregate.taxable > 0)) throw new Error("Enter an amount greater than zero");
  const description = String(narration || "").trim();
  const invoiceDue = !config.returnKind && settlement === "credit" ? (dueDate || addDaysIso(date, 7)) : null;
  const gstForLines = gstEnabled
    ? { enabled: true, rate: 0, intra, taxInclusive: false, preparedOverride: aggregate.prepared }
    : undefined;
  // Pass taxable as amount with preparedOverride so COA matches summed item GST.
  const amount = aggregate.taxable;
  let lines;
  if (kind === "credit_note" && cashRefundReturn) {
    // Walk-in cash/UPI refund: reverse a paid sale (Debit Sales, Credit Cash).
    const totalForMoney = gstEnabled ? roundMoney(aggregate.prepared?.total ?? aggregate.total) : aggregate.taxable;
    const split = moneyParts ? assertMoneyModeSplit(moneyMode, totalForMoney, moneyParts) : null;
    const forward = saleLines({
      accounts,
      amount,
      settlement: "paid",
      moneyMode,
      moneyParts: split,
      partyId: null,
      description,
      gst: gstForLines,
    });
    lines = forward.map(line => ({
      ...line,
      debit: Number(line.credit || 0),
      credit: Number(line.debit || 0),
    }));
  } else if (kind === "credit_note") {
    lines = creditNoteLines({ accounts, amount, partyId, description, gst: gstForLines });
  } else if (kind === "debit_note") {
    lines = debitNoteLines({ accounts, amount, partyId, description, gst: gstForLines });
  } else {
    const totalForMoney = gstEnabled ? roundMoney(aggregate.prepared?.total ?? aggregate.total) : aggregate.taxable;
    const split = moneyParts ? assertMoneyModeSplit(moneyMode, totalForMoney, moneyParts) : null;
    const buildLines = kind === "sale" ? saleLines : purchaseLines;
    lines = buildLines({ accounts, amount, settlement, moneyMode, moneyParts: split, partyId, description, gst: gstForLines });
  }

  if (kind === "sale" && Math.abs(Number(roundOffAdjustment) || 0) >= 0.005) {
    lines = applyRoundOffToLines(lines, { accounts, adjustment: roundOffAdjustment, description: `${description || "Counter sale"} · Round off` });
  }

  return {
    voucherType: config.voucherType,
    date,
    narration: description || (kind === "credit_note" ? "Sales return" : kind === "debit_note" ? "Purchase return" : ""),
    partyId: partyId || null,
    dueDate: invoiceDue,
    lines,
    gstLines: gstEnabled ? aggregate.gstLines : [],
    itemLines: aggregate.lines.map(line => ({
      itemId: line.itemId,
      itemName: line.itemName,
      itemSku: line.itemSku,
      itemType: line.itemType,
      unit: line.unit,
      quantity: line.quantity,
      rate: line.rate,
      amount: line.amount,
      discountAmount: line.discountAmount,
      gstRate: line.gstRate,
      hsnSac: line.hsnSac,
      taxableAmount: line.taxableAmount,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      sourceDocumentLineId: line.sourceDocumentLineId,
    })),
    totals: {
      taxable: aggregate.taxable,
      tax: aggregate.tax,
      total: aggregate.total,
    },
  };
}

/** Deterministic stock: opening movement(s) + all later deltas. */
export function currentStockForItem(item, movements = []) {
  if (!item || item.itemType === "service") return null;
  const rows = (movements || []).filter(row => row.itemId === item.id);
  const moved = rows.reduce((sum, row) => sum + Number(row.quantityDelta || 0), 0);
  const hasOpeningMovement = rows.some(row => row.reason === "opening");
  const opening = hasOpeningMovement ? 0 : Number(item.openingStock || 0);
  return roundMoney(moved + opening);
}

/** One pass over movements, then one pass over items — same result as calling currentStockForItem per item. */
export function stockOnHandByItem(items = [], movements = []) {
  const moved = new Map();
  const openingPosted = new Set();
  for (const row of movements || []) {
    const id = row?.itemId;
    if (!id) continue;
    moved.set(id, (moved.get(id) || 0) + Number(row.quantityDelta || 0));
    if (row.reason === "opening") openingPosted.add(id);
  }
  const map = {};
  for (const item of items || []) {
    if (!item?.id) continue;
    if (item.itemType === "service") {
      map[item.id] = null;
      continue;
    }
    const opening = openingPosted.has(item.id) ? 0 : Number(item.openingStock || 0);
    map[item.id] = roundMoney((moved.get(item.id) || 0) + opening);
  }
  return map;
}

export function stockStatus(current, reorderLevel) {
  if (current == null) return "service";
  const stock = Number(current);
  const level = Number(reorderLevel || 0);
  // Out of stock is always "low" — a shop needs to see the gap even if no reorder level was set.
  if (stock <= 0) return "low";
  // "At or below reorder" — including the moment stock drops to the reorder level.
  if (level > 0 && stock <= level) return "low";
  return "normal";
}

/**
 * Expired-stock is “check before you sell”: use today while the report period still runs.
 * Only a closed (past) period end is used as the as-of date.
 */
export function expiryReportAsOf(rangeTo = "", today = "") {
  const asOf = String(today || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const to = String(rangeTo || "").slice(0, 10);
  if (to && to < asOf) return to;
  return asOf;
}

/**
 * Items with an expiry date that are already expired or due within `soonDays`.
 * Read-only operational list — does not change stock. Uses `asOf` (today, or a closed period end).
 */
export function expiredStockReport(items = [], movements = [], { asOf = "", soonDays = 30 } = {}) {
  const today = String(asOf || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const horizon = Number(soonDays);
  const daysAhead = Number.isFinite(horizon) && horizon >= 0 ? horizon : 30;
  const stockByItem = stockOnHandByItem(items, movements);
  const rows = [];
  for (const item of items || []) {
    if (!item || item.itemType === "service") continue;
    const expiry = String(item.expiryDate || "").slice(0, 10);
    if (!expiry) continue;
    const stock = stockByItem[item.id];
    if (stock == null) continue;
    const dayMs = 86400000;
    const days = Math.round((new Date(`${expiry}T00:00:00`) - new Date(`${today}T00:00:00`)) / dayMs);
    let status = "ok";
    if (days < 0) status = "expired";
    else if (days <= daysAhead) status = "soon";
    if (status === "ok") continue;
    rows.push({
      itemId: item.id,
      name: item.name || "",
      sku: item.sku || "",
      batchNo: item.batchNo || "",
      expiryDate: expiry,
      stock: Number(stock),
      unit: item.unit || "Nos",
      status,
      statusLabel: status === "expired" ? "Expired" : "Near expiry",
      days,
    });
  }
  return rows.sort((a, b) => {
    if (a.status !== b.status) return a.status === "expired" ? -1 : 1;
    return String(a.expiryDate).localeCompare(String(b.expiryDate)) || String(a.name).localeCompare(String(b.name));
  });
}

export function splitExpiryAlerts(rows = []) {
  const expired = (rows || []).filter(row => row.status === "expired");
  const soon = (rows || []).filter(row => row.status === "soon");
  return { expired, soon, count: expired.length + soon.length };
}

export function expiryAlertLabel(row) {
  const days = Number(row?.days);
  if (row?.status === "expired") {
    const ago = Number.isFinite(days) ? Math.abs(days) : 0;
    if (ago <= 0) return `expired ${row.expiryDate || ""}`.trim();
    return `expired ${ago} day${ago === 1 ? "" : "s"} ago`;
  }
  if (!Number.isFinite(days)) return `due ${row?.expiryDate || ""}`.trim();
  if (days <= 0) return "expires today";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

function itemMovementValueReport(voucherItemLines, vouchers, { from, to }, forwardType, returnType) {
  const byVoucher = Object.fromEntries((vouchers || []).map(v => [v.id, v]));
  const map = new Map();
  for (const line of voucherItemLines || []) {
    const voucher = byVoucher[line.voucherId];
    if (!voucher || voucher.status !== "posted") continue;
    const sign = voucher.voucherType === forwardType ? 1 : voucher.voucherType === returnType ? -1 : 0;
    if (!sign) continue;
    if (from && voucher.date < from) continue;
    if (to && voucher.date > to) continue;
    const key = line.itemId || line.itemSku || line.itemName;
    if (!map.has(key)) map.set(key, { itemId: line.itemId, name: line.itemName, sku: line.itemSku, quantity: 0, amount: 0, returnedQuantity: 0 });
    const row = map.get(key);
    const quantity = Number(line.quantity || 0);
    row.quantity = roundMoney(row.quantity + sign * quantity);
    row.amount = roundMoney(row.amount + sign * Number(line.taxableAmount ?? line.amount ?? 0));
    if (sign < 0) row.returnedQuantity = roundMoney(row.returnedQuantity + quantity);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

/**
 * Latest posted sale rate for an item. Prefers the selected customer.
 * A sale to someone else is used only when this customer has never bought the item.
 */
export function lastSoldRate({ itemId, partyId = "", voucherItemLines = [], vouchers = [] } = {}) {
  if (!itemId) return null;
  const byId = new Map((vouchers || []).map(voucher => [voucher.id, voucher]));
  const sales = [];
  for (const line of voucherItemLines || []) {
    if (line.itemId !== itemId) continue;
    const voucher = byId.get(line.voucherId);
    if (!voucher || voucher.status !== "posted" || voucher.voucherType !== "sales") continue;
    const rate = Number(line.rate || 0);
    if (!(rate > 0)) continue;
    sales.push({
      rate,
      unit: line.unit || "",
      date: voucher.date || "",
      partyId: voucher.partyId || "",
      voucherNumber: voucher.voucherNumber || "",
      lineNo: Number(line.lineNo || 0),
    });
  }
  const forCustomer = partyId ? sales.filter(row => row.partyId === partyId) : [];
  const pool = forCustomer.length ? forCustomer : sales;
  if (!pool.length) return null;
  pool.sort((a, b) => `${b.date}|${b.voucherNumber}|${String(b.lineNo).padStart(6, "0")}`.localeCompare(`${a.date}|${a.voucherNumber}|${String(a.lineNo).padStart(6, "0")}`));
  const latest = pool[0];
  return {
    rate: latest.rate,
    unit: latest.unit,
    date: latest.date,
    partyId: latest.partyId,
    forParty: Boolean(partyId) && latest.partyId === partyId,
  };
}

/** Net of sales returns (credit notes with item lines). */
export function itemSalesReport(voucherItemLines = [], vouchers = [], { from, to } = {}) {
  return itemMovementValueReport(voucherItemLines, vouchers, { from, to }, "sales", "credit_note");
}

/** Net of purchase returns (debit notes with item lines). */
export function itemPurchasesReport(voucherItemLines = [], vouchers = [], { from, to } = {}) {
  return itemMovementValueReport(voucherItemLines, vouchers, { from, to }, "purchase", "debit_note");
}

const STOCK_REASON_LABELS = {
  opening: "Opening",
  purchase: "Purchase",
  sale: "Sale",
  sales_return: "Sales return",
  purchase_return: "Purchase return",
  adjustment: "Adjustment",
  reversal: "Reversal",
  delivery: "Delivery challan",
  goods_receipt: "Goods receipt",
};

export const stockReasonLabel = reason => STOCK_REASON_LABELS[reason] || String(reason || "").replaceAll("_", " ") || "—";

export function stockMovementReport(movements = [], items = [], { from, to, itemId } = {}) {
  const byItem = Object.fromEntries((items || []).map(item => [item.id, item]));
  return (movements || [])
    .filter(row => {
      if (itemId && row.itemId !== itemId) return false;
      if (from && row.movementDate < from) return false;
      if (to && row.movementDate > to) return false;
      return true;
    })
    .map(row => ({
      ...row,
      itemName: byItem[row.itemId]?.name || row.itemId,
      itemSku: byItem[row.itemId]?.sku || "",
      unit: byItem[row.itemId]?.unit || "",
      direction: Number(row.quantityDelta) >= 0 ? "In" : "Out",
    }))
    .sort((a, b) => `${b.movementDate}${b.createdAt || ""}`.localeCompare(`${a.movementDate}${a.createdAt || ""}`));
}
