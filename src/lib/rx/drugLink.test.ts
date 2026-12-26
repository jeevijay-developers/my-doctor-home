import { describe, it, expect } from "vitest";
import { emptyMedicineFormItem } from "@/components/admin/prescriptions/rxShared";
import { applyGenericName, applyPick, attachLink, canUseGeneric, initLink, reconcileLink, type LinkedItem } from "./drugLink";

const D = "11111111-1111-4111-8111-111111111111";
const picked = (): LinkedItem =>
  applyPick({ ...emptyMedicineFormItem(), dose_amount: "1" }, { drug_id: D, generic: "Paracetamol", name: "Calpol", strength: "500 mg", unit: "tablet" });

describe("drugLink", () => {
  it("a pick sets name, strength, unit, id, generic and link together", () => {
    expect(picked()).toMatchObject({ name: "Calpol", strength: "500 mg", unit: "tablet", drug_id: D, generic: "Paracetamol", dose_amount: "1" });
    expect(picked().link).toEqual({ drug_id: D, generic: "Paracetamol", name: "Calpol", strength: "500 mg" });
  });

  it("a pick without a unit clears the previous drug's unit", () => {
    const next = applyPick({ ...picked() }, { drug_id: D, generic: "Clobetasol", name: "Tenovate", strength: "0.05%" });
    expect(next.unit).toBe("");
  });

  it("keeps an untouched link as the same object", () => {
    const item = picked();
    expect(reconcileLink(item)).toBe(item);
  });

  it("a name edit drops id, generic and link together and keeps everything else", () => {
    const next = reconcileLink({ ...picked(), name: "Azithral" });
    expect(next).toMatchObject({ name: "Azithral", strength: "500 mg", unit: "tablet", dose_amount: "1", drug_id: "", generic: "" });
    expect("link" in next).toBe(false);
  });

  it("a strength edit drops id, generic and link together", () => {
    const next = reconcileLink<LinkedItem>({ ...picked(), strength: "650 mg" });
    expect(next).toMatchObject({ name: "Calpol", strength: "650 mg", unit: "tablet", drug_id: "", generic: "" });
    expect(next.link).toBeUndefined();
  });

  it("name then strength then name again never leaves a stale generic", () => {
    let item = reconcileLink({ ...picked(), strength: "650 mg" });
    item = reconcileLink({ ...item, name: "Azithral" });
    expect(item).toMatchObject({ drug_id: "", generic: "" });
  });

  it("initLink gives a stored line with an id a snapshot of itself, and leaves plain lines alone", () => {
    const stored: LinkedItem = { ...emptyMedicineFormItem(), name: "Calpol", strength: "500 mg", drug_id: D, generic: "Paracetamol" };
    expect(initLink(stored).link).toEqual({ drug_id: D, generic: "Paracetamol", name: "Calpol", strength: "500 mg" });
    const plain = { ...emptyMedicineFormItem(), name: "Dolo" };
    expect(initLink(plain)).toBe(plain);
    const linked = picked();
    expect(initLink(linked)).toBe(linked);
  });

  it("attachLink uses the name and strength the row has now and keeps the unit", () => {
    const row = { ...emptyMedicineFormItem(), name: "Dolo 650 mg", strength: "650 mg", unit: "ml" as const };
    const next = attachLink(row, { drug_id: D, generic: "Paracetamol" });
    expect(next).toMatchObject({ drug_id: D, generic: "Paracetamol", unit: "ml" });
    expect(reconcileLink(next)).toBe(next);
  });

  it("offers Use generic name only for a line that is not already written as its generic", () => {
    expect(canUseGeneric(picked())).toBe(true);
    expect(canUseGeneric({ name: "paracetamol", strength: "500 mg", generic: "Paracetamol" })).toBe(false);
    expect(canUseGeneric({ name: "Paracetamol 500 mg", strength: "500 mg", generic: "Paracetamol" })).toBe(false);
    expect(canUseGeneric({ name: "Calpol", strength: "", generic: "" })).toBe(false);
  });

  it("Use generic name keeps the link while the strength is untouched", () => {
    const next = applyGenericName(picked());
    expect(next).toMatchObject({ name: "Paracetamol", drug_id: D, generic: "Paracetamol" });
    expect(next.link?.name).toBe("Paracetamol");
    expect(canUseGeneric(next)).toBe(false);
  });

  it("Use generic name on a line whose strength was edited drops the link", () => {
    const next = applyGenericName({ ...picked(), strength: "650 mg" });
    expect(next).toMatchObject({ name: "Paracetamol", strength: "650 mg" });
    // the edit had already unlinked it in the editor; here the snapshot no longer matches either
    expect(next.drug_id).toBe("");
    expect(next.generic).toBe("");
  });
});
