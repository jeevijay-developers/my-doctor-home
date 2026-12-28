import { Fragment, type ReactNode } from "react";
import { CalendarClock, ClipboardList, HeartPulse, Pill, Stethoscope } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { computeBmi, cleanVital, VITAL_META } from "@/lib/prescriptionTemplate/vitals";
import {
  ADVICE_COLUMNS, ADVICE_LABELS, SYS_COMPLAINT, SYS_SYMPTOMS, isCustomBlock, sysVitalKey,
  type CustomBlock, type CustomPlacement, type TemplateConfig, type VitalKey,
} from "@/lib/prescriptionTemplate/types";
import { cn } from "@/lib/utils";
import CustomFieldInput from "./CustomFieldInput";

// The prescription columns the template's sections write to (patient, date, age, weight are
// handled by PrescriptionPatientFields above this block).
export type TemplateFormValues = {
  diagnosis: string;
  advice: string;
  diet_advice: string;
  lifestyle_advice: string;
  follow_up_date: string;
  follow_up_instructions: string;
};

export const emptyTemplateFormValues = (): TemplateFormValues => ({
  diagnosis: "", advice: "", diet_advice: "", lifestyle_advice: "", follow_up_date: "", follow_up_instructions: "",
});

type Props = {
  config: TemplateConfig;
  idPrefix: string;
  values: TemplateFormValues;
  onChange: (patch: Partial<TemplateFormValues>) => void;
  extra: Record<string, unknown>;
  onExtraChange: (blockId: string, value: unknown) => void;
  /** The medicines editor lives in PrescriptionsPage; it is placed where the template puts Medicines. */
  renderMedicines: () => ReactNode;
  /**
   * Wraps the content of every block (e.g. in a card), so the page can give each block its own visible title.
   * Called only for blocks that render something; absent = the content as it always was.
   */
  renderSection?: (info: SectionInfo, children: ReactNode) => ReactNode;
  /** "grid" uses responsive columns for a wide page; the default "stack" is the narrow dialog layout. */
  layout?: "stack" | "grid";
};

export type SectionInfo = { key: string; title: string; icon?: ReactNode; className?: string };

const asText = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

// The vitals inputs of the template. BMI follows height and weight once both are filled in.
const VitalsInputs = ({
  fields, idPrefix, extra, onExtraChange,
  grid,
}: { fields: VitalKey[]; idPrefix: string; extra: Record<string, unknown>; onExtraChange: (id: string, v: unknown) => void; grid?: boolean }) => {
  const bmi = computeBmi(Number(cleanVital("height", extra[sysVitalKey("height")])), Number(cleanVital("weight", extra[sysVitalKey("weight")])));
  return (
    <div className={grid ? "grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3" : "grid grid-cols-2 sm:grid-cols-3 gap-3"}>
      {fields.map((k) => {
        const meta = VITAL_META[k];
        const auto = k === "bmi" && bmi !== undefined;
        const id = `${idPrefix}-vital-${k}`;
        return (
          <div key={k} className="space-y-1">
            <Label htmlFor={id} className="text-xs">{meta.label}{meta.unit ? ` (${meta.unit})` : ""}</Label>
            <Input
              id={id} className="h-9" inputMode={k === "blood_pressure" ? "text" : "decimal"} maxLength={7}
              placeholder={meta.placeholder}
              readOnly={auto}
              aria-describedby={auto ? `${id}-note` : undefined}
              value={auto ? String(bmi) : asText(extra[sysVitalKey(k)])}
              onChange={(e) => onExtraChange(sysVitalKey(k), k === "blood_pressure" ? e.target.value.replace(/[^0-9/\s]/g, "") : e.target.value.replace(/[^0-9.]/g, ""))}
            />
            {auto && <p id={`${id}-note`} className="text-[11px] text-muted-foreground">Worked out from height and weight</p>}
          </div>
        );
      })}
    </div>
  );
};

