import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { findDuplicateTherapy, ingredientKey, type SafetyLine } from "./safety";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const line = (name: string, strength = "", o: Partial<SafetyLine> = {}): SafetyLine => ({ name, strength, ...o });
const med = (medicine_name: string, status = "active", end_date: string | null = null) => ({ medicine_name, status, end_date });
const TODAY = "2026-12-25";
const find = (lines: SafetyLine[], meds: ReturnType<typeof med>[] = []) => findDuplicateTherapy(lines, meds, TODAY);

describe("ingredientKey", () => {
  it("uses the generic when there is one, else the name without form words and strength", () => {
    expect(ingredientKey(line("Calpol", "500 mg", { generic: "Paracetamol" }))).toBe("paracetamol");
    expect(ingredientKey(line("Tab. Paracetamol 650mg"))).toBe("paracetamol");
    expect(ingredientKey(line("Paracetamol 125 mg/5 ml syrup"))).toBe("paracetamol");
  });

  it("ignores the order and the separator of a combination, but keeps every ingredient", () => {
    const key = ingredientKey(line("Augmentin", "625 mg", { generic: "Amoxicillin + Clavulanic acid" }));
    expect(ingredientKey(line("x", "", { generic: "Clavulanic Acid 125 mg / Amoxicillin 500 mg" }))).toBe(key);
    expect(ingredientKey(line("x", "", { generic: "Amoxicillin and clavulanic acid" }))).toBe(key);
    expect(key).not.toBe(ingredientKey(line("Amoxicillin")));
  });

  it("keeps a number that names the vitamin apart from a strength", () => {
    expect(ingredientKey(line("Vitamin B 12"))).toBe(ingredientKey(line("Vitamin B12")));
    expect(ingredientKey(line("Vitamin B 12"))).not.toBe(ingredientKey(line("Vitamin B-6")));
    expect(ingredientKey(line("Vitamin D3 60K"))).toBe(ingredientKey(line("Vitamin D3")));
    expect(ingredientKey(line("Vitamin K 10 mg"))).toBe(ingredientKey(line("Vitamin K")));
    expect(ingredientKey(line("Vitamin C 10%"))).toBe(ingredientKey(line("Vitamin C")));
    expect(ingredientKey(line("Vitamin K 10 units"))).toBe(ingredientKey(line("Vitamin K")));
    expect(ingredientKey(line("Vitamin B 12 500 mcg/ml"))).toBe(ingredientKey(line("Vitamin B12")));
  });

  it("does not take the next ingredient for the unit under a strength", () => {
    expect(ingredientKey(line("Folic acid 5 mg / L-methylfolate 1 mg"))).toBe("folic acid + l methylfolate");
    expect(ingredientKey(line("Telmisartan 40 mg/Hydrochlorothiazide 12.5 mg"))).toBe("hydrochlorothiazide + telmisartan");
    expect(ingredientKey(line("Amoxicillin 500 mg/Clavulanic acid 125 mg per 5 ml"))).toBe("amoxicillin + clavulanic acid");
  });

  it("is empty for a blank name and never empty for a written one", () => {
    expect(ingredientKey(line("  "))).toBe("");
    expect(ingredientKey(line("पैरासिटामोल"))).toBe("पैरासिटामोल");
  });
});

// The database twin is erx_ingredient_key(). The agreed table lives once, in its SQL test, and both sides are checked
// against it. A number after a name is a strength even without a unit: "Dolo 650" is "dolo" on both sides.
describe("ingredientKey and SQL erx_ingredient_key", () => {
  const sql = readFileSync(resolve(process.cwd(), "supabase/tests/erx/10_rules_framework.sql"), "utf8");
  const cases = JSON.parse(sql.split("$cases$")[1] ?? "[]") as [string, string][];

  it("has a shared table with the documented decisions", () => {
    expect(cases.length).toBeGreaterThan(40);
    expect(cases).toContainEqual(["Tab. Paracetamol 500 mg", "paracetamol"]);
    expect(cases).toContainEqual(["Amoxicillin 250mg/5ml syrup", "amoxicillin"]);
    expect(cases).toContainEqual(["Dolo 650", "dolo"]);
  });

  it.each(cases)("%j -> %j", (text, key) => {
    expect(ingredientKey(line(text))).toBe(key);
  });
});

