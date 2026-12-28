import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Pill, Stethoscope, Pencil, Download, ClipboardList, Eye, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { DispenseButton } from "./DispenseButton";
import PrescriptionShare from "../PrescriptionShare";
import { parseMedicineItems, type MedicineItem } from "@/lib/prescriptionMedicines";
import { doseKind, doseText } from "@/lib/rx/medicineLine";
import { medicineTitle } from "../PrescriptionSlip";
import { prescriptionVitalsError } from "@/lib/prescriptionPatient";
import { parseWeight } from "@/lib/patientIntake";
import PractitionerSelect from "../PractitionerSelect";
import PrescriptionPatientFields from "../PrescriptionPatientFields";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { blockEnabled, parseTemplateConfig, showsDiagnosis } from "@/lib/prescriptionTemplate/config";
import { cleanExtra, parseExtra, validateExtra } from "@/lib/prescriptionTemplate/extra";
import TemplateFormFields from "../prescription-template/TemplateFormFields";
import TemplateAnswersView from "../prescription-template/TemplateAnswersView";
import { MedicinesEditor } from "./MedicinesEditor";
import {
  amendBlocker, amendPatch, drName, emptyForm, fromMedicineItems, hasRxDetail, templateColumns, toMedicineItems, validateMedicines,
  type MedicineFormItem, type Prescription, type RxEdit,
} from "./rxShared";
import type { usePractitioners } from "@/hooks/usePractitioners";
import type { RxSummary } from "@/lib/pharmacy/rxDispense";
import RxDispenseChip from "./dispense/RxDispenseChip";
import AmendDialog from "./erx/AmendDialog";
import PatientScheduleSelect from "./PatientScheduleSelect";
import { SCHEDULE_EXTRA_KEY, scheduleChoice } from "@/lib/rx/patientSchedule";
import { SCHEDULE_CHOICE_LABELS } from "@/lib/rx/scheduleChoice";
import VersionHistory from "./erx/VersionHistory";

type Props = {
  viewing: Prescription | null;
  onClose: () => void;
  clinicId: string;
  isMulti: boolean;
  byId: ReturnType<typeof usePractitioners>["byId"];
  can: (permission: string) => boolean;
  canChangeRx: (rx: Prescription) => boolean;
  ownerEditsDoctor: boolean;
  writeDisabled: boolean;
  /** Smart prescribing is on: an issued prescription is amended with a reason instead of edited. */
  erxEnabled: boolean;
  onView: (rx: Prescription) => void;
  onDownload: (rx: Prescription) => void;
  onWhatsApp: (rx: Prescription) => void | Promise<unknown>;
  // Re-reads the open prescription.
  onReloadDetail: (id: string) => void;
  onReload: () => void;
  dispenseSummary?: RxSummary;
  onDispensed?: () => void;
};

/** The side sheet for one prescription: read-only details with row actions, and the edit form. Owns the edit state. */
// A line that uses any v2 key reads through doseText; a legacy line keeps its old wording.
const usesV2 = (m: MedicineItem) =>
  doseKind(m) !== "schedule" || m.dose_amount !== undefined || !!m.unit || !!m.route;

