import { readDelimited, readImportFile } from "../model/importReaders.js";
import { ITEM_UNITS, validateItemForm } from "../model/inventoryModel.js";

export const ITEM_CSV_TEMPLATE = [
  "Name,SKU,Barcode,Brand,Batch,Expiry,Type,Unit,Category,Selling price,Purchase price,GST %,HSN/SAC,Opening stock,Opening rate,Opening date,Reorder level",
  "Cement 50kg,CEM-50,8901234567890,UltraTech,B1,,product,Bag,Construction,420,350,18,2523,100,340,2026-04-01,20",
  "Delivery charge,DLV,,,,,service,Nos,,150,0,18,9965,,,,",
].join("\n");

/**
 * Billing apps people move from, with where their item export lives. The parser does not
 * depend on the choice — it only decides which export steps the import screen shows.
 */
export const ITEM_IMPORT_SOURCES = [
  { id: "vyapar", label: "Vyapar", steps: "Open Items, use the Excel export (in the desktop app it is also under Utilities), and upload the .xlsx here. Keep the first sheet as the item list." },
  { id: "tally", label: "Tally / TallyPrime", steps: "Press Alt+E (Export) › Masters, set File Format to XML (Data Interchange) and Type of Master to All Masters, then upload the .xml. Stock items, units, groups, HSN, GST rate and opening stock are read; ledgers are ignored here." },
  { id: "zoho", label: "Zoho Books / Inventory", steps: "Go to Items › Items, click the More (⋯) icon at the top right › Export Items, choose CSV or XLSX (not XLS), and upload the file." },
  { id: "mybillbook", label: "myBillBook", steps: "Open Items / Inventory and download the item list or stock report as Excel, then upload it here." },
  { id: "marg-busy", label: "Marg / Busy", steps: "Export the item (stock) master or stock summary to Excel. If the app saves an old .xls file, open it in Excel and save it as .xlsx or CSV first." },
  { id: "other", label: "Khatabook, Swipe, any other POS or Excel", steps: "Download the product list as Excel or CSV. A column with the item name is enough; prices, GST, HSN, unit, category, barcode and stock are picked up when present." },
];

/**
 * Item fields the import understands, each with header spellings seen in real exports, most
 * specific first. `avoid` keeps loose matches off look-alike columns (e.g. "Unit price" is not a unit).
 */
