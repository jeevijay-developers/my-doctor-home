import { describe, expect, it } from "vitest";
import type { ImportRow } from "@/lib/pharmacyCsv";
import {
  compareFigures, computeControlTotals, diffStock, diffToCsv, evaluateReadiness, expectedImport, itemMatchKey,
  parseFigure, reconcileImport, valuesMatch, type DbBatch,
} from "./migrationTools";

let line = 1;
const row = (o: Partial<ImportRow> = {}): ImportRow => ({
  line: line++, name: "Paracetamol 500", genericName: null, brandName: null, strength: null, form: "tablet",
  manufacturer: null, hsnCode: null, scheduleClass: "none", unitOfMeasure: "unit", packSize: 10, packSizeAssumed: false,
  batchNumber: "B1", expiryDate: "2027-03-15", mrp: 50, openingStockQty: 10, costPrice: 30, costPriceAssumed: false, ...o,
});
const dbb = (o: Partial<DbBatch> = {}): DbBatch => ({
  id: "id-" + Math.random().toString(36).slice(2), item_name: "Paracetamol 500", strength: null, form: "tablet",
  batch_number: "B1", expiry_date: "2027-03-15", mrp: 50, stock_qty: 10, ...o,
});

describe("computeControlTotals", () => {
  it("counts rows, distinct items, batches, quantity and both values", () => {
    const t = computeControlTotals([
      row({ batchNumber: "B1", openingStockQty: 10, mrp: 50, costPrice: 30 }),
      row({ batchNumber: "B2", openingStockQty: 5, mrp: 60, costPrice: 40 }),
      row({ name: "Amoxicillin", batchNumber: null, openingStockQty: 0, expiryDate: null, mrp: null, costPrice: null }),
    ]);
    expect(t).toMatchObject({ itemRows: 3, distinctItems: 2, batches: 2, stockRows: 2, totalQty: 15, valueMrp: 800, valueCost: 500, costAssumedRows: 0 });
  });

  it("uses MRP for rows without a cost and says how many", () => {
    const t = computeControlTotals([row({ costPrice: null, costPriceAssumed: true, openingStockQty: 4, mrp: 25 })]);
    expect(t.valueCost).toBe(100);
    expect(t.costAssumedRows).toBe(1);
  });

  it("flags a repeated item + batch: the database keeps only the first", () => {
    const t = computeControlTotals([row({ openingStockQty: 10 }), row({ openingStockQty: 7 })]);
    expect(t).toMatchObject({ totalQty: 17, repeatedRows: 1, repeatedQty: 7, batches: 1 });
    expect(t.importable).toMatchObject({ items: 1, batches: 1, qty: 10 });
  });
});

describe("expectedImport (mirrors the import RPC)", () => {
  it("makes later batches of the same item extra batches", () => {
    const e = expectedImport([row({ batchNumber: "B1" }), row({ batchNumber: "B2" }), row({ name: "Other", batchNumber: "X" })]);
    expect(e.items).toBe(2);
    expect(e.batches.map((b) => b.batchNumber)).toEqual(["B1", "B2", "X"]);
  });
  it("lets a stockless first row introduce the item and later rows add batches", () => {
    const e = expectedImport([row({ batchNumber: null, openingStockQty: 0, expiryDate: null, mrp: null }), row({ batchNumber: "B9" })]);
    expect(e.batches.map((b) => b.batchNumber)).toEqual(["B9"]);
  });
});

describe("figures typed from the old software", () => {
  it("reads Indian formatting and blanks", () => {
    expect(parseFigure("1,23,456.50")).toBe(123456.5);
    expect(parseFigure("Rs. 1500")).toBe(1500);
    expect(parseFigure("₹ 99")).toBe(99);
    expect(parseFigure("  ")).toBeNull();
    expect(parseFigure("abc")).toBeNaN();
  });
  it("counts must match exactly; money within Rs 1 or 0.1%", () => {
    expect(valuesMatch("items", 100, 100)).toBe(true);
    expect(valuesMatch("items", 100, 101)).toBe(false);
    expect(valuesMatch("qty", 1000, 1001)).toBe(false);
    expect(valuesMatch("value", 500, 500.9)).toBe(true);
    expect(valuesMatch("value", 100000, 100090)).toBe(true); // 0.09%
    expect(valuesMatch("value", 100000, 100200)).toBe(false); // 0.2%
    expect(valuesMatch("value", 100, 102)).toBe(false);
  });
  it("only compares the figures that were typed, on the chosen value basis", () => {
    const t = computeControlTotals([row({ openingStockQty: 10, mrp: 50, costPrice: 30 })]);
    expect(compareFigures(t, {}, "cost")).toEqual([]);
    const c = compareFigures(t, { items: 1, qty: 11, value: 300 }, "cost");
    expect(c.map((x) => [x.key, x.status])).toEqual([["items", "match"], ["qty", "mismatch"], ["value", "match"]]);
    expect(compareFigures(t, { value: 300 }, "mrp")[0]).toMatchObject({ status: "mismatch", fileValue: 500, label: "Stock value at MRP" });
  });
});

