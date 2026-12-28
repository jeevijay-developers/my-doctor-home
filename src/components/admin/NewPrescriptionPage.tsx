import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { useErxAccess } from "@/hooks/useErxAccess";
import { usePrescriptionTemplates } from "@/hooks/usePrescriptionTemplates";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { blockEnabled, showsDiagnosis } from "@/lib/prescriptionTemplate/config";
import PrescriptionPatientFields from "./PrescriptionPatientFields";
import PractitionerSelect from "./PractitionerSelect";
import TemplateFormFields from "./prescription-template/TemplateFormFields";
import ConsultModeSelect from "./prescriptions/erx/ConsultModeSelect";
import QuickAddPanel from "./prescriptions/erx/QuickAddPanel";
import DiagnosisSuggestions from "./prescriptions/erx/DiagnosisSuggestions";
import PreviousRxPanel from "./prescriptions/erx/PreviousRxPanel";
import SafetyPanel from "./prescriptions/erx/SafetyPanel";
import PatientFlagsStrip from "./prescriptions/erx/PatientFlagsStrip";
import AiInstructionsAssist from "./prescriptions/erx/AiInstructionsAssist";
import { useRxPrefill } from "./prescriptions/erx/useRxPrefill";
import { MedicinesEditor } from "./prescriptions/MedicinesEditor";
import { SlipPreviewDialog, useSlipActions } from "./prescriptions/SlipPreviewDialog";
import { STANDARD_TEMPLATE } from "./prescriptions/rxShared";
import { useNewPrescription } from "./prescriptions/useNewPrescription";

const LIST_URL = "/admin/prescriptions";

/** The New prescription page (it used to be a dialog on the Prescriptions list). */
const NewPrescriptionPage = () => {
  const { profile, role, myPractitionerId, can } = useProfile();
  const { isMulti, byId, loading: practitionersLoading } = usePractitioners();
  const { enabled: erxEnabled, loading: erxLoading } = useErxAccess();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { accessLevel } = useTrialStatus();
  const writeDisabled = accessLevel === "grace";
  // Same rule as the list page: a doctor login writes as themselves; everyone else names the prescribing doctor.
  const isDoctorLogin = role === "doctor" && !!myPractitionerId;
  const needsDoctorPick = isMulti && !isDoctorLogin;
  const { templates } = usePrescriptionTemplates(profile?.id);
  const prefill = useRxPrefill(erxEnabled && !practitionersLoading, profile?.id);
  const slip = useSlipActions(profile, byId);

  const rx = useNewPrescription({
    profile, myPractitionerId, needsDoctorPick, isMulti, byId, templates, writeDisabled, erxEnabled, prefill,
    onSaved: (saved) => {
      if (!saved) { navigate(LIST_URL); return; }
      void slip.openSlip(saved).catch(() => navigate(LIST_URL));
    },
  });
  const { guard, pendingLeave, confirmLeave, cancelLeave } = useUnsavedChangesGuard(rx.dirty);
  const goBack = () => guard(() => navigate(LIST_URL));

  // A link from an appointment / patient is still being read: keep the form back until it is ready, so
  // nothing typed meanwhile is overwritten.
  const hasLink = params.has("appointment") || params.has("patient");
  const waitingForLink = prefill.pending || (hasLink && (erxLoading || (erxEnabled && (practitionersLoading || !profile))));

  const {
    form, setForm, formMedicines, setFormMedicines, formExtra, setFormExtra, formConfig, formDoctor, formTemplate, pickerTemplates,
    templateTouched, setFormTemplateId, rxDoctor, rxDoctorHint, chooseNewDoctor, suggestDoctor, consultMode, setConsultMode,
    consultTouched, prefillAppt, carryHint, visitHint, dropCopied, copyPreviousLine, repeatPrevious, addSuggestedLine,
    undoSuggestedLine, applySet, rxSets, addFavoriteLine, undoFavoriteLine, saveRowAsFavorite, setSafety, loggedAlerts,
    waitingToSave, reasonsMissing, canWriteBack, addToCurrent, setAddToCurrent, authUserId, addPrescription,
  } = rx;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="space-y-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link
            to={LIST_URL}
            onClick={(e) => {
              if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              goBack();
            }}
          >
            <ArrowLeft className="h-4 w-4 mr-1" aria-hidden /> Back to prescriptions
          </Link>
        </Button>
        <h1 className="font-heading font-bold text-2xl text-primary">New prescription</h1>
      </div>

      {writeDisabled && (
        <p role="alert" className="text-sm text-destructive">Upgrade to continue editing</p>
      )}

      {waitingForLink ? (
        <p role="status" className="text-sm text-muted-foreground">Loading the prescription details…</p>
      ) : (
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
      )}

      <AlertDialog open={pendingLeave} onOpenChange={(o) => !o && cancelLeave()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>This prescription has not been saved. If you leave now, what you entered will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLeave}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SlipPreviewDialog
        open={slip.slipOpen}
        onClose={() => { slip.setSlipOpen(false); navigate(LIST_URL); }}
        profile={profile}
        byId={byId}
        prescription={slip.slipPrescription}
        patientPhone={slip.slipPatientPhone}
        onDownload={slip.downloadSlip}
        canViewPrescriptions={can("prescriptions.view")}
        onDispensed={() => {}}
      />
    </div>
  );
};

export default NewPrescriptionPage;
