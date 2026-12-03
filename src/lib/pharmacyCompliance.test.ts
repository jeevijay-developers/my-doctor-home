import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import {
  validateInspectionRange,
  MAX_INSPECTION_RANGE_DAYS,
  licenseAlertLabel,
  licenseAlertSeverity,
} from "./pharmacyCompliance";

describe("validateInspectionRange", () => {
  it("accepts a normal 30-day range", () => {
    const to = new Date("2026-12-02");
    const from = new Date("2026-11-02");
    expect(validateInspectionRange(from, to)).toEqual({ ok: true });
  });

  it("rejects from after to", () => {
    const to = new Date("2026-12-01");
    const from = new Date("2026-12-02");
    expect(validateInspectionRange(from, to)).toEqual({ ok: false, reason: "INVALID_DATE_RANGE" });
  });

  it("rejects a range wider than the maximum", () => {
    const to = new Date("2026-12-02");
    const from = new Date("2025-01-01");
    expect(validateInspectionRange(from, to)).toEqual({ ok: false, reason: "RANGE_TOO_WIDE" });
  });

  it("accepts a range exactly at the maximum", () => {
    const to = new Date("2026-12-02");
    const from = new Date(to);
    from.setDate(from.getDate() - MAX_INSPECTION_RANGE_DAYS);
    expect(validateInspectionRange(from, to)).toEqual({ ok: true });
  });
});

describe("license alert helpers", () => {
  it("labels both alert kinds", () => {
    expect(licenseAlertLabel("pharmacy_license")).toBe("Pharmacy licence");
    expect(licenseAlertLabel("pharmacist_registration")).toBe("Pharmacist registration");
  });

  it("marks expired as critical and upcoming as warning", () => {
    expect(licenseAlertSeverity(-1)).toBe("expired");
    expect(licenseAlertSeverity(0)).toBe("warning");
    expect(licenseAlertSeverity(45)).toBe("warning");
  });
});

import {
  complianceErrorMessage,
  countOpenPastDays,
  dispensedToText,
  dmy,
  groupDayClose,
  groupNdpsByItem,
  istToday,
  ndpsFormToCsv,
  parseDispensingMode,
  scheduleKToCsv,
  type DayCloseRow,
  type NdpsFormRow,
} from "./pharmacyCompliance";

describe("dispensing mode and register helpers", () => {
  it("treats a missing or unconfirmed setting as no binding mode", () => {
    expect(parseDispensingMode(null)).toEqual({ mode: null, confirmed: false });
    expect(parseDispensingMode({ dispensing_mode: "doctor_dispensary", dispensing_mode_confirmed_at: null })).toEqual({ mode: null, confirmed: false });
    expect(parseDispensingMode({ dispensing_mode: "doctor_dispensary", dispensing_mode_confirmed_at: "2026-12-01" })).toEqual({ mode: "doctor_dispensary", confirmed: true });
    expect(parseDispensingMode({ dispensing_mode: "bogus", dispensing_mode_confirmed_at: "2026-12-01" }).confirmed).toBe(false);
  });

  it("maps every database error code to text", () => {
    for (const code of ["INVALID_DATE_RANGE", "RANGE_TOO_WIDE", "PERMISSION_DENIED", "INVALID_FORM", "DATE_IN_FUTURE", "NOTHING_TO_CLOSE", "ALREADY_CLOSED", "MODE_INVALID"]) {
      expect(complianceErrorMessage(new Error(code))).not.toMatch(/something went wrong/i);
    }
    expect(complianceErrorMessage(new Error("weird"))).toMatch(/something went wrong/i);
  });

  it("uses the India date and dd/mm/yyyy", () => {
    expect(istToday(new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-04");
    expect(dmy("2026-12-04")).toBe("04/12/2026");
    expect(dmy(null)).toBe("");
  });

  const day = (date: string, status: DayCloseRow["status"], id = "a"): DayCloseRow => ({
    close_date: date, item_id: id, item_name: id, movement_count: 1, opening_stock: 1, closing_stock: 1,
    status, closed_at: null, closed_by: null, late_entry_count: 0,
  });

  it("counts only open days before today", () => {
    const rows = [day("2026-12-01", "open"), day("2026-12-01", "closed", "b"), day("2026-12-02", "closed"), day("2026-12-04", "open"), day("2026-11-30", "closed_late_entries")];
    expect(groupDayClose(rows).map((g) => [g.date, g.status])).toEqual([
      ["2026-12-04", "open"], ["2026-12-02", "closed"], ["2026-12-01", "open"], ["2026-11-30", "closed_late_entries"],
    ]);
    expect(countOpenPastDays(rows, "2026-12-04")).toBe(1);
  });

  const f = (o: Partial<NdpsFormRow>) => ({ item_id: "a", item_name: "Morphine", strength: null, entry_date: "2026-12-01", dispensed_to: null, ...o }) as NdpsFormRow;

  it("groups NDPS rows per drug, sorted, with dates ascending", () => {
    const g = groupNdpsByItem([f({ item_id: "b", item_name: "Zolpidem" }), f({ entry_date: "2026-12-03" }), f({ entry_date: "2026-12-02" })]);
    expect(g.map((x) => x.title)).toEqual(["Morphine", "Zolpidem"]);
    expect(g[0].rows.map((r) => r.entry_date)).toEqual(["2026-12-02", "2026-12-03"]);
  });

  it("names patients on 3D but only references on 3H", () => {
    const list = [{ patient_ref: "abcdef123456", name: "Asha", address: "x", qty: 2 }];
    expect(dispensedToText(list, "3D")).toBe("Asha (2)");
    expect(dispensedToText(list, "3H")).toBe("Ref abcdef12 (2)");
    expect(dispensedToText(null, "3D")).toBe("-");
  });

  it("writes 'Not recorded' for columns the database cannot fill and defuses formulas", () => {
    const csv = ndpsFormToCsv([f({ item_name: "=Morphine", authorised_limit: null })], "3D");
    expect(csv).toContain("Not recorded");
    expect(csv).toContain("'=Morphine");
    expect(ndpsFormToCsv([f({ illness: null, patient_name: "A" })], "3E")).toContain("Not recorded");
  });

  it("exports the Schedule K register with label numbers", () => {
    const csv = scheduleKToCsv([{ label_number: 7, sale_date: "2026-12-01", patient_name: "Asha", item_name: "X", qty: 3 } as never]);
    expect(csv.split("\r\n")[1]).toMatch(/^7,01\/12\/2026,Asha/);
  });
});
