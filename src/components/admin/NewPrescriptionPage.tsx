import { useNavigate, useSearchParams } from "react-router-dom";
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
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { useSaveShortcut } from "@/hooks/useSaveShortcut";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useTrialStatus } from "@/contexts/TrialStatusContext";
import { blockEnabled, showsDiagnosis } from "@/lib/prescriptionTemplate/config";
import PrescriptionPatientFields from "./PrescriptionPatientFields";
import PractitionerSelect from "./PractitionerSelect";
import TemplateFormFields from "./prescription-template/TemplateFormFields";
import ConsultModeSelect from "./prescriptions/erx/ConsultModeSelect";
import QuickAddPanel from "./prescriptions/erx/QuickAddPanel";
import DiagnosisSuggestions from "./prescriptions/erx/DiagnosisSuggestions";
import LastDiagnosisChip from "./prescriptions/erx/LastDiagnosisChip";
import UseAsDiagnosisChip from "./prescriptions/erx/UseAsDiagnosisChip";
import PreviousRxPanel from "./prescriptions/erx/PreviousRxPanel";
import SafetyPanel from "./prescriptions/erx/SafetyPanel";
import PatientFlagsStrip from "./prescriptions/erx/PatientFlagsStrip";
import { useRxPrefill } from "./prescriptions/erx/useRxPrefill";
import { MedicinesEditor } from "./prescriptions/MedicinesEditor";
import PatientScheduleSelect from "./prescriptions/PatientScheduleSelect";
import { SlipPreviewDialog, useSlipActions } from "./prescriptions/SlipPreviewDialog";
import { STANDARD_TEMPLATE } from "./prescriptions/rxShared";
import RxPageHeader from "./prescriptions/page/RxPageHeader";
import RxMobileActionBar from "./prescriptions/page/RxMobileActionBar";
import RxSectionCard from "./prescriptions/page/RxSectionCard";
import RxSideRail from "./prescriptions/page/RxSideRail";
import RxVisitDetails from "./prescriptions/page/RxVisitDetails";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { User } from "lucide-react";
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
    form, setForm, formMedicines, setFormMedicines, formExtra, setFormExtra, schedule, chooseSchedule, formConfig, formDoctor, formTemplate, pickerTemplates,
    templateTouched, setFormTemplateId, rxDoctor, rxDoctorHint, chooseNewDoctor, suggestDoctor, consultMode, setConsultMode,
    consultTouched, prefillAppt, carryHint, visitHint, apptHint, apptReason, dropCopied, copyPreviousLine, repeatPrevious, addSuggestedLine,
    undoSuggestedLine, applySet, rxSets, addFavoriteLine, undoFavoriteLine, saveRowAsFavorite, setSafety, loggedAlerts,
    safety, waitingToSave, reasonsMissing, canWriteBack, addToCurrent, setAddToCurrent, authUserId, addPrescription,
  } = rx;

  const desktop = useIsDesktop();
  const saveDisabled = writeDisabled || reasonsMissing || !!waitingToSave || waitingForLink;
  const save = () => { void addPrescription(); };
  useSaveShortcut(save, { disabled: saveDisabled });
  const describedBy = reasonsMissing ? "new-rx-reasons-missing" : undefined;
  const subtitle = form.patient_name.trim()
    ? [form.patient_name.trim(), form.patient_age ? `${form.patient_age} yrs` : "", form.date].filter(Boolean).join(" · ")
    : undefined;
  const actionProps = {
    onCancel: goBack, onSave: save, saveDisabled, saving: !!waitingToSave, savingLabel: "Checking safety…", "aria-describedby": describedBy,
  };

  const safetyPanel = erxEnabled && (
    <SafetyPanel
      patientId={form.patient_id}
      medicines={formMedicines}
      consultMode={consultMode}
      flush={!!waitingToSave}
      onState={setSafety}
      logged={loggedAlerts}
    />
  );
  const flagsStrip = erxEnabled && <PatientFlagsStrip patientId={form.patient_id} />;
  const previousRx = erxEnabled && (
    <PreviousRxPanel
      patientId={form.patient_id}
      practitionerId={formDoctor}
      doctorName={isMulti ? (id) => (id ? byId(id)?.display_name : undefined) : undefined}
      medicines={formMedicines}
      onCopyLine={copyPreviousLine}
      onRepeat={repeatPrevious}
      canCopy={blockEnabled(formConfig, "medicines")}
    />
  );

  return (
    <div className="-m-4 md:-m-6 min-h-[calc(100vh-3.5rem)] bg-muted/30">
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 pb-28 lg:pb-8">
        <RxPageHeader subtitle={subtitle} onBack={goBack} hideActions={!desktop} {...actionProps} />

        <div className="space-y-4 lg:space-y-6 pt-4 lg:pt-6">
          {writeDisabled && <p role="alert" className="text-sm text-destructive">Upgrade to continue editing</p>}

          {waitingForLink ? (
            <p role="status" className="text-sm text-muted-foreground">Loading the prescription details…</p>
          ) : (
            <>
              <RxVisitDetails
                doctor={needsDoctorPick && (
                  <>
                    <Label htmlFor="new-rx-doctor">Prescribing doctor *</Label>
                    <PractitionerSelect id="new-rx-doctor" aria-label="Prescribing doctor" required value={rxDoctor} onChange={chooseNewDoctor} />
                    {rxDoctorHint && <p className="text-xs text-muted-foreground">{rxDoctorHint}</p>}
                  </>
                )}
                template={pickerTemplates.length > 0 && (
                  <>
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
                  </>
                )}
                consult={erxEnabled && (
                  <ConsultModeSelect id="new-rx-consult" value={consultMode} onChange={(m) => { consultTouched.current = true; setConsultMode(m); }} />
                )}
              />

              <div className="grid gap-4 lg:gap-6 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_380px] items-start">
                <div className="min-w-0 space-y-4 lg:space-y-6">
                  <Card className="shadow-none border-border/60">
                    <CardHeader className="p-4 pb-2">
                      <CardTitle className="flex items-center gap-2 font-heading text-base"><User className="h-4 w-4" aria-hidden /> Patient</CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 pt-2 space-y-3">
                      <PrescriptionPatientFields
                        idPrefix="new-rx"
                        selectLabel="Select Existing Patient"
                        clinicId={profile?.id ?? ""}
                        practitionerId={needsDoctorPick ? rxDoctor : myPractitionerId}
                        layout="grid"
                        value={form}
                        onChange={(patch) => {
                          // Another patient (or none): what was copied from the first one's history goes with them.
                          if ("patient_id" in patch && (patch.patient_id ?? "") !== form.patient_id) dropCopied();
                          setForm((prev) => ({ ...prev, ...patch }));
                          // A consult mode taken from the appointment is not kept for a different patient: clear it so the
                          // select shows what will be saved.
                          const linked = prefillAppt.current?.patientId;
                          if ("patient_id" in patch && linked && (patch.patient_id ?? "") !== linked && !consultTouched.current) setConsultMode("in_person");
                          if ("patient_id" in patch) void suggestDoctor(patch.patient_id ?? "", patch.patient_name);
                        }}
                      />
                      {[apptHint, visitHint, carryHint].filter(Boolean).map((hint) => (
                        <p key={hint} className="text-xs text-muted-foreground rounded-md bg-secondary/60 px-3 py-2">{hint}</p>
                      ))}
                    </CardContent>
                  </Card>

                  {/* On a phone the helpers sit where they are needed instead of in a side column. */}
                  {!desktop && flagsStrip}
                  {!desktop && previousRx}

                  <TemplateFormFields
                    config={formConfig}
                    idPrefix="new-rx"
                    layout="grid"
                    values={form}
                    onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
                    extra={formExtra}
                    onExtraChange={(id, v) => setFormExtra((prev) => ({ ...prev, [id]: v }))}
                    renderSection={(info, children) => (
                      <RxSectionCard title={info.title} icon={info.icon} className={info.className}>{children}</RxSectionCard>
                    )}
                    renderMedicines={() => (
                      <div id="new-rx-medicines" tabIndex={-1} className="space-y-3 outline-none">
                        {erxEnabled && showsDiagnosis(formConfig) && (
                          <UseAsDiagnosisChip
                            reason={apptReason}
                            diagnosis={form.diagnosis}
                            onUse={(d) => setForm((prev) => (prev.diagnosis.trim() ? prev : { ...prev, diagnosis: d }))}
                          />
                        )}
                        {erxEnabled && showsDiagnosis(formConfig) && (
                          <LastDiagnosisChip
                            patientId={form.patient_id}
                            diagnosis={form.diagnosis}
                            onUse={(d) => setForm((prev) => (prev.diagnosis.trim() ? prev : { ...prev, diagnosis: d }))}
                          />
                        )}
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
                            patientId={form.patient_id}
                            consultMode={consultMode}
                          />
                        )}
                        {erxEnabled && (
                          <QuickAddPanel
                            api={rxSets}
                            medicines={formMedicines}
                            form={form}
                            defaultOpen={desktop}
                            onAddFavorite={addFavoriteLine}
                            onUndoFavorite={undoFavoriteLine}
                            onApplySet={applySet}
                          />
                        )}
                        <MedicinesEditor
                          items={formMedicines}
                          onChange={setFormMedicines}
                          hideHeading
                          practitionerId={formDoctor || undefined}
                          onSaveFavorite={erxEnabled && rxSets.canWrite ? saveRowAsFavorite : undefined}
                        />
                        <PatientScheduleSelect id="new-rx-schedule" value={schedule} onChange={chooseSchedule} />
                        {!desktop && safetyPanel}
                        {erxEnabled && canWriteBack && form.patient_id && (
                          <div className="flex items-center gap-2">
                            <Checkbox id="new-rx-sync-meds" checked={addToCurrent} onCheckedChange={(v) => setAddToCurrent(v === true)} />
                            <Label htmlFor="new-rx-sync-meds" className="text-sm font-normal">Add these medicines to the patient's current medicines</Label>
                          </div>
                        )}
                      </div>
                    )}
                  />
                  {reasonsMissing && (
                    <p id="new-rx-reasons-missing" className="text-xs text-destructive">Write a reason for each serious safety alert to save.</p>
                  )}
                </div>

                {desktop && (
                  <RxSideRail>
                    {flagsStrip}
                    {safetyPanel}
                    {previousRx}
                  </RxSideRail>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {!desktop && (
        <RxMobileActionBar
          {...actionProps}
          safetyAlerts={safety?.alerts.length ?? 0}
          reasonsNeeded={safety?.missing ?? 0}
        />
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
