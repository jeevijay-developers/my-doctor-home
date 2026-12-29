// Recording vitals at the appointment (counter staff / doctor) through the record_appointment_vitals RPC.
// src/integrations/supabase/types.ts is generated and does not know this RPC until it is regenerated,
// so the call goes through one untyped door here.
import { supabase } from "@/integrations/supabase/client";
import { cleanVital, vitalError, VITAL_META } from "@/lib/prescriptionTemplate/vitals";
import type { VitalKey } from "@/lib/prescriptionTemplate/types";

/** The vitals a counter can record, in form order (BMI is computed by the database). */
export const RECORD_VITAL_KEYS = ["blood_pressure", "pulse", "temperature", "spo2", "respiratory_rate", "height", "weight"] as const satisfies readonly VitalKey[];
export type RecordVitalKey = (typeof RECORD_VITAL_KEYS)[number];

/** Form state: every field is the raw text the user typed. */
export type VitalsFormValues = Record<RecordVitalKey, string>;
export type VitalsFormErrors = Partial<Record<RecordVitalKey, string>>;

export const blankVitalsForm = (): VitalsFormValues => ({
  blood_pressure: "", pulse: "", temperature: "", spo2: "", respiratory_rate: "", height: "", weight: "",
});

export type RecordedVitals = {
  blood_pressure: string | null; pulse: number | null; temperature: number | null; spo2: number | null;
  respiratory_rate: number | null; height: number | null; weight: number | null; bmi: number | null;
  recorded_date: string | null; created_at: string | null;
};

const COLUMNS = "blood_pressure, pulse, temperature, spo2, respiratory_rate, height, weight, bmi, recorded_date, created_at";

/** The vitals already recorded for this appointment, or null. Never throws. */
export async function fetchRecordedVitals(appointmentId: string): Promise<RecordedVitals | null> {
  const { data, error } = await supabase.from("patient_vitals" as never).select(COLUMNS).eq("appointment_id", appointmentId).maybeSingle();
  if (error || !data) return null;
  return data as unknown as RecordedVitals;
}

/** Saved row -> form text. */
export function formFromRecorded(row: Partial<RecordedVitals> | null | undefined): VitalsFormValues {
  const out = blankVitalsForm();
  if (!row) return out;
  for (const k of RECORD_VITAL_KEYS) {
    const v = row[k];
    out[k] = v === null || v === undefined ? "" : String(v);
  }
  return out;
}

/** True when a typed temperature looks like Celsius (we only store °F). */
export const looksLikeCelsius = (raw: string): boolean => {
  const n = Number(raw.trim());
  return raw.trim() !== "" && Number.isFinite(n) && n >= 30 && n <= 45;
};

export const CELSIUS_HINT = "That looks like °C. Enter temperature in °F (for example 98.6).";

/** Per-field problems, same limits as the SQL. Empty fields are fine. */
export function validateVitalsForm(values: Partial<VitalsFormValues>): VitalsFormErrors {
  const errors: VitalsFormErrors = {};
  for (const k of RECORD_VITAL_KEYS) {
    const raw = values[k] ?? "";
    const problem = vitalError(k, raw);
    if (problem) errors[k] = k === "temperature" && looksLikeCelsius(raw) ? CELSIUS_HINT : problem;
  }
  return errors;
}

const norm = (k: RecordVitalKey, raw: string): string => {
  const t = (raw ?? "").trim();
  if (t === "") return "";
  const c = cleanVital(k, t);
  return c === undefined ? t : String(c);
};

/** Fields whose value differs from what was loaded (compared after normalising "120 / 80" to "120/80"). */
export function changedFields(initial: VitalsFormValues, current: VitalsFormValues): RecordVitalKey[] {
  return RECORD_VITAL_KEYS.filter((k) => norm(k, initial[k]) !== norm(k, current[k]));
}

/** The RPC payload: only touched fields; a cleared field is null; numbers are numbers. Undefined if nothing to save. */
export function buildVitalsPayload(initial: VitalsFormValues, current: VitalsFormValues): Record<string, string | number | null> | undefined {
  const keys = changedFields(initial, current);
  if (keys.length === 0) return undefined;
  const payload: Record<string, string | number | null> = {};
  for (const k of keys) {
    const t = (current[k] ?? "").trim();
    payload[k] = t === "" ? null : (cleanVital(k, t) ?? t);
  }
  return payload;
}

export type RecordVitalsResult =
  | { ok: true; row: Record<string, unknown> }
  | { ok: false; code: string; field?: RecordVitalKey; message: string };

const FRIENDLY: Record<string, string> = {
  NOT_FOUND: "This appointment could not be found. It may have been removed.",
  FORBIDDEN: "You don't have permission to record vitals for this appointment.",
  EMPTY: "Enter at least one vital to save.",
  UNKNOWN: "Could not save the vitals. Please try again.",
};

/** Turns an RPC error message into { code, field } and words a receptionist can act on. */
export function vitalsErrorFrom(message: string | null | undefined): { code: string; field?: RecordVitalKey; message: string } {
  const text = message ?? "";
  const invalid = text.match(/INVALID_VALUE:([a-z0-9_]+)/);
  if (invalid) {
    const field = (RECORD_VITAL_KEYS as readonly string[]).includes(invalid[1]) ? (invalid[1] as RecordVitalKey) : undefined;
    const label = field ? VITAL_META[field].label : "A value";
    return { code: "INVALID_VALUE", field, message: `${label} is not a valid value. Please check it.` };
  }
  for (const code of ["NOT_FOUND", "FORBIDDEN", "EMPTY"]) {
    if (text.includes(code)) return { code, message: FRIENDLY[code] };
  }
  return { code: "UNKNOWN", message: FRIENDLY.UNKNOWN };
}

/** Saves the given vitals (already a payload from buildVitalsPayload). Never throws. */
export async function recordAppointmentVitals(appointmentId: string, values: Record<string, string | number | null>): Promise<RecordVitalsResult> {
  try {
    const { data, error } = await (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(
      "record_appointment_vitals", { _appointment_id: appointmentId, _vitals: values },
    );
    if (error) return { ok: false, ...vitalsErrorFrom(error.message) };
    return { ok: true, row: (data ?? {}) as Record<string, unknown> };
  } catch (e) {
    return { ok: false, ...vitalsErrorFrom(e instanceof Error ? e.message : "") };
  }
}

/** Vitals can only be recorded for a live appointment. */
export const canRecordVitalsFor = (status: string | null | undefined): boolean => !!status && status !== "cancelled" && status !== "no_show";

/** "10:42" in Indian time, whatever the browser's zone. */
export const istTime = (iso: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
