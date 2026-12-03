import { describe, expect, it } from "vitest";
import {
  applyCatalogFilters,
  catalogErrorMessage,
  DEFAULT_FILTERS,
  emptyCatalogForm,
  formatIsoDate,
  gstLabel,
  rowToForm,
  sanitizeSearch,
  toUpsertArgs,
  validateCatalogForm,
  type CatalogRow,
} from "./catalogList";

// Records the calls a filter chain makes so the filters can be checked without a database.
function recorder() {
  const calls: unknown[][] = [];
  const q: Record<string, unknown> = {};
  for (const m of ["or", "eq", "is"]) q[m] = (...args: unknown[]) => { calls.push([m, ...args]); return q; };
  return { q, calls };
}

describe("sanitizeSearch", () => {
  it("removes characters that would change the filter's structure", () => {
    expect(sanitizeSearch('para,cetamol)(  "500%_*')).toBe("para cetamol 500");
  });
  it("collapses whitespace, trims and caps length", () => {
    expect(sanitizeSearch("  a   b  ")).toBe("a b");
    expect(sanitizeSearch("x".repeat(200))).toHaveLength(80);
  });
  it("turns a hostile string into harmless words", () => {
    expect(sanitizeSearch("x),is_active.eq.false,(y")).toBe("x is active.eq.false y");
  });
});

describe("applyCatalogFilters", () => {
  it("applies nothing but the default status for default filters", () => {
    const { q, calls } = recorder();
    applyCatalogFilters(q, DEFAULT_FILTERS);
    expect(calls).toEqual([["eq", "is_active", true]]);
  });
  it("searches six columns (incl. barcode) with one or() and applies every filter", () => {
    const { q, calls } = recorder();
    applyCatalogFilters(q, {
      ...DEFAULT_FILTERS, search: "dolo", form: "tablet", schedule: "h1", status: "inactive", gst: "missing", lowStockOnly: true,
    });
    const or = calls.find((c) => c[0] === "or")![1] as string;
    expect(or.split(",")).toHaveLength(6);
    expect(or).toContain("barcode.ilike.%dolo%");
    expect(or).toContain("name.ilike.%dolo%");
    expect(calls).toContainEqual(["eq", "form", "tablet"]);
    expect(calls).toContainEqual(["eq", "schedule_class", "h1"]);
    expect(calls).toContainEqual(["eq", "is_active", false]);
    expect(calls).toContainEqual(["is", "gst_rate", null]);
    expect(calls).toContainEqual(["eq", "is_low_stock", true]);
  });
  it("filters items without a barcode", () => {
    const { q, calls } = recorder();
    applyCatalogFilters(q, { ...DEFAULT_FILTERS, missingBarcode: true });
    expect(calls).toContainEqual(["is", "barcode", null]);
  });
  it("does not filter status when showing all", () => {
    const { q, calls } = recorder();
    applyCatalogFilters(q, { ...DEFAULT_FILTERS, status: "all" });
    expect(calls).toEqual([]);
  });
});

describe("validateCatalogForm", () => {
  const ok = () => ({ ...emptyCatalogForm("2026-12-03"), name: "Paracetamol 500" });
  it("accepts a normal form", () => expect(validateCatalogForm(ok())).toEqual({}));
  it("requires a name and caps it at 120", () => {
    expect(validateCatalogForm({ ...ok(), name: "  " }).name).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), name: "x".repeat(121) }).name).toMatch(/120/);
  });
  it("needs a positive pack size and non-negative reorder numbers", () => {
    expect(validateCatalogForm({ ...ok(), packSize: "0" }).packSize).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), packSize: "abc" }).packSize).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), reorderLevel: "-1" }).reorderLevel).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), reorderQty: "-5" }).reorderQty).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), reorderLevel: "" }).reorderLevel).toBeUndefined();
  });
  it("checks the HSN code only when given", () => {
    expect(validateCatalogForm({ ...ok(), hsnCode: "3004" }).hsnCode).toBeUndefined();
    expect(validateCatalogForm({ ...ok(), hsnCode: "30049099" }).hsnCode).toBeUndefined();
    expect(validateCatalogForm({ ...ok(), hsnCode: "30A" }).hsnCode).toBeTruthy();
  });
  it("needs a start date when a GST rate is chosen", () => {
    expect(validateCatalogForm({ ...ok(), gstRate: "5", gstEffectiveFrom: "" }).gstEffectiveFrom).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), gstRate: "5" })).toEqual({});
  });
  it("checks barcode and maximum stock only when given", () => {
    expect(validateCatalogForm({ ...ok(), barcode: "8901234567890" })).toEqual({});
    expect(validateCatalogForm({ ...ok(), barcode: "abc" }).barcode).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), barcode: "ab cd12" }).barcode).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), barcode: "x".repeat(65) }).barcode).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), reorderLevel: "20", maxStockLevel: "10" }).maxStockLevel).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), reorderLevel: "20", maxStockLevel: "20" }).maxStockLevel).toBeUndefined();
    expect(validateCatalogForm({ ...ok(), maxStockLevel: "-1" }).maxStockLevel).toBeTruthy();
    expect(validateCatalogForm({ ...ok(), maxStockLevel: "" }).maxStockLevel).toBeUndefined();
  });
  it("rejects values outside the allowed lists", () => {
    const bad = { ...ok(), form: "pill" as never, scheduleClass: "z" as never, unitOfMeasure: "box" as never };
    const e = validateCatalogForm(bad);
    expect(e.form && e.scheduleClass && e.unitOfMeasure).toBeTruthy();
  });
});

