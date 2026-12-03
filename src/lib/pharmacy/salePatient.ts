// Patient linking for doctor-dispensary sales (Schedule K). The database refuses a dispensary
// sale with no patient (PATIENT_REQUIRED) or with another clinic's patient (PATIENT_NOT_IN_CLINIC);
// this file gives the Sales screen the picker's data call, the plain-language errors and a hook that
// says whether a patient is needed at all.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fetchDispensingMode, type DispensingMode } from "@/lib/pharmacyCompliance";
import { sanitizeSearch } from "@/lib/pharmacy/catalogList";

export interface SalePatient {
  patientId: string;
  name: string;
}

export interface PatientOption extends SalePatient {
  phone: string | null;
  age: number | null;
}

export const PATIENT_SEARCH_LIMIT = 8;

/** Patients of this clinic matching a name or phone fragment. Empty search returns nothing. */
export async function searchClinicPatients(clinicId: string, search: string): Promise<PatientOption[]> {
  const term = sanitizeSearch(search);
  if (!clinicId || term.length < 2) return [];
  const like = `%${term}%`;
  const { data, error } = await supabase
    .from("patients")
    .select("id, name, phone, age")
    .eq("doctor_id", clinicId)
    .or(`name.ilike.${like},phone.ilike.${like}`)
    .order("name")
    .limit(PATIENT_SEARCH_LIMIT);
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({ patientId: p.id, name: p.name, phone: p.phone ?? null, age: p.age ?? null }));
}

const SALE_ERRORS: Record<string, string> = {
  PATIENT_REQUIRED: "Choose the patient this medicine is for. A doctor dispensary must link every sale to a patient.",
  PATIENT_NOT_IN_CLINIC: "That patient does not belong to this clinic. Search again and pick a patient from the list.",
};

/** Friendly text for the two dispensary-mode refusals, or null for any other error. */
export function saleErrorMessage(err: unknown): string | null {
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  for (const code of Object.keys(SALE_ERRORS)) if (text.includes(code)) return SALE_ERRORS[code];
  return null;
}

/** True when a sale in this mode must carry a patient (only a confirmed doctor dispensary does). */
export const patientRequired = (mode: DispensingMode | null, confirmed: boolean) =>
  confirmed && mode === "doctor_dispensary";

/** The clinic's binding dispensing mode. `loading` is true until the first answer. */
export function useDispensingMode(doctorId: string | undefined) {
  const [state, setState] = useState<{ mode: DispensingMode | null; confirmed: boolean; loading: boolean }>({
    mode: null,
    confirmed: false,
    loading: !!doctorId,
  });
  useEffect(() => {
    if (!doctorId) {
      setState({ mode: null, confirmed: false, loading: false });
      return;
    }
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fetchDispensingMode(doctorId)
      .then((r) => live && setState({ mode: r.mode, confirmed: r.confirmed, loading: false }))
      // An unreadable setting must not block sales: behave as unconfirmed (the database still enforces).
      .catch(() => live && setState({ mode: null, confirmed: false, loading: false }));
    return () => {
      live = false;
    };
  }, [doctorId]);
  return state;
}
