import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.fn();
const maybeSingle = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => maybeSingle() }) }) }),
  },
}));

import {
  blankVitalsForm, buildVitalsPayload, canRecordVitalsFor, changedFields, fetchRecordedVitals, formFromRecorded,
  recordAppointmentVitals, validateVitalsForm, vitalsErrorFrom, CELSIUS_HINT, istTime,
} from "./recordVitals";

beforeEach(() => { rpc.mockReset(); maybeSingle.mockReset(); });

describe("validateVitalsForm", () => {
  it("accepts empty and normal values", () => {
    expect(validateVitalsForm(blankVitalsForm())).toEqual({});
    expect(validateVitalsForm({ ...blankVitalsForm(), blood_pressure: "120/80", pulse: "72", temperature: "98.6", spo2: "98" })).toEqual({});
  });
  it("flags out of range and malformed values", () => {
    const e = validateVitalsForm({ ...blankVitalsForm(), blood_pressure: "12080", pulse: "720", spo2: "101" });
    expect(e.blood_pressure).toMatch(/120\/80/);
    expect(e.pulse).toMatch(/between 20 and 250/);
    expect(e.spo2).toBeTruthy();
  });
  it("gives a Celsius hint instead of the range message", () => {
    expect(validateVitalsForm({ ...blankVitalsForm(), temperature: "37.5" }).temperature).toBe(CELSIUS_HINT);
    expect(validateVitalsForm({ ...blankVitalsForm(), temperature: "300" }).temperature).toMatch(/between 80 and 115/);
  });
});

describe("payload", () => {
  it("is undefined when nothing changed (even BP spacing)", () => {
    const init = { ...blankVitalsForm(), blood_pressure: "120/80" };
    expect(buildVitalsPayload(init, { ...init, blood_pressure: "120 / 80" })).toBeUndefined();
    expect(changedFields(init, init)).toEqual([]);
  });
  it("sends only touched fields, numbers as numbers, cleared as null", () => {
    const init = { ...blankVitalsForm(), pulse: "80", weight: "70" };
    const cur = { ...init, pulse: "", temperature: "98.6", blood_pressure: "110/70" };
    expect(buildVitalsPayload(init, cur)).toEqual({ pulse: null, temperature: 98.6, blood_pressure: "110/70" });
  });
  it("loads a saved row into form text", () => {
    expect(formFromRecorded({ pulse: 72, blood_pressure: "120/80", weight: null }).pulse).toBe("72");
    expect(formFromRecorded(null)).toEqual(blankVitalsForm());
  });
});

describe("recordAppointmentVitals", () => {
  it("returns the saved row", async () => {
    rpc.mockResolvedValue({ data: { pulse: 72 }, error: null });
    const r = await recordAppointmentVitals("a1", { pulse: 72 });
    expect(rpc).toHaveBeenCalledWith("record_appointment_vitals", { _appointment_id: "a1", _vitals: { pulse: 72 } });
    expect(r).toEqual({ ok: true, row: { pulse: 72 } });
  });
  it.each([
    ["FORBIDDEN: nope", "FORBIDDEN", undefined],
    ["NOT_FOUND", "NOT_FOUND", undefined],
    ["EMPTY", "EMPTY", undefined],
    ["INVALID_VALUE:pulse", "INVALID_VALUE", "pulse"],
    ["boom", "UNKNOWN", undefined],
  ])("maps %s", async (msg, code, field) => {
    rpc.mockResolvedValue({ data: null, error: { message: `ERROR: ${msg}` } });
    const r = await recordAppointmentVitals("a1", { pulse: 1 });
    expect(r).toMatchObject({ ok: false, code, ...(field ? { field } : {}) });
    expect((r as { message: string }).message.length).toBeGreaterThan(5);
  });
  it("never throws", async () => {
    rpc.mockRejectedValue(new Error("network"));
    expect(await recordAppointmentVitals("a1", { pulse: 1 })).toMatchObject({ ok: false, code: "UNKNOWN" });
  });
  it("vitalsErrorFrom ignores unknown fields", () => {
    expect(vitalsErrorFrom("INVALID_VALUE:zzz").field).toBeUndefined();
  });
});

describe("misc", () => {
  it("fetches or returns null", async () => {
    maybeSingle.mockResolvedValue({ data: { pulse: 70 }, error: null });
    expect(await fetchRecordedVitals("a1")).toEqual({ pulse: 70 });
    maybeSingle.mockResolvedValue({ data: null, error: { message: "x" } });
    expect(await fetchRecordedVitals("a1")).toBeNull();
  });
  it("only live appointments", () => {
    expect(canRecordVitalsFor("pending")).toBe(true);
    expect(canRecordVitalsFor("completed")).toBe(true);
    expect(canRecordVitalsFor("cancelled")).toBe(false);
    expect(canRecordVitalsFor("no_show")).toBe(false);
  });
  it("formats IST", () => { expect(istTime("2026-12-29T05:12:00Z")).toBe("10:42"); });
});