describe("reconcileImport", () => {
  const rows = [row({ batchNumber: "B1", openingStockQty: 10 }), row({ batchNumber: "B2", openingStockQty: 5 }), row({ name: "Amox", batchNumber: "A1", openingStockQty: 20, mrp: 10 })];

  it("reconciles when every batch landed", () => {
    const now = [dbb({ batch_number: "B1" }), dbb({ batch_number: "B2", stock_qty: 5 }), dbb({ item_name: "Amox", batch_number: "A1", stock_qty: 20, mrp: 10 })];
    const r = reconcileImport(rows, now, new Set());
    expect(r.allReconciled).toBe(true);
    expect(r.lines.every((l) => l.match)).toBe(true);
  });

  it("ignores batches that were there before and reports skipped existing items", () => {
    const old = dbb({ item_name: "Amox", batch_number: "A1", stock_qty: 99, mrp: 10 });
    const now = [dbb({ batch_number: "B1" }), dbb({ batch_number: "B2", stock_qty: 5 }), old];
    const r = reconcileImport(rows, now, new Set([old.id]));
    expect(r.allReconciled).toBe(false);
    expect(r.skippedExistingBatches).toBe(1);
    expect(r.skippedExistingQty).toBe(20);
    expect(r.lines.find((l) => l.label === "Total quantity")).toMatchObject({ file: 35, database: 15, match: false });
  });

  it("reports repeats that were dropped", () => {
    const withRepeat = [...rows, row({ batchNumber: "B1", openingStockQty: 3 })];
    const now = [dbb({ batch_number: "B1" }), dbb({ batch_number: "B2", stock_qty: 5 }), dbb({ item_name: "Amox", batch_number: "A1", stock_qty: 20, mrp: 10 })];
    const r = reconcileImport(withRepeat, now, new Set());
    expect(r).toMatchObject({ repeatedRows: 1, repeatedQty: 3, allReconciled: false });
  });
});

