import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { prescriptionVitalsError } from "@/lib/prescriptionPatient";
import { parseWeight } from "@/lib/patientIntake";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { blockEnabled, showsDiagnosis, vitalFields } from "@/lib/prescriptionTemplate/config";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { cleanExtra, isEmptyValue, validateExtra } from "@/lib/prescriptionTemplate/extra";
import { pickDefaultTemplate, templatesForDoctor } from "@/lib/prescriptionTemplate/resolve";
import { type SafetyState } from "./erx/SafetyPanel";
import { logErxEvent } from "@/lib/rx/events";
import type { PreviousRx } from "@/lib/rx/previous";
import { buildSafetyRecord } from "@/lib/rx/safetyApi";
import { usualKey } from "@/lib/rx/usual";
import { SCHEDULE_EXTRA_KEY, type ScheduleChoice } from "@/lib/rx/patientSchedule";
import { readRememberedSchedule, rememberSchedule } from "@/lib/rx/scheduleChoice";
import { useRxSets } from "./erx/useRxSets";
import { addFavoriteToForm, applySetToForm, hasFavoriteLine, lineToFormItem, type RxFavorite, type RxSet } from "@/lib/rx/sets";
import type { RxPrefill } from "./erx/useRxPrefill";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { scrollToFirstError } from "./page/scrollToFirstError";
import { lineSignature } from "./MedicinesEditor";
import { usePrescriptionAutoFill, type AppointmentData, type AutoFilled } from "./usePrescriptionAutoFill";
import {
  emptyForm, type ConsultMode, templateColumns, toMedicineItems, validateMedicines, validateSingleMedicine,
  type MedicineFormItem, type Prescription,
} from "./rxShared";
import { useProfile } from "@/hooks/useProfile";
import type { usePractitioners } from "@/hooks/usePractitioners";
import type { usePrescriptionTemplates } from "@/hooks/usePrescriptionTemplates";

type Props = {
  profile: ReturnType<typeof useProfile>["profile"];
  myPractitionerId: ReturnType<typeof useProfile>["myPractitionerId"];
  needsDoctorPick: boolean;
  isMulti: boolean;
  byId: ReturnType<typeof usePractitioners>["byId"];
  templates: ReturnType<typeof usePrescriptionTemplates>["templates"];
  writeDisabled: boolean;
  /** Smart prescribing is on for this clinic: consult mode, appointment and visit links are used. */
  erxEnabled?: boolean;
  /** Prefill read from the appointment / patient URL parameters. */
  prefill?: RxPrefill;
  /** Called after a successful save (the form is already cleared and the toast shown). */
  onSaved: (rx: Prescription | null) => void;
};

const DEFAULT_CONSULT: ConsultMode = "in_person";
const ADVICE_KEYS = ["diagnosis", "advice", "diet_advice", "lifestyle_advice"] as const;
type AdviceKey = (typeof ADVICE_KEYS)[number];
// types.ts lags the new function, so it is called through a cast.
type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> };
/** A medicine row put on the form by copying from an earlier prescription (UI only, never saved). */
type CopiedRow = MedicineFormItem & { copied?: true };

