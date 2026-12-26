import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Plus } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import PrescriptionPatientFields from "../PrescriptionPatientFields";
import { prescriptionVitalsError } from "@/lib/prescriptionPatient";
import { parseWeight } from "@/lib/patientIntake";
import PractitionerSelect from "../PractitionerSelect";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { blockEnabled, showsDiagnosis } from "@/lib/prescriptionTemplate/config";
import { defaultTemplateConfig } from "@/lib/prescriptionTemplate/defaults";
import { cleanExtra, isEmptyValue, validateExtra } from "@/lib/prescriptionTemplate/extra";
import { pickDefaultTemplate, templatesForDoctor } from "@/lib/prescriptionTemplate/resolve";
import TemplateFormFields from "../prescription-template/TemplateFormFields";
import ConsultModeSelect from "./erx/ConsultModeSelect";
import QuickAddPanel from "./erx/QuickAddPanel";
import DiagnosisSuggestions from "./erx/DiagnosisSuggestions";
import PreviousRxPanel from "./erx/PreviousRxPanel";
import SafetyPanel, { type SafetyState } from "./erx/SafetyPanel";
import PatientFlagsStrip from "./erx/PatientFlagsStrip";
import AiInstructionsAssist from "./erx/AiInstructionsAssist";
import { Checkbox } from "@/components/ui/checkbox";
import { logErxEvent } from "@/lib/rx/events";
import type { PreviousRx } from "@/lib/rx/previous";
import { buildSafetyRecord } from "@/lib/rx/safetyApi";
import { usualKey } from "@/lib/rx/usual";
import { useRxSets } from "./erx/useRxSets";
import { addFavoriteToForm, applySetToForm, hasFavoriteLine, lineToFormItem, type RxFavorite, type RxSet } from "@/lib/rx/sets";
import type { RxPrefill } from "./erx/useRxPrefill";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { MedicinesEditor, lineSignature } from "./MedicinesEditor";
import { usePrescriptionAutoFill, type AutoFilled } from "./usePrescriptionAutoFill";
import {
  STANDARD_TEMPLATE, emptyForm, type ConsultMode, templateColumns, toMedicineItems, validateMedicines, validateSingleMedicine,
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
  /** Opens the dialog prefilled (from the appointment / patient URL parameters). */
  prefill?: RxPrefill;
  // Called after a successful save, in the order the page always ran them: reload, toast, open the slip.
  onReload: () => void;
  onOpenSlip: (rx: Prescription) => void;
};

const ADVICE_KEYS = ["diagnosis", "advice", "diet_advice", "lifestyle_advice"] as const;
type AdviceKey = (typeof ADVICE_KEYS)[number];
// types.ts lags the new function, so it is called through a cast.
type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> };
/** A medicine row put on the form by copying from an earlier prescription (UI only, never saved). */
type CopiedRow = MedicineFormItem & { copied?: true };

