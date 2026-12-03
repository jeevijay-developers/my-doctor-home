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