const PrescriptionDetailSheet = ({
  viewing, onClose, clinicId, isMulti, byId, can, canChangeRx, ownerEditsDoctor, writeDisabled, erxEnabled,
  onView, onDownload, onWhatsApp, onReloadDetail, onReload, dispenseSummary, onDispensed,
}: Props) => {
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(emptyForm);
  const [editFormMedicines, setEditFormMedicines] = useState<MedicineFormItem[]>([]);
  const [editExtra, setEditExtra] = useState<Record<string, unknown>>({});
  const [editDoctor, setEditDoctor] = useState<string | null>(null);
  // The prescription and the form as they were opened: an amendment sends only what differs, and only
  // while `base` is still the current state.
  const [original, setOriginal] = useState<(RxEdit & { base: Prescription }) | null>(null);
  const [checking, setChecking] = useState(false);
  // Bumped after a share from this panel, so the link status is read again.
  const [shares, setShares] = useState(0);
  const [amending, setAmending] = useState<{ base: Prescription; patch: Record<string, unknown> } | null>(null);
  const issued = erxEnabled && !!viewing?.issued_at;
  // An edited prescription keeps the layout it was issued with.
  const editConfig = useMemo(() => parseTemplateConfig(viewing?.template_snapshot), [viewing?.template_snapshot]);

  // An issued prescription: work out the change, then AmendDialog asks for the reason and saves it.
  const startAmend = async () => {
    if (!original) return;
    const { base, form: was } = original;
    const samePatient = editForm.patient_id
      ? editForm.patient_id === was.patient_id
      : !was.patient_id && editForm.patient_name.trim() === was.patient_name.trim();
    const sameDoctor = !ownerEditsDoctor || (editDoctor ?? null) === (base.practitioner_id ?? null);
    if (!samePatient || editForm.date !== was.date || !sameDoctor) {
      toast.error("The patient, date and doctor of an issued prescription can't be changed. Set them back, or write a new prescription.");
      return;
    }
    const patch = amendPatch(editConfig, original, { form: editForm, medicines: editFormMedicines, extra: editExtra });
    if (Object.keys(patch).length === 0) { toast.info("Nothing has changed."); return; }
    setChecking(true);
    const blocker = await amendBlocker(base);
    setChecking(false);
    if (blocker) { toast.error(blocker); onReloadDetail(base.id); return; }
    setAmending({ base, patch });
  };

  const finishEdit = (id: string, message: string) => {
    toast.success(message);
    setEditing(false);
    onReloadDetail(id);
    onReload();
  };

  const saveEdit = async () => {
    if (!viewing) return;
    if (!editForm.patient_name.trim()) { toast.error("Patient name is required"); return; }
    const editVitalsError = prescriptionVitalsError(editForm);
    if (editVitalsError) { toast.error(editVitalsError); return; }
    const medError = blockEnabled(editConfig, "medicines") ? validateMedicines(editFormMedicines) : null;
    if (medError) { toast.error(medError); return; }
    const extraError = validateExtra(editConfig, editExtra);
    if (extraError) { toast.error(extraError); return; }
    if (issued) { await startAmend(); return; }
    const doctorChanged = ownerEditsDoctor && !!editDoctor && editDoctor !== viewing.practitioner_id;
    const extra = cleanExtra(editConfig, editExtra);
    // Answers only change when the layout has custom fields (or the row already holds some).
    const touchesExtra = Object.keys(extra).length > 0 || Object.keys(parseExtra(viewing.extra)).length > 0;
    const { error } = await supabase.from("prescriptions").update({
      ...(doctorChanged ? { practitioner_id: editDoctor } : {}),
      patient_id: editForm.patient_id || null,
      patient_name: editForm.patient_name.trim(),
      // A section the layout has switched off is left as it was, never overwritten.
      ...(showsDiagnosis(editConfig) ? { diagnosis: editForm.diagnosis || null } : {}),
      ...(blockEnabled(editConfig, "medicines") ? { medicines: toMedicineItems(editFormMedicines) } : {}),
      date: editForm.date,
      patient_age: editForm.patient_age ? Number(editForm.patient_age) : null,
      patient_weight: parseWeight(editForm.patient_weight),
      ...templateColumns(editConfig, editForm, "update", viewing as unknown as Record<string, unknown>),
      ...(touchesExtra ? { extra } : {}),
    }).eq("id", viewing.id);
    if (error?.message.includes("RX_ISSUED_LOCKED")) {
      // It was printed, shared or dispensed after this sheet was opened.
      onReloadDetail(viewing.id);
      await startAmend();
      return;
    }
    if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not save changes"); return; }
    finishEdit(viewing.id, "Prescription updated");
  };

  const shareOnWhatsApp = async (rx: Prescription) => {
    try { await onWhatsApp(rx); } finally { setShares((n) => n + 1); }
  };

  const startEdit = () => {
    // Editing needs the saved layout and answers, so wait until they have loaded.
    if (!viewing || !hasRxDetail(viewing)) return;
    const form = {
      patient_name: viewing.patient_name,
      patient_id: viewing.patient_id || "",
      diagnosis: viewing.diagnosis || "",
      date: viewing.date,
      patient_age: viewing.patient_age != null ? String(viewing.patient_age) : "",
      patient_weight: viewing.patient_weight != null ? String(viewing.patient_weight) : "",
      advice: viewing.advice ?? "",
      diet_advice: viewing.diet_advice ?? "",
      lifestyle_advice: viewing.lifestyle_advice ?? "",
      follow_up_date: viewing.follow_up_date ?? "",
      follow_up_instructions: viewing.follow_up_instructions ?? "",
    };
    const extra = parseExtra(viewing.extra);
    const medicines = fromMedicineItems(parseMedicineItems(viewing.medicines));
    setOriginal({ base: viewing, form, medicines, extra });
    setAmending(null);
    setEditForm(form);
    setEditExtra(extra);
    setEditFormMedicines(medicines);
    setEditDoctor(viewing.practitioner_id ?? null);
    setEditing(true);
  };

  return (
      <Sheet open={!!viewing} onOpenChange={(o) => { if (!o) { onClose(); setEditing(false); } }}>
        <SheetContent className="w-full sm:max-w-lg md:max-w-[35rem] overflow-y-auto">
          {viewing && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-ai-purple/10 flex items-center justify-center text-base font-bold text-ai-purple flex-shrink-0">
                    {viewing.patient_name?.charAt(0)?.toUpperCase() || "P"}
                  </div>
                  <div className="min-w-0">
                    <SheetTitle className="text-primary text-lg truncate">{viewing.patient_name}</SheetTitle>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Issued {viewing.date}
                      {isMulti && byId(viewing.practitioner_id) ? ` · ${drName(byId(viewing.practitioner_id)!.display_name)}` : ""}
                    </div>
                    {issued && (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge variant="outline" className="bg-success/10 text-success border-success/30">Issued</Badge>
                        {(viewing.version ?? 1) > 1 && (
                          <Badge variant="outline" className="bg-warning/15 text-warning border-warning/35">Amended v{viewing.version}</Badge>
                        )}
                      </div>
                    )}
                    <RxDispenseChip entry={dispenseSummary?.[viewing.id]} className="mt-1" />
                  </div>
                </div>
              </SheetHeader>

              {!editing ? (
                <div className="mt-6 space-y-5">
                  <div>
                    <Label className="text-xs text-muted-foreground flex items-center gap-1.5"><Stethoscope className="h-3.5 w-3.5" /> Diagnosis</Label>
                    <p className="text-sm text-foreground mt-1">{viewing.diagnosis || <span className="text-muted-foreground italic">Not specified</span>}</p>
                  </div>
                  <TemplateAnswersView config={editConfig} extra={viewing.extra} />
                  {scheduleChoice(viewing.extra) && blockEnabled(editConfig, "medicines") && (
                    <p className="text-xs text-muted-foreground">Patient schedule: {SCHEDULE_CHOICE_LABELS[scheduleChoice(viewing.extra)!]}</p>
                  )}
                  <div>
                    <Label className="text-xs text-muted-foreground flex items-center gap-1.5"><Pill className="h-3.5 w-3.5" /> Medicines</Label>
                    {parseMedicineItems(viewing.medicines).length > 0 ? (
                      <ol className="mt-1.5 space-y-2">
                        {parseMedicineItems(viewing.medicines).map((m, i) => (
                          <li key={i} className="text-sm text-foreground">
                            <span className="font-medium">{i + 1}. {medicineTitle(m)}</span>
                            <div className="text-xs text-muted-foreground pl-4">
                              {usesV2(m) ? doseText(m) : [
                                `Morning-Afternoon-Evening: ${m.morning}-${m.afternoon}-${m.evening}`,
                                m.durationDays > 0 && `${m.durationDays} day${m.durationDays === 1 ? "" : "s"}`,
                                m.food === "before" ? "Before Food" : "After Food",
                              ].filter(Boolean).join(" · ")}
                            </div>
                            {m.instruction ? <div className="text-[11px] text-muted-foreground pl-4">{m.instruction}</div> : null}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-sm text-foreground mt-1 whitespace-pre-line">{viewing.medications || <span className="text-muted-foreground italic">None recorded</span>}</p>
                    )}
                  </div>
                  {(viewing.advice || viewing.diet_advice || viewing.lifestyle_advice) && (
                    <div>
                      <Label className="text-xs text-muted-foreground flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" /> Advice</Label>
                      <div className="text-sm text-foreground mt-1 space-y-1.5">
                        {viewing.advice && <p>{viewing.advice}</p>}
                        {viewing.diet_advice && <p><span className="text-muted-foreground">Diet:</span> {viewing.diet_advice}</p>}
                        {viewing.lifestyle_advice && <p><span className="text-muted-foreground">Lifestyle:</span> {viewing.lifestyle_advice}</p>}
                      </div>
                    </div>
                  )}
                  {(viewing.follow_up_date || viewing.follow_up_instructions) && (
                    <div>
                      <Label className="text-xs text-muted-foreground">Follow-up</Label>
                      <p className="text-sm text-foreground mt-1">
                        {viewing.follow_up_date && <span className="font-medium">{viewing.follow_up_date}</span>}
                        {viewing.follow_up_date && viewing.follow_up_instructions && " — "}
                        {viewing.follow_up_instructions}
                      </p>
                    </div>
                  )}
                  {viewing.notes && (
                    <div>
                      <Label className="text-xs text-muted-foreground">Notes</Label>
                      <p className="text-sm text-foreground mt-1 whitespace-pre-line">{viewing.notes}</p>
                    </div>
                  )}
                  {issued && <VersionHistory prescriptionId={viewing.id} version={viewing.version ?? 1} clinicId={clinicId} />}
                  <div className="pt-2 grid grid-cols-2 md:flex md:flex-wrap gap-2 md:gap-1.5">
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" onClick={() => onView(viewing)}>
                      <Eye className="h-4 w-4 mr-1.5 flex-shrink-0" /> View
                    </Button>
                    {can("prescriptions.edit") && canChangeRx(viewing) && (
                      <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" disabled={!hasRxDetail(viewing)} onClick={startEdit}>
                        <Pencil className="h-4 w-4 mr-1.5 flex-shrink-0" /> {issued ? "Amend" : "Edit"}
                      </Button>
                    )}
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" onClick={() => onDownload(viewing)}>
                      <Download className="h-4 w-4 mr-1.5 flex-shrink-0" /> Download
                    </Button>
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap text-[#1ebe5b] border-[#25D366]/40 hover:bg-[#25D366]/10 hover:text-[#1ebe5b]" onClick={() => void shareOnWhatsApp(viewing)}>
                      <MessageCircle className="h-4 w-4 mr-1.5 flex-shrink-0" /> WhatsApp
                    </Button>
                    <DispenseButton
                      prescriptionId={viewing.id}
                      medicines={parseMedicineItems(viewing.medicines)}
                      onDispensed={() => onDispensed?.()}
                    />
                  </div>
                  {can("prescriptions.view") && (
                    <PrescriptionShare
                      key={viewing.id}
                      statusOnly
                      refreshKey={shares}
                      prescriptionId={viewing.id}
                      patientName={viewing.patient_name}
                      patientPhone={null}
                      doctorName=""
                    />
                  )}
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  {issued && (
                    <p className="text-xs text-muted-foreground">
                      This prescription was issued. Saving asks for a reason; the patient, date and doctor can't be changed.
                    </p>
                  )}
                  {ownerEditsDoctor && (
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-rx-doctor">Prescribing doctor</Label>
                      <PractitionerSelect
                        id="edit-rx-doctor" aria-label="Prescribing doctor" required
                        value={editDoctor} onChange={setEditDoctor} includeIds={viewing.practitioner_id ? [viewing.practitioner_id] : undefined}
                      />
                    </div>
                  )}
                  <PrescriptionPatientFields
                    idPrefix="edit-rx"
                    selectLabel="Linked Patient"
                    clinicId={clinicId}
                    practitionerId={ownerEditsDoctor ? editDoctor : viewing.practitioner_id}
                    value={editForm}
                    onChange={(patch) => setEditForm((prev) => ({ ...prev, ...patch }))}
                  />

                  <TemplateFormFields
                    config={editConfig}
                    idPrefix="edit-rx"
                    values={editForm}
                    onChange={(patch) => setEditForm((prev) => ({ ...prev, ...patch }))}
                    extra={editExtra}
                    onExtraChange={(id, v) => setEditExtra((prev) => ({ ...prev, [id]: v }))}
                    renderMedicines={() => (
                      <div className="space-y-3">
                        <MedicinesEditor items={editFormMedicines} onChange={setEditFormMedicines} practitionerId={(ownerEditsDoctor ? editDoctor : viewing.practitioner_id) || undefined} />
                        <PatientScheduleSelect
                          id="edit-rx-schedule"
                          value={scheduleChoice(editExtra)}
                          onChange={(c) => setEditExtra((prev) => { const { [SCHEDULE_EXTRA_KEY]: _drop, ...rest } = prev; return c ? { ...rest, [SCHEDULE_EXTRA_KEY]: c } : rest; })}
                        />
                      </div>
                    )}
                  />
                  <div className="flex gap-2 pt-2">
                    <Button variant="outline" className="flex-1 h-10" onClick={() => setEditing(false)}>Cancel</Button>
                    <Button onClick={saveEdit} disabled={writeDisabled || checking} className="flex-1 h-10 bg-royal hover:bg-royal/90">Save Changes</Button>
                  </div>
                </div>
              )}
              {editing && amending?.base.id === viewing.id && (
                <AmendDialog
                  prescriptionId={amending.base.id}
                  patch={amending.patch}
                  findBlocker={() => amendBlocker(amending.base)}
                  onClose={() => { setAmending(null); onReloadDetail(amending.base.id); }}
                  onAmended={() => { setAmending(null); finishEdit(amending.base.id, "Prescription amended"); }}
                />
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
  );
};

export default PrescriptionDetailSheet;
