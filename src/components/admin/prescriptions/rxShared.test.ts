import { describe, expect, it, vi } from "vitest";
import { parseMedicineItems, type MedicineItem } from "@/lib/prescriptionMedicines";
import {
  emptyMedicineFormItem, fromMedicineItems, toMedicineItems, validateMedicines, validateSingleMedicine, type MedicineFormItem,
} from "./rxShared";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const legacy: MedicineItem[] = [
  { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "before" },
  { name: "Pan", strength: "40 mg", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after" },
];
const DRUG = "3f0c1c52-7d6f-4d5b-9c0a-2f6f3a1b9e10";
const base = legacy[1];
const v2: MedicineItem[] = [
  { ...base, drug_id: DRUG, generic: "Pantoprazole", route: "oral", unit: "tablet", dose_amount: 0.5, every_hours: 8, instruction: "With water" },
  { ...base, sos: true, max_per_day: 3 },
  { ...base, stat: true },
  { ...base, taper: [{ days: 2, morning: 1, afternoon: 0, evening: 1, dose_amount: 2 }, { days: 3, morning: 1, afternoon: 0, evening: 0 }] },
];
const roundTrip = (raw: unknown) => toMedicineItems(fromMedicineItems(parseMedicineItems(raw)));
const form = (o: Partial<MedicineFormItem> = {}): MedicineFormItem => ({ ...emptyMedicineFormItem(), ...o });

describe("medicine round trip", () => {
  it("leaves legacy rows byte-identical", () => {
    expect(JSON.stringify(roundTrip(legacy))).toBe(JSON.stringify(legacy));
  });
  it("keeps every new key and adds none", () => {
    expect(roundTrip(v2)).toStrictEqual(v2);
  });
});

describe("toMedicineItems", () => {
  it("drops blank rows", () => {
    expect(toMedicineItems([form(), form({ route: "oral", unit: "ml" })])).toEqual([]);
  });
  it("keeps a row with only drug_id, name and strength", () => {
    expect(toMedicineItems([form({ drug_id: DRUG, name: "Dolo", strength: "650 mg" })])).toStrictEqual([
      { ...base, name: "Dolo", strength: "650 mg", drug_id: DRUG },
    ]);
  });
  it.each<Partial<MedicineFormItem>>([
    { drug_id: DRUG }, { generic: "x" }, { dose_amount: "1" }, { every_hours: "8" }, { sos: true }, { stat: true }, { instruction: "x" },
    { taper: [{ days: "", morning: false, afternoon: false, evening: false, dose_amount: "" }] },
  ])("treats %j as touched", (o) => {
    expect(toMedicineItems([form(o)])).toHaveLength(1);
    expect(validateMedicines([form(o)])).toBe("Enter a medicine name for each medicine.");
  });
});

describe("validation", () => {
  const named = { name: "Dolo", strength: "650" };
  it("keeps today's messages", () => {
    expect(validateMedicines([form()])).toBeNull();
    expect(validateMedicines([form({ name: "Dolo" })])).toBe("Enter a strength/dose for each medicine.");
    expect(validateSingleMedicine(form())).toBe("Enter a medicine name.");
    expect(validateSingleMedicine(form({ name: "Dolo" }))).toBe("Enter a strength/dose.");
    for (const durationDays of ["", "0", "-1", "abc"]) {
      expect(validateMedicines([form({ ...named, durationDays })])).toBe("Enter a valid duration (in days) for Dolo.");
      expect(validateSingleMedicine(form({ ...named, durationDays }))).toBe("Enter a valid duration (in days).");
    }
    expect(validateMedicines([form({ ...named, durationDays: "5" })])).toBeNull();
  });
  it("applies each kind's own rule", () => {
    const check = (o: Partial<MedicineFormItem>) => validateSingleMedicine(form({ ...named, ...o }));
    expect(check({ stat: true })).toBeNull();
    expect(check({ sos: true })).toMatch(/maximum/);
    expect(check({ sos: true, max_per_day: "3" })).toBeNull();
    expect(check({ every_hours: "8" })).toMatch(/duration/);
    expect(check({ every_hours: "x", durationDays: "2" })).toMatch(/hours/);
    expect(check({ stat: true, dose_amount: "x" })).toMatch(/dose amount/);
    const step = { days: "2", morning: true, afternoon: false, evening: false, dose_amount: "" };
    expect(check({ taper: [step] })).toBeNull();
    expect(check({ taper: [step, { ...step, days: "" }] })).toMatch(/tapering step/);
  });
});