export const ITEM_IMPORT_FIELDS = [
  { id: "name", label: "Item name", aliases: ["itemname", "productname", "menuname", "stockitemname", "name", "item", "product", "checkname", "displayname", "particulars", "itemdetails"], avoid: /code|id$|type|unit|price|rate|tax|stock|group|categ|qty|quantity|value|hsn|no$/ },
  { id: "sku", label: "Item code / SKU", aliases: ["sku", "itemcode", "productcode", "skucode", "partno", "partnumber", "itemid", "productid", "code", "plu", "articleno", "articlenumber", "article", "alias", "id"], avoid: /hsn|sac|bar|tax|batch/ },
  { id: "barcode", label: "Barcode", aliases: ["barcode", "barcodeno", "barcodeid", "barcodes", "ean", "upc"] },
  { id: "brand", label: "Brand", aliases: ["brand", "brandname", "make", "manufacturer", "company"] },
  { id: "batchNo", label: "Batch", aliases: ["batchno", "batch", "lotno", "lot"] },
  { id: "expiryDate", label: "Expiry date", aliases: ["expirydate", "expdate", "expiry", "exp"] },
  { id: "itemType", label: "Product or service", aliases: ["producttype", "itemtype", "goodsorservice", "goodsservice", "type"], avoid: /tax|price|unit/ },
  { id: "unit", label: "Unit", aliases: ["baseunit", "primaryunit", "unit", "uom", "usageunit", "unitofmeasure", "uomname", "units", "measure", "qtyunit"], avoid: /price|rate|cost|value|conversion|secondary/ },
  { id: "category", label: "Category / group", aliases: ["category", "categoryname", "itemcategory", "itemgroup", "stockgroup", "group", "parent", "reportgroup", "subgroup", "department", "section"], avoid: /tax|gst|unit/ },
  { id: "sellingPrice", label: "Selling price", aliases: ["sellingprice", "saleprice", "salesprice", "salerate", "salesrate", "sellingrate", "retailprice", "rate", "price", "mrp", "rsp", "sp"], avoid: /purchase|cost|buy|landing|opening|wholesale|tax ?type|taxtype/ },
  { id: "purchasePrice", label: "Purchase price", aliases: ["purchaseprice", "purchaserate", "costprice", "buyprice", "buyingprice", "landingcost", "purchase", "cost", "cp", "companyprice"], avoid: /tax ?type|taxtype|account/ },
  { id: "gstRate", label: "GST %", aliases: ["gstrate", "gst", "gstpercent", "gstpercentage", "taxrate", "taxpercentage", "intrastatetaxrate", "interstatetaxrate", "igstrate", "igst", "tax", "taxpercent", "vat", "gstslab"], avoid: /inclusive|type|amount|preference|exempt|name$|tds|tcs/ },
  { id: "hsnSac", label: "HSN / SAC", aliases: ["hsnsac", "hsnsaccode", "hsn", "hsncode", "hsnno", "sac", "saccode"] },
  { id: "openingStock", label: "Opening stock qty", aliases: ["openingstock", "openingstockquantity", "openingqty", "openingquantity", "openingbalance", "currentstock", "closingstock", "stockquantity", "stockqty", "availablequantity", "availableqty", "stockinhand", "onhand", "quantity", "qty", "stock", "opening"], avoid: /value|rate|price|date|minimum|min|reorder|alert|low|amount|unit/ },
  { id: "openingRate", label: "Opening rate", aliases: ["openingrate", "openingstockrate", "openingcost", "atprice", "avgcost", "averagecost"] },
  { id: "openingValue", label: "Opening stock value", aliases: ["openingstockvalue", "openingvalue", "stockvalue", "closingvalue"] },
  { id: "openingStockDate", label: "Opening date", aliases: ["openingdate", "openingstockdate", "asondate", "asofdate", "stockdate"] },
  { id: "reorderLevel", label: "Reorder level", aliases: ["reorderlevel", "reorderpoint", "minimumstockquantity", "minimumstock", "minstock", "minstockqty", "lowstockalert", "lowstock", "reorder", "parlevel", "par"] },
  { id: "description", label: "Description", aliases: ["description", "itemdescription", "remarks", "notes"] },
];

const headerKey = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** First number in a cell: "₹1,200.50" → "1200.5", " 100 Nos" → "100", "350.00/Nos" → "350". */
export function numberIn(raw) {
  const match = String(raw ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  return match ? String(Number(match[0])) : "";
}

/** "GST@18%", "IGST 18", "18%" → "18"; "CGST 9% + SGST 9%" → "18"; "Exempt" / "Nil" → "0". */
export function gstRateIn(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/exempt|nil|none|non[\s-]?gst|^n\/?a$/i.test(text)) return "0";
  const numbers = [...text.replace(/,/g, "").matchAll(/\d+(?:\.\d+)?/g)].map(found => Number(found[0]));
  if (!numbers.length) return "";
  if (/cgst/i.test(text) && /[su]t?gst/i.test(text) && numbers.length >= 2) return String(numbers[0] + numbers[1]);
  return String(numbers[0]);
}

const UNIT_ALIASES = {
  kg: "Kg", kgs: "Kg", kilogram: "Kg", kilograms: "Kg", kilo: "Kg",
  g: "Gram", gm: "Gram", gms: "Gram", gram: "Gram", grams: "Gram", grm: "Gram",
  l: "Litre", lt: "Litre", ltr: "Litre", ltrs: "Litre", litre: "Litre", litres: "Litre", liter: "Litre", liters: "Litre",
  ml: "Millilitre", mls: "Millilitre", millilitre: "Millilitre", milliliter: "Millilitre",
  nos: "Nos", no: "Nos", number: "Nos", numbers: "Nos",
  pcs: "Piece", pc: "Piece", piece: "Piece", pieces: "Piece",
  pkt: "Pack", pkts: "Pack", pack: "Pack", packs: "Pack", packet: "Pack", packets: "Pack",
  bag: "Bag", bags: "Bag",
  box: "Box", boxes: "Box", bx: "Box",
  btl: "Bottle", bottle: "Bottle", bottles: "Bottle",
  can: "Can", cans: "Can",
  ctn: "Carton", carton: "Carton", cartons: "Carton",
  doz: "Dozen", dozen: "Dozen", dozens: "Dozen",
  set: "Set", sets: "Set",
  roll: "Roll", rolls: "Roll",
  bdl: "Bundle", bundle: "Bundle", bundles: "Bundle",
  qtl: "Quintal", quintal: "Quintal", quintals: "Quintal",
  tube: "Tube", tubes: "Tube",
  unt: "Unit", unit: "Unit", units: "Unit",
  hr: "Hour", hrs: "Hour", hour: "Hour", hours: "Hour",
  day: "Day", days: "Day",
};

