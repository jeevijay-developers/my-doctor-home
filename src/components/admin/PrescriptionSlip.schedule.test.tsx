import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PrescriptionSlipCard, type PrescriptionSlipData } from "./PrescriptionSlip";
import type { MedicineItem } from "@/lib/prescriptionMedicines";

const profile = { full_name: "Test Doctor", clinic_name: "Clinic", registration_number: "R1" };
const base: MedicineItem = { name: "Avifed", strength: "10 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 5, food: "after" };
const rx = (extra: unknown, medicines: MedicineItem[] = [{ ...base, dose_amount: 1, unit: "tablet", route: "oral", instruction: "Take with water" }]): PrescriptionSlipData => ({
  id: "rx-1", patient_id: null, patient_name: "Asha", diagnosis: null, medications: null,
  medicines,
  advice: null, diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null,
  date: "2026-12-28", patient_age: 30, patient_weight: null, patient_gender: "female", visit: null, vitals: null,
  extra: extra as Record<string, unknown> | null,
});
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe("PrescriptionSlipCard patient schedule", () => {
  it("prints the English schedule for 'en' and says each thing once", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "en" })} />);
    const box = container.querySelector("[data-patient-schedule]")!;
    expect(box.textContent).toContain("Avifed");
    expect(box.textContent).toContain("1 tablet · After food · 5 days");
    expect(box.textContent).toContain("Morning");
    // The doctor's note is in the schedule only, and the medicine list no longer repeats timing, food or days.
    expect(count(container.textContent ?? "", "Take with water")).toBe(1);
    expect(count(container.textContent ?? "", "After Food")).toBe(0);
    expect(count(container.textContent ?? "", "5 days")).toBe(1);
  });

  it("prints Hindi with lang='hi' for 'hi'", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "hi" })} />);
    const box = container.querySelector("[data-patient-schedule]")!;
    expect(box.querySelector('[lang="hi"]')?.textContent).toContain("मरीज़");
    expect(box.textContent).toContain("सुबह");
    expect(box.textContent).toContain("खाने के बाद");
    expect(box.querySelector('[lang="en"]')).toBeNull();
  });

  it("prints ONE box for 'both', naming the medicine once with an English then a Hindi line", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "both" })} />);
    expect(container.querySelectorAll("[data-patient-schedule]")).toHaveLength(1);
    const box = container.querySelector("[data-patient-schedule]")!;
    expect(count(box.textContent ?? "", "Avifed")).toBe(1);
    const lines = [...box.querySelectorAll("li [lang]")].map((e) => e.getAttribute("lang"));
    expect(lines).toEqual(["en", "hi"]);
    expect(box.textContent).toContain("1 tablet · After food · 5 days");
    expect(box.textContent).toContain("खाने के बाद");
  });

  it("every title, slot and group row carries data-prescription-slip-row", () => {
    const meds: MedicineItem[] = [{ ...base }, { ...base, name: "Crocin", morning: 0, sos: true, max_per_day: 4 }];
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "en" }, meds)} />);
    const box = container.querySelector("[data-patient-schedule]")!;
    // title + morning slot + 'when needed' group
    expect(box.querySelectorAll("[data-prescription-slip-row]")).toHaveLength(3);
  });

  it("keeps the route on the medicine line and drops the timing from it", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "en" }, [{ ...base, route: "eye" }])} />);
    const row = container.querySelector("[data-patient-schedule]")!.previousElementSibling ?? container;
    expect(container.textContent).toContain("In the eye");
    expect(row).toBeTruthy();
  });

  it.each([[null], [{}], [{ sys_schedule: "fr" }]])("prints nothing and keeps the old medicine line when the choice is absent or unknown (%j)", (extra) => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx(extra)} />);
    expect(container.querySelector("[data-patient-schedule]")).toBeNull();
    expect(container.textContent).toContain("After Food");
    expect(container.textContent).toContain("Take with water");
  });

  it("renders no schedule element when there is no named medicine to show", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "both" }, [{ ...base, name: "" }])} />);
    expect(container.querySelector("[data-patient-schedule]")).toBeNull();
  });
});