describe("toUpsertArgs / rowToForm", () => {
  it("sends NULL for blank optional text and numbers for numeric fields", () => {
    const args = toUpsertArgs({ ...emptyCatalogForm(), name: " Dolo 650 ", packSize: "15", reorderLevel: "", strength: " 650mg " }, null);
    expect(args).toMatchObject({
      _id: null, _name: "Dolo 650", _generic_name: null, _brand_name: null, _strength: "650mg",
      _manufacturer: null, _hsn_code: null, _shelf_location: null, _pack_size: 15, _reorder_level: 0, _reorder_qty: 0,
    });
  });
  it("round-trips a row into the form and back", () => {
    const row: CatalogRow = {
      id: "i1", name: "Dolo 650", generic_name: "Paracetamol", brand_name: null, strength: "650mg", form: "tablet",
      hsn_code: "30049099", manufacturer: "Micro Labs", schedule_class: "none", unit_of_measure: "strip",
      pack_size: 15, reorder_level: 30, reorder_qty: 60, shelf_location: "A2", barcode: "8901234567890", max_stock_level: 100, is_active: true,
      created_at: "2026-12-01T00:00:00Z", gst_rate: 5, gst_effective_from: "2026-01-01", stock_qty: 10, is_low_stock: true,
    };
    const form = rowToForm(row, "2026-12-03");
    expect(form.gstRate).toBe(""); // editing never changes the rate unless the user picks one
    expect(toUpsertArgs(form, "i1")).toMatchObject({
      _id: "i1", _name: "Dolo 650", _pack_size: 15, _generic_name: "Paracetamol", _barcode: "8901234567890", _max_stock_level: 100,
    });
  });
  it("sends '' and 0 for emptied barcode and maximum so they clear instead of keeping the stored value", () => {
    const args = toUpsertArgs({ ...emptyCatalogForm(), name: "Dolo", barcode: "  ", maxStockLevel: "" }, "i1");
    expect(args._barcode).toBe("");
    expect(args._max_stock_level).toBe(0);
  });
});

describe("display helpers", () => {
  it("formats dates and GST", () => {
    expect(formatIsoDate("2027-03-31")).toBe("31/03/2027");
    expect(formatIsoDate(null)).toBe("");
    expect(gstLabel(null)).toBe("Not set");
    expect(gstLabel(12)).toBe("12%");
    expect(gstLabel(0)).toBe("0%");
  });
});

describe("catalogErrorMessage", () => {
  it("maps database codes to plain words", () => {
    expect(catalogErrorMessage(new Error("DUPLICATE_ITEM"))).toMatch(/already have/);
    expect(catalogErrorMessage(new Error("EFFECTIVE_FROM_NOT_AFTER_CURRENT"))).toMatch(/later date/);
    expect(catalogErrorMessage(new Error("new row violates row-level security policy"))).toMatch(/permission/);
    expect(catalogErrorMessage(new Error("BARCODE_IN_USE"))).toMatch(/barcode/i);
    expect(catalogErrorMessage(new Error("BARCODE_INVALID"))).toMatch(/4 to 64/);
    expect(catalogErrorMessage(new Error("MAX_BELOW_REORDER"))).toMatch(/reorder level/);
    expect(catalogErrorMessage(new Error("MAX_INVALID"))).toMatch(/Maximum/);
    expect(catalogErrorMessage(new Error("boom"))).toMatch(/try again/);
  });
});
