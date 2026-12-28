import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { CONSULT_MODES, type ConsultMode } from "../rxShared";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RxPrefillInitial = {
  patient_id: string;
  patient_name: string;
  patient_age: string;
  patient_weight: string;
  practitioner_id: string | null;
  appointment_id: string | null;
  consult_mode: ConsultMode | "";
};
export type RxPrefill = {
  /** The link was read and the form should now take `initial` (null: the record was not found, the form stays blank). */
  open: boolean;
  initial: RxPrefillInitial | null;
  /** The link's appointment / patient is being loaded: the page should not show the form yet. */
  pending: boolean;
};

const NONE: RxPrefill = { open: false, initial: null, pending: false };
const numText = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v : "");

/**
 * Reads `?appointment=<id>` (or `?patient=<id>`, optional `&consult=<mode>`) on the New prescription page
 * once, loads the appointment or patient and tells the form to take it as its starting point. The params
 * are cleared (replace) so a reload does not apply them again. With `enabled` false (smart prescribing
 * off) the params are ignored.
 */
export function useRxPrefill(enabled: boolean, clinicId: string | undefined): RxPrefill {
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState<RxPrefill>(NONE);
  const consumed = useRef(false);

  useEffect(() => {
    if (!enabled || !clinicId || consumed.current) return;
    if (!params.has("appointment") && !params.has("patient")) return;
    consumed.current = true;
    setState({ open: false, initial: null, pending: true });

    const appt = params.get("appointment");
    const pat = params.get("patient");
    const consultParam = params.get("consult");
    const apptId = appt && UUID.test(appt) ? appt : null;
    const patId = pat && UUID.test(pat) ? pat : null;
    const consult = (CONSULT_MODES as readonly string[]).includes(consultParam ?? "") ? (consultParam as ConsultMode) : "";

    const next = new URLSearchParams(params);
    for (const k of ["new", "appointment", "patient", "consult"]) next.delete(k);
    setParams(next, { replace: true });

    void (async () => {
      let initial: RxPrefillInitial | null = null;
      let failed = false;
      try {
        if (apptId) {
          const { data, error } = await supabase
            .from("appointments")
            .select("id, patient_id, patient_name, patient_age, patient_weight, practitioner_id, appointment_type")
            .eq("id", apptId)
            .eq("doctor_id", clinicId)
            .maybeSingle();
          const a = data as Record<string, unknown> | null;
          if (error || !a) failed = true;
          if (a) {
            let age = numText(a.patient_age);
            let weight = numText(a.patient_weight);
            // The clinic's patient record fills what the appointment left empty, as choosing the patient by hand would.
            if (typeof a.patient_id === "string" && (!age || !weight)) {
              const { data: pd } = await supabase
                .from("patients").select("age, weight").eq("id", a.patient_id).eq("doctor_id", clinicId).maybeSingle();
              const pr = pd as Record<string, unknown> | null;
              if (pr) { age = age || numText(pr.age); weight = weight || numText(pr.weight); }
            }
            initial = {
              patient_id: typeof a.patient_id === "string" ? a.patient_id : "",
              patient_name: typeof a.patient_name === "string" ? a.patient_name : "",
              patient_age: age,
              patient_weight: weight,
              practitioner_id: typeof a.practitioner_id === "string" ? a.practitioner_id : null,
              appointment_id: apptId,
              consult_mode: consult || (a.appointment_type === "online" ? "video" : "in_person"),
            };
          }
        } else if (patId) {
          const { data, error } = await supabase
            .from("patients")
            .select("id, name, age, weight")
            .eq("id", patId)
            .eq("doctor_id", clinicId)
            .maybeSingle();
          const p = data as Record<string, unknown> | null;
          if (error || !p) failed = true;
          if (p) {
            initial = {
              patient_id: patId,
              patient_name: typeof p.name === "string" ? p.name : "",
              patient_age: numText(p.age),
              patient_weight: numText(p.weight),
              practitioner_id: null,
              appointment_id: null,
              consult_mode: consult,
            };
          }
        }
      } catch {
        initial = null;
        failed = true;
      }
      if (failed && !initial) {
        toast.error(apptId ? "Could not load the appointment. Choose the patient below." : "Could not load the patient. Choose the patient below.");
      }
      // Whatever was found (or not), the form is handed over: a missing record just leaves it blank.
      setState({ open: true, initial, pending: false });
    })();
  }, [enabled, clinicId, params, setParams]);

  return state;
}
