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
import { MedicinesEditor } from "./MedicinesEditor";
import { usePrescriptionAutoFill, type AutoFilled } from "./usePrescriptionAutoFill";
import {
  STANDARD_TEMPLATE, emptyForm, templateColumns, toMedicineItems, validateMedicines,
  type MedicineFormItem, type Prescription,
} from "./rxShared";
import type { useProfile } from "@/hooks/useProfile";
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
  // Called after a successful save, in the order the page always ran them: reload, toast, open the slip.
  onReload: () => void;
  onOpenSlip: (rx: Prescription) => void;
};

/** The "New Prescription" button and its dialog. Owns all state of the new-prescription form. */
const PrescriptionForm = ({
  profile, myPractitionerId, needsDoctorPick, isMulti, byId, templates, writeDisabled, onReload, onOpenSlip,
}: Props) => {
  const [rxDoctor, setRxDoctor] = useState<string | null>(null);
  const [rxDoctorHint, setRxDoctorHint] = useState<string | null>(null);
  // A doctor chosen by hand is never overwritten by a late "last visit" suggestion.
  const doctorTouched = useRef(false);
  const suggestSeq = useRef(0);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formMedicines, setFormMedicines] = useState<MedicineFormItem[]>([]);
  const [formExtra, setFormExtra] = useState<Record<string, unknown>>({});

  const [formTemplateId, setFormTemplateId] = useState<string | null>(null);
  const templateTouched = useRef(false);
  const formDoctor = needsDoctorPick ? rxDoctor : myPractitionerId;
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

  const addPrescription = async () => {
    if (!profile || !form.patient_name.trim()) { toast.error("Patient name is required"); return; }
    const vitalsError = prescriptionVitalsError(form);
    if (vitalsError) { toast.error(vitalsError); return; }
    const medError = blockEnabled(formConfig, "medicines") ? validateMedicines(formMedicines) : null;
    if (medError) { toast.error(medError); return; }
    const extraError = validateExtra(formConfig, formExtra);
    if (extraError) { toast.error(extraError); return; }
    if (needsDoctorPick && !rxDoctor) { toast.error(practitionerErrorMessage("PRACTITIONER_REQUIRED")); return; }
    const extra = cleanExtra(formConfig, formExtra);
    const { data, error } = await supabase.from("prescriptions").insert({
      doctor_id: profile.id,
      patient_id: form.patient_id || null,
      patient_name: form.patient_name.trim(),
      diagnosis: showsDiagnosis(formConfig) ? form.diagnosis || null : null,
      medicines: blockEnabled(formConfig, "medicines") ? toMedicineItems(formMedicines) : [],
      date: form.date,
      patient_age: form.patient_age ? Number(form.patient_age) : null,
      patient_weight: parseWeight(form.patient_weight),
      ...templateColumns(formConfig, form, "insert"),
      // Only sent when used, so a clinic without templates writes exactly what it always did.
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
      ...(formTemplate ? { template_id: formTemplate.id, template_snapshot: formTemplate.config } : {}),
      ...(needsDoctorPick && rxDoctor ? { practitioner_id: rxDoctor } : {}),
    }).select().single();
    if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not add prescription"); return; }
    setShowNew(false);
    setForm(emptyForm);
    setFormMedicines([]);
    setFormExtra({});
    templateTouched.current = false;
    setFormTemplateId(null);
    setRxDoctor(null);
    setRxDoctorHint(null);
    onReload();
    toast.success("Prescription added");
    if (data) onOpenSlip(data as Prescription);
  };

  return (
    <Dialog open={showNew} onOpenChange={(o) => { setShowNew(o); templateTouched.current = false; setFormExtra({}); if (o) { suggestSeq.current++; doctorTouched.current = false; setRxDoctor(myPractitionerId); setRxDoctorHint(null); } else { setForm(emptyForm); setFormMedicines([]); setFormTemplateId(null); setRxDoctor(null); setRxDoctorHint(null); } }}>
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
          <PrescriptionPatientFields
            idPrefix="new-rx"
            selectLabel="Select Existing Patient"
            clinicId={profile?.id ?? ""}
            practitionerId={needsDoctorPick ? rxDoctor : myPractitionerId}
            value={form}
            onChange={(patch) => {
              setForm((prev) => ({ ...prev, ...patch }));
              if ("patient_id" in patch) void suggestDoctor(patch.patient_id ?? "", patch.patient_name);
            }}
          />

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
            renderMedicines={() => <MedicinesEditor items={formMedicines} onChange={setFormMedicines} />}
          />
          <Button onClick={addPrescription} disabled={writeDisabled} className="w-full h-10 bg-royal hover:bg-royal/90">Save Prescription</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default PrescriptionForm;
