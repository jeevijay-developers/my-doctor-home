import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import PrescriptionSlip, { type PrescriptionSlipData } from "./PrescriptionSlip";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const profile = {
  full_name: "Test Doctor", specialization: "GP", qualifications: "MBBS",
  clinic_name: "Test Clinic", address: "1 Main St", city: "Town", phone: "9999999999",
};

const base: MedicineItem = { name: "Dolo", strength: "650 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" };

function rows(medicines: MedicineItem[]) {
  const rx: PrescriptionSlipData = {
    id: "rx", patient_id: null, patient_name: "John", diagnosis: null, medications: null, medicines,
    advice: null, diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null,
    date: "2026-08-10", patient_age: 30, patient_weight: null, patient_gender: null, visit: null, vitals: null,
  };
  const { container } = render(<PrescriptionSlip open onClose={() => {}} profile={profile} prescription={rx} onDownload={() => {}} />);
  const found = Array.from(document.querySelectorAll("[data-prescription-slip-row]")).map((e) => e.textContent ?? "");
  void container;
  return found.filter((t) => /^\d+\./.test(t));
}

describe("PrescriptionSlip medicine v2 lines", () => {
  it("prints a legacy line exactly as before", () => {
    const r = rows([base]);
    expect(r).toHaveLength(1);
    expect(r[0]).toBe("1. Dolo — 650 mgMorning, Evening/Night  ·  5 days  ·  After Food");
  });

  it("prints the generic in capitals with the brand in brackets", () => {
    expect(rows([{ ...base, generic: "Paracetamol" }])[0]).toContain("1. PARACETAMOL (Dolo) — 650 mg");
  });

  it("prints the generic once when it equals the name", () => {
    const t = rows([{ ...base, name: "paracetamol", generic: "Paracetamol" }])[0];
    expect(t).toContain("1. PARACETAMOL — 650 mg");
    expect(t).not.toContain("(");
  });

  it("shows every-N-hours, SOS, stat and taper text, one row each", () => {
    const r = rows([
      { ...base, every_hours: 8 },
      { ...base, sos: true, max_per_day: 3 },
      { ...base, stat: true },
      { ...base, taper: [{ days: 3, morning: 1, afternoon: 0, evening: 0 }, { days: 2, morning: 0, afternoon: 0, evening: 1 }] },
    ]);
    expect(r).toHaveLength(4);
    expect(r[0]).toContain("Every 8 hours");
    expect(r[1]).toContain("When needed (SOS), max 3 doses a day");
    expect(r[2]).toContain("One time, now (stat)");
    expect(r[3]).toContain("for 3 days, then");
    expect(r[3]).toContain("for 2 days");
  });

  it("shows the instruction inside the same row", () => {
    const r = rows([{ ...base, instruction: "Take with warm water" }]);
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("Take with warm water");
  });
});
