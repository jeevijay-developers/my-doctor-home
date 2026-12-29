import { describe, expect, it } from "vitest";
import { ddmmyyyy, lastDiagnosisOffer } from "./lastDiagnosis";
import type { PreviousRx } from "./previous";

const rx = (date: string, diagnosis: string): PreviousRx => ({
  id: "r", date, diagnosis, medicines: [], medications: "", advice: "", diet_advice: "", lifestyle_advice: "", practitioner_id: null,
});

describe("lastDiagnosisOffer", () => {
  it("offers the latest prescription's diagnosis within 90 days", () => {
    expect(lastDiagnosisOffer([rx("2026-10-01", " Bronchitis ")], "2026-12-29")).toEqual({ diagnosis: "Bronchitis", date: "2026-10-01" });
  });
  it("90 days exactly is still offered, 91 is not", () => {
    expect(lastDiagnosisOffer([rx("2026-10-01", "A")], "2026-12-30")).not.toBeNull(); // 90 days
    expect(lastDiagnosisOffer([rx("2026-10-01", "A")], "2026-12-31")).toBeNull(); // 91 days
  });
  it("offers nothing without a prescription, a diagnosis, or a usable date", () => {
    expect(lastDiagnosisOffer([], "2026-12-29")).toBeNull();
    expect(lastDiagnosisOffer([rx("2026-12-20", "  ")], "2026-12-29")).toBeNull();
    expect(lastDiagnosisOffer([rx("garbage", "A")], "2026-12-29")).toBeNull();
    expect(lastDiagnosisOffer([rx("2027-01-05", "A")], "2026-12-29")).toBeNull(); // dated in the future
  });
  it("only the newest prescription counts, not an older one that had a diagnosis", () => {
    expect(lastDiagnosisOffer([rx("2026-12-20", ""), rx("2026-12-01", "Old")], "2026-12-29")).toBeNull();
  });
  it("formats dd/mm/yyyy", () => { expect(ddmmyyyy("2026-12-05")).toBe("05/12/2026"); });
});
