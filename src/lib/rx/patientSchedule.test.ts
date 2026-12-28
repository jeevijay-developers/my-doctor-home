import { describe, expect, it } from "vitest";
import { emptyMedicineItem, type MedicineItem } from "@/lib/prescriptionMedicines";
import { buildSchedule, buildScheduleGroups, scheduleChoice, scheduleLanguages, type ScheduleView } from "./patientSchedule";
import { SCHEDULE_TEXT } from "./patientScheduleText";

const med = (o: Partial<MedicineItem> = {}): MedicineItem => ({
  name: "Paracetamol", strength: "500 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 5, food: "after", ...o,
});
const texts = (v: ScheduleView): string =>
  [...v.slots.flatMap((s) => s.items), ...v.other.flatMap((o) => o.items)]
    .map((i) => [i.name, i.amount, i.food, i.days, i.note].join(" ")).join(" | ");

describe("schedule lines", () => {
  it("puts a morning line under Morning (en)", () => {
    const v = buildSchedule([med({ dose_amount: 1, unit: "tablet" })], "en");
    expect(v.title).toBe("Patient schedule");
    expect(v.slots).toHaveLength(1);
    expect(v.slots[0]).toMatchObject({ key: "morning", label: "Morning" });
    expect(v.slots[0].items[0]).toEqual({ name: "Paracetamol", amount: "1 tablet", food: "After food", days: "5 days" });
    expect(v.other).toEqual([]);
  });
  it("puts a morning+night line under both slots (hi)", () => {
    const v = buildSchedule([med({ evening: 1, dose_amount: 2, unit: "tablet", food: "before" })], "hi");
    expect(v.title).toBe("मरीज़ के लिए समय-सारणी");
    expect(v.slots.map((s) => [s.key, s.label])).toEqual([["morning", "सुबह"], ["night", "रात"]]);
    expect(v.slots[1].items[0]).toMatchObject({ amount: "2 गोलियाँ", food: "खाने से पहले", days: "5 दिन" });
  });
  it("keeps prescription order inside a slot and skips empty slots", () => {
    const v = buildSchedule([med({ name: "B", afternoon: 1, morning: 0 }), med({ name: "A", afternoon: 1, morning: 0 })], "en");
    expect(v.slots.map((s) => s.key)).toEqual(["afternoon"]);
    expect(v.slots[0].items.map((i) => i.name)).toEqual(["B", "A"]);
  });
  it("uses singular day", () => {
    expect(buildSchedule([med({ durationDays: 1 })], "en").slots[0].items[0].days).toBe("1 day");
  });
  it("old lines without v2 keys give a sensible schedule", () => {
    const v = buildSchedule([med({ morning: 1, evening: 1 })], "en");
    expect(v.slots[0].items[0]).toEqual({ name: "Paracetamol", amount: "", food: "After food", days: "5 days" });
    expect(v.slots[1].key).toBe("night");
  });
  it("amount without a unit or with 'other' reads Dose N", () => {
    expect(buildSchedule([med({ dose_amount: 2 })], "en").slots[0].items[0].amount).toBe("Dose 2");
    expect(buildSchedule([med({ dose_amount: 2, unit: "other" })], "hi").slots[0].items[0].amount).toBe("खुराक 2");
  });
});

