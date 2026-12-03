// src/lib/pharmacy/catalog.test.ts
import { describe, expect, it } from "vitest";
import { computeProrataMrp, validatePharmacyItemInput, PHARMACY_FORMS, SCHEDULE_CLASSES, GST_SLABS } from "./catalog";

describe("computeProrataMrp", () => {
  it("computes a simple pro-rata price", () => {
    expect(computeProrataMrp(100, 10, 3)).toBe(30);
  });

  it("allows qty greater than pack size (multi-pack sale)", () => {
    expect(computeProrataMrp(100, 10, 15)).toBe(150);
  });

  it("returns null for a non-positive pack size instead of throwing", () => {
    expect(computeProrataMrp(100, 0, 3)).toBeNull();
    expect(computeProrataMrp(100, -1, 3)).toBeNull();
  });

  it("returns null for a negative quantity", () => {
    expect(computeProrataMrp(100, 10, -1)).toBeNull();
  });

  it("rounds to 2 decimal places", () => {
    expect(computeProrataMrp(10, 3, 1)).toBeCloseTo(3.33, 2);
  });
});

describe("validatePharmacyItemInput", () => {
  const base = {
    name: "Paracetamol",
    form: "tablet" as const,
    scheduleClass: "none" as const,
    unitOfMeasure: "tablet" as const,
    packSize: 10,
    reorderLevel: 0,
    reorderQty: 0,
  };

  it("accepts a valid item", () => {
    expect(validatePharmacyItemInput(base)).toEqual([]);
  });

  it("rejects an empty name", () => {
    expect(validatePharmacyItemInput({ ...base, name: "   " })).toContain("NAME_REQUIRED");
  });

  it("rejects a non-positive pack size", () => {
    expect(validatePharmacyItemInput({ ...base, packSize: 0 })).toContain("PACK_SIZE_INVALID");
  });

  it("rejects a form outside the allowed set", () => {
    // @ts-expect-error -- deliberately passing an invalid value to test runtime validation
    expect(validatePharmacyItemInput({ ...base, form: "powder" })).toContain("FORM_INVALID");
  });

  it("rejects a schedule class outside the allowed set", () => {
    // @ts-expect-error -- deliberately passing an invalid value to test runtime validation
    expect(validatePharmacyItemInput({ ...base, scheduleClass: "y" })).toContain("SCHEDULE_CLASS_INVALID");
  });

  it("rejects negative reorder level or quantity", () => {
    expect(validatePharmacyItemInput({ ...base, reorderLevel: -1 })).toContain("REORDER_INVALID");
    expect(validatePharmacyItemInput({ ...base, reorderQty: -1 })).toContain("REORDER_INVALID");
  });
});

describe("constants mirror the SQL check constraints", () => {
  it("exposes the same form/schedule-class/GST-slab sets as the database", () => {
    expect(PHARMACY_FORMS).toEqual(["tablet", "capsule", "syrup", "injection", "ointment", "drops", "other"]);
    expect(SCHEDULE_CLASSES).toEqual(["none", "h", "h1", "x", "ndps"]);
    expect(GST_SLABS).toEqual([0, 5, 12, 18, 28]);
  });
});
