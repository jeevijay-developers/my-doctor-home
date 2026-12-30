import { describe, expect, it } from "vitest";
import { APPROVED_REASONS, reasonsFor, approvedConditions, type ReasonLists } from "./specialityReasons";

const lists: ReasonLists = {
  "General Physician": [{ label: "Fever", kind: "symptom" }],
  Orthopedic: [{ label: "Knee pain", kind: "symptom" }, { label: "Arthritis", kind: "condition" }],
};

describe("speciality reasons", () => {
  it("ships no list until a doctor has approved one", () => {
    expect(APPROVED_REASONS).toEqual({});
    expect(reasonsFor("Orthopedic")).toEqual([]);
  });

  it("gives the speciality's own list, whatever the letter case", () => {
    expect(reasonsFor(" orthopedic ", lists).map((r) => r.label)).toEqual(["Knee pain", "Arthritis"]);
  });

  it("gives General Physician only when the speciality is unknown or 'Other'", () => {
    for (const s of [null, "", "Other", "Something new"]) expect(reasonsFor(s, lists)).toEqual(lists["General Physician"]);
    expect(reasonsFor("Cardiologist", lists)).toEqual([]);
  });

  it("names the conditions of every list", () => {
    expect(approvedConditions(lists)).toEqual(["Arthritis"]);
  });
});
