import { describe, it, expect } from "vitest";
import { QUALIFICATION_SUGGESTIONS, suggestQualifications, applyQualification } from "./qualifications";
import { formatQualifications } from "./doctorSite/doctorFacts";

describe("qualification suggestions", () => {
  it("every suggestion keeps its casing through formatQualifications", () => {
    for (const q of QUALIFICATION_SUGGESTIONS) expect(formatQualifications(q)).toBe(q);
  });

  it("suggests by prefix for the entry after the last comma", () => {
    expect(suggestQualifications("MBBS, M")).toEqual(expect.arrayContaining(["MD", "MS", "MCh", "MDS"]));
    expect(suggestQualifications("MBBS, M")).not.toContain("MBBS");
  });

  it("skips degrees already entered and exact matches", () => {
    expect(suggestQualifications("MBBS, ")).not.toContain("MBBS");
    expect(suggestQualifications("MD (Cardiology), ")).not.toContain("MD");
    expect(suggestQualifications("MBBS")).not.toContain("MBBS");
  });

  it("returns nothing for free text that matches no degree", () => {
    expect(suggestQualifications("Fellowship in Zzz")).toEqual([]);
  });

  it("applies a suggestion as a comma-separated list", () => {
    expect(applyQualification("mb", "MBBS")).toBe("MBBS");
    expect(applyQualification("MBBS, M", "MD")).toBe("MBBS, MD");
  });
});