describe("findDuplicateTherapy on one slip", () => {
  it("warns about two lines with the same drug id", () => {
    const alerts = find([line("Dolo", "650 mg", { drug_id: ID_A }), line("Pan", "40 mg"), line("Other name", "", { drug_id: ID_A.toUpperCase() })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ tier: "warn", code: "DUPLICATE_ON_SLIP", line: 2 });
    expect(alerts[0].message).toContain("Dolo 650 mg");
    expect(alerts[0].message).toContain("Other name");
  });

  it("warns about the same generic in different brands and strengths", () => {
    const alerts = find([
      line("Calpol", "500 mg", { generic: "Paracetamol", drug_id: ID_A }),
      line("Dolo", "650 mg", { generic: "paracetamol ", drug_id: ID_B }),
    ]);
    expect(alerts.map((a) => a.code)).toEqual(["DUPLICATE_ON_SLIP"]);
    expect(alerts[0].message).toMatch(/Paracetamol/);
  });

  it("ignores the strength of typed names", () => {
    expect(find([line("Dolo 500"), line("Tab Dolo", "650 mg")])).toHaveLength(1);
  });

  it("matches a line with a generic to one typed as that generic or as the same brand", () => {
    const calpol = line("Calpol", "500 mg", { generic: "Paracetamol" });
    expect(find([calpol, line("Paracetamol", "650 mg")])).toHaveLength(1);
    expect(find([calpol, line("Calpol 650")])).toHaveLength(1);
  });

  it("does not merge a combination with one of its ingredients, or other medicines", () => {
    expect(find([
      line("Calpol", "500 mg", { generic: "Paracetamol" }),
      line("Combiflam", "", { generic: "Ibuprofen + Paracetamol" }),
      line("Amoxicillin", "500 mg"),
      line("Amoxicillin + Clavulanic acid", "625 mg"),
      line("Pan", "40 mg"),
      line("Pan D", "40 mg"),
    ])).toEqual([]);
  });

  it("trusts two known generics over a shared brand name", () => {
    expect(find([line("Zed", "", { generic: "Cetirizine" }), line("Zed", "", { generic: "Azithromycin" })])).toEqual([]);
  });

  it("reports each extra line once, and never matches rows without a name", () => {
    expect(find([line("Dolo"), line("Dolo"), line("Dolo")]).map((a) => a.line)).toEqual([1, 2]);
    expect(find([line(""), line(" ", "5 mg"), line("", "5 mg")], [med("")])).toEqual([]);
  });
});

describe("findDuplicateTherapy against the patient's medicines", () => {
  it("raises an info alert for an active medicine only", () => {
    const lines = [line("Metformin", "500 mg")];
    const alerts = find(lines, [med("Tab Metformin 850 mg")]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ tier: "info", code: "ALREADY_TAKING", line: 0 });
    expect(alerts[0].message).toMatch(/^Patient is already taking Tab Metformin 850 mg/);
    expect(find(lines, [med("Metformin", "completed")])).toEqual([]);
    expect(find(lines, [med("Metformin + Glimepiride")])).toEqual([]);
  });

  it("matches a linked line to a medicine recorded under its brand or its generic", () => {
    const lines = [line("Calpol", "500 mg", { generic: "Paracetamol" })];
    expect(find(lines, [med("Calpol 650 mg")])).toHaveLength(1);
    expect(find(lines, [med("Paracetamol")])).toHaveLength(1);
  });

  it.each([
    ["Lantus", "10 units"], ["Lantus", "100 units/ml"], ["Lantus", "U-100"], ["Actrapid", "1,000 IU/10 ml"],
    ["Asthalin", "100 mcg/puff"], ["Budecort", "200 mcg/dose"], ["Foracort", "200 mcg / 6 mcg / dose"],
    ["Clotrimazole", "1% w/w"], ["Betnovate", "0.1 % w/v"], ["Fentanyl", "25 mcg/hr"], ["Potchlor", "20 mEq/15 ml"],
    ["Glycomet", "500 mg SR"],
  ])("finds %s %s however the strength was recorded", (name, strength) => {
    expect(find([line(name, strength)], [med(`${name} ${strength}`)])).toHaveLength(1);
    expect(find([line(`${name} ${strength}`)], [med(`${name} ${strength}`)])).toHaveLength(1);
    expect(find([line(name, strength), line(`${name} ${strength}`)])).toHaveLength(1);
  });

  it("finds the medicine at another strength or without one", () => {
    expect(find([line("Lantus", "100 units/ml")], [med("Lantus")])).toHaveLength(1);
    expect(find([line("Lantus")], [med("Inj Lantus 10 units")])).toHaveLength(1);
    expect(find([line("Asthalin", "100 mcg/puff")], [med("Asthalin 200 mcg/dose")])).toHaveLength(1);
  });

  it("does not claim a finished course is still being taken, and prefers one that is", () => {
    const lines = [line("Azithromycin", "500 mg")];
    const [alert] = find(lines, [med("Azithromycin 500 mg", "active", "2026-12-01")]);
    expect(alert).toMatchObject({ tier: "info", code: "ALREADY_TAKING" });
    expect(alert.message).not.toMatch(/already taking/);
    expect(alert.message).toContain("Dec 1, 2026");
    const both = find(lines, [med("Azithromycin 250 mg", "active", "2026-12-01"), med("Azithromycin 500 mg", "active", TODAY)]);
    expect(both).toHaveLength(1);
    expect(both[0].message).toBe("Patient is already taking Azithromycin 500 mg.");
  });

  it("gives one info alert for a medicine written on two lines", () => {
    const alerts = find([line("Dolo", "650 mg"), line("Dolo", "650 mg")], [med("Dolo 650 mg")]);
    expect(alerts.map((a) => a.code)).toEqual(["DUPLICATE_ON_SLIP", "ALREADY_TAKING"]);
  });
});
