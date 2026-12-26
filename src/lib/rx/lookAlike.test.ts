import { describe, it, expect } from "vitest";
import { findLookAlikes } from "./lookAlike";
import type { SafetyLine } from "./safety";

const line = (name: string, over: Partial<SafetyLine> = {}): SafetyLine => ({ name, strength: "", ...over });
const found = (...names: (string | SafetyLine)[]) => findLookAlikes(names.map((n) => (typeof n === "string" ? line(n) : n)));

describe("findLookAlikes", () => {
  it("raises one info alert on the second line, with the differing letters in capitals", () => {
    const alerts = found("Pan", "Hydroxyzine", "Hydralazine");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ tier: "info", code: "LOOK_ALIKE", line: 2 });
    expect(alerts[0].message).toContain("hydrOXYzine / hydrALAzine");
  });

  it.each([
    ["Tab Hydroxyzine 25 mg", "HYDRALAZINE 50mg", "hydrOXYzine / hydrALAzine"], // form, strength and capitals do not count
    ["Prednisone", "Prednisolone", "prednisone / prednisoLOne"],
    ["Cefuroxime", "Cefotaxime", "cefUROxime / cefOTAxime"],
    ["Pan", "Pan D", "pan / pan D"],
  ])("%s and %s", (a, b, hint) => {
    expect(found(a, b).map((x) => x.message).join()).toContain(hint);
  });

  it("compares the generics of brands", () => {
    const lamisil = line("Lamisil", { generic: "Terbinafine" });
    expect(found(lamisil, line("Lamisel", { generic: "Lamotrigine" }))).toHaveLength(1);
    expect(found(lamisil, line("Lamisel", { generic: "terbinafine" }))).toEqual([]);
  });

  it.each([
    ["a combination of the same ingredient", ["Amoxicillin", "Amoxicillin Clavulanic"]],
    ["the same name", ["Dolo 500", "Dolo 650"]],
    ["the same drug link", [line("Dolo", { drug_id: "d1" }), line("Dola", { drug_id: "d1" })]],
    ["a name that is the other's generic", [line("Amoxycillin", { generic: "Amoxicillin" }), "Amoxicillin"]],
    ["a different start", ["Celexa", "Zelexa"]],
    ["three differences in shorter names", ["Losartan", "Lostavir"]],
    ["names of one or two letters", ["AB", "AC"]],
    ["blank and non-Latin names", ["", " ", "पैरासिटामोल", "पैरासिटामॉल"]],
  ] as [string, (string | SafetyLine)[]][])("says nothing for %s", (_what, names) => {
    expect(found(...names)).toEqual([]);
  });

  it("does not repeat a pair when a medicine is on the slip twice", () => {
    expect(found("Hydroxyzine", "Hydralazine", "Hydroxyzine")).toHaveLength(1);
  });
});
