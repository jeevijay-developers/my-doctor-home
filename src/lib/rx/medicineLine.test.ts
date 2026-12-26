import { describe, expect, it } from "vitest";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { doseKind, doseText, lineQuantity, validateLine } from "./medicineLine";

const line = (o: Partial<MedicineItem> = {}): MedicineItem => ({
  name: "Dolo", strength: "650 mg", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after", ...o,
});
const taper: MedicineItem["taper"] = [
  { days: 2, morning: 1, afternoon: 0, evening: 1 },
  { days: 3, morning: 1, afternoon: 0, evening: 0 },
];

describe("doseKind", () => {
  it("follows taper > stat > sos > every_hours > schedule", () => {
    const all = { taper, stat: true, sos: true, every_hours: 8 } as const;
    expect(doseKind(line(all))).toBe("taper");
    expect(doseKind(line({ ...all, taper: undefined }))).toBe("stat");
    expect(doseKind(line({ sos: true, every_hours: 8 }))).toBe("sos");
    expect(doseKind(line({ every_hours: 8 }))).toBe("every_hours");
    expect(doseKind(line({ morning: 1 }))).toBe("schedule");
    expect(doseKind(line({ taper: [] }))).toBe("schedule");
  });
});

describe("lineQuantity", () => {
  it.each<[string, Partial<MedicineItem>, number | null]>([
    ["1-0-1 x5", { morning: 1, evening: 1, durationDays: 5 }, 10],
    ["1-1-1 x3", { morning: 1, afternoon: 1, evening: 1, durationDays: 3 }, 9],
    ["schedule with a dose", { morning: 1, evening: 1, durationDays: 5, dose_amount: 2 }, 20],
    ["rounds up", { morning: 1, durationDays: 5, dose_amount: 0.5 }, 3],
    ["no rounding up from floating point noise", { morning: 1, afternoon: 1, evening: 1, durationDays: 10, dose_amount: 0.1 }, 3],
    ["every 8h x3d", { every_hours: 8, durationDays: 3, dose_amount: 1 }, 9],
    ["every 6h x2d half", { every_hours: 6, durationDays: 2, dose_amount: 0.5 }, 4],
    ["every 5h rounds doses up", { every_hours: 5, durationDays: 1 }, 5],
    ["every 5h x3d", { every_hours: 5, durationDays: 3 }, 15],
    ["every 48h x4d", { every_hours: 48, durationDays: 4 }, 2],
    ["every 72h x3d", { every_hours: 72, durationDays: 3 }, 1],
    ["every 0h", { every_hours: 0, durationDays: 3 }, null],
    ["every 8h no days", { every_hours: 8 }, null],
    ["sos max 3 x5d", { sos: true, max_per_day: 3, durationDays: 5 }, 15],
    ["sos no days", { sos: true, max_per_day: 3 }, null],
    ["sos no max", { sos: true, durationDays: 5 }, null],
    ["stat", { stat: true }, 1],
    ["stat dose 2", { stat: true, dose_amount: 2 }, 2],
    ["taper", { taper }, 7],
    ["taper with a line dose", { taper, dose_amount: 2 }, 14],
    ["taper step dose wins", { taper: [{ ...taper[0], dose_amount: 3 }, taper[1]], dose_amount: 2 }, 18],
    ["taper step without a dose", { taper: [taper[0], { days: 3, morning: 0, afternoon: 0, evening: 0 }] }, null],
    ["no toggles", { durationDays: 5 }, null],
    ["no days", { morning: 1 }, null],
  ])("%s", (_label, o, expected) => {
    expect(lineQuantity(line(o))).toBe(expected);
  });
});

describe("doseText", () => {
  // Legacy lines: exactly the second line PrescriptionSlip.tsx prints.
  it.each<[Partial<MedicineItem>, string]>([
    [{ morning: 1, afternoon: 1, evening: 1, durationDays: 5, food: "before" }, "Morning, Afternoon, Evening/Night  ·  5 days  ·  Before Food"],
    [{ morning: 1, durationDays: 1 }, "Morning  ·  1 day  ·  After Food"],
    [{ durationDays: 3 }, "3 days  ·  After Food"],
    [{ evening: 1 }, "Evening/Night  ·  After Food"],
    [{}, "After Food"],
  ])("legacy %j", (o, expected) => {
    expect(doseText(line(o))).toBe(expected);
  });
  it.each<[Partial<MedicineItem>, string]>([
    [{ morning: 1, durationDays: 5, dose_amount: 2, unit: "tablet", route: "oral" }, "2 tablets  ·  By mouth  ·  Morning  ·  5 days  ·  After Food"],
    [{ every_hours: 8, durationDays: 3, dose_amount: 5, unit: "ml" }, "5 ml  ·  Every 8 hours  ·  3 days  ·  After Food"],
    [{ every_hours: 1, durationDays: 1, dose_amount: 1, unit: "drops" }, "1 drop  ·  Every hour  ·  1 day  ·  After Food"],
    [{ sos: true, max_per_day: 3, durationDays: 5 }, "When needed (SOS), max 3 doses a day  ·  5 days  ·  After Food"],
    [{ sos: true, max_per_day: 1 }, "When needed (SOS), max 1 dose a day  ·  After Food"],
    [{ stat: true, dose_amount: 2, durationDays: 4 }, "Dose 2  ·  One time, now (stat)  ·  After Food"],
    [{ taper }, "Morning, Evening/Night for 2 days, then Morning for 3 days  ·  After Food"],
    [
      { taper: [{ ...taper[0], dose_amount: 2 }, taper[1]], dose_amount: 1, unit: "tablet" },
      "2 tablets Morning, Evening/Night for 2 days, then 1 tablet Morning for 3 days  ·  After Food",
    ],
  ])("v2 %j", (o, expected) => {
    expect(doseText(line(o))).toBe(expected);
  });
});

describe("validateLine", () => {
  it.each<[string, Partial<MedicineItem>, RegExp | null]>([
    ["name", { name: " " }, /medicine name/],
    ["strength", { strength: "" }, /strength/],
    ["schedule needs days", { morning: 1 }, /valid duration/],
    ["schedule ok", { morning: 1, durationDays: 2 }, null],
    ["every_hours needs days", { every_hours: 8 }, /valid duration/],
    ["every_hours range", { every_hours: 73, durationDays: 2 }, /hours/],
    ["every_hours ok", { every_hours: 8, durationDays: 2 }, null],
    ["sos needs a maximum", { sos: true }, /maximum/],
    ["sos ok without days", { sos: true, max_per_day: 3 }, null],
    ["sos with unreadable days", { sos: true, max_per_day: 3, durationDays: NaN }, /valid duration/],
    ["stat ok", { stat: true }, null],
    ["taper ok", { taper }, null],
    ["taper step days", { taper: [{ ...taper[0], days: 0 }] }, /tapering step/],
    ["taper step without a time", { taper: [{ days: 2, morning: 0, afternoon: 0, evening: 0 }] }, /tapering step/],
    ["taper step dose", { taper: [{ ...taper[0], dose_amount: NaN }] }, /tapering step/],
    ["taper too long", { taper: Array(7).fill(taper[0]) }, /6 tapering steps/],
    ["dose amount", { stat: true, dose_amount: 1001 }, /dose amount/],
    ["long instruction", { stat: true, instruction: "x".repeat(201) }, /200/],
    ["long generic", { stat: true, generic: "x".repeat(161) }, /160/],
  ])("%s", (_label, o, expected) => {
    const result = validateLine(line(o));
    if (expected) expect(result).toMatch(expected);
    else expect(result).toBeNull();
  });
});
