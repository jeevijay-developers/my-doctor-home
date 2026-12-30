import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { approvedConditions } from "@/lib/rx/specialityReasons";
import { isKnownDiagnosis } from "@/lib/rx/visitReason";
import { fetchAppointmentVitals, hasAnyVital, vitalsRecordedToday, type AppointmentVitals } from "@/lib/rx/appointmentVitals";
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
  /** What the appointment (and the visit linked to it) already knows. All empty when none, or the appointment is cancelled. */
  known: RxPrefillKnown;
};
/** Offered to the form as starting values; the form decides which of them the chosen template asks for. */
export type RxPrefillKnown = {
  complaint: string;
  symptoms: string;
  /**
   * About THIS appointment only: its linked visit, else its reason when this clinic has written those words as a
   * diagnosis before, else what the counter typed in the old single box. Never an earlier illness.
   */
  diagnosis: string;
  /** Vitals recorded at the appointment today (IST), or null. */
  vitals: AppointmentVitals | null;
};
export const NO_KNOWN: RxPrefillKnown = { complaint: "", symptoms: "", diagnosis: "", vitals: null };
export type RxPrefill = {
  /** The link was read and the form should now take `initial` (null: the record was not found, the form stays blank). */
  open: boolean;
  initial: RxPrefillInitial | null;
  /** The link's appointment / patient is being loaded: the page should not show the form yet. */
  pending: boolean;
};

const NONE: RxPrefill = { open: false, initial: null, pending: false };
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const numText = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v : "");

/**
 * Appointments without a reason for visit: the counter's old "Diagnosis / Reason for visit" box was saved in `service_name`, where an online booking puts the
 * service or package the patient picked. Only text that is none of the clinic's own names is a diagnosis. When the
 * names cannot be read, nothing is taken.
 */
function counterDiagnosis(a: Record<string, unknown>, ...lists: ({ data: unknown; error: unknown } | null)[]): string {
  const typed = text(a.service_name);
  if (!typed || a.appointment_type === "online" || lists.some((l) => !l || l.error || !Array.isArray(l.data))) return "";
  const offered = lists.flatMap((l) => (l!.data as { name?: unknown }[]).map((r) => text(r.name).toLowerCase()));
  return offered.includes(typed.toLowerCase()) ? "" : typed;
}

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
  // A late answer after the page was left is dropped.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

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
          // The visit linked to the appointment and the vitals recorded at it are read in parallel with the
          // appointment itself. Both are optional extras: a failure of either is just "nothing known".
          const names = (table: "services" | "packages") =>
            Promise.resolve(supabase.from(table).select("name").eq("doctor_id", clinicId)).catch(() => null);
          const [apptRes, visitRes, vitalsRes, servicesRes, packagesRes, pastRes] = await Promise.all([
            supabase
              .from("appointments")
              .select("id, patient_id, patient_name, patient_age, patient_weight, practitioner_id, appointment_type, chief_complaint, service_name, status")
              .eq("id", apptId)
              .eq("doctor_id", clinicId)
              .maybeSingle(),
            Promise.resolve(
              supabase
                .from("patient_visits")
                .select("reason_for_visit, symptoms, diagnosis")
                .eq("appointment_id", apptId)
                .eq("doctor_id", clinicId)
                .is("deleted_at", null)
                .order("created_at", { ascending: false })
                .limit(1),
            ).catch(() => null),
            fetchAppointmentVitals(apptId, clinicId),
            names("services"),
            names("packages"),
            // What this clinic has written as a diagnosis before, to recognise the appointment's reason.
            Promise.resolve(
              supabase
                .from("prescriptions")
                .select("diagnosis")
                .eq("doctor_id", clinicId)
                .not("diagnosis", "is", null)
                .order("created_at", { ascending: false })
                .limit(500),
            ).catch(() => null),
          ]);
          const { data, error } = apptRes;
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
            // A cancelled appointment never took place: nothing about the consultation is carried over.
            const known: RxPrefillKnown = a.status === "cancelled" ? NO_KNOWN : (() => {
              const rows = visitRes && !visitRes.error && Array.isArray(visitRes.data) ? visitRes.data : [];
              const v = (rows[0] ?? {}) as Record<string, unknown>;
              const vit = vitalsRecordedToday(vitalsRes);
              const reason = text(a.chief_complaint);
              const past = pastRes && !pastRes.error && Array.isArray(pastRes.data) ? pastRes.data : [];
              const diagnosedReason = isKnownDiagnosis(reason, [...past.map((r) => text((r as { diagnosis?: unknown }).diagnosis)), ...approvedConditions()]) ? reason : "";
              return {
                // The form's boxes hold at most 500 characters.
                complaint: (text(a.chief_complaint) || text(v.reason_for_visit)).slice(0, 500),
                symptoms: text(v.symptoms).slice(0, 500),
                diagnosis: text(v.diagnosis) || (reason ? diagnosedReason : counterDiagnosis(a, servicesRes, packagesRes)),
                vitals: hasAnyVital(vit) ? vit : null,
              };
            })();
            initial = {
              patient_id: typeof a.patient_id === "string" ? a.patient_id : "",
              patient_name: typeof a.patient_name === "string" ? a.patient_name : "",
              patient_age: age,
              patient_weight: weight,
              practitioner_id: typeof a.practitioner_id === "string" ? a.practitioner_id : null,
              appointment_id: apptId,
              consult_mode: consult || (a.appointment_type === "online" ? "video" : "in_person"),
              known,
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
              known: NO_KNOWN,
            };
          }
        }
      } catch {
        initial = null;
        failed = true;
      }
      if (!alive.current) return;
      if (failed && !initial) {
        toast.error(apptId ? "Could not load the appointment. Choose the patient below." : "Could not load the patient. Choose the patient below.");
      }
      // Whatever was found (or not), the form is handed over: a missing record just leaves it blank.
      setState({ open: true, initial, pending: false });
    })();
  }, [enabled, clinicId, params, setParams]);

  return state;
}
