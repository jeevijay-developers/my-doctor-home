import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { PrescriptionSlipCard, type PrescriptionSlipData } from "./PrescriptionSlip";
import type { ScheduleLanguage, ScheduleView } from "@/lib/rx/patientSchedule";

const build = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rx/patientSchedule", async (orig) => ({ ...(await orig<typeof import("@/lib/rx/patientSchedule")>()), buildSchedule: build }));

const profile = { full_name: "Test Doctor", clinic_name: "Clinic", registration_number: "R1" };
const rx = (extra: unknown): PrescriptionSlipData => ({
  id: "rx-1", patient_id: null, patient_name: "Asha", diagnosis: null, medications: null,
  medicines: [{ name: "Avifed", strength: "10 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 5, food: "after" }],
  advice: null, diet_advice: null, lifestyle_advice: null, follow_up_date: null, follow_up_instructions: null,
  date: "2026-12-28", patient_age: 30, patient_weight: null, patient_gender: "female", visit: null, vitals: null,
  extra: extra as Record<string, unknown> | null,
});

const view = (language: ScheduleLanguage): ScheduleView => ({
  language,
  title: language === "hi" ? "मरीज़ का समय-सारणी" : "Patient schedule",
  slots: [{ key: "morning", label: language === "hi" ? "सुबह" : "Morning", items: [
    { name: "Avifed", amount: "1 tablet", food: "After food", days: "5 days", note: "Take with water" },
  ] }],
  other: [{ kind: "sos", label: "When needed", items: [{ name: "Crocin", amount: "1 tablet", food: "", days: "" }] }],
});

beforeEach(() => { build.mockReset(); build.mockImplementation((_m, l: ScheduleLanguage) => view(l)); });

describe("PrescriptionSlipCard patient schedule", () => {
  it("prints the English schedule for 'en'", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "en" })} />);
    expect(build).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("[data-patient-schedule] [lang]")).toHaveLength(1);
    expect(container.textContent).toContain("Avifed · 1 tablet · After food · 5 days");
    expect(container.textContent).toContain("Take with water");
    expect(container.textContent).toContain("When needed");
    expect(container.textContent).toContain("Crocin · 1 tablet");
  });

  it("prints Hindi with lang='hi' for 'hi'", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "hi" })} />);
    const box = container.querySelector('[data-patient-schedule] [lang="hi"]');
    expect(box).not.toBeNull();
    expect(box!.textContent).toContain("सुबह");
    expect(container.querySelector('[data-patient-schedule] [lang="en"]')).toBeNull();
  });

  it("prints both languages, English first, for 'both'", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "both" })} />);
    const langs = [...container.querySelectorAll("[data-patient-schedule] [lang]")].map((e) => e.getAttribute("lang"));
    expect(langs).toEqual(["en", "hi"]);
  });

  it("every title, slot and group row carries data-prescription-slip-row", () => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "en" })} />);
    const box = container.querySelector("[data-patient-schedule] [lang]")!;
    // title + 1 slot + 1 other group
    expect(box.querySelectorAll("[data-prescription-slip-row]")).toHaveLength(3);
  });

  it.each([[null], [{}], [{ sys_schedule: "fr" }]])("prints nothing when the choice is absent or unknown (%j)", (extra) => {
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx(extra)} />);
    expect(container.querySelector("[data-patient-schedule]")).toBeNull();
    expect(build).not.toHaveBeenCalled();
  });

  it("renders no element at all when the builder returns an empty view", () => {
    build.mockImplementation((_m, l: ScheduleLanguage) => ({ language: l, title: "", slots: [], other: [] }));
    const { container } = render(<PrescriptionSlipCard profile={profile} prescription={rx({ sys_schedule: "both" })} />);
    expect(container.querySelector("[data-patient-schedule]")).toBeNull();
  });
});
