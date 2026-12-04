import { useEffect } from "react";
import { useProfile } from "@/hooks/useProfile";
import { Pill, Plus, Trash2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DigitsInput } from "@/components/ui/digits-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { parseMedicineItems } from "@/lib/prescriptionMedicines";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { MedicineNameCombobox } from "./MedicineNameCombobox";
import { RxStockLine } from "./RxStock";
import { getPharmacySubstitutes, medicineNameFor, stockKey, useRxStock, type RxItem, type RxStockEntry } from "@/lib/pharmacy/rxStock";
import { emptyMedicineFormItem, validateSingleMedicine, type MedicineFormItem, type Prescription } from "./rxShared";

// One medicine's fields — used inside both the "New Prescription" dialog and
// the prescription Edit form. Renders as a compact "1. Name" summary line
// once saved, or the full editable card while being filled in/re-edited.
// `rx` is the screen-only pharmacy aid (stock chip, suggestions, substitutes); it is never
// saved or printed, and is undefined (plain inputs, no extra requests) without pharmacy access.
type RxPharmacyAid = { doctorId: string; entry: RxStockEntry | undefined };

export const MedicineRowEditor = ({
  item, index, onChange, onRemove, rx,
}: {
  item: MedicineFormItem;
  index: number;
  onChange: (next: MedicineFormItem) => void;
  onRemove: () => void;
  rx?: RxPharmacyAid;
}) => {
  const stockLine = rx ? (
    <RxStockLine
      entry={rx.entry}
      medicineLabel={item.name.trim() || `medicine ${index + 1}`}
      loadSubstitutes={(itemId) => getPharmacySubstitutes(rx.doctorId, itemId)}
      onUseSubstitute={(sub: RxItem) => onChange({ ...item, name: medicineNameFor(sub) })}
    />
  ) : null;
  if (item.saved) {
    return (
      <Card className="border-border/60 shadow-none">
        <CardContent className="p-3 flex items-center justify-between gap-3">
          <button
            type="button"
            className="text-left flex-1 min-w-0"
            onClick={() => onChange({ ...item, saved: false })}
          >
            <div className="text-sm font-medium text-foreground truncate">
              {index + 1}. {item.name}{item.strength ? ` — ${item.strength}` : ""}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5 truncate">
              {[
                `Morning-Afternoon-Evening: ${item.morning ? 1 : 0}-${item.afternoon ? 1 : 0}-${item.evening ? 1 : 0}`,
                item.durationDays && `${item.durationDays} day${item.durationDays === "1" ? "" : "s"}`,
                item.food === "before" ? "Before Food" : "After Food",
              ].filter(Boolean).join(" · ")}
            </div>
          </button>
          {stockLine}
          <div className="flex items-center gap-1 flex-shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() => onChange({ ...item, saved: false })}
              aria-label={`Edit medicine ${index + 1}`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 text-destructive hover:text-destructive"
              onClick={onRemove}
              aria-label={`Remove medicine ${index + 1}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const handleSaveMedicine = () => {
    const error = validateSingleMedicine(item);
    if (error) { toast.error(error); return; }
    onChange({ ...item, saved: true });
  };

  const pattern = `${item.morning ? 1 : 0}-${item.afternoon ? 1 : 0}-${item.evening ? 1 : 0}`;
  const setDose = (m: boolean, a: boolean, e: boolean) => onChange({ ...item, morning: m, afternoon: a, evening: e });
  const chip = (on: boolean) =>
    `h-8 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
      on ? "border-royal bg-royal text-white" : "border-border bg-background text-foreground hover:bg-muted"}`;
  const times: { key: "morning" | "afternoon" | "evening"; label: string; short: string }[] = [
    { key: "morning", label: "Morning", short: "Morning" },
    { key: "afternoon", label: "Afternoon", short: "Afternoon" },
    { key: "evening", label: "Evening/Night", short: "Night" },
  ];
  const presets: { label: string; dose: [boolean, boolean, boolean] }[] = [
    { label: "OD", dose: [true, false, false] },
    { label: "BD", dose: [true, false, true] },
    { label: "TDS", dose: [true, true, true] },
    { label: "HS", dose: [false, false, true] },
  ];
  const sameDose = (d: [boolean, boolean, boolean]) => d[0] === item.morning && d[1] === item.afternoon && d[2] === item.evening;

  return (
    <Card className="border-royal/30 shadow-sm">
      <CardContent className="p-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-foreground">Medicine {index + 1}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-destructive hover:text-destructive"
            onClick={onRemove}
            aria-label={`Remove medicine ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <div className="space-y-1 sm:col-span-3">
            <Label className="text-xs">Medicine Name *</Label>
            <MedicineNameCombobox
              className="h-10" value={item.name} onChange={(name) => onChange({ ...item, name })} placeholder="e.g. Paracetamol"
              doctorId={rx?.doctorId} enabled={!!rx}
            />
            {stockLine}
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Strength/Dose *</Label>
            <Input className="h-10" value={item.strength} onChange={(e) => onChange({ ...item, strength: e.target.value })} placeholder="e.g. 500 mg" />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-xs">When to take</Label>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Morning-Afternoon-Night: <span className="font-semibold text-foreground tabular-nums">{pattern}</span>
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {times.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-label={t.label}
                aria-pressed={item[t.key]}
                className={chip(item[t.key])}
                onClick={() => onChange({ ...item, [t.key]: !item[t.key] })}
              >
                {t.short}
              </button>
            ))}
            <span className="mx-1 hidden h-8 w-px bg-border sm:block" aria-hidden />
            {presets.map((pr) => (
              <button
                key={pr.label}
                type="button"
                aria-label={`Dose ${pr.label}`}
                aria-pressed={sameDose(pr.dose)}
                className={chip(sameDose(pr.dose))}
                onClick={() => setDose(...pr.dose)}
              >
                {pr.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label className="text-xs">Duration (days) *</Label>
            <DigitsInput className="h-10" maxLength={3} value={item.durationDays} onChange={(e) => onChange({ ...item, durationDays: e.target.value })} placeholder="e.g. 5" />
            <div className="flex flex-wrap gap-1.5">
              {["3", "5", "7", "10", "14", "30"].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-label={`${d} days`}
                  aria-pressed={item.durationDays === d}
                  className={`${chip(item.durationDays === d)} h-7 px-2.5`}
                  onClick={() => onChange({ ...item, durationDays: d })}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label className="text-xs">Food Instruction *</Label>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Food Instruction">
              {(["before", "after"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={item.food === f}
                  className={`${chip(item.food === f)} h-10 rounded-md`}
                  onClick={() => onChange({ ...item, food: f })}
                >
                  {f === "before" ? "Before Food" : "After Food"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t pt-3">
          <Button type="button" size="sm" className="h-9 bg-royal hover:bg-royal/90" onClick={handleSaveMedicine}>
            Save Medicine
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

// The "+ Add Medicine" list — one instance rendered in the New Prescription
// dialog, another in the Edit form, each bound to its own state array.
export const MedicinesEditor = ({
  items, onChange,
}: {
  items: MedicineFormItem[];
  onChange: (next: MedicineFormItem[]) => void;
}) => {
  const { profile } = useProfile();
  const { visible: pharmacyVisible } = usePharmacyAccess();
  const doctorId = pharmacyVisible ? profile?.id : undefined;
  const stock = useRxStock(doctorId, items.map((m) => m.name), !!doctorId);
  // Always start with one open, blank medicine so the doctor can type straight away.
  // A blank row is dropped on save (toMedicineItems), so it never reaches the slip.
  useEffect(() => {
    if (items.length === 0) onChange([emptyMedicineFormItem()]);
  }, [items.length, onChange]);
  return (
  <div className="space-y-1.5">
    <Label className="flex items-center gap-1.5"><Pill className="h-3.5 w-3.5" /> Medicines</Label>
    {items.length > 0 && (
      <div className="space-y-2.5">
        {items.map((m, i) => (
          <MedicineRowEditor
            key={i}
            item={m}
            index={i}
            onChange={(next) => onChange(items.map((p, pi) => (pi === i ? next : p)))}
            onRemove={() => onChange(items.filter((_, pi) => pi !== i))}
            rx={doctorId ? { doctorId, entry: stock.get(stockKey(m.name)) } : undefined}
          />
        ))}
      </div>
    )}
    <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => onChange([...items, emptyMedicineFormItem()])}>
      <Plus className="h-3.5 w-3.5 mr-1" /> Add Medicine
    </Button>
  </div>
  );
};

// Compact read-only render of the structured medicine list, used in the
// table row summary and the detail Sheet — falls back to the legacy free
// text for prescriptions created before structured medicines existed.
export const MedicineSummaryLine = ({ rx }: { rx: Prescription }) => {
  const items = parseMedicineItems(rx.medicines);
  if (items.length > 0) {
    const label = items.map((m) => m.name).join(", ");
    return <span className="line-clamp-1">{label}</span>;
  }
  return <span className="line-clamp-1">{rx.medications || "—"}</span>;
};