describe("other dose kinds", () => {
  it("sos", () => {
    const m = med({ sos: true, max_per_day: 4, dose_amount: 1, unit: "tablet", durationDays: 3 });
    const en = buildSchedule([m], "en");
    expect(en.slots).toEqual([]);
    expect(en.other[0]).toMatchObject({ kind: "sos", label: "When needed" });
    expect(en.other[0].items[0]).toMatchObject({ amount: "1 tablet, max 4 a day", days: "" });
    const hi = buildSchedule([m], "hi");
    expect(hi.other[0].label).toBe("ज़रूरत पड़ने पर");
    expect(hi.other[0].items[0].amount).toBe("1 गोली, दिन में ज़्यादा से ज़्यादा 4 बार");
  });
  it("stat has no days", () => {
    const v = buildSchedule([med({ stat: true, dose_amount: 5, unit: "ml", durationDays: 0 })], "en");
    expect(v.other[0]).toMatchObject({ kind: "stat", label: "One time, now" });
    expect(v.other[0].items[0]).toMatchObject({ amount: "5 ml", days: "" });
    expect(buildSchedule([med({ stat: true })], "hi").other[0].label).toBe("अभी एक बार");
  });
  it("every_hours keeps days", () => {
    const m = med({ every_hours: 6, dose_amount: 1, unit: "capsule", durationDays: 3 });
    expect(buildSchedule([m], "en").other[0].items[0]).toMatchObject({ amount: "1 capsule, every 6 hours", days: "3 days" });
    const hi = buildSchedule([m], "hi");
    expect(hi.other[0].label).toBe("नियमित अंतराल पर");
    expect(hi.other[0].items[0]).toMatchObject({ amount: "1 कैप्सूल, हर 6 घंटे", days: "3 दिन" });
    expect(buildSchedule([med({ every_hours: 1 })], "en").other[0].items[0].amount).toBe("every 1 hour");
  });
  it("taper with 3 steps", () => {
    const m = med({
      dose_amount: 1, unit: "tablet",
      taper: [
        { days: 3, morning: 1, afternoon: 0, evening: 1, dose_amount: 2 },
        { days: 3, morning: 1, afternoon: 0, evening: 0 },
        { days: 2, morning: 0, afternoon: 0, evening: 1, dose_amount: 0.5 },
      ],
    });
    const en = buildSchedule([m], "en");
    expect(en.other[0]).toMatchObject({ kind: "taper", label: "Reducing course" });
    expect(en.other[0].items[0].amount).toBe(
      "2 tablets Morning, Night for 3 days then 1 tablet Morning for 3 days then 0.5 tablet Night for 2 days",
    );
    expect(en.other[0].items[0].days).toBe("");
    const hi = buildSchedule([m], "hi");
    expect(hi.other[0].label).toBe("धीरे-धीरे कम करने का क्रम");
    expect(hi.other[0].items[0].amount).toBe(
      "2 गोलियाँ सुबह, रात 3 दिन तक फिर 1 गोली सुबह 3 दिन तक फिर 0.5 गोली रात 2 दिन तक",
    );
  });
  it("groups appear in a fixed order", () => {
    const v = buildSchedule([med({ every_hours: 8 }), med({ stat: true }), med({ sos: true, max_per_day: 2 })], "en");
    expect(v.other.map((o) => o.kind)).toEqual(["sos", "stat", "every_hours"]);
  });
});

describe("units", () => {
  it.each([
    ["tablet", 1, "1 tablet"], ["tablet", 2, "2 tablets"], ["capsule", 2, "2 capsules"], ["ml", 5, "5 ml"],
    ["drops", 1, "1 drop"], ["drops", 3, "3 drops"], ["puffs", 2, "2 puffs"], ["units", 10, "10 units"], ["g", 2, "2 g"],
  ] as const)("en %s x%s", (unit, n, out) => {
    expect(buildSchedule([med({ unit, dose_amount: n })], "en").slots[0].items[0].amount).toBe(out);
  });
  it.each([
    ["tablet", 1, "1 गोली"], ["tablet", 2, "2 गोलियाँ"], ["capsule", 2, "2 कैप्सूल"], ["ml", 5, "5 मिली"],
    ["drops", 1, "1 बूंद"], ["drops", 3, "3 बूंदें"], ["puffs", 2, "2 पफ"], ["units", 10, "10 यूनिट"], ["g", 2, "2 ग्राम"],
  ] as const)("hi %s x%s", (unit, n, out) => {
    expect(buildSchedule([med({ unit, dose_amount: n })], "hi").slots[0].items[0].amount).toBe(out);
  });
  it("fractions below one stay singular", () => {
    expect(buildSchedule([med({ unit: "tablet", dose_amount: 0.5 })], "en").slots[0].items[0].amount).toBe("0.5 tablet");
  });
});

