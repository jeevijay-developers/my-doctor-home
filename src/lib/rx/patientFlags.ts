// Clinical flags for prescribing safety checks: pregnancy, lactation and kidney function, one row per
// patient (patient_clinical_flags). types.ts lags new tables and RPCs, so the calls are cast.
import { supabase } from "@/integrations/supabase/client";

export const PREGNANCY_VALUES = ["unknown", "no", "yes"] as const;
export const KIDNEY_VALUES = ["unknown", "normal", "mild", "moderate", "severe"] as const;
export type PregnancyStatus = (typeof PREGNANCY_VALUES)[number];
export type KidneyStatus = (typeof KIDNEY_VALUES)[number];

export interface ClinicalFlags { pregnancy: PregnancyStatus; lactating: boolean; kidney: KidneyStatus }

export const DEFAULT_FLAGS: ClinicalFlags = { pregnancy: "unknown", lactating: false, kidney: "unknown" };

type Result = { data?: unknown; error: { message: string } | null };
type Untyped = {
  from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => PromiseLike<Result> } } };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Result>;
};
const db = () => supabase as unknown as Untyped;

/**
 * Reads the flags. `found` is false only when the read worked and there is no row (the defaults are
 * returned then). A failed read throws, so it is never mistaken for "nothing recorded".
 */
export async function fetchClinicalFlags(patientId: string): Promise<{ flags: ClinicalFlags; found: boolean }> {
  const { data, error } = await db()
    .from("patient_clinical_flags").select("pregnancy, lactating, kidney").eq("patient_id", patientId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object") return { flags: { ...DEFAULT_FLAGS }, found: false };
  const r = data as Record<string, unknown>;
  return {
    found: true,
    flags: {
      pregnancy: (PREGNANCY_VALUES as readonly unknown[]).includes(r.pregnancy) ? (r.pregnancy as PregnancyStatus) : "unknown",
      lactating: r.lactating === true,
      kidney: (KIDNEY_VALUES as readonly unknown[]).includes(r.kidney) ? (r.kidney as KidneyStatus) : "unknown",
    },
  };
}

/** Saves the flags. Returns an error message, or null when saved. */
export async function saveClinicalFlags(patientId: string, flags: ClinicalFlags): Promise<string | null> {
  try {
    const { error } = await db().rpc("set_patient_clinical_flags", {
      _patient_id: patientId, _pregnancy: flags.pregnancy, _lactating: flags.lactating, _kidney: flags.kidney,
    });
    if (!error) return null;
    return /FORBIDDEN/.test(error.message) ? "You do not have permission to change these." : "Could not save. Please try again.";
  } catch {
    return "Could not save. Please try again.";
  }
}
