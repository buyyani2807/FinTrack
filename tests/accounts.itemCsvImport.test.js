import test from "node:test";
import assert from "node:assert/strict";
import { findItemHeaderRow, gstRateIn, mapItemColumns, parseItemCsv, planItemImport, skuFromName, tallyStockItemsToRows, unitFor } from "../src/features/accounts/io/itemCsvImport.js";
import { isTallyXml, readTallyStockItems } from "../src/features/accounts/model/importReaders.js";

test("skuFromName builds a stable uppercase code", () => {
  assert.equal(skuFromName("Toor Dal 1kg"), "TOOR-DAL-1KG");
});

test("MyFinTracker template columns still parse", () => {
  const rows = parseItemCsv([
    "Name,SKU,Unit,Selling price,Purchase price,GST %,Opening stock",
    "Rice,RICE-1,Kg,60,50,5,10",
  ].join("\n"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "Rice");
  assert.equal(rows[0].sku, "RICE-1");
  assert.equal(rows[0].unit, "Kg");
  assert.equal(rows[0].sellingPrice, "60");
  assert.equal(rows[0].openingStock, "10");
});

test("Focus / generic POS headers map without renaming the file", () => {
  const rows = parseItemCsv([
    "Menu Name,Item ID,Report Group,Price,Unit,Barcode,Tax",
    "Toor Dal,TD01,Staples,125,Kg,8901001,5%",
  ].join("\n"));
  assert.equal(rows[0].name, "Toor Dal");
  assert.equal(rows[0].sku, "TD01");
  assert.equal(rows[0].categoryName, "Staples");
  assert.equal(rows[0].sellingPrice, "125");
  assert.equal(rows[0].unit, "Kg");
  assert.equal(rows[0].barcode, "8901001");
  assert.equal(rows[0].gstRate, "5");
});

test("missing SKU falls back to barcode then name", () => {
  const withBarcode = parseItemCsv("Item Name,Barcode\nSugar,8902002\n");
  assert.equal(withBarcode[0].sku, "8902002");
  const withNameOnly = parseItemCsv("Product Name,Sale Rate\nBesan,80\n");
  assert.equal(withNameOnly[0].sku, "BESAN");
  assert.equal(withNameOnly[0].sellingPrice, "80");
});

test("planItemImport skips existing SKUs", () => {
  const rows = parseItemCsv("Name,SKU\nA,A1\nB,B1\n");
  const plan = planItemImport(rows, [{ sku: "A1" }]);
  assert.deepEqual(plan.toCreate.map(row => row.sku), ["B1"]);
  assert.equal(plan.duplicates.length, 1);
});

test("report-style exports: title rows above the header are skipped and totals dropped", () => {
  const rows = parseItemCsv([
    "Sri Balaji Traders",
    "Item Details Report,,,,,",
    "Date: 01/12/2026,,,,,",
    "",
    "Item name*,Item code,HSN,Sale price,Purchase price,Opening stock quantity,Minimum stock quantity,Tax Rate,Base Unit,Category",
    "Toor Dal 1kg,TD1,0713,\"₹1,250.00\",1100,40,5,GST@5%,KILOGRAMS (Kg),Pulses",
    "Soap,,3401,35,28,100,10,IGST@18%,PIECES (Pcs),",
    "Total,,,,,140,,,,",
  ].join("\n"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Toor Dal 1kg");
  assert.equal(rows[0].sku, "TD1");
  assert.equal(rows[0].sellingPrice, "1250");
  assert.equal(rows[0].purchasePrice, "1100");
  assert.equal(rows[0].openingStock, "40");
  assert.equal(rows[0].reorderLevel, "5");
  assert.equal(rows[0].gstRate, "5");
  assert.equal(rows[0].unit, "Kg");
  assert.equal(rows[0].hsnSac, "0713");
  assert.equal(rows[0].categoryName, "Pulses");
  assert.equal(rows[1].sku, "SOAP");
  assert.equal(rows[1].gstRate, "18");
  assert.equal(rows[1].unit, "Piece");
});

test("Zoho-style columns: Rate, Usage unit, Product Type, opening value gives a rate", () => {
  const rows = parseItemCsv([
    "Item Name,SKU,Rate,Purchase Rate,Usage unit,Product Type,Item Type,Intra State Tax Rate,HSN/SAC,Opening Stock,Opening Stock Value,Reorder Point",
    "Cable 1m,CB1,199,120,pcs,goods,Inventory,18,8544,10,1200,2",
    "Installation,INST,500,,hrs,service,Sales,18,9987,,,",
  ].join("\n"));
  assert.equal(rows[0].sellingPrice, "199");
  assert.equal(rows[0].purchasePrice, "120");
  assert.equal(rows[0].unit, "Piece");
  assert.equal(rows[0].openingRate, "120");
  assert.equal(rows[0].reorderLevel, "2");
  assert.equal(rows[1].itemType, "service");
  assert.equal(rows[1].unit, "Hour");
});

test("columns are not shared between fields (Unit Price is a price, not a unit)", () => {
  const mapping = mapItemColumns(["Product", "Unit Price", "Purchase Rate", "Tax %", "Stock Value", "Qty"]);
  assert.equal(mapping.name, 0);
  assert.equal(mapping.sellingPrice, 1);
  assert.equal(mapping.unit, -1);
  assert.equal(mapping.purchasePrice, 2);
  assert.equal(mapping.gstRate, 3);
  assert.equal(mapping.openingValue, 4);
  assert.equal(mapping.openingStock, 5);
});

test("GST text and units seen in other apps", () => {
  assert.equal(gstRateIn("CGST 9% + SGST 9%"), "18");
  assert.equal(gstRateIn("Exempted"), "0");
  assert.equal(gstRateIn("GST@0.25%"), "0.25");
  assert.equal(unitFor("BAGS (Bag)"), "Bag");
  assert.equal(unitFor("ltrs"), "Litre");
  assert.equal(unitFor("Sachet"), "Sachet");
});

test("findItemHeaderRow picks the header, not the title", () => {
  const found = findItemHeaderRow([["Stock Summary"], ["Item Name", "Qty", "Rate"], ["Rice", "5", "60"]]);
  assert.equal(found.index, 1);
});

test("planItemImport treats the same name or barcode as an existing item", () => {
  const rows = parseItemCsv("Item Name,Barcode\nToor Dal,111\nSugar,222\nRice,333\ntoor  dal,\n");
  const plan = planItemImport(rows, [{ name: "SUGAR", sku: "S-01" }, { name: "Basmati", sku: "B1", barcode: "333" }]);
  assert.deepEqual(plan.toCreate.map(row => row.name), ["Toor Dal"]);
  assert.equal(plan.duplicates.length, 3);
});

test("Tally Masters XML stock items become item rows", () => {
  const xml = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE>
  <STOCKITEM NAME="Cement 50kg" RESERVEDNAME="">
    <PARENT>Building Material</PARENT><BASEUNITS>Bag</BASEUNITS>
    <OPENINGBALANCE> 100 Bag</OPENINGBALANCE><OPENINGVALUE>-34000.00</OPENINGVALUE><OPENINGRATE>340.00/Bag</OPENINGRATE>
    <GSTDETAILS.LIST><HSNCODE>2523</HSNCODE><STATEWISEDETAILS.LIST>
      <RATEDETAILS.LIST><GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD><GSTRATE> 14</GSTRATE></RATEDETAILS.LIST>
      <RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> 28</GSTRATE></RATEDETAILS.LIST>
    </STATEWISEDETAILS.LIST></GSTDETAILS.LIST>
    <STANDARDPRICELIST.LIST><DATE>20260401</DATE><RATE>420.00/Bag</RATE></STANDARDPRICELIST.LIST>
    <LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>Cement 50kg</NAME><NAME>CEM50</NAME></NAME.LIST></LANGUAGENAME.LIST>
  </STOCKITEM>
  <STOCKITEM NAME="Labour"><PARENT>&#4; Primary</PARENT><BASEUNITS>Nos</BASEUNITS></STOCKITEM>
  </TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  assert.ok(isTallyXml(xml));
  const rows = tallyStockItemsToRows(readTallyStockItems(xml));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Cement 50kg");
  assert.equal(rows[0].sku, "CEM50");
  assert.equal(rows[0].categoryName, "Building Material");
  assert.equal(rows[0].unit, "Bag");
  assert.equal(rows[0].openingStock, "100");
  assert.equal(rows[0].openingRate, "340");
  assert.equal(rows[0].gstRate, "28");
  assert.equal(rows[0].hsnSac, "2523");
  assert.equal(rows[0].sellingPrice, "420");
  assert.equal(rows[1].categoryName, "");
  assert.equal(rows[1].sku, "LABOUR");
});

test("a brand or category that only repeats the item name is left blank", () => {
  const rows = parseItemCsv("Item Name,Brand,Category\n5 STAR RICE,5 star rice,5 STAR RICE\nSoap,Lux,Bath\n");
  assert.equal(rows[0].brand, "");
  assert.equal(rows[0].categoryName, "");
  assert.equal(rows[1].brand, "Lux");
  assert.equal(rows[1].categoryName, "Bath");
});

test("stock summary reports: unit inside the quantity is used when there is no Unit column", () => {
  const rows = parseItemCsv([
    "[RUCHI RICE MART GODOWN] Stock Summary Report",
    "Name,Item Code,Item Category Name,Selling Price,Purchase Price,Stock Quantity,Stock Value",
    "AAVALU MOTA LOOSE,14,KIRANA,60.0,37.0,12.5 KGS,462.5",
    "ATTA 1 KG PKT,20,KIRANA,55.0,48.0,3.0 PCS,144.0",
    "SUGAR LOOSE,21,KIRANA,44.0,40.0,-2.0 KGS,0.0",
    "SALT,22,KIRANA,20,18,7,",
  ].join("\n"));
  assert.equal(rows[0].unit, "Kg");
  assert.equal(rows[0].openingStock, "12.5");
  assert.equal(rows[0].openingRate, "37");
  assert.equal(rows[1].unit, "Piece");
  assert.equal(rows[1].openingStock, "3");
  assert.equal(rows[2].openingStock, "0");
  assert.equal(rows[2].unit, "Kg");
  assert.equal(rows[3].unit, "Nos");
  const plan = planItemImport(rows, []);
  assert.equal(plan.invalid.length, 0);
});

test("planItemImport offers unit fixes for existing items when the file has a unit", () => {
  const rows = parseItemCsv("Name,Stock Quantity\nAAVALU MOTA LOOSE,12 KGS\nATTA PKT,3 PCS\nSALT,7\nNEW ITEM,1.5 KGS\n");
  const existing = [
    { id: "a", name: "Aavalu Mota Loose", sku: "AAVALU", unit: "Nos", itemType: "product" },
    { id: "b", name: "ATTA PKT", sku: "ATTA", unit: "Piece", itemType: "product" },
    { id: "c", name: "SALT", sku: "SALT", unit: "Kg", itemType: "product" },
  ];
  const plan = planItemImport(rows, existing);
  assert.deepEqual(plan.toCreate.map(row => row.name), ["NEW ITEM"]);
  assert.equal(plan.duplicates.length, 3);
  assert.deepEqual(plan.unitChanges.map(change => [change.item.id, change.from, change.to]), [["a", "Nos", "Kg"]]);
});
