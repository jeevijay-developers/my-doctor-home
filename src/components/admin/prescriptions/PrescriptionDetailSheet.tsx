import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Pill, Stethoscope, Pencil, Download, ClipboardList, Eye, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { DispenseButton } from "./DispenseButton";
import { parseMedicineItems } from "@/lib/prescriptionMedicines";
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
  drName, emptyForm, fromMedicineItems, hasRxDetail, templateColumns, toMedicineItems, validateMedicines,
  type MedicineFormItem, type Prescription,
} from "./rxShared";
import type { usePractitioners } from "@/hooks/usePractitioners";
import type { RxSummary } from "@/lib/pharmacy/rxDispense";
import RxDispenseChip from "./dispense/RxDispenseChip";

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
  onView: (rx: Prescription) => void;
  onDownload: (rx: Prescription) => void;
  onWhatsApp: (rx: Prescription) => void;
  // Re-reads the template answers/layout of the open prescription and refreshes the list.
  onReloadDetail: (id: string) => void;
  onReload: () => void;
  dispenseSummary?: RxSummary;
  onDispensed?: () => void;
};

/** The side sheet for one prescription: read-only details with row actions, and the edit form. Owns the edit state. */
const PrescriptionDetailSheet = ({
  viewing, onClose, clinicId, isMulti, byId, can, canChangeRx, ownerEditsDoctor, writeDisabled,
  onView, onDownload, onWhatsApp, onReloadDetail, onReload, dispenseSummary, onDispensed,
}: Props) => {
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(emptyForm);
  const [editFormMedicines, setEditFormMedicines] = useState<MedicineFormItem[]>([]);
  const [editExtra, setEditExtra] = useState<Record<string, unknown>>({});
  const [editDoctor, setEditDoctor] = useState<string | null>(null);
  // An edited prescription keeps the layout it was issued with.
  const editConfig = useMemo(() => parseTemplateConfig(viewing?.template_snapshot), [viewing?.template_snapshot]);

  const saveEdit = async () => {
    if (!viewing) return;
    if (!editForm.patient_name.trim()) { toast.error("Patient name is required"); return; }
    const editVitalsError = prescriptionVitalsError(editForm);
    if (editVitalsError) { toast.error(editVitalsError); return; }
    const medError = blockEnabled(editConfig, "medicines") ? validateMedicines(editFormMedicines) : null;
    if (medError) { toast.error(medError); return; }
    const extraError = validateExtra(editConfig, editExtra);
    if (extraError) { toast.error(extraError); return; }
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
    if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not save changes"); return; }
    toast.success("Prescription updated");
    setEditing(false);
    onReloadDetail(viewing.id);
    onReload();
  };

  const startEdit = () => {
    // Editing needs the saved layout and answers, so wait until they have loaded.
    if (!viewing || !hasRxDetail(viewing)) return;
    setEditForm({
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
    });
    setEditExtra(parseExtra(viewing.extra));
    setEditFormMedicines(fromMedicineItems(parseMedicineItems(viewing.medicines)));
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
                  <div>
                    <Label className="text-xs text-muted-foreground flex items-center gap-1.5"><Pill className="h-3.5 w-3.5" /> Medicines</Label>
                    {parseMedicineItems(viewing.medicines).length > 0 ? (
                      <ol className="mt-1.5 space-y-2">
                        {parseMedicineItems(viewing.medicines).map((m, i) => (
                          <li key={i} className="text-sm text-foreground">
                            <span className="font-medium">{i + 1}. {m.name}{m.strength ? ` — ${m.strength}` : ""}</span>
                            <div className="text-xs text-muted-foreground pl-4">
                              {[
                                `Morning-Afternoon-Evening: ${m.morning}-${m.afternoon}-${m.evening}`,
                                m.durationDays > 0 && `${m.durationDays} day${m.durationDays === 1 ? "" : "s"}`,
                                m.food === "before" ? "Before Food" : "After Food",
                              ].filter(Boolean).join(" · ")}
                            </div>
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
                  <div className="pt-2 grid grid-cols-2 md:flex md:flex-wrap gap-2 md:gap-1.5">
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" onClick={() => onView(viewing)}>
                      <Eye className="h-4 w-4 mr-1.5 flex-shrink-0" /> View
                    </Button>
                    {can("prescriptions.edit") && canChangeRx(viewing) && (
                      <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" disabled={!hasRxDetail(viewing)} onClick={startEdit}>
                        <Pencil className="h-4 w-4 mr-1.5 flex-shrink-0" /> Edit
                      </Button>
                    )}
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap" onClick={() => onDownload(viewing)}>
                      <Download className="h-4 w-4 mr-1.5 flex-shrink-0" /> Download
                    </Button>
                    <Button variant="outline" className="h-10 w-full md:w-auto px-2 md:px-3 whitespace-nowrap text-[#1ebe5b] border-[#25D366]/40 hover:bg-[#25D366]/10 hover:text-[#1ebe5b]" onClick={() => onWhatsApp(viewing)}>
                      <MessageCircle className="h-4 w-4 mr-1.5 flex-shrink-0" /> WhatsApp
                    </Button>
                    <DispenseButton
                      prescriptionId={viewing.id}
                      medicines={parseMedicineItems(viewing.medicines)}
                      onDispensed={() => onDispensed?.()}
                    />
                  </div>
                </div>
              ) : (
                <div className="mt-6 space-y-4">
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
                    renderMedicines={() => <MedicinesEditor items={editFormMedicines} onChange={setEditFormMedicines} />}
                  />
                  <div className="flex gap-2 pt-2">
                    <Button variant="outline" className="flex-1 h-10" onClick={() => setEditing(false)}>Cancel</Button>
                    <Button onClick={saveEdit} disabled={writeDisabled} className="flex-1 h-10 bg-royal hover:bg-royal/90">Save Changes</Button>
                  </div>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
  );
};

export default PrescriptionDetailSheet;
