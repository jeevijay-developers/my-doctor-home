import { describe, expect, it } from "vitest";
import {
  medicineDone, medicineKey, parseRxStatus, prescribedLabel, prescribedQty, progressFor, rxAgeDays, rxNorm, suggestedQty,
} from "./rxDispense";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const med = (o: Partial<MedicineItem> = {}): MedicineItem => ({ name: "Dolo", strength: "650", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", ...o });

describe("rx maths mirrors the database", () => {
  it("normalises and labels like rx_norm / rx_med_key", () => {
    expect(rxNorm("  Dolo   650 ")).toBe("dolo 650");
    expect(prescribedLabel(med({ strength: "" }))).toBe("Dolo");
    expect(medicineKey(med())).toBe("dolo 650");
  });
  it("prescribed quantity is doses x days, or unknown", () => {
    expect(prescribedQty(med())).toBe(10);
    expect(prescribedQty(med({ durationDays: 0 }))).toBeNull();
    expect(prescribedQty(med({ morning: 0, evening: 0 }))).toBeNull();
  });
  it("a medicine is done when the course is covered, or anything given when the course is unknown", () => {
    expect(medicineDone(10, 9)).toBe(false);
    expect(medicineDone(10, 10)).toBe(true);
    expect(medicineDone(null, 0)).toBe(false);
    expect(medicineDone(null, 1)).toBe(true);
  });
});

describe("parseRxStatus", () => {
  it("is tolerant of missing and odd fields", () => {
    const s = parseRxStatus({ state: "weird", medicines: [{ key: "a", dispensed_qty: "4", prescribed_qty: 10, remaining_qty: 6 }], sales: [{ id: 1 }] });
    expect(s.state).toBe("none");
    expect(s.medicines[0]).toMatchObject({ key: "a", dispensed_qty: 4, prescribed_qty: 10, remaining_qty: 6, done: false });
    expect(s.sales[0]).toMatchObject({ id: "1", payment_status: "unpaid", total_amount: 0 });
    expect(parseRxStatus(null).medicines).toEqual([]);
  });
});

describe("suggested quantity and matching", () => {
  const prog = (o = {}) => ({ key: "dolo 650", name: "Dolo", strength: "650", prescribed_qty: 10, dispensed_qty: 4, remaining_qty: 6, done: false, ...o });
  it("starts from what remains, the full course when repeating on purpose, else 1", () => {
    expect(suggestedQty(med(), prog())).toBe(6);
    expect(suggestedQty(med(), prog({ dispensed_qty: 10, remaining_qty: 0, done: true }))).toBe(10);
    expect(suggestedQty(med(), undefined)).toBe(10);
    expect(suggestedQty(med({ durationDays: 0 }), undefined)).toBe(1);
  });
  it("finds a medicine's progress by the same key the database uses", () => {
    expect(progressFor(med({ name: " DOLO ", strength: "650" }), [prog()])?.dispensed_qty).toBe(4);
    expect(progressFor(med({ name: "Other" }), [prog()])).toBeUndefined();
  });
});

describe("rxAgeDays", () => {
  it("counts whole days and tolerates gaps", () => {
    expect(rxAgeDays("2026-11-01", "2026-12-08")).toBe(37);
    expect(rxAgeDays("2026-12-08", "2026-12-01")).toBe(0);
    expect(rxAgeDays(null, "2026-12-08")).toBeNull();
  });
});
