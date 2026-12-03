import { describe, expect, it, vi } from "vitest";
import { importPharmacyCatalog } from "./pharmacyImport";
import type { ImportRow } from "./pharmacyCsv";

const row = (overrides: Partial<ImportRow> = {}): ImportRow => ({
  line: 1, name: "Paracetamol", genericName: null, brandName: null, strength: null, form: "tablet",
  manufacturer: null, hsnCode: null, scheduleClass: "none", unitOfMeasure: "tablet", packSize: 10,
  batchNumber: null, expiryDate: null, mrp: null, openingStockQty: 0, costPrice: null, costPriceAssumed: false, packSizeAssumed: false,
  ...overrides,
});

describe("importPharmacyCatalog", () => {
  it("returns an empty success for no rows without calling send", async () => {
    const send = vi.fn();
    const res = await importPharmacyCatalog([], send, "f.csv");
    expect(res).toEqual({ ok: true, imported: 0, duplicates: 0, rejected: [], rejectedCount: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends snake_case rows and never a clinic id", async () => {
    const send = vi.fn().mockResolvedValue({ data: { ok: true, inserted: 1, duplicates: 0, rejected: [], rejected_count: 0 }, error: null });
    await importPharmacyCatalog([row({ openingStockQty: 5, batchNumber: "B1", expiryDate: "2027-03-15", mrp: 50 })], send, "f.csv");
    const [payload, fileName] = send.mock.calls[0];
    expect(fileName).toBe("f.csv");
    expect(payload[0]).toMatchObject({ name: "Paracetamol", opening_stock_qty: 5, batch_number: "B1", expiry_date: "2027-03-15", mrp: 50 });
    expect(Object.keys(payload[0])).not.toContain("doctor_id");
  });

  it("maps a successful server response including the warning counts", async () => {
    const send = vi.fn().mockResolvedValue({
      data: { ok: true, inserted: 1, duplicates: 0, rejected: [], rejected_count: 0, batches_past_expiry: 2, cost_price_assumed: 3 },
      error: null,
    });
    const res = await importPharmacyCatalog([row()], send, "f.csv");
    expect(res).toEqual({
      ok: true, imported: 1, duplicates: 0, rejected: [], rejectedCount: 0, batchesPastExpiry: 2, costPriceAssumed: 3,
    });
  });

  it("maps a server-side rejection back to the original row", async () => {
    const send = vi.fn().mockResolvedValue({
      data: { ok: true, inserted: 0, duplicates: 0, rejected: [{ index: 1, error: "FORM" }], rejected_count: 1 }, error: null,
    });
    const res = await importPharmacyCatalog([row({ line: 7 })], send, "f.csv");
    expect(res).toMatchObject({ ok: true, rejected: [{ line: 7, name: "Paracetamol", message: expect.stringMatching(/form/i) }] });
  });

  it("maps a failure response", async () => {
    const send = vi.fn().mockResolvedValue({ data: { ok: false, error: "NOT_ELIGIBLE" }, error: null });
    const res = await importPharmacyCatalog([row()], send, "f.csv");
    expect(res).toMatchObject({ ok: false, code: "NOT_ELIGIBLE" });
  });

  it("maps NOT_ALLOWED errors, thrown calls and empty answers", async () => {
    const denied = vi.fn().mockResolvedValue({ data: null, error: { message: "NOT_ALLOWED" } });
    expect(await importPharmacyCatalog([row()], denied, "f.csv")).toMatchObject({ ok: false, code: "NOT_ALLOWED" });
    const boom = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await importPharmacyCatalog([row()], boom, "f.csv")).toMatchObject({ ok: false, code: "FAILED" });
    const empty = vi.fn().mockResolvedValue({ data: null, error: null });
    expect(await importPharmacyCatalog([row()], empty, "f.csv")).toMatchObject({ ok: false, code: "FAILED" });
  });

  it("refuses an oversized payload without calling the server", async () => {
    const send = vi.fn();
    const big = Array.from({ length: 12 }, (_, i) => row({ line: i, name: `Item ${i}`, genericName: "g".repeat(200_000) }));
    const res = await importPharmacyCatalog(big, send, "f.csv");
    expect(res).toMatchObject({ ok: false, code: "PAYLOAD_INVALID" });
    expect(send).not.toHaveBeenCalled();
  });
});
