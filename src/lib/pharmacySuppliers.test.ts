import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import {
  calculatePoLineTotal,
  calculatePoTotal,
  canReceiveAgainst,
  canCancelPo,
  procurementErrorMessage,
  validateGrnLine,
} from "./pharmacySuppliers";

describe("calculatePoLineTotal", () => {
  it("multiplies quantity by unit cost and rounds to 2 decimals", () => {
    expect(calculatePoLineTotal({ item_id: "x", ordered_qty: 3, unit_cost: 2.333 })).toBe(7);
  });

  it("handles exact products without floating-point drift", () => {
    expect(calculatePoLineTotal({ item_id: "x", ordered_qty: 100, unit_cost: 2.5 })).toBe(250);
    expect(calculatePoLineTotal({ item_id: "x", ordered_qty: 3, unit_cost: 0.1 })).toBe(0.3);
  });
});

describe("calculatePoTotal", () => {
  it("sums line totals", () => {
    expect(
      calculatePoTotal([
        { item_id: "a", ordered_qty: 10, unit_cost: 2.5 },
        { item_id: "b", ordered_qty: 2, unit_cost: 0.15 },
      ]),
    ).toBe(25.3);
  });
  it("is 0 for no lines", () => expect(calculatePoTotal([])).toBe(0));
});

describe("PO status helpers", () => {
  it("only open orders can be received against", () => {
    expect(canReceiveAgainst("draft")).toBe(true);
    expect(canReceiveAgainst("sent")).toBe(true);
    expect(canReceiveAgainst("partially_received")).toBe(true);
    expect(canReceiveAgainst("received")).toBe(false);
    expect(canReceiveAgainst("cancelled")).toBe(false);
  });
  it("only draft and sent orders can be cancelled", () => {
    expect(canCancelPo("draft")).toBe(true);
    expect(canCancelPo("sent")).toBe(true);
    expect(canCancelPo("partially_received")).toBe(false);
    expect(canCancelPo("received")).toBe(false);
  });
});

describe("procurementErrorMessage", () => {
  it("translates known database codes", () => {
    expect(procurementErrorMessage({ message: "PO_CANCELLED" })).toMatch(/cancelled/i);
    expect(procurementErrorMessage({ message: "EXPIRY_NOT_AFTER_RECEIPT" })).toMatch(/expiry/i);
    expect(procurementErrorMessage({ message: "DUPLICATE_SUPPLIER" })).toMatch(/already/i);
  });
  it("falls back to a generic message and never leaks unknown text", () => {
    expect(procurementErrorMessage({ message: "relation foo does not exist" })).toMatch(/something went wrong/i);
    expect(procurementErrorMessage(null)).toMatch(/something went wrong/i);
  });
});

describe("validateGrnLine", () => {
  const today = "2026-12-03";
  const good = {
    item_id: "i",
    batch_number: "B1",
    expiry_date: "2027-06-01",
    received_qty: 10,
    unit_cost: 2,
    mrp: 5,
  };
  it("accepts a complete line", () => expect(validateGrnLine(good, today)).toBeNull());
  it("requires a batch number", () => expect(validateGrnLine({ ...good, batch_number: "  " }, today)).toMatch(/batch/i));
  it("requires expiry strictly after the receipt date", () => {
    expect(validateGrnLine({ ...good, expiry_date: today }, today)).toMatch(/after/i);
    expect(validateGrnLine({ ...good, expiry_date: "" }, today)).toMatch(/expiry/i);
  });
  it("requires positive quantity and MRP, non-negative cost", () => {
    expect(validateGrnLine({ ...good, received_qty: 0 }, today)).toMatch(/quantity/i);
    expect(validateGrnLine({ ...good, mrp: 0 }, today)).toMatch(/mrp/i);
    expect(validateGrnLine({ ...good, unit_cost: -1 }, today)).toMatch(/cost/i);
  });
  it("rejects manufacturing date after expiry", () => {
    expect(validateGrnLine({ ...good, manufacturing_date: "2028-01-01" }, today)).toMatch(/manufactur/i);
  });
});

import { validateSupplierForm, whatsappNumber, priceChangePercent } from "./pharmacySuppliers";

describe("supplier form helpers", () => {
  const ok = { name: "A", contact_person: "", phone: "", email: "", gstin: "", address: "", drug_licence_no: "", credit_days: "", notes: "" };
  it("flags bad gstin, phone, email, credit days", () => {
    const e = validateSupplierForm({ ...ok, gstin: "BAD", phone: "12", email: "x", credit_days: "400" });
    expect(Object.keys(e).sort()).toEqual(["credit_days", "email", "gstin", "phone"]);
    expect(validateSupplierForm({ ...ok, gstin: "27ABCDE1234F1Z5", phone: "+91 98765-43210", email: "a@b.in", credit_days: "30" })).toEqual({});
  });
  it("builds whatsapp numbers only for Indian mobiles", () => {
    expect(whatsappNumber("98765 43210")).toBe("919876543210");
    expect(whatsappNumber("+91 98765 43210")).toBe("919876543210");
    expect(whatsappNumber("022-2345678")).toBeNull();
  });
  it("computes price change", () => {
    expect(priceChangePercent(110, 100)).toBe(10);
    expect(priceChangePercent(90, 100)).toBe(-10);
    expect(priceChangePercent(5, null)).toBeNull();
  });
});
