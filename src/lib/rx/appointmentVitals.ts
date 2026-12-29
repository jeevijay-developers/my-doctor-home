// Vitals recorded at the appointment (reception / nurse), read when the doctor opens the prescription.
// patient_vitals.appointment_id is newer than the generated types.ts, so the read goes through this one untyped door.
import { supabase } from "@/integrations/supabase/client";
import { istDayKey } from "@/lib/istDate";
import { VITAL_KEYS, type VitalKey } from "@/lib/prescriptionTemplate/types";

export type AppointmentVitals = Partial<Record<VitalKey, unknown>> & {
  recorded_date?: string | null;
  created_at?: string | null;
};

const COLUMNS = "blood_pressure, pulse, temperature, spo2, respiratory_rate, height, weight, bmi, recorded_date, created_at";

type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * The vitals row recorded for one appointment of this clinic, or null (none recorded, no access, or any error:
 * a failed read must never hold up the prescription form).
 */
export async function fetchAppointmentVitals(appointmentId: string, clinicId: string): Promise<AppointmentVitals | null> {
  try {
    const { data, error } = await (supabase as unknown as Db)
      .from("patient_vitals")
      .select(COLUMNS)
      .eq("appointment_id", appointmentId)
      .eq("doctor_id", clinicId)
      .maybeSingle();
    if (error || !data || typeof data !== "object") return null;
    return data as AppointmentVitals;
  } catch {
    return null;
  }
}

/** Vitals are only today's: values recorded on an earlier day belong to an earlier visit and are not offered. */
export function vitalsRecordedToday(v: AppointmentVitals | null | undefined, now: Date = new Date()): AppointmentVitals | null {
  if (!v || typeof v.recorded_date !== "string") return null;
  return v.recorded_date === istDayKey(now) ? v : null;
}

/** True when the row carries at least one vital. */
export const hasAnyVital = (v: AppointmentVitals | null | undefined): boolean =>
  !!v && VITAL_KEYS.some((k) => v[k] !== null && v[k] !== undefined && v[k] !== "");

const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
/** "10:42" in IST from an ISO instant; "" when unknown. */
export function recordedTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : TIME.format(d);
}
