import { describe, expect, it } from "vitest";
import { emptyMedicineItem, parseMedicineItems } from "./prescriptionMedicines";

describe("emptyMedicineItem", () => {
  it("returns a blank after-food item and a fresh object each time", () => {
    const a = emptyMedicineItem();
    expect(a).toEqual({ name: "", strength: "", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after" });
    a.name = "x";
    expect(emptyMedicineItem().name).toBe("");
  });
});

describe("parseMedicineItems", () => {
  it("returns [] for non-arrays", () => {
    for (const v of [null, undefined, "x", 5, {}, { name: "a" }]) expect(parseMedicineItems(v)).toEqual([]);
  });
  it("parses a well-formed row", () => {
    expect(
      parseMedicineItems([{ name: "Paracetamol", strength: "500mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "before" }]),
    ).toEqual([{ name: "Paracetamol", strength: "500mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "before" }]);
  });
  it("drops rows without a (non-blank) name, and non-object entries", () => {
    const out = parseMedicineItems([null, 3, "x", [], { name: "" }, { name: "   " }, { strength: "1mg" }, { name: "Ok" }]);
    // arrays are objects: [] has no name so is dropped too
    expect(out.map((m) => m.name)).toEqual(["Ok"]);
  });
  it("coerces malformed fields to safe defaults", () => {
    const [m] = parseMedicineItems([
      { name: "X", strength: 5, morning: true, afternoon: "1", evening: 2, durationDays: "7", food: "with" },
    ]);
    expect(m).toEqual({ name: "X", strength: "", morning: 0, afternoon: 0, evening: 0, durationDays: 0, food: "after" });
  });
  it("durationDays must be a positive number", () => {
    const days = (d: unknown) => parseMedicineItems([{ name: "X", durationDays: d }])[0].durationDays;
    expect(days(1)).toBe(1);
    expect(days(0)).toBe(0);
    expect(days(-3)).toBe(0);
    expect(days(NaN)).toBe(0);
    expect(days(null)).toBe(0);
  });
  it("preserves order", () => {
    expect(parseMedicineItems([{ name: "B" }, { name: "A" }]).map((m) => m.name)).toEqual(["B", "A"]);
  });
  it("keeps a name with surrounding whitespace verbatim", () => {
    expect(parseMedicineItems([{ name: " Dolo " }])[0].name).toBe(" Dolo ");
  });
});

describe("parseMedicineItems v2 keys", () => {
  const legacy = { name: "X", strength: "1 mg", morning: 1, afternoon: 0, evening: 0, durationDays: 2, food: "after" };
  const parse = (o: object) => parseMedicineItems([{ ...legacy, ...o }])[0];
  const step = { days: 2, morning: 1, afternoon: 0, evening: 1 };

  it("adds no key to a legacy row", () => {
    expect(parse({})).toStrictEqual(legacy);
  });
  it("keeps valid values", () => {
    const extra = {
      drug_id: "3f0c1c52-7d6f-4d5b-9c0a-2f6f3a1b9e10", generic: "Paracetamol", route: "oral", unit: "tablet", dose_amount: 0.5,
      every_hours: 8, sos: true, max_per_day: 3, stat: true, instruction: "With water", taper: [step, { ...step, dose_amount: 2 }],
    };
    expect(parse(extra)).toStrictEqual({ ...legacy, ...extra });
    expect(parse({ instruction: "  With water " }).instruction).toBe("With water");
  });
  it.each<[string, unknown[]]>([
    ["drug_id", ["", "abc", 5, null]],
    ["generic", ["", "  ", "x".repeat(161), 5]],
    ["route", ["", "mouth", "toString", 1]],
    ["unit", ["", "pill", null]],
    ["dose_amount", [0, -1, 1001, NaN, Infinity, "2", null]],
    ["every_hours", [0, 73, 1.5, "8"]],
    ["sos", [false, 1, "true"]],
    ["max_per_day", [3]], // only with sos
    ["stat", [false, 1]],
    ["instruction", ["", " ", "x".repeat(201), 5]],
    ["taper", [[], {}, "x", [null], Array(7).fill(step), [{ ...step, days: 0 }], [{ ...step, days: 366 }], [{ ...step, morning: true }], [step, { ...step, dose_amount: -1 }]]],
  ])("drops an invalid %s", (key, values) => {
    for (const v of values) expect(parse({ [key]: v })).toStrictEqual(legacy);
  });
  it("drops an out-of-range max_per_day but keeps sos", () => {
    for (const v of [0, 25, "3"]) expect(parse({ sos: true, max_per_day: v })).toStrictEqual({ ...legacy, sos: true });
  });
});