describe("names", () => {
  it("cuts long NRCeS-style names before the first number", () => {
    const n = "Avifed 500 mg/vial + 2 g/vial powder for solution for injection";
    expect(buildSchedule([med({ name: n })], "en").slots[0].items[0].name).toBe("Avifed");
  });
  it("keeps names of 36 characters or fewer whole", () => {
    expect(buildSchedule([med({ name: "Vitamin D3 60000 IU" })], "en").slots[0].items[0].name).toBe("Vitamin D3 60000 IU");
  });
  it("keeps digits inside a word when cutting a long name", () => {
    const n = "Vitamin D3 60000 IU chewable tablets for oral use only";
    expect(buildSchedule([med({ name: n })], "en").slots[0].items[0].name).toBe("Vitamin D3");
  });
  it("keeps a long name whole when no number token, or fewer than 3 characters would remain, or it starts with a digit", () => {
    const long = "Amoxicillin and clavulanate potassium oral suspension";
    expect(buildSchedule([med({ name: long })], "en").slots[0].items[0].name).toBe(long);
    const short = "Ab 500 mg tablets of a rather long product name";
    expect(buildSchedule([med({ name: short })], "en").slots[0].items[0].name).toBe(short);
    const digit = "500 mg tablets of a rather long product name here";
    expect(buildSchedule([med({ name: digit })], "en").slots[0].items[0].name).toBe(digit);
  });
  it("trims and collapses spaces; skips empty names", () => {
    const v = buildSchedule([med({ name: "  Dolo   650  " }), med({ name: "   " }), med({ name: "" })], "en");
    expect(v.slots[0].items.map((i) => i.name)).toEqual(["Dolo 650"]);
  });
  it("everything empty gives an empty schedule", () => {
    expect(buildSchedule([], "en")).toEqual({ language: "en", title: "Patient schedule", slots: [], other: [] });
    expect(buildSchedule([med({ morning: 0 })], "en").slots).toEqual([]);
  });
});

describe("note", () => {
  it("copies the instruction verbatim, even in Hindi", () => {
    const v = buildSchedule([med({ instruction: "  Take with warm water  " })], "hi");
    expect(v.slots[0].items[0].note).toBe("Take with warm water");
    expect(buildSchedule([med({ instruction: "गुनगुने पानी के साथ लें" })], "en").slots[0].items[0].note).toBe("गुनगुने पानी के साथ लें");
  });
  it("is omitted when empty", () => {
    expect("note" in buildSchedule([med({ instruction: "   " })], "en").slots[0].items[0]).toBe(false);
    expect("note" in buildSchedule([med()], "en").slots[0].items[0]).toBe(false);
  });
});

describe("helpers", () => {
  it("scheduleChoice", () => {
    expect(scheduleChoice({ sys_schedule: "en" })).toBe("en");
    expect(scheduleChoice({ sys_schedule: "hi" })).toBe("hi");
    expect(scheduleChoice({ sys_schedule: "both" })).toBe("both");
    expect(scheduleChoice({ sys_schedule: "fr" })).toBeNull();
    expect(scheduleChoice({})).toBeNull();
    expect(scheduleChoice(null)).toBeNull();
    expect(scheduleChoice("x")).toBeNull();
  });
  it("scheduleLanguages", () => {
    expect(scheduleLanguages("en")).toEqual(["en"]);
    expect(scheduleLanguages("hi")).toEqual(["hi"]);
    expect(scheduleLanguages("both")).toEqual(["en", "hi"]);
  });
});

describe("word tables", () => {
  it("hi and en have the same keys", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && !Array.isArray(v) ? keys(v).map((s) => `${k}.${s}`) : [k])).sort();
    expect(keys(SCHEDULE_TEXT.hi)).toEqual(keys(SCHEDULE_TEXT.en));
  });
  it("no empty words", () => {
    for (const lang of ["en", "hi"] as const) {
      const walk = (v: unknown): void => {
        if (typeof v === "string") expect(v.trim()).not.toBe("");
        else Object.values(v as object).forEach(walk);
      };
      walk(SCHEDULE_TEXT[lang]);
    }
  });
});

