import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import {
  stockBand, medicineNameFor, fetchRxStock, clearRxStockCache, useRxStock, stockKey, getPharmacySubstitutes,
  fetchRxStockByDrugs, drugStockKey, rxLineStockKey,
} from "./rxStock";

const row = (input_name: string, match_kind: string, qty: number | null = 20) => ({
  input_name, item_id: match_kind === "exact" || match_kind === "prefix" ? `id-${input_name}` : null,
  name: match_kind === "exact" || match_kind === "prefix" ? input_name : null, sellable_qty: qty, match_kind,
});

beforeEach(() => { rpc.mockReset(); clearRxStockCache(); });

describe("stockBand", () => {
  it("bands and labels", () => {
    expect(stockBand(0)).toMatchObject({ band: "out", label: "Out of stock" });
    expect(stockBand(-3).band).toBe("out");
    expect(stockBand(6)).toMatchObject({ band: "low", label: "Low: 6 left" });
    expect(stockBand(9).band).toBe("low");
    expect(stockBand(10)).toMatchObject({ band: "in", label: "In stock: 10" });
    expect(stockBand(42).label).toBe("In stock: 42");
    expect(stockBand(42, 5).expiringSoon).toBe(true);
  });
});

describe("medicineNameFor", () => {
  it("is name + strength without repeating it", () => {
    expect(medicineNameFor({ name: "Crocin", strength: "650 mg" })).toBe("Crocin 650 mg");
    expect(medicineNameFor({ name: "Crocin 650 mg", strength: "650 mg" })).toBe("Crocin 650 mg");
    expect(medicineNameFor({ name: "Crocin", strength: null })).toBe("Crocin");
  });
});