describe("diffStock", () => {
  it("finds missing items, extra items, quantity and expiry differences", () => {
    const old = [
      row({ name: "Paracetamol 500", batchNumber: "B1", openingStockQty: 10 }),
      row({ name: "Paracetamol 500", batchNumber: "B2", openingStockQty: 8, expiryDate: "2027-06-30" }),
      row({ name: "Only Old", batchNumber: "O1", openingStockQty: 4 }),
      row({ name: "Amoxicillin", batchNumber: "A1", openingStockQty: 6, expiryDate: "2028-01-31" }),
    ];
    const db = [
      dbb({ batch_number: "B1", stock_qty: 10 }),
      dbb({ batch_number: "B2", stock_qty: 7, expiry_date: "2027-06-30" }),
      dbb({ item_name: "Only Doctylia", batch_number: "D1", stock_qty: 3 }),
      dbb({ item_name: "Amoxicillin", batch_number: "A1", stock_qty: 6, expiry_date: "2028-02-29" }),
      dbb({ batch_number: "B3", stock_qty: 2 }),
    ];
    const { rows, summary } = diffStock(old, db);
    expect(summary).toMatchObject({ itemsMissing: 1, itemsOnly: 1, batchQtyDiffs: 1, batchesOnly: 1, batchesMissing: 0, expiryMismatches: 1, matchedBatches: 2 });
    expect(summary.qtyDifferenceCount).toBe(4);
    const q = rows.find((r) => r.kind === "batch_qty");
    expect(q).toMatchObject({ batch: "B2", oldQty: 8, dbQty: 7, diff: -1 });
    expect(rows.find((r) => r.kind === "expiry")).toMatchObject({ item: "Amoxicillin", oldExpiry: "2028-01-31", dbExpiry: "2028-02-29" });
  });

  it("matches batch numbers ignoring case and spacing, and sums repeated old rows", () => {
    const old = [row({ batchNumber: "ab 12", openingStockQty: 4 }), row({ batchNumber: "AB  12", openingStockQty: 6 })];
    const { summary } = diffStock(old, [dbb({ batch_number: "AB 12", stock_qty: 10 })]);
    expect(summary.qtyDifferenceCount).toBe(0);
    expect(summary.matchedBatches).toBe(1);
  });

  it("ignores zero-stock batches on both sides", () => {
    const { summary } = diffStock([row({ openingStockQty: 0, batchNumber: null })], [dbb({ stock_qty: 0 })]);
    expect(summary).toMatchObject({ oldItems: 0, qtyDifferenceCount: 0 });
  });

  it("pairs an item whose strength sits in the name on one side only", () => {
    const old = [row({ name: "Paracetamol 500mg", strength: null, form: "tablet", batchNumber: "B1", openingStockQty: 10 })];
    const db = [dbb({ item_name: "Paracetamol", strength: "500mg", batch_number: "B1", stock_qty: 10 })];
    const { summary } = diffStock(old, db);
    expect(summary).toMatchObject({ looseMatched: 1, itemsMissing: 0, itemsOnly: 0, qtyDifferenceCount: 0 });
  });

  it("uses the importer's identity: name, strength and form (not manufacturer)", () => {
    expect(itemMatchKey("  Paracetamol  500 ", " 500mg", "Tablet")).toBe(itemMatchKey("paracetamol 500", "500mg", "tablet"));
    expect(itemMatchKey("A", null, "tablet")).not.toBe(itemMatchKey("A", null, "syrup"));
  });

  it("handles a 5,000-row closing stock quickly", () => {
    const old: ImportRow[] = [];
    const db: DbBatch[] = [];
    for (let i = 0; i < 5000; i++) {
      old.push(row({ name: `Item ${i}`, batchNumber: `B${i}`, openingStockQty: 10 }));
      db.push(dbb({ item_name: `Item ${i}`, batch_number: `B${i}`, stock_qty: i % 100 === 0 ? 9 : 10 }));
    }
    const t0 = performance.now();
    const { summary } = diffStock(old, db);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(summary).toMatchObject({ batchQtyDiffs: 50, matchedBatches: 4950, itemsMissing: 0, itemsOnly: 0 });
  });

  it("writes a CSV with one line per difference", () => {
    const { rows } = diffStock([row({ openingStockQty: 5 })], [dbb({ stock_qty: 4 })]);
    const csv = diffToCsv(rows);
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv).toMatch(/^Difference,Item,/);
    expect(csv).toMatch(/Quantity differs,Paracetamol 500,,tablet,B1,5,4,-1,/);
  });
});

describe("evaluateReadiness", () => {
  const ok = { comparison: { qtyDifferenceCount: 0, expiryMismatches: 0, at: new Date() }, gstMissing: 0, licence: { required: true, number: "KA-123", expiry: "2030-01-01" }, today: "2026-12-04" };
  it("passes when everything is in order", () => {
    expect(evaluateReadiness(ok).allPass).toBe(true);
  });
  it("fails without a comparison, with quantity differences, missing GST or a missing/expired licence", () => {
    expect(evaluateReadiness({ ...ok, comparison: null }).checks[0].status).toBe("fail");
    expect(evaluateReadiness({ ...ok, comparison: { ...ok.comparison, qtyDifferenceCount: 2 } }).checks[0].detail).toMatch(/2 quantity differences/);
    expect(evaluateReadiness({ ...ok, gstMissing: 3 }).checks[1].status).toBe("fail");
    expect(evaluateReadiness({ ...ok, licence: { required: true, number: null, expiry: null } }).checks[2].status).toBe("fail");
    expect(evaluateReadiness({ ...ok, licence: { required: true, number: "X", expiry: "2026-01-01" } }).checks[2].detail).toMatch(/expired/);
  });
  it("does not need a licence for a doctor dispensary, and reports unreadable checks as unknown", () => {
    expect(evaluateReadiness({ ...ok, licence: { required: false, number: null, expiry: null } }).allPass).toBe(true);
    const r = evaluateReadiness({ ...ok, gstMissing: null, licence: null });
    expect(r.checks.map((c) => c.status)).toEqual(["pass", "unknown", "unknown"]);
    expect(r.allPass).toBe(false);
  });
});
