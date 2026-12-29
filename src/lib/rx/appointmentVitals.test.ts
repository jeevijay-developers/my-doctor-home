/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableMock } from "@/test/tableMock";
import { fetchAppointmentVitals, hasAnyVital, recordedTime, vitalsRecordedToday } from "./appointmentVitals";
import { istDayKey } from "@/lib/istDate";

const mock = vi.hoisted(() => ({ current: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return mock.current.client; } }));

describe("appointment vitals", () => {
  beforeEach(() => { mock.current = createTableMock(); });

  it("reads the row of this appointment and clinic", async () => {
    mock.current.tables.patient_vitals = { data: { pulse: 80, recorded_date: "2026-12-29" }, error: null };
    expect(await fetchAppointmentVitals("a1", "c1")).toMatchObject({ pulse: 80 });
    const q = mock.current.opsOf("patient_vitals")[0];
    expect(mock.current.hasOp(q, "eq", "appointment_id", "a1")).toBe(true);
    expect(mock.current.hasOp(q, "eq", "doctor_id", "c1")).toBe(true);
  });

  it("is null for none, an error, or a thrown error", async () => {
    mock.current.tables.patient_vitals = { data: null, error: null };
    expect(await fetchAppointmentVitals("a1", "c1")).toBeNull();
    mock.current.tables.patient_vitals = { data: null, error: { message: "x" } };
    expect(await fetchAppointmentVitals("a1", "c1")).toBeNull();
    mock.current.tables.patient_vitals = () => { throw new Error("boom"); };
    expect(await fetchAppointmentVitals("a1", "c1")).toBeNull();
  });

  it("keeps vitals recorded today in IST and drops other days", () => {
    const now = new Date("2026-12-29T20:00:00Z"); // 01:30 on the 30th in IST
    expect(istDayKey(now)).toBe("2026-12-30");
    expect(vitalsRecordedToday({ pulse: 70, recorded_date: "2026-12-30" }, now)).not.toBeNull();
    expect(vitalsRecordedToday({ pulse: 70, recorded_date: "2026-12-29" }, now)).toBeNull();
    expect(vitalsRecordedToday({ pulse: 70 }, now)).toBeNull();
    expect(vitalsRecordedToday(null, now)).toBeNull();
  });

  it("says when it has any vital, and the IST time of recording", () => {
    expect(hasAnyVital({ pulse: null, bmi: undefined })).toBe(false);
    expect(hasAnyVital({ pulse: 0 })).toBe(true);
    expect(recordedTime("2026-12-29T05:12:00Z")).toBe("10:42");
    expect(recordedTime("nope")).toBe("");
    expect(recordedTime(null)).toBe("");
  });
});