describe("numbers are never changed", () => {
  const lines: MedicineItem[] = [
    med({ dose_amount: 1.5, unit: "tablet", durationDays: 12, evening: 1 }),
    med({ name: "Salbutamol", sos: true, max_per_day: 6, dose_amount: 2, unit: "puffs", durationDays: 0 }),
    med({ name: "Syrup", every_hours: 8, dose_amount: 7.5, unit: "ml", durationDays: 4 }),
    med({ name: "Inj", stat: true, dose_amount: 250, unit: "units", durationDays: 0 }),
    med({ name: "Prednisolone", dose_amount: 4, unit: "tablet", taper: [
      { days: 5, morning: 1, afternoon: 1, evening: 0 }, { days: 4, morning: 1, afternoon: 0, evening: 0, dose_amount: 3 }, { days: 7, morning: 0, afternoon: 0, evening: 1, dose_amount: 1 },
    ] }),
    med({ name: "Drops", dose_amount: 2, unit: "other", durationDays: 30 }),
  ];
  const numbersIn = (s: string): string[] => s.match(/\d+(?:\.\d+)?/g) ?? [];
  const sourceNumbers = (m: MedicineItem): string[] =>
    [m.dose_amount, m.max_per_day, m.every_hours, m.durationDays || undefined, ...(m.taper ?? []).flatMap((s) => [s.days, s.dose_amount])]
      .filter((n): n is number => n !== undefined).map(String);
  it.each(["en", "hi"] as const)("every number in the source appears unchanged (%s)", (lang) => {
    for (const m of lines) {
      const out = numbersIn(texts(buildSchedule([{ ...m, name: "X" + "yz" }], lang)));
      for (const n of sourceNumbers(m)) expect(out).toContain(n);
    }
  });
  it.each(["en", "hi"] as const)("no number appears that is not in the source (%s)", (lang) => {
    for (const m of lines) {
      const allowed = new Set(sourceNumbers(m));
      const out = numbersIn(texts(buildSchedule([{ ...m, name: "Xyz" }], lang)));
      for (const n of out) expect(allowed.has(n)).toBe(true);
    }
  });
});

describe("a plain line with no time of day", () => {
  it("is listed under its own group so no medicine is missing", () => {
    const m = { ...emptyMedicineItem(), name: "Zincovit", strength: "1", durationDays: 10 };
    const en = buildSchedule([m], "en");
    expect(en.slots).toEqual([]);
    expect(en.other).toHaveLength(1);
    expect(en.other[0].kind).toBe("unscheduled");
    expect(en.other[0].items[0].name).toBe("Zincovit");
    expect(buildSchedule([m], "hi").other[0].label).toContain("डॉक्टर");
  });
});

describe("buildScheduleGroups", () => {
  const m = (over: Partial<MedicineItem> = {}): MedicineItem => ({ ...emptyMedicineItem(), name: "Avifed", strength: "10 mg", morning: 1, durationDays: 5, dose_amount: 1, unit: "tablet", ...over });

  it("names each medicine once and gives a line per language for 'both'", () => {
    const v = buildScheduleGroups([m()], "both")!;
    expect(v.titles.map((t) => t.language)).toEqual(["en", "hi"]);
    expect(v.groups).toHaveLength(1);
    expect(v.groups[0].items).toHaveLength(1);
    expect(v.groups[0].labels.map((l) => l.language)).toEqual(["en", "hi"]);
    expect(v.groups[0].items[0].lines.map((l) => l.language)).toEqual(["en", "hi"]);
    expect(v.groups[0].items[0].lines[0].text).toBe("1 tablet · After food · 5 days");
  });

  it("gives one line for a single language, in the order slots then other groups", () => {
    const v = buildScheduleGroups([m({ sos: true, max_per_day: 3, morning: 0 }), m({ name: "Zinc", morning: 0, evening: 1 })], "en")!;
    expect(v.groups.map((g) => g.key)).toEqual(["night", "sos"]);
    expect(v.groups.every((g) => g.items.every((i) => i.lines.length === 1))).toBe(true);
  });

  it("keeps the doctor's note once and unchanged", () => {
    const v = buildScheduleGroups([m({ instruction: "रात को लें" })], "both")!;
    expect(v.groups[0].items[0].note).toBe("रात को लें");
  });

  it("is null with no choice or nothing to show", () => {
    expect(buildScheduleGroups([m()], null)).toBeNull();
    expect(buildScheduleGroups([m({ name: "" })], "both")).toBeNull();
  });
});
