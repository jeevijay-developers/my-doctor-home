import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { supabase } from "@/integrations/supabase/client";
import { parseTemplateConfig, showsComplaint, vitalFields } from "@/lib/prescriptionTemplate/config";
import { carryForwardValues, hasCarryForward, isEmptyValue } from "@/lib/prescriptionTemplate/extra";
import { sysVitalKey, SYS_COMPLAINT, SYS_PREFIX, SYS_SYMPTOMS } from "@/lib/prescriptionTemplate/types";
import type { TemplateConfig } from "@/lib/prescriptionTemplate/types";
import { cleanVital } from "@/lib/prescriptionTemplate/vitals";
import { recordedTime } from "@/lib/rx/appointmentVitals";
import type { RxPrefillKnown } from "./erx/useRxPrefill";

/** What the appointment the form was opened from already knows, and the patient it belongs to ("" = no patient record). */
export type AppointmentData = RxPrefillKnown & { patientId: string };

// Values filled in automatically, by where they came from: "visit" (the patient's visit of the prescription's
// date) and "carry" (the patient's last prescription). They are patient-specific, so they are tracked to be
// removed again when the patient (or, for the visit, the date) changes.
export type AutoFilled = { visit: Record<string, unknown>; carry: Record<string, unknown> };

type Options = {
  showNew: boolean;
  profile: { id: string } | null | undefined;
  patientId: string;
  date: string;
  formConfig: TemplateConfig;
  formDoctor: string | null | undefined;
  isMulti: boolean;
  setFormExtra: Dispatch<SetStateAction<Record<string, unknown>>>;
  // Owned by the form because its "which template" effect (declared before this hook's effects, as it
  // always was) reads them too.
  autoFilled: MutableRefObject<AutoFilled>;
  formExtraRef: MutableRefObject<Record<string, unknown>>;
  /** From the appointment link (smart prescribing): complaint, symptoms and vitals the template asks for start from it. */
  appointmentData?: AppointmentData | null;
};

/**
 * Auto-fill of a new prescription: carry-forward fields from the patient's last prescription and
 * complaint/symptoms/vitals from the patient's visit of the prescription date. Also removes what was
 * filled when the patient (or, for the visit values, the date) changes. Returns the hints to show.
 */
