import { beforeEach, describe, expect, it, vi } from "vitest";

// PostgREST finds a function by the argument NAMES it receives and JSON drops `undefined`, so an empty optional
// value must be sent as null. These calls used to fail with "Could not find the function ... in the schema cache".
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
import { receiveStock, replaceDraftPo, setSupplierTerms } from "./procurement";

const keysOf = (call: unknown[]) => JSON.parse(JSON.stringify(call[1])) as Record<string, unknown>;

describe("optional arguments are sent as null, never dropped", () => {
  beforeEach(() => rpc.mockReset().mockResolvedValue({ data: "id", error: null }));

  it("setSupplierTerms with no credit days keeps _credit_days", async () => {
    await setSupplierTerms("s1", "", null, "");
    expect(keysOf(rpc.mock.calls[0])).toEqual({ _supplier_id: "s1", _drug_licence_no: "", _credit_days: null, _notes: "" });
  });
  it("replaceDraftPo with no expected date keeps _expected_date", async () => {
    await replaceDraftPo("po1", [{ itemId: "i1", qty: 1, unitCost: 2 }], null);
    expect(keysOf(rpc.mock.calls[0])).toHaveProperty("_expected_date", null);
  });
  it("receiveStock without a PO or invoice date keeps _po_id and _invoice_date", async () => {
    await receiveStock(null, "s1", [], "", null);
    const a = keysOf(rpc.mock.calls[0]);
    expect(a).toHaveProperty("_po_id", null);
    expect(a).toHaveProperty("_invoice_date", null);
    expect(Object.keys(a).sort()).toEqual(["_invoice_date", "_invoice_number", "_lines", "_po_id", "_supplier_id"]);
  });
});
