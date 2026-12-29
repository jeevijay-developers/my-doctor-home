import { describe, it, expect } from "vitest";
import { rankReasons, isKnownDiagnosis } from "./visitReason";

const long = "x".repeat(80);
const history = ["Knee pain", "knee pain ", "Dengue", "Dengue", "Dengue", "one off", long, long];

describe("rankReasons", () => {
  it("offers only short reasons used at least twice, most used first", () => {
    expect(rankReasons(history, "")).toEqual(["Dengue", "Knee pain"]);
  });

  it("narrows to what is being typed", () => {
    expect(rankReasons(history, "kne")).toEqual(["Knee pain"]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 12 }, (_, i) => `r${i}`);
    expect(rankReasons([...many, ...many], "")).toHaveLength(8);
  });
});

describe("isKnownDiagnosis", () => {
  it("matches only the whole wording, ignoring case and spaces", () => {
    expect(isKnownDiagnosis(" dengue ", ["Dengue"])).toBe(true);
    expect(isKnownDiagnosis("fever", ["Dengue fever"])).toBe(false);
    expect(isKnownDiagnosis("", [""])).toBe(false);
  });
});