/** All state and handlers of the new-prescription page (moved unchanged from the old dialog). */
export function useNewPrescription({
  profile, myPractitionerId, needsDoctorPick, isMulti, byId, templates, writeDisabled, erxEnabled = false, prefill, onSaved,
}: Props) {
  const { can, authUserId } = useProfile();
  // sync_prescription_medications refuses staff without prescriptions.edit, so the box is not offered to them.
  const canWriteBack = can("prescriptions.edit");
  const [rxDoctor, setRxDoctor] = useState<string | null>(null);
  const [rxDoctorHint, setRxDoctorHint] = useState<string | null>(null);
  // A doctor chosen by hand is never overwritten by a late "last visit" suggestion.
  const doctorTouched = useRef(false);
  const suggestSeq = useRef(0);
  // The form is always on screen on its own page (it used to be the dialog's open flag).
  const showNew = true;
  const [form, setForm] = useState(emptyForm);
  // What the form held when it was handed to the user (blank, or filled from a link): "dirty" means changed from this.
  const baselineForm = useRef<typeof emptyForm>(emptyForm);
  const [formMedicines, setFormMedicines] = useState<MedicineFormItem[]>([]);
  // Links stored on the prescription (smart prescribing only): the appointment it came from and how it was held.
  const prefillAppt = useRef<{ id: string; patientId: string | null } | null>(null);
  // Starts on "In person" once smart prescribing is known to be on (below); an appointment link still wins.
  const [consultMode, setConsultMode] = useState<ConsultMode | "">(erxEnabled ? DEFAULT_CONSULT : "");
  // True once the consult mode was picked by hand; a mode that came from the appointment is dropped with it.
  const consultTouched = useRef(false);
  // Copy the saved medicines to the patient's current medicines (smart prescribing only; ticked by default).
  const [addToCurrent, setAddToCurrent] = useState(true);
  const [formExtra, setFormExtra] = useState<Record<string, unknown>>({});
  // The patient-schedule choice: kept apart from formExtra so changing patient or template never clears it. Starts on
  // what this browser last picked (nothing, i.e. Off, until someone picks).
  const [schedule, setSchedule] = useState<ScheduleChoice | null>(readRememberedSchedule);
  const chooseSchedule = (choice: ScheduleChoice | null) => { setSchedule(choice); rememberSchedule(choice); };
  // The safety panel's answer. Null when the panel is not on screen (smart prescribing off, or no medicines section).
  const [safety, setSafety] = useState<SafetyState | null>(null);
  const loggedAlerts = useRef(new Set<string>());

  const [formTemplateId, setFormTemplateId] = useState<string | null>(null);
  const templateTouched = useRef(false);
  const formDoctor = needsDoctorPick ? rxDoctor : myPractitionerId;
  // Favourites and sets: nothing is requested unless smart prescribing is on and the form is open.
  const rxSets = useRxSets(profile?.id, erxEnabled && showNew, formDoctor, isMulti);
  const availableTemplates = useMemo(() => templatesForDoctor(templates, formDoctor), [templates, formDoctor]);
  // A template chosen by hand stays in use even if a later change of prescribing doctor takes it out of
  // that doctor's own list, so answers already typed are not silently discarded.
  const formTemplate = templates.find((t) => t.id === formTemplateId) ?? null;
  const pickerTemplates = formTemplate && !availableTemplates.some((t) => t.id === formTemplate.id)
    ? [...availableTemplates, formTemplate]
    : availableTemplates;
  const formConfig = useMemo(() => formTemplate?.config ?? defaultTemplateConfig(), [formTemplate]);
  const autoFilled = useRef<AutoFilled>({ visit: {}, carry: {} });
  const formExtraRef = useRef(formExtra);
  formExtraRef.current = formExtra;

  // Starts on the doctor's default template; re-picked when the prescribing doctor changes unless the user chose a
  // template by hand. Once the doctor has TYPED answers the template is never switched automatically (they would be
  // lost); values filled in automatically do not count as typed.
  useEffect(() => {
    if (!showNew || templateTouched.current) return;
    const auto = { ...autoFilled.current.visit, ...autoFilled.current.carry };
    const typed = Object.entries(formExtraRef.current).some(
      ([k, v]) => !isEmptyValue(v) && JSON.stringify(v) !== JSON.stringify(auto[k]),
    );
    if (typed) return;
    setFormTemplateId(pickDefaultTemplate(templates, formDoctor)?.id ?? null);
  }, [showNew, templates, formDoctor]);

  // What the appointment link knew (complaint, symptoms, vitals), for the patient of that appointment only.
  const [appointmentData, setAppointmentData] = useState<AppointmentData | null>(null);
  // The diagnosis a visit linked to the appointment already had: put on the form once, and taken off again with the patient.
  const prefillDiagnosis = useRef("");
  useEffect(() => {
    if (appointmentData && form.patient_id !== appointmentData.patientId) setAppointmentData(null);
  }, [form.patient_id, appointmentData]);

  const { carryHint, visitHint, apptHint } = usePrescriptionAutoFill({
    showNew, profile, patientId: form.patient_id, date: form.date, formConfig, formDoctor, isMulti,
    setFormExtra, autoFilled, formExtraRef, appointmentData,
  });

  // Smart prescribing turned on after the page opened (its access answers late): the type starts as In person.
  useEffect(() => {
    if (erxEnabled && !consultTouched.current) setConsultMode((cur) => cur || DEFAULT_CONSULT);
  }, [erxEnabled]);

  // The doctor this patient was last seen by: most recent non-cancelled appointment, then the
  // most recent visit. Null when neither names a doctor.
  const lastPatientDoctor = async (patientId: string): Promise<string | null> => {
    if (!profile) return null;
    try {
      const { data: appts } = await supabase
        .from("appointments")
        .select("practitioner_id")
        .eq("doctor_id", profile.id)
        .eq("patient_id", patientId)
        .neq("status", "cancelled")
        .not("practitioner_id", "is", null)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1);
      const fromAppt = (appts as { practitioner_id: string | null }[] | null)?.[0]?.practitioner_id;
      if (fromAppt) return fromAppt;
      const { data: visits } = await supabase
        .from("patient_visits")
        .select("practitioner_id")
        .eq("doctor_id", profile.id)
        .eq("patient_id", patientId)
        .is("deleted_at", null)
        .order("visit_date", { ascending: false })
        .limit(1);
      return (visits as { practitioner_id: string | null }[] | null)?.[0]?.practitioner_id ?? null;
    } catch {
      return null;
    }
  };

  const suggestDoctor = async (patientId: string, patientName?: string) => {
    const seq = ++suggestSeq.current;
    if (!needsDoctorPick || !patientId) { setRxDoctorHint(null); return; }
    doctorTouched.current = false;
    const found = await lastPatientDoctor(patientId);
    if (seq !== suggestSeq.current || doctorTouched.current) return;
    const doc = found ? byId(found) : undefined;
    if (doc?.is_active) {
      const name = patientName || "the patient";
      setRxDoctor(doc.id);
      setRxDoctorHint(`Defaulted from ${name}'s last visit`);
    } else {
      setRxDoctor(myPractitionerId);
      setRxDoctorHint(null);
    }
  };

  const chooseNewDoctor = (id: string) => { doctorTouched.current = true; setRxDoctor(id); setRxDoctorHint(null); };

  // The form starts on the caller's own doctor row (the old dialog did this when it opened); the profile can answer
  // after the page is on screen, so it is also applied then, but never over a doctor that was picked or suggested.
  useEffect(() => {
    if (!doctorTouched.current) setRxDoctor((cur) => cur ?? myPractitionerId);
  }, [myPractitionerId]);

  // Applies what the appointment / patient link carried (as the old dialog did when it opened). Owner and
  // reception still choose the doctor: the appointment's doctor is only the starting point.
  useEffect(() => {
    if (!erxEnabled || !prefill?.open) return;
    if (writeDisabled) { toast.error("Upgrade to continue editing"); return; }
    suggestSeq.current++;
    doctorTouched.current = false;
    templateTouched.current = false;
    setFormExtra({});
    setAppointmentData(null);
    prefillDiagnosis.current = "";
    setRxDoctorHint(null);
    const init = prefill.initial;
    setRxDoctor(myPractitionerId);
    if (init) {
      const diagnosis = init.known.diagnosis;
      prefillDiagnosis.current = diagnosis;
      const prefilled = { ...emptyForm, patient_id: init.patient_id, patient_name: init.patient_name, patient_age: init.patient_age, patient_weight: init.patient_weight, diagnosis };
      baselineForm.current = prefilled;
      setForm(prefilled);
      prefillAppt.current = init.appointment_id ? { id: init.appointment_id, patientId: init.patient_id || null } : null;
      consultTouched.current = false;
      setConsultMode(init.consult_mode || DEFAULT_CONSULT);
      setAppointmentData({ ...init.known, patientId: init.patient_id });
      setFormMedicines([]);
      if (needsDoctorPick) {
        const doc = init.practitioner_id ? byId(init.practitioner_id) : undefined;
        if (doc?.is_active) { setRxDoctor(doc.id); setRxDoctorHint("Taken from the appointment"); }
        else if (init.patient_id) void suggestDoctor(init.patient_id, init.patient_name);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  const lastFavorite = useRef<{ sig: string; before: MedicineFormItem[] } | null>(null);
  const lastSuggested = useRef<{ sig: string; before: MedicineFormItem[] } | null>(null);
  const addFavoriteLine = (fav: RxFavorite) => {
    const r = addFavoriteToForm(fav.line, formMedicines);
    if (r.added === 0) { toast.success(`${fav.label} is already on this prescription`); return; }
    setFormMedicines(r.medicines);
    lastFavorite.current = { sig: lineSignature(r.medicines[r.medicines.length - 1]), before: formMedicines };
    rxSets.markUsed("favorite", fav.id);
  };
  // Ctrl+Z after a quick add: take out the line it added, but only while it is still exactly as added.
  const takeBackLine = (ref: typeof lastFavorite) => {
    const u = ref.current;
    ref.current = null;
    const at = u ? formMedicines.findIndex((m) => lineSignature(m) === u.sig) : -1;
    if (!u || at < 0) return false;
    const rest = formMedicines.filter((_, i) => i !== at);
    // Put back the blank row the add had replaced.
    const blanks = u.before.filter((m) => !m.name.trim() && !m.strength.trim());
    setFormMedicines(rest.length === 0 ? blanks : rest);
    return true;
  };
  const undoFavoriteLine = () => takeBackLine(lastFavorite);
  const undoSuggestedLine = () => takeBackLine(lastSuggested);

  // A medicine suggested for the diagnosis: one line (with the doctor's usual dose when known), never twice.
  const addSuggestedLine = (line: MedicineItem) => {
    const r = addFavoriteToForm(line, formMedicines);
    const name = `${line.name}${line.strength ? ` ${line.strength}` : ""}`;
    if (r.added === 0) { toast.success(`${name} is already on this prescription`); return false; }
    setFormMedicines(r.medicines);
    lastSuggested.current = { sig: lineSignature(r.medicines[r.medicines.length - 1]), before: formMedicines };
    return true;
  };

  // Medicines are appended without repeats; advice, diet, lifestyle and follow-up fill only where still empty.
  // Returns false when it changed nothing (everything was already there), so a suggestion is not logged as accepted.
  const applySet = (set: RxSet): boolean => {
    const r = applySetToForm(set, { medicines: formMedicines, date: form.date, ...form });
    setFormMedicines(r.medicines);
    if (Object.keys(r.fields).length > 0) setForm((prev) => ({ ...prev, ...r.fields }));
    rxSets.markUsed("set", set.id);
    toast.success(r.skipped > 0 ? `${set.name} applied (${r.skipped} already on the prescription)` : `${set.name} applied`);
    return r.added > 0 || Object.keys(r.fields).length > 0;
  };

  // What copying from an earlier prescription put on the form, so all of it can be taken off again when the
  // patient changes (it is that patient's data, even if edited since). Copied rows carry a UI-only `copied` flag
  // that survives edits (every editor change spreads the row; toMedicineItems never writes it). `copiedFields`
  // holds the text a copy put in each field: while a field still equals it, it was never typed by the doctor.
  const copiedFields = useRef<Partial<Record<AdviceKey, string>>>({});
  const dropCopied = () => {
    const fields = copiedFields.current;
    copiedFields.current = {};
    // A diagnosis that came from the appointment's visit belongs to that patient too (unless the doctor changed it).
    const fromVisit = prefillDiagnosis.current;
    prefillDiagnosis.current = "";
    if (fromVisit) setForm((prev) => (prev.diagnosis === fromVisit ? { ...prev, diagnosis: "" } : prev));
    setFormMedicines((prev) => prev.filter((m) => !(m as CopiedRow).copied));
    setForm((prev) => {
      const patch: Partial<typeof prev> = {};
      for (const k of ADVICE_KEYS) if (fields[k] !== undefined) patch[k] = "";
      return Object.keys(patch).length ? { ...prev, ...patch } : prev;
    });
  };

  // One line of an earlier prescription onto the slip (never twice).
  const copyPreviousLine = (line: MedicineItem) => {
    const r = addFavoriteToForm(line, formMedicines);
    const name = `${line.name}${line.strength ? ` ${line.strength}` : ""}`;
    if (r.added === 0) { toast.success(`${name} is already on this prescription`); return; }
    setFormMedicines(r.medicines.map((m) => (formMedicines.includes(m) ? m : { ...m, copied: true } as CopiedRow)));
    toast.success(`${name} copied`);
  };

  // The whole earlier prescription: its lines replace the medicines (the panel already asked). Diagnosis and
  // advice are filled where still empty, and replaced where they are still exactly what an earlier Repeat copied
  // in (so a second Repeat never leaves the first one's diagnosis beside the new medicines). Typed text stays.
  const repeatPrevious = (rx: PreviousRx) => {
    setFormMedicines(rx.medicines.map((l) => ({ ...lineToFormItem(l), copied: true } as CopiedRow)));
    const patch: Partial<typeof form> = {};
    const fields = copiedFields.current;
    for (const k of ADVICE_KEYS) {
      const untouched = !form[k].trim() || (fields[k] !== undefined && form[k] === fields[k]);
      if (!untouched) continue;
      if (form[k] !== rx[k]) patch[k] = rx[k];
      if (rx[k].trim()) fields[k] = rx[k]; else delete fields[k];
    }
    if (Object.keys(patch).length) setForm((prev) => ({ ...prev, ...patch }));
    toast.success("Previous prescription copied");
  };

  const savingFavorite = useRef(false);
  const saveRowAsFavorite = async (item: MedicineFormItem) => {
    if (savingFavorite.current) return;
    const error = !item.name.trim() ? "Enter a medicine name first." : validateSingleMedicine(item);
    if (error) { toast.error(error); return; }
    const line = toMedicineItems([item])[0];
    if (hasFavoriteLine(rxSets.favorites, line)) { toast.info("Already saved as a favourite"); return; }
    savingFavorite.current = true;
    try {
      const err = await rxSets.addFavorite(line, `${line.name}${line.strength ? ` ${line.strength}` : ""}`);
      if (err) toast.error(err);
      else toast.success(rxSets.practitionerId ? "Saved as favourite for this doctor" : "Saved as favourite for the whole clinic");
    } finally {
      savingFavorite.current = false;
    }
  };

  // A Save pressed before the safety check has answered: what was on the form at that moment, saved once it answers.
  const content = [form, formMedicines, formExtra, rxDoctor, formTemplateId, consultMode, schedule];
  const [waitingToSave, setWaitingToSave] = useState<typeof content | null>(null);

  const resetLinks = () => { setWaitingToSave(null); loggedAlerts.current = new Set(); copiedFields.current = {}; prefillAppt.current = null; prefillDiagnosis.current = ""; setAppointmentData(null); consultTouched.current = false; setConsultMode(erxEnabled ? DEFAULT_CONSULT : ""); setAddToCurrent(true); };

  const addPrescription = async () => {
    if (writeDisabled) { toast.error("Upgrade to continue editing"); return; }
    if (!profile || !form.patient_name.trim()) { toast.error("Patient name is required"); scrollToFirstError(["new-rx-name", "new-rx-patient"]); return; }
    const vitalsError = prescriptionVitalsError(form);
    if (vitalsError) { toast.error(vitalsError); scrollToFirstError(["new-rx-age", "new-rx-weight"]); return; }
    const medError = blockEnabled(formConfig, "medicines") ? validateMedicines(formMedicines) : null;
    if (medError) { toast.error(medError); scrollToFirstError(["new-rx-medicines"]); return; }
    const extraError = validateExtra(formConfig, formExtra);
    if (extraError) {
      toast.error(extraError);
      scrollToFirstError(vitalFields(formConfig).map((k) => `new-rx-vital-${k}`));
      return;
    }
    if (needsDoctorPick && !rxDoctor) { toast.error(practitionerErrorMessage("PRACTITIONER_REQUIRED")); scrollToFirstError(["new-rx-doctor"]); return; }
    if (safety && !safety.settled) { setWaitingToSave(content); return; }
    if (safety && safety.missing > 0) { toast.error("Write a reason for each serious safety alert to continue."); return; }
    const extra = cleanExtra(formConfig, schedule ? { ...formExtra, [SCHEDULE_EXTRA_KEY]: schedule } : formExtra);
    // types.ts lags the new columns, so they travel as a cast object (empty unless they carry data).
    // The appointment applies to the patient it was for; one opened without a patient record may be linked to
    // any patient the user picks (the database allows it).
    const appt = prefillAppt.current;
    const apptApplies = !!appt && (!appt.patientId || form.patient_id === appt.patientId);
    // visit_id is deliberately NOT written yet: the slip, the PDF and get_shared_prescription fall back to the
    // linked visit for any complaint, symptom or vital missing from `extra`, so a value the doctor removes (or one
    // recorded on the visit later) would reappear on an issued slip. Link it once that fallback is fixed.
    const erxLinks = {
      ...(erxEnabled && apptApplies && appt ? { appointment_id: appt.id } : {}),
      ...(erxEnabled && consultMode ? { consult_mode: consultMode } : {}),
    } as Record<never, never>;
    const savedLines = toMedicineItems(formMedicines);
    const overrides = safety?.overrides ?? [];
    const at = new Date().toISOString();
    const safetyColumn = (safety && safety.alerts.length > 0
      ? { safety: buildSafetyRecord(safety.checked, safety.alerts, overrides.map((o) => ({ ...o, at }))) }
      : {}) as Record<never, never>;
    const { data, error } = await supabase.from("prescriptions").insert({
      doctor_id: profile.id,
      patient_id: form.patient_id || null,
      patient_name: form.patient_name.trim(),
      diagnosis: showsDiagnosis(formConfig) ? form.diagnosis || null : null,
      medicines: blockEnabled(formConfig, "medicines") ? savedLines : [],
      date: form.date,
      patient_age: form.patient_age ? Number(form.patient_age) : null,
      patient_weight: parseWeight(form.patient_weight),
      ...templateColumns(formConfig, form, "insert"),
      // Only sent when used, so a clinic without templates writes exactly what it always did.
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
      ...(formTemplate ? { template_id: formTemplate.id, template_snapshot: formTemplate.config } : {}),
      ...(needsDoctorPick && rxDoctor ? { practitioner_id: rxDoctor } : {}),
      // Smart prescribing links, only when they carry data.
      ...erxLinks,
      ...safetyColumn,
    }).select().single();
    if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not add prescription"); return; }
    // Write-back is best effort and runs after the save has finished (below), so a slow answer never holds it up.
    const syncId = (data as { id?: string } | null)?.id;
    for (const o of overrides) {
      // Without the reason itself, for the same reason as in SafetyPanel; it is on the prescription.
      const line = o.line === null ? undefined : savedLines[o.line];
      logErxEvent("safety_override", {
        code: o.code, line: o.line, prescription_id: syncId ?? null, ...(line ? { med_key: usualKey(line) } : {}),
      });
    }
    const writeBack = !!(erxEnabled && canWriteBack && addToCurrent && syncId && form.patient_id
      && blockEnabled(formConfig, "medicines") && formMedicines.some((m) => m.name.trim()));
    setForm(emptyForm);
    setFormMedicines([]);
    setFormExtra({});
    setSchedule(readRememberedSchedule());
    templateTouched.current = false;
    doctorTouched.current = false;
    baselineForm.current = emptyForm;
    setFormTemplateId(null);
    setRxDoctor(null);
    setRxDoctorHint(null);
    resetLinks();
    toast.success("Prescription added");
    onSaved((data as Prescription | null) ?? null);
    if (writeBack && syncId) {
      void (async () => {
        try {
          const { error: syncError } = await (supabase as unknown as UntypedRpc).rpc("sync_prescription_medications", { _prescription_id: syncId });
          if (syncError) throw syncError;
        } catch {
          toast.error("Saved, but the medicines could not be added to the patient's current medicines.");
        }
      })();
    }
  };

  useEffect(() => {
    if (!waitingToSave) return;
    if (waitingToSave.some((v, i) => v !== content[i])) {
      setWaitingToSave(null);
      toast.info("The prescription changed while it was being checked. Press Save again.");
    } else if (!safety || safety.settled) {
      setWaitingToSave(null);
      void addPrescription();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingToSave, safety, ...content]);
  const reasonsMissing = !!safety && safety.missing > 0;

  // Anything typed or chosen by hand since the form was handed over (values filled in automatically do not count).
  const auto = { ...autoFilled.current.visit, ...autoFilled.current.carry };
  const dirty =
    JSON.stringify(form) !== JSON.stringify(baselineForm.current)
    || formMedicines.some((m) => m.name.trim() !== "" || m.strength.trim() !== "")
    || Object.entries(formExtra).some(([k, v]) => !isEmptyValue(v) && JSON.stringify(v) !== JSON.stringify(auto[k]))
    || templateTouched.current
    || doctorTouched.current
    || consultTouched.current;

  return {
    dirty, form, setForm, formMedicines, setFormMedicines, formExtra, setFormExtra, schedule, chooseSchedule, formConfig, formDoctor,
    formTemplate, pickerTemplates, templateTouched, setFormTemplateId,
    rxDoctor, rxDoctorHint, chooseNewDoctor, suggestDoctor,
    consultMode, setConsultMode, consultTouched, prefillAppt,
    carryHint, visitHint, apptHint, dropCopied,
    apptReason: appointmentData && form.patient_id === appointmentData.patientId ? appointmentData.complaint : "",
    copyPreviousLine, repeatPrevious, addSuggestedLine, undoSuggestedLine, applySet, rxSets,
    addFavoriteLine, undoFavoriteLine, saveRowAsFavorite,
    safety, setSafety, loggedAlerts, waitingToSave, reasonsMissing,
    canWriteBack, addToCurrent, setAddToCurrent, authUserId,
    addPrescription,
  };
}