const canonicalUnit = text => {
  const key = String(text || "").trim().toLowerCase().replace(/\.$/, "");
  if (!key) return "";
  const alias = UNIT_ALIASES[key];
  if (alias && ITEM_UNITS.includes(alias)) return alias;
  return ITEM_UNITS.find(unit => unit.toLowerCase() === key) || "";
};

/** Unit names as exports spell them: "KG", "Pcs", "BAGS (Bag)", "KILOGRAMS (Kg)". */
export function unitFor(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "Nos";
  const paren = text.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (paren) return canonicalUnit(paren[2]) || canonicalUnit(paren[1]) || paren[2].trim();
  return canonicalUnit(text) || text;
}

const isoDate = raw => {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
};

/** Build a short SKU when the export has a name but no code (common in some POS dumps). */
export function skuFromName(name = "") {
  const slug = String(name || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug || "ITEM";
}

/**
 * Match header cells to item fields. Exact spellings win over partial ones, specific
 * spellings over generic ones, and each column is used for one field only.
 * Returns { fieldId: columnIndex } with -1 for fields the file does not have.
 */
export function mapItemColumns(headers = []) {
  const keys = headers.map(headerKey);
  const mapping = Object.fromEntries(ITEM_IMPORT_FIELDS.map(field => [field.id, -1]));
  const claimed = new Set();
  const ranks = Math.max(...ITEM_IMPORT_FIELDS.map(field => field.aliases.length));
  const pass = matches => {
    for (let rank = 0; rank < ranks; rank += 1) {
      for (const field of ITEM_IMPORT_FIELDS) {
        const alias = field.aliases[rank];
        if (!alias || mapping[field.id] >= 0) continue;
        const index = keys.findIndex((key, at) => key && !claimed.has(at) && matches(key, alias, field));
        if (index >= 0) {
          mapping[field.id] = index;
          claimed.add(index);
        }
      }
    }
  };
  pass((key, alias) => key === alias);
  pass((key, alias, field) => alias.length >= 4 && key.includes(alias) && !(field.avoid && field.avoid.test(key)));
  if (mapping.name < 0 && mapping.description >= 0) {
    mapping.name = mapping.description;
    mapping.description = -1;
  }
  return mapping;
}

const mappedCount = mapping => Object.values(mapping).filter(index => index >= 0).length;

/**
 * Reports from other apps often start with the business name, report title and date before
 * the real header row. Pick the row (within the first 25) that names the most item fields.
 */
export function findItemHeaderRow(rows = []) {
  let best = { index: 0, score: 0, mapping: mapItemColumns(rows[0] || []) };
  for (let index = 0; index < Math.min(rows.length, 25); index += 1) {
    const mapping = mapItemColumns(rows[index] || []);
    if (mapping.name < 0) continue;
    const score = mappedCount(mapping);
    if (score > best.score) best = { index, score, mapping };
  }
  return best;
}

const TOTAL_ROW = /^(grand\s*)?(sub\s*)?total\b/i;

/** Turn a header + body table into item rows with a given column mapping. */
export function mapItemTable(table, mapping) {
  const at = (row, field) => (mapping[field] >= 0 ? String(row[mapping[field]] ?? "").trim() : "");
  return (table?.body || []).map((row, offset) => toItemRow({
    rowNumber: (table.headerRow || 0) + offset + 2,
    ...Object.fromEntries(ITEM_IMPORT_FIELDS.map(field => [field.id, at(row, field.id)])),
  })).filter(row => (row.name || row.sku) && !TOTAL_ROW.test(row.name));
}

function toItemRow(raw) {
  const name = String(raw.name || "").trim();
  const barcode = String(raw.barcode || "").trim();
  const skuRaw = String(raw.sku || "").trim() || barcode || (name ? skuFromName(name) : "");
  // Stock reports often write the unit inside the quantity ("12.5 KGS", "3 PCS") and have no
  // Unit column; use it then. A negative closing stock is not an opening balance, so it becomes 0.
  const stockText = String(raw.openingStock ?? "").trim();
  const unitInQty = stockText.match(/^-?\s*[\d.,]+\s*([A-Za-z][A-Za-z. ]*?)\s*$/)?.[1] || "";
  const unitText = String(raw.unit || "").trim() || unitInQty;
  const openingStock = /^-\s*\d/.test(stockText) ? "0" : (numberIn(stockText) || "0");
  let openingRate = numberIn(raw.openingRate);
  const openingValue = Number(numberIn(raw.openingValue) || 0);
  if (!openingRate && openingValue > 0 && Number(openingStock) > 0) {
    openingRate = String(Math.round((openingValue / Number(openingStock)) * 100) / 100);
  }
  // Some exports repeat the item name in the brand or group column; that is not a real grouping.
  const sameAsName = value => {
    const text = String(value || "").trim();
    return text && text.toLowerCase() === name.toLowerCase() ? "" : text;
  };
  return {
    rowNumber: raw.rowNumber,
    itemType: /serv/i.test(String(raw.itemType || "")) ? "service" : "product",
    name,
    sku: skuRaw.toUpperCase(),
    barcode,
    brand: sameAsName(raw.brand),
    batchNo: String(raw.batchNo || "").trim(),
    expiryDate: isoDate(raw.expiryDate),
    unit: unitFor(unitText),
    unitFromFile: Boolean(unitText),
    categoryName: sameAsName(raw.category),
    sellingPrice: numberIn(raw.sellingPrice) || "0",
    purchasePrice: numberIn(raw.purchasePrice) || "0",
    gstRate: gstRateIn(raw.gstRate) || "0",
    hsnSac: String(raw.hsnSac || "").replace(/\s+/g, "").replace(/\.0+$/, ""),
    openingStock,
    openingRate,
    openingStockDate: isoDate(raw.openingStockDate),
    reorderLevel: numberIn(raw.reorderLevel) || "0",
    description: String(raw.description || "").trim(),
    isActive: true,
  };
}

function tableFromRows(rows = [], sheetName = "") {
  const clean = rows.map(row => (row || []).map(cell => String(cell ?? "").trim()));
  const { index, score, mapping } = findItemHeaderRow(clean);
  const headers = clean[index] || [];
  const body = clean.slice(index + 1).filter(row => row.some(Boolean));
  return { table: { sheetName, headerRow: index, headers, body }, mapping, score };
}

/** Rows from a Tally Masters XML (stock items only). */
export function tallyStockItemsToRows(stockItems = []) {
  return stockItems.map((item, index) => toItemRow({
    rowNumber: index + 1,
    name: item.name,
    sku: item.partNumber || item.alias,
    category: item.group || item.category,
    unit: item.unit,
    sellingPrice: item.sellingPrice ? String(item.sellingPrice) : "",
    purchasePrice: item.costPrice ? String(item.costPrice) : "",
    gstRate: item.gstRate,
    hsnSac: item.hsn,
    openingStock: item.openingQty ? String(item.openingQty) : "",
    openingRate: item.openingRate ? String(item.openingRate) : "",
    openingValue: item.openingValue ? String(item.openingValue) : "",
  }));
}

/**
 * Parse an items CSV/TSV from MyFinTracker's template or another app's export.
 * Headers are matched loosely — e.g. "Item Name*", "Menu Name", "Item Code", "Sale Rate".
 */
export function parseItemCsv(text) {
  const { table, mapping } = tableFromRows(readDelimited(text));
  return mapItemTable(table, mapping);
}

/**
 * Read an item list from CSV/TSV/TXT, Excel (.xlsx, best-matching sheet) or Tally XML.
 * Returns the rows plus what was detected, so the screen can show and change the column mapping.
 */
export async function readItemImport(file) {
  const name = String(file?.name || "file");
  if (/\.(csv|tsv|txt)$/i.test(name)) {
    const { table, mapping } = tableFromRows(readDelimited(await file.text()), name.replace(/\.[^.]+$/, ""));
    return { kind: "table", table, mapping, rows: mapItemTable(table, mapping) };
  }
  const read = await readImportFile(file);
  if (read.kind === "tally") {
    const stockItems = read.tally?.stockItems || [];
    if (!stockItems.length) {
      throw new Error("This Tally file has no stock items. In Tally, export Masters (All Masters) as XML and upload that file.");
    }
    return { kind: "tally", table: null, mapping: null, rows: tallyStockItemsToRows(stockItems) };
  }
  if (read.kind !== "sheets" || !read.sheets?.length) {
    throw new Error("Upload a CSV, Excel (.xlsx) or Tally XML list of items.");
  }
  let best = null;
  for (const sheet of read.sheets) {
    const candidate = tableFromRows(sheet.rows || [], sheet.name);
    const preferred = /item|product|stock|inventory/i.test(sheet.name || "");
    if (!best || candidate.score > best.score || (candidate.score === best.score && preferred && !best.preferred)) {
      best = { ...candidate, preferred };
    }
  }
  return { kind: "table", table: best.table, mapping: best.mapping, rows: mapItemTable(best.table, best.mapping) };
}

/** CSV, TSV, TXT, Excel (.xlsx) or Tally XML item master — rows only. */
export async function parseItemImportFile(file) {
  return (await readItemImport(file)).rows;
}

const nameKey = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Split parsed rows into items to create, items that already exist (same SKU or barcode, or
 * same name — in the books or earlier in the file) and rows that fail the item form's checks.
 * `unitChanges` lists existing products whose unit in the file differs from the saved one,
 * so an earlier import that defaulted everything to Nos can be corrected.
 */
export function planItemImport(rows = [], existingItems = []) {
  const bySku = new Map();
  const byName = new Map();
  const byBarcode = new Map();
  for (const item of existingItems || []) {
    if (String(item.sku || "").trim()) bySku.set(String(item.sku).trim().toUpperCase(), item);
    if (nameKey(item.name)) byName.set(nameKey(item.name), item);
    if (String(item.barcode || "").trim()) byBarcode.set(String(item.barcode).trim(), item);
  }
  const skus = new Set(bySku.keys());
  const names = new Set(byName.keys());
  const barcodes = new Set(byBarcode.keys());
  const toCreate = [];
  const duplicates = [];
  const invalid = [];
  const unitChanges = [];
  const changed = new Set();
  for (const row of rows) {
    const sku = String(row.sku || "").trim().toUpperCase();
    const name = nameKey(row.name);
    const barcode = String(row.barcode || "").trim();
    const existing = byName.get(name) || bySku.get(sku) || (barcode ? byBarcode.get(barcode) : null);
    if (existing) {
      duplicates.push(row);
      const to = row.unit;
      if (row.unitFromFile && existing.id && !changed.has(existing.id) && existing.itemType !== "service"
        && String(existing.unit || "").toLowerCase() !== String(to || "").toLowerCase()
        && String(existing.packContainsUnit || "").toLowerCase() !== String(to || "").toLowerCase()) {
        changed.add(existing.id);
        unitChanges.push({ item: existing, from: existing.unit || "Nos", to });
      }
      continue;
    }
    const message = validateItemForm(row);
    if (message) {
      invalid.push({ ...row, error: message });
      continue;
    }
    if (skus.has(sku) || (name && names.has(name)) || (barcode && barcodes.has(barcode))) {
      duplicates.push(row);
      continue;
    }
    skus.add(sku);
    if (name) names.add(name);
    if (barcode) barcodes.add(barcode);
    toCreate.push(row);
  }
  return { toCreate, duplicates, invalid, unitChanges };
}
