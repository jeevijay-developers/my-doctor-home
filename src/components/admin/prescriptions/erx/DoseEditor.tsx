import { useId, useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { DigitsInput } from "@/components/ui/digits-input";
import { Label } from "@/components/ui/label";
import {
  INSTRUCTION_MAX, MEDICINE_ROUTES, MEDICINE_UNITS, TAPER_MAX_STEPS,
} from "@/lib/prescriptionMedicines";
import { doseText, lineQuantity } from "@/lib/rx/medicineLine";
import { toMedicineItems, validateSingleMedicine, type MedicineFormItem, type TaperFormStep } from "../rxShared";

type Kind = "schedule" | "every_hours" | "sos" | "stat";

const KINDS: { key: Kind; label: string }[] = [
  { key: "schedule", label: "Schedule" },
  { key: "every_hours", label: "Every N hours" },
  { key: "sos", label: "When needed (SOS)" },
  { key: "stat", label: "One time (stat)" },
];

const ROUTE_LABEL: Record<string, string> = {
  oral: "Oral", topical: "Topical", eye: "Eye", ear: "Ear", nasal: "Nasal",
  inhalation: "Inhalation", injection: "Injection", other: "Other",
};
const UNIT_LABEL: Record<string, string> = {
  tablet: "Tablet", capsule: "Capsule", ml: "ml", drops: "Drops", puffs: "Puffs", units: "Units", g: "g", other: "Other",
};

const kindOf = (m: MedicineFormItem): Kind => (m.stat ? "stat" : m.sos ? "sos" : m.every_hours.trim() ? "every_hours" : "schedule");

// "0" means "Every N hours chosen, number not typed yet": it is not a valid number of hours, so saving is refused
// until one is entered (a blank would silently read as a plain schedule), and the box shows it as empty.
const HOURS_PENDING = "0";

// The fields that belong to a kind are reset when another kind is chosen, so no stale key is ever written.
const CLEAR_TIMES = { morning: false, afternoon: false, evening: false, taper: [] as TaperFormStep[] };
// What a plain Morning/Afternoon/Night choice replaces: any other dose kind and any taper.
export const SCHEDULE_PATCH: Partial<MedicineFormItem> = { every_hours: "", sos: false, max_per_day: "", stat: false, taper: [] };
const KIND_PATCH: Record<Kind, Partial<MedicineFormItem>> = {
  schedule: { every_hours: "", sos: false, max_per_day: "", stat: false },
  every_hours: { every_hours: HOURS_PENDING, sos: false, max_per_day: "", stat: false, ...CLEAR_TIMES },
  sos: { every_hours: "", stat: false, sos: true, ...CLEAR_TIMES },
  stat: { every_hours: "", sos: false, max_per_day: "", stat: true, ...CLEAR_TIMES },
};

const emptyStep = (): TaperFormStep => ({ days: "", morning: false, afternoon: false, evening: false, dose_amount: "" });

export const DoseEditor = ({
  item, onChange,
}: {
  item: MedicineFormItem;
  onChange: (patch: Partial<MedicineFormItem>) => void;
}) => {
  const [open, setOpen] = useState(false);
  const uid = useId();
  const kind = kindOf(item);

  const chooseKind = (k: Kind) => {
    if (k === kind) return;
    onChange(KIND_PATCH[k]);
  };
  const setStep = (i: number, patch: Partial<TaperFormStep>) =>
    onChange({ taper: item.taper.map((s, si) => (si === i ? { ...s, ...patch } : s)) });

  // The name and strength are checked elsewhere; here only the dose itself, so the preview never shows a wrong
  // fallback (for example a dropped taper) as if it were what will be saved.
  const doseError = validateSingleMedicine({ ...item, name: item.name || "-", strength: item.strength || "-" });
  const line = doseError ? undefined : toMedicineItems([item])[0];
  const preview = line ? doseText(line) : "";
  const qty = line ? lineQuantity(line) : null;
  const select = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

  return (
    <div className="rounded-md border border-border/60">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Advanced dose
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border/60 p-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Dose kind">
            {KINDS.map((k) => (
              <button
                key={k.key}
                type="button"
                aria-pressed={kind === k.key}
                className={`h-8 rounded-full border px-3 text-xs font-medium ${
                  kind === k.key ? "border-royal bg-royal text-white" : "border-border bg-background hover:bg-muted"}`}
                onClick={() => chooseKind(k.key)}
              >
                {k.label}
              </button>
            ))}
          </div>

          {kind === "every_hours" && (
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`${uid}-every-hours`}>Every how many hours</Label>
              <DigitsInput id={`${uid}-every-hours`} className="h-10" maxLength={2} value={item.every_hours === HOURS_PENDING ? "" : item.every_hours} onChange={(e) => onChange({ every_hours: e.target.value.trim() ? e.target.value : HOURS_PENDING })} placeholder="e.g. 8" />
            </div>
          )}
          {kind === "sos" && (
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`${uid}-max-per-day`}>Maximum doses a day</Label>
              <DigitsInput id={`${uid}-max-per-day`} className="h-10" maxLength={2} value={item.max_per_day} onChange={(e) => onChange({ max_per_day: e.target.value })} placeholder="e.g. 3" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`${uid}-amount`}>Amount per dose</Label>
              <Input id={`${uid}-amount`} className="h-10" inputMode="decimal" value={item.dose_amount} onChange={(e) => onChange({ dose_amount: e.target.value })} placeholder="e.g. 1" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`${uid}-unit`}>Unit</Label>
              <select id={`${uid}-unit`} className={select} value={item.unit} onChange={(e) => onChange({ unit: e.target.value as MedicineFormItem["unit"] })}>
                <option value="">Not set</option>
                {MEDICINE_UNITS.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`${uid}-route`}>Route</Label>
              <select id={`${uid}-route`} className={select} value={item.route} onChange={(e) => onChange({ route: e.target.value as MedicineFormItem["route"] })}>
                <option value="">Not set</option>
                {MEDICINE_ROUTES.map((r) => <option key={r} value={r}>{ROUTE_LABEL[r]}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs" htmlFor={`${uid}-instruction`}>Instruction</Label>
            <Input id={`${uid}-instruction`} className="h-10" maxLength={INSTRUCTION_MAX} value={item.instruction} onChange={(e) => onChange({ instruction: e.target.value })} placeholder="e.g. Shake well before use" />
          </div>

          {kind === "schedule" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Tapering steps</Label>
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs disabled:opacity-50"
                  disabled={item.taper.length >= TAPER_MAX_STEPS}
                  onClick={() => onChange({ taper: [...item.taper, emptyStep()] })}
                >
                  <Plus className="h-3 w-3" /> Add step
                </button>
              </div>
              {item.taper.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2" role="group" aria-label={`Step ${i + 1}`}>
                  <DigitsInput
                    className="h-9 w-20" maxLength={3} value={s.days} placeholder="Days"
                    aria-label={`Step ${i + 1} days`} onChange={(e) => setStep(i, { days: e.target.value })}
                  />
                  {(["morning", "afternoon", "evening"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-label={`Step ${i + 1} ${t}`}
                      aria-pressed={s[t]}
                      className={`h-8 rounded-full border px-3 text-xs ${s[t] ? "border-royal bg-royal text-white" : "border-border bg-background"}`}
                      onClick={() => setStep(i, { [t]: !s[t] })}
                    >
                      {t === "evening" ? "Night" : t[0].toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="h-8 w-8 text-destructive"
                    aria-label={`Remove step ${i + 1}`}
                    onClick={() => onChange({ taper: item.taper.filter((_, si) => si !== i) })}
                  >
                    <Trash2 className="mx-auto h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-md bg-muted/50 p-2 text-xs" aria-live="polite">
            <div>Reads as: <span className="font-medium text-foreground">{preview || (doseError ? "Not complete yet" : "Nothing set yet")}</span></div>
            <div>Dispense: <span className="font-medium text-foreground">{qty === null ? "Not known yet" : `${qty} in total`}</span></div>
            {doseError && <div className="text-warning">{doseError}</div>}
          </div>
        </div>
      )}
    </div>
  );
};
