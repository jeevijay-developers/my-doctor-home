// What the prescription form shows about the patient: allergies, clinical flags and current medicines.
// types.ts lags new columns, so the reads are cast. A failed read never throws: it answers an empty
// context with ok = false, so the screen can say it could not check instead of "nothing recorded".
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_FLAGS, fetchClinicalFlags, type ClinicalFlags } from "./patientFlags";

export interface ContextAllergy {
  name: string; type: string; severity: string; reaction: string | null; drug_id: string | null;
}
export interface PatientContext {
  allergies: ContextAllergy[];
  flags: ClinicalFlags;
  medications: { name: string }[];
  /** True when a clinical flags row exists (false: none recorded, or the database hid it). */
  flagsFound: boolean;
  /** False when any read failed (the lists above are then not a statement that nothing is recorded). */
  ok: boolean;
}

export const EMPTY_CONTEXT: PatientContext = { allergies: [], flags: { ...DEFAULT_FLAGS }, medications: [], flagsFound: false, ok: false };

type Result = { data?: unknown; error: { message: string } | null };
type Untyped = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (k: string, v: unknown) => {
        eq: (k: string, v: unknown) => { is: (k: string, v: null) => PromiseLike<Result> };
      };
    };
  };
};
const db = () => supabase as unknown as Untyped;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function fetchPatientContext(patientId: string): Promise<PatientContext> {
  if (!patientId) return { ...EMPTY_CONTEXT, allergies: [], medications: [] };
  try {
    const [al, md, fl] = await Promise.all([
      db().from("patient_allergies").select("allergy_name, allergy_type, severity, reaction, drug_id")
        .eq("patient_id", patientId).eq("is_active", true).is("deleted_at", null),
      db().from("patient_medications").select("medicine_name")
        .eq("patient_id", patientId).eq("status", "active").is("deleted_at", null),
      fetchClinicalFlags(patientId),
    ]);
    if (al.error || md.error) throw new Error((al.error ?? md.error)?.message);
    const allergies: ContextAllergy[] = [];
    for (const r of Array.isArray(al.data) ? al.data : []) {
      const o = r as Record<string, unknown>;
      const name = str(o.allergy_name);
      if (!name) continue;
      allergies.push({
        name, type: str(o.allergy_type) ?? "other", severity: str(o.severity) ?? "mild",
        reaction: str(o.reaction), drug_id: str(o.drug_id),
      });
    }
    const medications: { name: string }[] = [];
    for (const r of Array.isArray(md.data) ? md.data : []) {
      const name = str((r as Record<string, unknown>).medicine_name);
      if (name) medications.push({ name });
    }
    return { allergies, flags: fl.flags, medications, flagsFound: fl.found, ok: true };
  } catch {
    return { ...EMPTY_CONTEXT, allergies: [], medications: [] };
  }
}