export function usePrescriptionAutoFill({
  showNew, profile, patientId, date, formConfig, formDoctor, isMulti, setFormExtra, autoFilled, formExtraRef,
  appointmentData = null,
}: Options) {
  const [carryHint, setCarryHint] = useState<string | null>(null);
  const [visitHint, setVisitHint] = useState<string | null>(null);
  const [apptHint, setApptHint] = useState<string | null>(null);

  // Another patient: nothing about the previous one may stay on the form. That is everything filled in
  // automatically (even if edited since), and the patient-specific answers the doctor typed: complaint, symptoms,
  // vitals and the carry-forward fields. Starting a form (no previous patient) keeps what was typed so far.
  const previousPatient = useRef("");
  useEffect(() => {
    const before = previousPatient.current;
    previousPatient.current = showNew ? patientId : "";
    const filled = { ...autoFilled.current.visit, ...autoFilled.current.carry };
    autoFilled.current = { visit: {}, carry: {} };
    setCarryHint(null);
    setVisitHint(null);
    setApptHint(null);
    if (!before || before === patientId) {
      // First pick (or a closed form): only drop automatic values, there is nothing else tied to a patient yet.
      const keys = Object.keys(filled);
      if (keys.length === 0) return;
      setFormExtra((prev) => {
        const next = { ...prev };
        for (const k of keys) if (JSON.stringify(prev[k]) === JSON.stringify(filled[k])) delete next[k];
        return next;
      });
      return;
    }
    const carryIds = new Set(
      formConfig.blocks.filter((b) => b.type === "custom" && b.carryForward).map((b) => b.id),
    );
    setFormExtra((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(prev)) {
        if (k.startsWith(SYS_PREFIX) || carryIds.has(k) || k in filled) delete next[k];
      }
      return next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, showNew]);

  // Fills only fields that are still empty, remembers what it filled and where from, and says whether it filled anything.
  const applyAutoFill = (
    add: Record<string, unknown>, source: "visit" | "carry", current: Record<string, unknown> = formExtraRef.current,
  ): boolean => {
    const fresh = Object.fromEntries(Object.entries(add).filter(([k]) => isEmptyValue(current[k])));
    if (Object.keys(fresh).length === 0) return false;
    Object.assign(autoFilled.current[source], fresh);
    setFormExtra((prev) => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(fresh)) if (isEmptyValue(prev[k])) next[k] = v;
      return next;
    });
    return true;
  };

  // Fields marked "carry forward" (histories, allergies) start from the patient's last prescription.
  const carrySeq = useRef(0);
  useEffect(() => {
    const seq = ++carrySeq.current;
    if (!showNew || !profile || !patientId || !hasCarryForward(formConfig)) return;
    void (async () => {
      const { data } = await supabase
        .from("prescriptions")
        .select("extra, template_snapshot, date")
        .eq("doctor_id", profile.id)
        .eq("patient_id", patientId)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(5);
      if (seq !== carrySeq.current || !Array.isArray(data)) return;
      const source = data.find((r) =>
        Object.keys(carryForwardValues(formConfig, {}, parseTemplateConfig(r.template_snapshot), r.extra)).length > 0);
      if (!source) return;
      const prevConfig = parseTemplateConfig(source.template_snapshot);
      if (applyAutoFill(carryForwardValues(formConfig, formExtraRef.current, prevConfig, source.extra), "carry")) {
        setCarryHint(`Histories and allergies filled in from the prescription of ${source.date}. Check them before saving.`);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNew, profile, patientId, formConfig]);

  // Complaint, symptoms and vitals the template asks for start from the patient's visit on the prescription's date
  // (when the doctor or staff already recorded one), so they are not typed twice. Another date means another visit:
  // what was filled from the previous one (and not edited) is removed first.
  const visitSeq = useRef(0);
  const wantsVisitData =
    showsComplaint(formConfig, "complaint") || showsComplaint(formConfig, "symptoms") || vitalFields(formConfig).length > 0;
  useEffect(() => {
    const seq = ++visitSeq.current;
    const stale = autoFilled.current.visit;
    autoFilled.current.visit = {};
    if (Object.keys(stale).length > 0) {
      setFormExtra((prev) => {
        const next = { ...prev };
        for (const k of Object.keys(stale)) if (JSON.stringify(prev[k]) === JSON.stringify(stale[k])) delete next[k];
        return next;
      });
      setVisitHint(null);
    }
    setApptHint(null);
    // The appointment's own complaint and vitals come first (the visit of the day below only fills what is still
    // empty). They belong to that appointment's patient: for anyone else nothing is applied. They are tracked
    // like the visit's values, so another patient removes them and typing over them keeps the typed text.
    const known = appointmentData;
    if (showNew && known && patientId === known.patientId) {
      const add: Record<string, unknown> = {};
      if (showsComplaint(formConfig, "complaint") && known.complaint) add[SYS_COMPLAINT] = known.complaint;
      if (showsComplaint(formConfig, "symptoms") && known.symptoms) add[SYS_SYMPTOMS] = known.symptoms;
      let vitalsFilled = false;
      for (const k of vitalFields(formConfig)) {
        const v = cleanVital(k, known.vitals?.[k]);
        if (v !== undefined) { add[sysVitalKey(k)] = String(v); vitalsFilled = true; }
      }
      // What the clearing above removes is not on the form any more, whatever the ref still says.
      const base = { ...formExtraRef.current };
      for (const k of Object.keys(stale)) if (JSON.stringify(base[k]) === JSON.stringify(stale[k])) delete base[k];
      // The diagnosis is filled by the form itself; it still needs the "check it" note.
      if (applyAutoFill(add, "visit", base) || known.diagnosis) {
        const time = vitalsFilled ? recordedTime(known.vitals?.created_at) : "";
        setApptHint(`From the appointment${time ? `, vitals recorded ${time}` : ""}. Check it before saving.`);
      }
    }
    if (!showNew || !profile || !patientId || !wantsVisitData) return;
    void (async () => {
      let q = supabase
        .from("patient_visits")
        .select("id, reason_for_visit, symptoms")
        .eq("patient_id", patientId)
        .eq("visit_date", date)
        .is("deleted_at", null);
      // In a multi-doctor clinic the visit must be this doctor's, not a colleague's on the same day.
      if (isMulti && formDoctor) q = q.eq("practitioner_id", formDoctor);
      const { data: visits } = await q.order("created_at", { ascending: false }).limit(1);
      const visit = Array.isArray(visits) ? (visits[0] as { id?: string; reason_for_visit?: unknown; symptoms?: unknown } | undefined) : undefined;
      if (seq !== visitSeq.current || !visit) return;
      const vitalKeys = vitalFields(formConfig);
      let vitals: Record<string, unknown> | undefined;
      if (visit.id && vitalKeys.length > 0) {
        const { data } = await supabase
          .from("patient_vitals")
          .select("blood_pressure, pulse, temperature, respiratory_rate, spo2, height, weight, bmi")
          .eq("visit_id", visit.id)
          .limit(1);
        vitals = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
      }
      if (seq !== visitSeq.current) return;
      const add: Record<string, unknown> = {};
      if (showsComplaint(formConfig, "complaint") && typeof visit.reason_for_visit === "string" && visit.reason_for_visit.trim()) add[SYS_COMPLAINT] = visit.reason_for_visit;
      if (showsComplaint(formConfig, "symptoms") && typeof visit.symptoms === "string" && visit.symptoms.trim()) add[SYS_SYMPTOMS] = visit.symptoms;
      for (const k of vitalKeys) {
        // A recorded value the form would refuse (SpO2 101, height 0) is not copied: the doctor never typed it.
        const v = cleanVital(k, vitals?.[k]);
        if (v !== undefined) add[sysVitalKey(k)] = String(v);
      }
      if (applyAutoFill(add, "visit")) setVisitHint(`Filled in from this patient's visit on ${date}. Check it before saving.`);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNew, profile, patientId, date, formConfig, wantsVisitData, formDoctor, isMulti, appointmentData]);

  return { carryHint, visitHint, apptHint };
}
