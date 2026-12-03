import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
import { clearBarcodeCache, lookupItemByBarcode, BarcodeLookupError } from "./barcodeLookup";

const row = { item_id: "i1", name: "Dolo", strength: "650", form: "tablet", pack_size: 15, is_active: true, sellable_qty: 40, nearest_expiry: "2027-01-01", mrp: 30 };

beforeEach(() => {
  rpc.mockReset();
  clearBarcodeCache();
});

describe("lookupItemByBarcode", () => {
  it("returns the item, caches hits and skips the network the second time", async () => {
    rpc.mockResolvedValue({ data: [row], error: null });
    const a = await lookupItemByBarcode("d1", "8901234567890\r\n");
    expect(a?.item.item_id).toBe("i1");
    expect(a?.gs1).toBeNull();
    await lookupItemByBarcode("d1", "8901234567890");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("lookup_pharmacy_item_by_barcode", { _doctor_id: "d1", _code: "8901234567890" });
  });
  it("does not cache misses", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await lookupItemByBarcode("d1", "999999")).toBeNull();
    await lookupItemByBarcode("d1", "999999");
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("returns parsed GS1 data and shares the cache across batches of one GTIN", async () => {
    rpc.mockResolvedValue({ data: [row], error: null });
    const a = await lookupItemByBarcode("d1", "(01)08901234567890(17)261231(10)L1");
    expect(a?.gs1).toEqual({ gtin: "08901234567890", expiry: "2026-12-31", batch: "L1" });
    const b = await lookupItemByBarcode("d1", "(01)08901234567890(10)L2");
    expect(b?.gs1?.batch).toBe("L2");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("maps rpc errors", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(lookupItemByBarcode("d1", "123456")).rejects.toBeInstanceOf(BarcodeLookupError);
  });
  it("returns null for empty input without calling", async () => {
    expect(await lookupItemByBarcode("d1", "  \r\n")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});
