import { describe, expect, it } from "vitest";
import { classifyRecallRow, summarizeRecallTrace, type RecallTraceRow } from "./recall";

const row = (over: Partial<RecallTraceRow>): RecallTraceRow => ({
  sale_id: "s1", sale_date: "2026-12-01T10:00:00Z", patient_id: "p1", patient_name: "Asha",
  patient_phone: "9876543210", patient_record_missing: false, qty: 1, ...over,
});

describe("recall trace classification", () => {
  it("separates anonymous, record-missing, no-phone and reachable rows", () => {
    expect(classifyRecallRow(row({ patient_id: null, patient_name: null, patient_phone: null }))).toBe("anonymous");
    expect(classifyRecallRow(row({ patient_record_missing: true, patient_name: null, patient_phone: null }))).toBe("record_missing");
    expect(classifyRecallRow(row({ patient_phone: "  " }))).toBe("no_phone");
    expect(classifyRecallRow(row({}))).toBe("reachable");
  });

  it("counts a patient once however many sales they have", () => {
    const s = summarizeRecallTrace([
      row({ sale_id: "s1" }), row({ sale_id: "s2" }),
      row({ sale_id: "s3", patient_id: "p2" }),
      row({ sale_id: "s4", patient_id: null, patient_phone: null }),
    ]);
    expect(s).toEqual({ reachablePatients: 2, anonymousSales: 1, recordMissingSales: 0, noPhoneSales: 0, totalSales: 4 });
  });
});
