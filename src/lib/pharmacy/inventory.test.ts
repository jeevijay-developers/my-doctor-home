import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import {
  expiryStatus,
  summarizeStock,
  validateAdjustment,
  inventoryErrorMessage,
  istDateString,
  type InventoryItem,
  type InventoryBatch,
} from "./inventory";

describe("expiryStatus", () => {
  const today = "2026-12-03";
  it("is expired only when strictly before today", () => {
    expect(expiryStatus("2026-12-02", today)).toBe("expired");
    expect(expiryStatus("2026-12-03", today)).toBe("critical");
  });
  it("critical within 30 days, warning within 90, else ok", () => {
    expect(expiryStatus("2027-01-02", today)).toBe("critical"); // 30d
    expect(expiryStatus("2027-01-03", today)).toBe("warning"); // 31d
    expect(expiryStatus("2027-03-03", today)).toBe("warning"); // 90d
    expect(expiryStatus("2027-03-04", today)).toBe("ok"); // 91d
  });
});

describe("istDateString", () => {
  it("uses the IST calendar day", () => {
    expect(istDateString(new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-04");
    expect(istDateString(new Date("2026-12-03T10:00:00Z"))).toBe("2026-12-03");
  });
});

const item = (id: string, reorder_level = 0): InventoryItem => ({ id, name: `Item ${id}`, reorder_level });
const batch = (o: Partial<InventoryBatch> & { id: string; item_id: string }): InventoryBatch => ({
  batch_number: "B" + o.id,
  expiry_date: "2027-12-01",
  mrp: 10,
  stock_qty: 0,
  shelf_location: null,
  ...o,
});

describe("summarizeStock", () => {
  it("excludes expired from sellable but reports it", () => {
    const rows = summarizeStock(
      [item("a", 50)],
      [
        batch({ id: "1", item_id: "a", stock_qty: 30, expiry_date: "2027-06-01" }),
        batch({ id: "2", item_id: "a", stock_qty: 10, expiry_date: "2026-11-01" }),
      ],
      "2026-12-03",
    );
    expect(rows[0]).toMatchObject({ sellableQty: 30, expiredQty: 10, batchCount: 2, nearestExpiry: "2027-06-01", lowStock: true });
  });
  it("not low when at or above reorder level; items with no batches yield zero", () => {
    const rows = summarizeStock(
      [item("a", 30), item("b", 5)],
      [batch({ id: "1", item_id: "a", stock_qty: 30 })],
      "2026-12-03",
    );
    expect(rows[0].lowStock).toBe(false);
    expect(rows[1]).toMatchObject({ sellableQty: 0, batchCount: 0, nearestExpiry: null, lowStock: true });
  });
  it("ignores empty batches for nearest expiry", () => {
    const rows = summarizeStock(
      [item("a")],
      [
        batch({ id: "1", item_id: "a", stock_qty: 0, expiry_date: "2027-01-01" }),
        batch({ id: "2", item_id: "a", stock_qty: 4, expiry_date: "2027-09-01" }),
      ],
      "2026-12-03",
    );
    expect(rows[0].nearestExpiry).toBe("2027-09-01");
  });
});

describe("validateAdjustment", () => {
  it("rejects zero / non-finite deltas", () => {
    expect(validateAdjustment({ delta: 0, reason: "recount" }).ok).toBe(false);
    expect(validateAdjustment({ delta: NaN, reason: "recount" }).ok).toBe(false);
  });
  it("requires a 3-200 char reason", () => {
    expect(validateAdjustment({ delta: 1, reason: "  " }).ok).toBe(false);
    expect(validateAdjustment({ delta: 1, reason: "ab" }).ok).toBe(false);
    expect(validateAdjustment({ delta: 1, reason: "x".repeat(201) }).ok).toBe(false);
    expect(validateAdjustment({ delta: 1, reason: "recount" }).ok).toBe(true);
  });
  it("blocks reducing below zero when current stock is known", () => {
    const r = validateAdjustment({ delta: -6, reason: "damaged", currentStock: 5 });
    expect(r.ok).toBe(false);
    expect(validateAdjustment({ delta: -5, reason: "damaged", currentStock: 5 }).ok).toBe(true);
  });
});

describe("inventoryErrorMessage", () => {
  it("maps known codes", () => {
    expect(inventoryErrorMessage(new Error("INSUFFICIENT_STOCK"))).toMatch(/below zero/i);
    expect(inventoryErrorMessage({ message: "FORBIDDEN" })).toMatch(/permission/i);
    expect(inventoryErrorMessage({ message: "REASON_REQUIRED" })).toMatch(/reason/i);
    expect(inventoryErrorMessage({ message: "BATCH_NOT_FOUND" })).toMatch(/not found/i);
    expect(inventoryErrorMessage({ message: "INVALID_QTY" })).toMatch(/quantity/i);
  });
  it("falls back to a generic message", () => {
    expect(inventoryErrorMessage({ message: "boom" })).toMatch(/something went wrong/i);
  });
});