/** The "New Prescription" button and its dialog. Owns all state of the new-prescription form. */
const PrescriptionForm = ({
  profile, myPractitionerId, needsDoctorPick, isMulti, byId, templates, writeDisabled, erxEnabled = false, prefill, onReload, onOpenSlip,
}: Props) => {
  const { can, authUserId } = useProfile();
  // sync_prescription_medications refuses staff without prescriptions.edit, so the box is not offered to them.
  const canWriteBack = can("prescriptions.edit");
  const [rxDoctor, setRxDoctor] = useState<string | null>(null);
  const [rxDoctorHint, setRxDoctorHint] = useState<string | null>(null);
  // A doctor chosen by hand is never overwritten by a late "last visit" suggestion.
  const doctorTouched = useRef(false);
  const suggestSeq = useRef(0);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formMedicines, setFormMedicines] = useState<MedicineFormItem[]>([]);
  // Links stored on the prescription (smart prescribing only): the appointment it came from and how it was held.
  const prefillAppt = useRef<{ id: string; patientId: string | null } | null>(null);
  const [consultMode, setConsultMode] = useState<ConsultMode | "">("");
  // True once the consult mode was picked by hand; a mode that came from the appointment is dropped with it.
  const consultTouched = useRef(false);
  // Copy the saved medicines to the patient's current medicines (smart prescribing only; ticked by default).
  const [addToCurrent, setAddToCurrent] = useState(true);
  const [formExtra, setFormExtra] = useState<Record<string, unknown>>({});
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

  const { carryHint, visitHint } = usePrescriptionAutoFill({
    showNew, profile, patientId: form.patient_id, date: form.date, formConfig, formDoctor, isMulti,
    setFormExtra, autoFilled, formExtraRef,
  });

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

  // Opens the dialog the way a click on "New Prescription" does, then applies what the link carried. Owner and
  // reception still choose the doctor: the appointment's doctor is only the starting point.
  useEffect(() => {
    if (!erxEnabled || !prefill?.open) return;
    if (writeDisabled) { toast.error("Upgrade to continue editing"); return; }
    suggestSeq.current++;
    doctorTouched.current = false;
    templateTouched.current = false;
    setFormExtra({});
    setRxDoctorHint(null);
    const init = prefill.initial;
    setRxDoctor(myPractitionerId);
    if (init) {
      setForm({ ...emptyForm, patient_id: init.patient_id, patient_name: init.patient_name, patient_age: init.patient_age, patient_weight: init.patient_weight });
      prefillAppt.current = init.appointment_id ? { id: init.appointment_id, patientId: init.patient_id || null } : null;
      consultTouched.current = false;
      setConsultMode(init.consult_mode);
      setFormMedicines([]);
      if (needsDoctorPick) {
        const doc = init.practitioner_id ? byId(init.practitioner_id) : undefined;
        if (doc?.is_active) { setRxDoctor(doc.id); setRxDoctorHint("Taken from the appointment"); }
        else if (init.patient_id) void suggestDoctor(init.patient_id, init.patient_name);
      }
    }
    setShowNew(true);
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
  const content = [form, formMedicines, formExtra, rxDoctor, formTemplateId, consultMode];
  const [waitingToSave, setWaitingToSave] = useState<typeof content | null>(null);

  const resetLinks = () => { setWaitingToSave(null); loggedAlerts.current = new Set(); copiedFields.current = {}; prefillAppt.current = null; consultTouched.current = false; setConsultMode(""); setAddToCurrent(true); };

  const addPrescription = async () => {
    if (!profile || !form.patient_name.trim()) { toast.error("Patient name is required"); return; }
    const vitalsError = prescriptionVitalsError(form);
    if (vitalsError) { toast.error(vitalsError); return; }
    const medError = blockEnabled(formConfig, "medicines") ? validateMedicines(formMedicines) : null;
    if (medError) { toast.error(medError); return; }
    const extraError = validateExtra(formConfig, formExtra);
    if (extraError) { toast.error(extraError); return; }
    if (needsDoctorPick && !rxDoctor) { toast.error(practitionerErrorMessage("PRACTITIONER_REQUIRED")); return; }
    if (safety && !safety.settled) { setWaitingToSave(content); return; }
    if (safety && safety.missing > 0) { toast.error("Write a reason for each serious safety alert to continue."); return; }
    const extra = cleanExtra(formConfig, formExtra);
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
    setShowNew(false);
    setForm(emptyForm);
    setFormMedicines([]);
    setFormExtra({});
    templateTouched.current = false;
    setFormTemplateId(null);
    setRxDoctor(null);
    setRxDoctorHint(null);
    resetLinks();
    onReload();
    toast.success("Prescription added");
    if (data) onOpenSlip(data as Prescription);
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

  return (
    <Dialog open={showNew} onOpenChange={(o) => { setShowNew(o); templateTouched.current = false; setFormExtra({}); if (o) { suggestSeq.current++; doctorTouched.current = false; setRxDoctor(myPractitionerId); setRxDoctorHint(null); } else { setForm(emptyForm); setFormMedicines([]); setFormTemplateId(null); setRxDoctor(null); setRxDoctorHint(null); resetLinks(); } }}>
      <DialogTrigger asChild>
        <Button
          className="bg-royal hover:bg-royal/90"
          disabled={writeDisabled}
          title={writeDisabled ? "Upgrade to continue editing" : undefined}
        >
          <Plus className="h-4 w-4 mr-1" /> New Prescription
        </Button>
      </DialogTrigger>
      <DialogContent className={`${formConfig.blocks.some((b) => b.type === "custom" && b.enabled) ? "sm:max-w-2xl" : "sm:max-w-lg"} max-h-[90vh] overflow-y-auto`}>
        <DialogHeader><DialogTitle>Add Prescription</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {needsDoctorPick && (
            <div className="space-y-1.5">
              <Label htmlFor="new-rx-doctor">Prescribing doctor *</Label>
              <PractitionerSelect id="new-rx-doctor" aria-label="Prescribing doctor" required value={rxDoctor} onChange={chooseNewDoctor} />
              {rxDoctorHint && <p className="text-xs text-muted-foreground">{rxDoctorHint}</p>}
            </div>
          )}
          {pickerTemplates.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="new-rx-template">Template</Label>
              <Select
                value={formTemplate?.id ?? STANDARD_TEMPLATE}
                onValueChange={(v) => { templateTouched.current = true; setFormTemplateId(v === STANDARD_TEMPLATE ? null : v); }}
              >
                <SelectTrigger id="new-rx-template" aria-label="Template" className="h-10"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={STANDARD_TEMPLATE}>Standard</SelectItem>
                  {pickerTemplates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {formTemplate
                  ? `Using "${formTemplate.name}". Its extra fields are below.`
                  : "Using the standard layout. Choose a template here to get its extra fields."}
              </p>
            </div>
          )}
          {erxEnabled && <ConsultModeSelect id="new-rx-consult" value={consultMode} onChange={(m) => { consultTouched.current = true; setConsultMode(m); }} />}
          <PrescriptionPatientFields
            idPrefix="new-rx"
            selectLabel="Select Existing Patient"
            clinicId={profile?.id ?? ""}
            practitionerId={needsDoctorPick ? rxDoctor : myPractitionerId}
            value={form}
            onChange={(patch) => {
              // Another patient (or none): what was copied from the first one's history goes with them.
              if ("patient_id" in patch && (patch.patient_id ?? "") !== form.patient_id) dropCopied();
              setForm((prev) => ({ ...prev, ...patch }));
              // A consult mode taken from the appointment is not kept for a different patient: clear it so the
              // select shows what will be saved.
              const linked = prefillAppt.current?.patientId;
              if ("patient_id" in patch && linked && (patch.patient_id ?? "") !== linked && !consultTouched.current) setConsultMode("");
              if ("patient_id" in patch) void suggestDoctor(patch.patient_id ?? "", patch.patient_name);
            }}
          />

          {erxEnabled && <PatientFlagsStrip patientId={form.patient_id} />}

          {erxEnabled && (
            <PreviousRxPanel
              patientId={form.patient_id}
              practitionerId={formDoctor}
              doctorName={isMulti ? (id) => (id ? byId(id)?.display_name : undefined) : undefined}
              medicines={formMedicines}
              onCopyLine={copyPreviousLine}
              onRepeat={repeatPrevious}
              canCopy={blockEnabled(formConfig, "medicines")}
            />
          )}

          {[visitHint, carryHint].filter(Boolean).map((hint) => (
            <p key={hint} className="text-xs text-muted-foreground rounded-md bg-secondary/60 px-3 py-2">{hint}</p>
          ))}
          <TemplateFormFields
            config={formConfig}
            idPrefix="new-rx"
            values={form}
            onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
            extra={formExtra}
            onExtraChange={(id, v) => setFormExtra((prev) => ({ ...prev, [id]: v }))}
            renderMedicines={() => (
              <div className="space-y-3">
                {erxEnabled && showsDiagnosis(formConfig) && !(isMulti && !formDoctor) && (
                  <DiagnosisSuggestions
                    diagnosis={form.diagnosis}
                    practitionerId={formDoctor || null}
                    scope={`${profile?.id ?? ""}|${authUserId ?? ""}`}
                    medicines={formMedicines}
                    sets={rxSets.sets}
                    onAddLine={addSuggestedLine}
                    onUndoLine={undoSuggestedLine}
                    onApplySet={applySet}
                  />
                )}
                {erxEnabled && (
                  <QuickAddPanel
                    api={rxSets}
                    medicines={formMedicines}
                    form={form}
                    onAddFavorite={addFavoriteLine}
                    onUndoFavorite={undoFavoriteLine}
                    onApplySet={applySet}
                  />
                )}
                <MedicinesEditor
                  items={formMedicines}
                  onChange={setFormMedicines}
                  practitionerId={formDoctor || undefined}
                  onSaveFavorite={erxEnabled && rxSets.canWrite ? saveRowAsFavorite : undefined}
                />
                {erxEnabled && (
                  <SafetyPanel
                    patientId={form.patient_id}
                    medicines={formMedicines}
                    consultMode={consultMode}
                    flush={!!waitingToSave}
                    onState={setSafety}
                    logged={loggedAlerts}
                  />
                )}
                {erxEnabled && canWriteBack && form.patient_id && (
                  <div className="flex items-center gap-2">
                    <Checkbox id="new-rx-sync-meds" checked={addToCurrent} onCheckedChange={(v) => setAddToCurrent(v === true)} />
                    <Label htmlFor="new-rx-sync-meds" className="text-sm font-normal">Add these medicines to the patient's current medicines</Label>
                  </div>
                )}
              </div>
            )}
          />
          {erxEnabled && blockEnabled(formConfig, "medicines") && (
            <AiInstructionsAssist medicines={formMedicines} patientId={form.patient_id} />
          )}
          {reasonsMissing && (
            <p id="new-rx-reasons-missing" className="text-xs text-destructive">Write a reason for each serious safety alert to save.</p>
          )}
          <Button
            onClick={addPrescription}
            disabled={writeDisabled || reasonsMissing || !!waitingToSave}
            aria-describedby={reasonsMissing ? "new-rx-reasons-missing" : undefined}
            className="w-full h-10 bg-royal hover:bg-royal/90"
          >
            {waitingToSave ? "Checking safety…" : "Save Prescription"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default PrescriptionForm;