// The inputs of the template's enabled sections, in the template's order, including the custom fields
// placed inside a section. Print-only sections (signature) have no input.
const TemplateFormFields = ({ config, idPrefix, values, onChange, extra, onExtraChange, renderMedicines, renderSection, layout = "stack" }: Props) => {
  const grid = layout === "grid";
  const placed = (where: CustomPlacement): CustomBlock[] =>
    config.blocks.filter((b): b is CustomBlock => isCustomBlock(b) && b.enabled && b.placement === where);
  const field = (b: CustomBlock) => (
    <CustomFieldInput key={b.id} block={b} idPrefix={idPrefix} value={extra[b.id]} onChange={(v) => onExtraChange(b.id, v)} />
  );

  // With a wrapper supplying the visible title, the in-block heading stays in the DOM for aria-labelledby only.
  const headingClass = (base: string) => (renderSection ? "sr-only" : base);
  const wrap = (info: SectionInfo, children: ReactNode) =>
    renderSection ? <Fragment key={info.key}>{renderSection(info, children)}</Fragment> : children;

  return (
    <>
      {config.blocks.filter((b) => b.enabled).map((b) => {
        switch (b.type) {
          case "patient_info": {
            const showDiagnosis = b.fields.includes("diagnosis");
            const showComplaint = b.fields.includes("complaint");
            const showSymptoms = b.fields.includes("symptoms");
            const own = placed("patient_info");
            if (!showDiagnosis && !showComplaint && !showSymptoms && own.length === 0) return null;
            return wrap({ key: b.id, title: "Clinical details", icon: <Stethoscope className="h-4 w-4" aria-hidden /> }, (
              <div key={b.id} className={grid ? "grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3" : "space-y-4"}>
                {showDiagnosis && (
                  <div className={cn("space-y-1.5", grid && "lg:col-span-2")}>
                    <Label htmlFor={`${idPrefix}-diagnosis`} className="flex items-center gap-1.5"><Stethoscope className="h-3.5 w-3.5" /> Diagnosis</Label>
                    <Input
                      id={`${idPrefix}-diagnosis`} className="h-10" placeholder="e.g. Acute bronchitis"
                      value={values.diagnosis} onChange={(e) => onChange({ diagnosis: e.target.value })}
                    />
                  </div>
                )}
                {showComplaint && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${idPrefix}-complaint`}>Complaint</Label>
                    <Input
                      id={`${idPrefix}-complaint`} className="h-10" maxLength={500} placeholder="e.g. Fever for 3 days"
                      value={asText(extra[SYS_COMPLAINT])} onChange={(e) => onExtraChange(SYS_COMPLAINT, e.target.value)}
                    />
                  </div>
                )}
                {showSymptoms && (
                  <div className={cn("space-y-1.5", grid && "sm:col-span-2 lg:col-span-3")}>
                    <Label htmlFor={`${idPrefix}-symptoms`}>Symptoms</Label>
                    <Textarea
                      id={`${idPrefix}-symptoms`} rows={2} maxLength={500}
                      value={asText(extra[SYS_SYMPTOMS])} onChange={(e) => onExtraChange(SYS_SYMPTOMS, e.target.value)}
                    />
                  </div>
                )}
                {grid ? own.map((o) => <div key={o.id} className="sm:col-span-2 lg:col-span-3">{field(o)}</div>) : own.map(field)}
              </div>
            ));
          }
          case "vitals": {
            const own = placed("vitals");
            if (b.fields.length === 0 && own.length === 0) return null;
            return wrap({ key: b.id, title: "Vitals", icon: <HeartPulse className="h-4 w-4" aria-hidden /> }, (
              <div key={b.id} role="group" aria-labelledby={`${idPrefix}-vitals-heading`} className="space-y-3">
                <p id={`${idPrefix}-vitals-heading`} className={headingClass("text-sm font-medium leading-none flex items-center gap-1.5")}><HeartPulse className="h-3.5 w-3.5" /> Vitals</p>
                {b.fields.length > 0 && <VitalsInputs fields={b.fields} idPrefix={idPrefix} extra={extra} onExtraChange={onExtraChange} grid={grid} />}
                {own.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{own.map(field)}</div>}
              </div>
            ));
          }
          case "medicines": {
            const meds = renderMedicines();
            if (meds === null || meds === undefined || meds === false) return null;
            return wrap({ key: b.id, title: "Medicines", icon: <Pill className="h-4 w-4" aria-hidden /> }, <div key={b.id}>{meds}</div>);
          }
          case "advice": {
            const own = placed("advice");
            if (b.fields.length === 0 && own.length === 0) return null;
            const adviceFields = (
              <>
                {b.fields.map((k) => {
                  const column = ADVICE_COLUMNS[k];
                  const id = `${idPrefix}-${k === "general" ? "advice" : k}`;
                  return (
                    <div key={k} className={cn("space-y-1.5", grid && k === "general" && "lg:col-span-2")}>
                      <Label htmlFor={id} className="text-xs text-muted-foreground">{ADVICE_LABELS[k]}</Label>
                      <Textarea id={id} rows={2} maxLength={2000} value={values[column]} onChange={(e) => onChange({ [column]: e.target.value })} />
                    </div>
                  );
                })}
                {grid ? own.map((o) => <div key={o.id} className="lg:col-span-2">{field(o)}</div>) : own.map(field)}
              </>
            );
            return wrap({ key: b.id, title: "Advice", icon: <ClipboardList className="h-4 w-4" aria-hidden /> }, (
              <div key={b.id} role="group" aria-labelledby={`${idPrefix}-advice-heading`} className="space-y-3">
                <p id={`${idPrefix}-advice-heading`} className={headingClass("text-sm font-medium leading-none flex items-center gap-1.5")}><ClipboardList className="h-3.5 w-3.5" /> Advice</p>
                {grid ? <div className="grid gap-4 lg:grid-cols-2">{adviceFields}</div> : adviceFields}
              </div>
            ));
          }
          case "follow_up":
            return wrap({ key: b.id, title: "Follow-up", icon: <CalendarClock className="h-4 w-4" aria-hidden /> }, (
              <div key={b.id} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-follow-date`}>Follow-up date</Label>
                  <Input id={`${idPrefix}-follow-date`} type="date" className="h-10" value={values.follow_up_date} onChange={(e) => onChange({ follow_up_date: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${idPrefix}-follow-note`}>Follow-up instructions</Label>
                  <Input id={`${idPrefix}-follow-note`} className="h-10" maxLength={500} value={values.follow_up_instructions} onChange={(e) => onChange({ follow_up_instructions: e.target.value })} />
                </div>
              </div>
            ));
          case "custom":
            // A field placed inside a section is asked for by that section.
            return b.placement === "section" ? wrap({ key: b.id, title: b.label || "Additional details" }, field(b)) : null;
          default:
            return null; // signature is print-only
        }
      })}
    </>
  );
};

export default TemplateFormFields;
