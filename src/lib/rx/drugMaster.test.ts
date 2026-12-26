import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import { drugToLinePatch, getDrugMasterByIds, getPharmacyItemMaster, getStockForDrugs, searchDrugMaster } from "./drugMaster";

const drug = (over: Record<string, unknown> = {}) => ({
  id: "d1", genericName: "Paracetamol", brandName: "Calpol", strength: "500 mg", form: "Tablet", ...over,
});

beforeEach(() => rpc.mockReset());

describe("drugToLinePatch", () => {
  it("uses the brand as the name, keeps the generic and maps the form to a unit", () => {
    expect(drugToLinePatch(drug())).toEqual({ drug_id: "d1", generic: "Paracetamol", name: "Calpol", strength: "500 mg", unit: "tablet" });
  });
  it("uses the generic name when there is no brand", () => {
    expect(drugToLinePatch(drug({ brandName: null })).name).toBe("Paracetamol");
    expect(drugToLinePatch(drug({ brandName: "  " })).name).toBe("Paracetamol");
  });
  it("maps capsule, syrup and drops, and omits the unit for other forms", () => {
    expect(drugToLinePatch(drug({ form: "capsule" })).unit).toBe("capsule");
    expect(drugToLinePatch(drug({ form: "Syrup" })).unit).toBe("ml");
    expect(drugToLinePatch(drug({ form: "drops" })).unit).toBe("drops");
    for (const form of ["ointment", "injection", "", null]) {
      expect("unit" in drugToLinePatch(drug({ form }))).toBe(false);
    }
  });
  it("gives an empty strength when the drug has none", () => {
    expect(drugToLinePatch(drug({ strength: null })).strength).toBe("");
  });
});

describe("drug master RPCs", () => {
  it("searchDrugMaster sends the exact argument names and maps rows", async () => {
    rpc.mockResolvedValue({ data: [{ id: "d1", generic_name: "Paracetamol", brand_name: "Calpol", strength: "500 mg", form: "tablet", verified: true }], error: null });
    const r = await searchDrugMaster("c1", "calp");
    expect(rpc).toHaveBeenCalledWith("search_drug_master", { _doctor_id: "c1", _query: "calp", _limit: 8 });
    expect(r[0]).toMatchObject({ id: "d1", genericName: "Paracetamol", brandName: "Calpol", verified: true });
  });
  it("getDrugMasterByIds and getPharmacyItemMaster send arrays; empty input makes no call", async () => {
    rpc.mockResolvedValue({ data: [{ item_id: "i1", master_drug_id: "d1", generic_name: "Paracetamol" }], error: null });
    expect(await getPharmacyItemMaster("c1", ["i1"])).toEqual([{ itemId: "i1", masterDrugId: "d1", genericName: "Paracetamol" }]);
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_item_master", { _doctor_id: "c1", _item_ids: ["i1"] });
    rpc.mockResolvedValue({ data: [], error: null });
    await getDrugMasterByIds("c1", ["d1"]);
    expect(rpc).toHaveBeenCalledWith("get_drug_master_by_ids", { _doctor_id: "c1", _ids: ["d1"] });
    rpc.mockClear();
    expect(await getDrugMasterByIds("c1", [])).toEqual([]);
    expect(await getPharmacyItemMaster("c1", [])).toEqual([]);
    expect(await getStockForDrugs("c1", [])).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("getStockForDrugs maps rows", async () => {
    rpc.mockResolvedValue({ data: [{ drug_id: "d1", item_id: "i1", name: "Calpol", sellable_qty: "7" }], error: null });
    expect(await getStockForDrugs("c1", ["d1"])).toEqual([{ drugId: "d1", itemId: "i1", name: "Calpol", sellableQty: 7 }]);
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_stock_for_drugs", { _doctor_id: "c1", _drug_ids: ["d1"] });
  });
  it("throws the server message on an error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(searchDrugMaster("c1", "x")).rejects.toThrow("boom");
  });
});