describe("fetchRxStock", () => {
  it("batches, trims, lowercases, ignores blanks, caps at 50 and caches", async () => {
    rpc.mockResolvedValue({ data: [row("crocin", "exact"), row("dolo", "none", null)], error: null });
    const m = await fetchRxStock("d1", [" Crocin ", "CROCIN", "", "  ", "Dolo"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_stock_for_names", { _doctor_id: "d1", _names: ["crocin", "dolo"] });
    expect(m.get("crocin")).toMatchObject({ matchKind: "exact", sellableQty: 20, itemId: "id-crocin" });
    expect(m.get("dolo")).toMatchObject({ matchKind: "none", itemId: null, sellableQty: null });
    await fetchRxStock("d1", ["crocin", "dolo"]);
    expect(rpc).toHaveBeenCalledTimes(1);

    rpc.mockClear();
    rpc.mockResolvedValue({ data: [], error: null });
    await fetchRxStock("d2", Array.from({ length: 80 }, (_, i) => `med${i}`));
    expect((rpc.mock.calls[0][1] as { _names: string[] })._names).toHaveLength(50);
  });

  it("dedupes concurrent requests for the same name", async () => {
    let resolve!: (v: unknown) => void;
    rpc.mockReturnValue(new Promise((r) => { resolve = r; }));
    const a = fetchRxStock("d1", ["crocin"]);
    const b = fetchRxStock("d1", ["Crocin", "dolo"]);
    expect(rpc).toHaveBeenCalledTimes(2); // second call only asks for the name not in flight
    expect((rpc.mock.calls[1][1] as { _names: string[] })._names).toEqual(["dolo"]);
    resolve({ data: [row("crocin", "exact"), row("dolo", "prefix", 3)], error: null });
    await Promise.all([a, b]);
  });

  it("evicts least recently used entries beyond the cap", async () => {
    rpc.mockImplementation((_f: string, a: { _names: string[] }) => Promise.resolve({ data: a._names.map((n) => row(n, "exact")), error: null }));
    for (let i = 0; i < 50; i++) await fetchRxStock("d1", Array.from({ length: 5 }, (_, j) => `m${i}-${j}`));
    rpc.mockClear();
    await fetchRxStock("d1", ["m0-0"]); // oldest was evicted, so it is fetched again
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("propagates errors and does not cache them", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(fetchRxStock("d1", ["x1"])).rejects.toThrow("boom");
    rpc.mockResolvedValueOnce({ data: [row("x1", "exact")], error: null });
    expect((await fetchRxStock("d1", ["x1"])).get("x1")?.matchKind).toBe("exact");
  });
});

describe("getPharmacySubstitutes", () => {
  it("maps rows", async () => {
    rpc.mockResolvedValue({ data: [{ item_id: "s1", name: "Calpol", strength: "650 mg", form: "tablet", generic_name: "Paracetamol", sellable_qty: 12, nearest_expiry: "2027-01-01", expiring_90_qty: 0, mrp: 30, schedule_class: null }], error: null });
    const r = await getPharmacySubstitutes("d1", "i1");
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_substitutes", { _doctor_id: "d1", _item_id: "i1", _limit: 5 });
    expect(r[0]).toMatchObject({ itemId: "s1", mrp: 30, sellableQty: 12, form: "tablet" });
  });
});

describe("useRxStock", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("debounces 400 ms and batches into a single call", async () => {
    rpc.mockResolvedValue({ data: [row("a1", "exact"), row("b1", "exact", 4)], error: null });
    const { result, rerender } = renderHook(({ names }) => useRxStock("d1", names, true), { initialProps: { names: ["a"] } });
    rerender({ names: ["a1"] });
    rerender({ names: ["a1", "B1"] });
    await act(async () => { await vi.advanceTimersByTimeAsync(399); });
    expect(rpc).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect((rpc.mock.calls[0][1] as { _names: string[] })._names).toEqual(["a1", "b1"]);
    expect(result.current.get(stockKey("B1"))?.sellableQty).toBe(4);
  });

  it("makes no call when disabled or all names blank", async () => {
    renderHook(() => useRxStock("d1", ["crocin"], false));
    renderHook(() => useRxStock("d1", ["", "  "], true));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("stock by drug id", () => {
  const drugRow = (drug_id: string, item_id: string, qty: number) => ({ drug_id, item_id, name: `item-${item_id}`, sellable_qty: qty });

  it("sums a drug stocked under two items, keeps the item with most stock and caches", async () => {
    rpc.mockResolvedValue({ data: [drugRow("d1", "i1", 8), drugRow("d1", "i2", 5)], error: null });
    const m = await fetchRxStockByDrugs("c1", ["d1", "d1", "", "d2"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_stock_for_drugs", { _doctor_id: "c1", _drug_ids: ["d1", "d2"] });
    expect(m.get(drugStockKey("d1"))).toMatchObject({ itemId: "i1", sellableQty: 13, matchKind: "exact" });
    expect(m.get(drugStockKey("d2"))?.matchKind).toBe("none");
    await fetchRxStockByDrugs("c1", ["d1", "d2"]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("a drug id key never collides with a typed name key", () => {
    expect(drugStockKey("d1")).not.toBe(stockKey("d1"));
    expect(rxLineStockKey("Dolo", "d1")).toBe(drugStockKey("d1"));
    expect(rxLineStockKey(" Dolo ", "")).toBe("dolo");
    expect(rxLineStockKey("Dolo")).toBe("dolo");
  });

  describe("useRxStock with drug ids", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("looks lines with an id up by id and the others by text, in separate calls", async () => {
      rpc.mockImplementation((fn: string) =>
        Promise.resolve(fn === "get_pharmacy_stock_for_drugs"
          ? { data: [drugRow("d1", "i1", 3)], error: null }
          : { data: [row("crocin", "exact", 40)], error: null }));
      const { result } = renderHook(() => useRxStock("c1", ["Crocin"], true, ["d1"]));
      await act(async () => { await vi.advanceTimersByTimeAsync(450); });
      expect(rpc.mock.calls.map((c) => c[0]).sort()).toEqual(["get_pharmacy_stock_for_drugs", "get_pharmacy_stock_for_names"]);
      expect((rpc.mock.calls.find((c) => c[0] === "get_pharmacy_stock_for_names")![1] as { _names: string[] })._names).toEqual(["crocin"]);
      expect(result.current.get(drugStockKey("d1"))?.sellableQty).toBe(3);
      expect(result.current.get(stockKey("Crocin"))?.sellableQty).toBe(40);
    });

    it("a failing id lookup still shows the text chip (and the other way round)", async () => {
      rpc.mockImplementation((fn: string) =>
        fn === "get_pharmacy_stock_for_drugs"
          ? Promise.resolve({ data: null, error: { message: "boom" } })
          : Promise.resolve({ data: [row("crocin", "exact", 40)], error: null }));
      const { result } = renderHook(() => useRxStock("c1", ["Crocin"], true, ["d1"]));
      await act(async () => { await vi.advanceTimersByTimeAsync(450); });
      expect(result.current.get(stockKey("Crocin"))?.sellableQty).toBe(40);
      expect(result.current.get(drugStockKey("d1"))).toBeUndefined();
    });

    it("makes no id call without ids, so the text path is unchanged", async () => {
      rpc.mockResolvedValue({ data: [row("crocin", "exact")], error: null });
      renderHook(() => useRxStock("c1", ["crocin"], true));
      await act(async () => { await vi.advanceTimersByTimeAsync(450); });
      expect(rpc.mock.calls.map((c) => c[0])).toEqual(["get_pharmacy_stock_for_names"]);
    });

    it("makes no call at all when disabled", async () => {
      renderHook(() => useRxStock("c1", [], false, ["d1"]));
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(rpc).not.toHaveBeenCalled();
    });
  });
});
