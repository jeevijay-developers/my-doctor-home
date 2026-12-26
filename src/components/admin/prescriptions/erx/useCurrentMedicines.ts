import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import type { CurrentMedicine } from "@/lib/rx/safety";

/** `no_patient`, `no_access` and `hidden` mean the list was not read, so an empty list is not "takes nothing". */
export type CurrentMedicinesStatus = "no_patient" | "no_access" | "hidden" | "loading" | "ready" | "error";

const NONE: CurrentMedicine[] = [];

/**
 * In a clinic where doctors see only the patients they treat, the database hides the list from a doctor login without
 * an error. Asks the same function the table's policy uses; no clear yes counts as hidden.
 */
async function mayBeHidden(clinicId: string | undefined, patientId: string): Promise<boolean> {
  if (!clinicId) return true;
  // The generated types do not know that the last argument may be null (these rows have no doctor of their own).
  const args = { _doctor_id: clinicId, _patient_id: patientId, _practitioner_id: null as unknown as string };
  const { data, error } = await supabase.rpc("clinical_row_visible", args);
  if (error) console.warn("Could not check who may see the patient's medicines:", error.message);
  return data !== true;
}

/** The patient's active medicines (patient_medications). Pass "" to ask nothing. */
export function useCurrentMedicines(patientId: string): {
  medicines: CurrentMedicine[]; status: CurrentMedicinesStatus; retry: () => void;
} {
  const { can, profile, role } = useProfile();
  const clinicId = profile?.id;
  // Without this permission the database answers with no rows and no error.
  const allowed = can("patients.medical_records");
  const [attempt, setAttempt] = useState(0);
  // Kept with the patient it belongs to, so it is never used for another one.
  const [result, setResult] = useState<{ patientId: string; medicines: CurrentMedicine[]; status: "ready" | "hidden" | "error" } | null>(null);

  useEffect(() => {
    setResult(null);
    if (!patientId || !allowed) return;
    let live = true;
    const done = (medicines: CurrentMedicine[], status: "ready" | "hidden" | "error") => {
      if (live) setResult({ patientId, medicines, status });
    };
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from("patient_medications")
          .select("medicine_name, status, end_date")
          .eq("patient_id", patientId)
          .eq("status", "active")
          .is("deleted_at", null);
        if (error) throw error;
        const medicines = data ?? [];
        const hidden = medicines.length === 0 && role === "doctor" && (await mayBeHidden(clinicId, patientId));
        done(medicines, hidden ? "hidden" : "ready");
      } catch (e) {
        console.warn("Could not load the patient's current medicines:", (e as { message?: string })?.message ?? e);
        done([], "error");
      }
    };
    void load();
    return () => { live = false; };
  }, [patientId, allowed, attempt, role, clinicId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (!patientId) return { medicines: NONE, status: "no_patient", retry };
  if (!allowed) return { medicines: NONE, status: "no_access", retry };
  if (result?.patientId !== patientId) return { medicines: NONE, status: "loading", retry };
  return { medicines: result.medicines, status: result.status, retry };
}
