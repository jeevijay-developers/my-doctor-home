import { describe, expect, it } from "vitest";
import {
  ADJUST_REASONS, applyBatchFilters, applyStockFilters, batchesToCsv, buildAdjustReason, csvCell, deltaFromCount, movementLabel,
  reorderToCsv, reorderPrefill, shortfall, stockToCsv, type BatchRow, type StockRow,
} from "./inventoryList";

/** Records the filter calls a helper makes so the query it builds can be asserted. */
function recorder() {
  const calls: unknown[][] = [];
  const q: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["or", "eq", "gt", "in", "order"]) q[m] = (...a) => { calls.push([m, ...a]); return q; };
  return { q, calls };
}

const stock = (o: Partial<StockRow> = {}): StockRow => ({
  doctor_id: "d", item_id: "i", name: "Dolo", strength: "650mg", form: "tablet", is_active: true, reorder_level: 30, reorder_qty: 0,
  max_stock_level: null, barcode: null, suggested_order_qty: 20,
  sellable_qty: 10, expired_qty: 0, batch_count: 1, has_batches: true, nearest_expiry: "2027-01-31", expiring_30_qty: 0, expiring_90_qty: 0,
  value_mrp: 100, value_cost: 60, expired_value_cost: 0, is_low_stock: true, is_out_of_stock: false, ...o,
});

describe("applyStockFilters", () => {
  it("defaults to items with anything on hand", () => {
    const { q, calls } = recorder();
    applyStockFilters(q, { search: "", filter: "onhand", sort: "name" });
    expect(calls).toEqual([["or", "sellable_qty.gt.0,expired_qty.gt.0"]]);
  });
  it("maps each filter to its column", () => {
    for (const [filter, expected] of [["low", ["eq", "is_low_stock", true]], ["out", ["eq", "is_out_of_stock", true]], ["expiring", ["gt", "expiring_90_qty", 0]], ["expired", ["gt", "expired_qty", 0]]] as const) {
      const { q, calls } = recorder();
      applyStockFilters(q, { search: "", filter, sort: "name" });
      expect(calls).toEqual([expected]);
    }
    const { q, calls } = recorder();
    applyStockFilters(q, { search: "", filter: "all", sort: "name" });
    expect(calls).toEqual([]);
  });
  it("searches name or barcode in one or()", () => {
    const { q, calls } = recorder();
    applyStockFilters(q, { search: "8901", filter: "all", sort: "name" });
    expect(calls).toEqual([["or", "name.ilike.%8901%,barcode.ilike.%8901%"]]);
  });
  it("strips characters that would break the filter syntax out of the search", () => {
    const { q, calls } = recorder();
    applyStockFilters(q, { search: "dolo),name.eq.x%", filter: "all", sort: "name" });
    expect(calls).toEqual([["or", "name.ilike.%dolo name.eq.x%,barcode.ilike.%dolo name.eq.x%"]]);
  });
});

describe("applyBatchFilters", () => {
  it("hides empty batches unless asked and narrows by item and status", () => {
    const a = recorder();
    applyBatchFilters(a.q, { search: "", status: "all", showEmpty: false, itemId: null });
    expect(a.calls).toEqual([["gt", "stock_qty", 0]]);
    const b = recorder();
    applyBatchFilters(b.q, { search: "x1", status: "expiring", showEmpty: true, itemId: "i9" });
    expect(b.calls).toEqual([["or", "item_name.ilike.%x1%,batch_number.ilike.%x1%"], ["eq", "item_id", "i9"], ["in", "expiry_status", ["critical", "warning"]]]);
    const c = recorder();
    applyBatchFilters(c.q, { search: "", status: "expired", showEmpty: false, itemId: null });
    expect(c.calls).toContainEqual(["eq", "expiry_status", "expired"]);
  });
});

describe("adjustment helpers", () => {
  it("builds the reason from a preset and a note", () => {
    expect(buildAdjustReason("Damaged or broken", "")).toEqual({ ok: true, reason: "Damaged or broken" });
    expect(buildAdjustReason("Lost or missing", " box 3 ")).toEqual({ ok: true, reason: "Lost or missing: box 3" });
  });
  it("needs a note for Other and caps the length", () => {
    expect(buildAdjustReason("Other", " ").ok).toBe(false);
    expect(buildAdjustReason("Other", "ab").ok).toBe(false);
    expect(buildAdjustReason("Other", "found extra").ok).toBe(true);
    expect(buildAdjustReason(ADJUST_REASONS[0], "x".repeat(190)).ok).toBe(false);
  });
  it("turns a physical count into a change", () => {
    expect(deltaFromCount(20, 15)).toBe(-5);
    expect(deltaFromCount(20, 25.5)).toBe(5.5);
    expect(deltaFromCount(0.1 + 0.2, 0)).toBe(-0.3);
  });
});

describe("reorder helpers", () => {
  it("computes the shortfall below the reorder level, never negative", () => {
    expect(shortfall(stock({ reorder_level: 30, sellable_qty: 10 }))).toBe(20);
    expect(shortfall(stock({ reorder_level: 5, sellable_qty: 9 }))).toBe(0);
  });
  it("builds the purchase-order prefill from the server's suggested quantities, skipping zeros", () => {
    expect(reorderPrefill([
      stock({ item_id: "a", suggested_order_qty: 20 }),
      stock({ item_id: "b", suggested_order_qty: 0 }),
      stock({ item_id: "c", suggested_order_qty: 5.5 }),
    ])).toEqual({ source: "reorder", lines: [{ itemId: "a", qty: 20 }, { itemId: "c", qty: 5.5 }] });
  });
});

describe("movementLabel", () => {
  it("names every movement type and falls back for unknown ones", () => {
    expect(movementLabel("expiry_writeoff")).toBe("Expired stock written off");
    expect(movementLabel("grn_receipt")).toBe("Received from supplier");
    expect(movementLabel("new_kind")).toBe("new kind");
  });
});

describe("CSV export", () => {
  it("quotes cells and defuses spreadsheet formulas but keeps real negative numbers", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
  });
  it("only includes cost when allowed", () => {
    expect(stockToCsv([stock()], false).split("\r\n")[0]).not.toContain("cost");
    const withCost = stockToCsv([stock()], true).split("\r\n");
    expect(withCost[0]).toContain("Stock value (cost)");
    expect(withCost[1]).toContain("Dolo 650mg");
    expect(withCost[1]).toContain("Low stock");
    expect(withCost[0]).toContain("Barcode");
    const lines = stockToCsv([stock({ barcode: "890123", max_stock_level: 100 })], false).split("\r\n");
    expect(lines[0]).toContain("Max level");
    expect(lines[1]).toContain(",100,890123,");
  });
  it("writes reorder and batch files", () => {
    expect(reorderToCsv([stock()]).split("\r\n")[1]).toBe("Dolo 650mg,10,30,,20,20,,0");
    const b: BatchRow = { id: "b", doctor_id: "d", item_id: "i", item_name: "=Evil", strength: null, form: null, item_is_active: true, batch_number: "B1", expiry_date: "2026-01-01", mrp: 5, stock_qty: 3, shelf_location: null, created_at: "", days_to_expiry: -2, expiry_status: "expired" };
    expect(batchesToCsv([b]).split("\r\n")[1]).toBe("'=Evil,B1,2026-01-01,-2,expired,3,5,");
  });
});
