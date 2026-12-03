import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  dispensePrescription,
  createOtcSale,
  returnSaleLine,
  dispensingErrorMessage,
} from "./dispensing";

const rpcMock = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...args: unknown[]) => rpcMock(...args) },
}));

beforeEach(() => rpcMock.mockReset());

describe("dispensePrescription", () => {
  it("calls the RPC with snake_case params and returns the sale id", async () => {
    rpcMock.mockResolvedValueOnce({ data: "sale-123", error: null });
    const id = await dispensePrescription("rx-1", [{ itemId: "item-1", qty: 2 }]);
    expect(id).toBe("sale-123");
    expect(rpcMock).toHaveBeenCalledWith("dispense_prescription", {
      _prescription_id: "rx-1",
      _lines: [{ item_id: "item-1", qty: 2 }],
    });
  });

  it("throws the RPC's error message so a code like GST_RATE_NOT_SET surfaces to the caller", async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: "GST_RATE_NOT_SET" } });
    await expect(dispensePrescription("rx-1", [{ itemId: "item-1", qty: 2 }])).rejects.toThrow("GST_RATE_NOT_SET");
  });
});

describe("createOtcSale", () => {
  it("passes a null patientId through unchanged for anonymous sales", async () => {
    rpcMock.mockResolvedValueOnce({ data: "sale-456", error: null });
    await createOtcSale(null, [{ itemId: "item-1", qty: 1 }], "cash", null);
    expect(rpcMock).toHaveBeenCalledWith("create_otc_sale", {
      _patient_id: null,
      _lines: [{ item_id: "item-1", qty: 1 }],
      _payment_method: "cash",
      _payment_reference: null,
    });
  });
});

describe("returnSaleLine", () => {
  it("calls the RPC and resolves with no value on success", async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: null });
    await expect(returnSaleLine("line-1", 2, "customer changed mind")).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledWith("return_sale_line", {
      _sale_line_id: "line-1",
      _qty: 2,
      _reason: "customer changed mind",
    });
  });
});

describe("dispensingErrorMessage", () => {
  it("turns a known database code into a plain sentence", () => {
    expect(dispensingErrorMessage(new Error("INSUFFICIENT_STOCK"))).toMatch(/not enough stock/i);
    expect(dispensingErrorMessage(new Error("GST_RATE_NOT_SET"))).toMatch(/GST rate/i);
    expect(dispensingErrorMessage(new Error("RETURN_EXCEEDS_SOLD"))).toMatch(/more than was sold/i);
  });

  it("falls back to the raw message for an unknown error", () => {
    expect(dispensingErrorMessage(new Error("boom"))).toBe("boom");
    expect(dispensingErrorMessage("weird")).toBe("Something went wrong. Please try again.");
  });
});
