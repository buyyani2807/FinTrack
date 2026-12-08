import test from "node:test";
import assert from "node:assert/strict";
import { dismissRestock, restockDismissed, restockGroups, restockSummary, stockFilterIds } from "../src/features/accounts/model/restockAlert.js";

const items = [
  { id: "rice", name: "Rice", itemType: "product", reorderLevel: 5 },        // sold out
  { id: "dal", name: "Toor Dal", itemType: "product", reorderLevel: 10 },    // 2 left of 10
  { id: "oil", name: "Oil", itemType: "product", reorderLevel: 10 },         // 8 left of 10
  { id: "salt", name: "Salt", itemType: "product", reorderLevel: 0 },        // plenty
  { id: "jam", name: "Fruit jam", itemType: "product", reorderLevel: 0 },    // never stocked
  { id: "old", name: "Old item", itemType: "product", isActive: false },     // inactive
  { id: "svc", name: "Delivery", itemType: "service" },
];
const stockByItem = { rice: 0, dal: 2, oil: 8, salt: 40, jam: 0, old: 0, svc: null };
const movements = [
  { itemId: "rice", quantityDelta: 10 }, { itemId: "rice", quantityDelta: -10 },
  { itemId: "dal", quantityDelta: 2 }, { itemId: "oil", quantityDelta: 8 }, { itemId: "salt", quantityDelta: 40 },
];

test("out of stock, running low (most urgent first), never-stocked kept apart", () => {
  const groups = restockGroups(items, stockByItem, movements);
  assert.deepEqual(groups.out.map(i => i.id), ["rice"]);
  assert.deepEqual(groups.low.map(i => i.id), ["dal", "oil"]);
  assert.deepEqual(groups.neverStocked.map(i => i.id), ["jam"]);
  assert.deepEqual(groups.urgent.map(i => i.id), ["rice", "dal", "oil"]);
  assert.equal(restockSummary(groups), "3 items need restocking · 1 out of stock · 2 running low");
});

test("opening stock counts as stock history", () => {
  const groups = restockGroups([{ id: "x", name: "X", itemType: "product", openingStock: 5 }], { x: 0 }, []);
  assert.deepEqual(groups.out.map(i => i.id), ["x"]);
});

test("Stock filter ids", () => {
  const groups = restockGroups(items, stockByItem, movements);
  assert.equal(stockFilterIds(groups, "all"), null);
  assert.deepEqual([...stockFilterIds(groups, "restock")], ["rice", "dal", "oil"]);
  assert.deepEqual([...stockFilterIds(groups, "never")], ["jam"]);
});

test("hide for today: back tomorrow, or when another item needs restocking", () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  dismissRestock(["rice", "dal"], "2026-12-08", storage);
  assert.equal(restockDismissed(["rice", "dal"], "2026-12-08", storage), true);
  assert.equal(restockDismissed(["dal"], "2026-12-08", storage), true);
  assert.equal(restockDismissed(["rice", "dal", "oil"], "2026-12-08", storage), false);
  assert.equal(restockDismissed(["rice", "dal"], "2026-12-09", storage), false);
});

test("row badge matches the alert", async () => {
  const { itemStockBadge } = await import("../src/features/accounts/model/restockAlert.js");
  const groups = restockGroups(items, stockByItem, movements);
  const label = id => itemStockBadge(items.find(item => item.id === id), groups).label;
  assert.equal(label("rice"), "Out of stock");
  assert.equal(label("dal"), "Low stock");
  assert.equal(label("jam"), "Not stocked yet");
  assert.equal(label("salt"), "Active");
  assert.equal(label("old"), "Inactive");
});
