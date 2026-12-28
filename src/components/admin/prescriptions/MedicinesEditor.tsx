import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { History, Pill, Plus, Trash2, Pencil, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DigitsInput } from "@/components/ui/digits-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { parseMedicineItems, type MedicineItem } from "@/lib/prescriptionMedicines";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useErxAccess } from "@/hooks/useErxAccess";
import { DoseEditor, SCHEDULE_PATCH } from "./erx/DoseEditor";
import { UsualDoseChip } from "./erx/UsualDoseChip";
import SuggestionStrip from "./erx/SuggestionStrip";
import { doseKind, doseText } from "@/lib/rx/medicineLine";
import { fetchUsualDoses, TOUCHABLE_FIELDS, untouchedPatch, useRecentMedicines, type RecentMedicine } from "@/lib/rx/usual";
import { MedicineNameCombobox } from "./MedicineNameCombobox";
import { RxStockLine } from "./RxStock";
import { getPharmacySubstitutes, medicineNameFor, rxLineStockKey, useRxStock, type RxItem, type RxStockEntry } from "@/lib/pharmacy/rxStock";
import { getPharmacyItemMaster } from "@/lib/rx/drugMaster";
import { applyGenericName, applyPick, attachLink, canUseGeneric, initLink, reconcileLink, type DrugPatch, type LinkedItem } from "@/lib/rx/drugLink";
import { emptyMedicineFormItem, toMedicineItems, validateSingleMedicine, type MedicineFormItem, type Prescription } from "./rxShared";

// One medicine's fields — used inside both the "New Prescription" dialog and
// the prescription Edit form. Renders as a compact "1. Name" summary line
// once saved, or the full editable card while being filled in/re-edited.
// `rx` is the screen-only pharmacy aid (stock chip, suggestions, substitutes); it is never
// saved or printed, and is undefined (plain inputs, no extra requests) without pharmacy access.
type RxPharmacyAid = { doctorId: string; entry: RxStockEntry | undefined };

// A form row plus the screen-only record of the fields the doctor edited in it.
type RowItem = LinkedItem & { touched?: readonly string[] };

// A line that uses any v2 key reads through doseText; a legacy line keeps its old wording.
const usesV2 = (m: MedicineItem) => doseKind(m) !== "schedule" || m.dose_amount !== undefined || !!m.unit || !!m.route;

export const MedicineRowEditor = ({
  item, index, onChange: onChangeRow, onRemove, rx, erx = false, onSaveFavorite, clinicId, practitionerId, usualScope = "", onPickDrug, onPickItem, onUseGeneric, onUseSubstitute,
}: {
  item: LinkedItem;
  index: number;
  onChange: (next: LinkedItem) => void;
  onRemove: () => void;
  rx?: RxPharmacyAid;
  erx?: boolean;
  /** Clinic id for the drug master search (e-prescribing); pharmacy suggestions use `rx.doctorId`. */
  clinicId?: string;
  /** Whose history the usual-dose chip reads; null = every doctor of the clinic; undefined = no chip. */
  practitionerId?: string | null;
  /** Clinic and login asking, for the usual-dose cache. */
  usualScope?: string;
  onPickDrug?: (patch: DrugPatch) => void;
  onPickItem?: (item: RxItem) => void;
  onUseGeneric?: () => void;
  onUseSubstitute?: (sub: RxItem) => void;
  /** Smart prescribing: shows a star that keeps this line as a favourite. */
  onSaveFavorite?: (item: MedicineFormItem) => void;
}) => {
  // Fields the doctor edited in THIS row (screen only, never saved): the usual-dose chip never fills them,
  // even when the value looks untouched again (After Food chosen on purpose, a time switched on and off).
  // The record travels on the row object itself (like `link`), so removing another row cannot hand it to a
  // different medicine; toMedicineItems drops it.
  const touchedList = (item as RowItem).touched;
  // A line that arrives already filled in (saved, favourite, set, repeat) has its food choice settled: a row the
  // doctor types always carries a touched list by the time it has a duration, so no list means it came from outside.
  const arrivedFilled = touchedList === undefined && !!item.name.trim() && !!item.durationDays.trim();
  const touched = useMemo<ReadonlySet<string>>(
    () => new Set(arrivedFilled ? [...(touchedList ?? []), "food"] : touchedList ?? []), [touchedList, arrivedFilled]);
  const onChange = (next: LinkedItem, alsoTouched: readonly string[] = []) => {
    const hit = TOUCHABLE_FIELDS.filter((f) => alsoTouched.includes(f) ||
      (f === "taper" ? JSON.stringify(next.taper) !== JSON.stringify(item.taper) : next[f] !== item[f]));
    const fresh = hit.filter((f) => !touched.has(f));
    onChangeRow(fresh.length > 0 ? ({ ...next, touched: [...touched, ...fresh] } as RowItem) : next);
  };
  const star = onSaveFavorite ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 w-7 p-0"
      onClick={() => onSaveFavorite(item)}
      aria-label={`Save medicine ${index + 1} as favourite`}
    >
      <Star className="h-3.5 w-3.5" />
    </Button>
  ) : null;
  const stockLine = rx ? (
    <RxStockLine
      entry={rx.entry}
      medicineLabel={item.name.trim() || `medicine ${index + 1}`}
      loadSubstitutes={(itemId) => getPharmacySubstitutes(rx.doctorId, itemId)}
      onUseSubstitute={(sub: RxItem) => (onUseSubstitute ? onUseSubstitute(sub) : onChange({ ...item, name: medicineNameFor(sub) }))}
    />
  ) : null;
  if (item.saved) {
    const v2Line = erx ? toMedicineItems([item])[0] : undefined;
    return (
      <Card className="border-border/60 shadow-none">
        <CardContent className="p-3 flex items-center justify-between gap-3">
          <button
            type="button"
            className="text-left flex-1 min-w-0"
            onClick={() => onChange({ ...item, saved: false }, ["food"])}
          >
            <div className="text-sm font-medium text-foreground truncate">
              {index + 1}. {item.name}{item.strength ? ` — ${item.strength}` : ""}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5 truncate">
              {v2Line && usesV2(v2Line) ? doseText(v2Line) : [
                `Morning-Afternoon-Evening: ${item.morning ? 1 : 0}-${item.afternoon ? 1 : 0}-${item.evening ? 1 : 0}`,
                item.durationDays && `${item.durationDays} day${item.durationDays === "1" ? "" : "s"}`,
                item.food === "before" ? "Before Food" : "After Food",
              ].filter(Boolean).join(" · ")}
            </div>
          </button>
          {stockLine}
          <div className="flex items-center gap-1 flex-shrink-0">
            {star}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() => onChange({ ...item, saved: false }, ["food"])}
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
  // With e-prescribing on, picking times means a plain schedule: it replaces every-N-hours, SOS, stat and tapering.
  const plain = erx ? SCHEDULE_PATCH : {};
  const setDose = (m: boolean, a: boolean, e: boolean) => onChange({ ...item, ...plain, morning: m, afternoon: a, evening: e });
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
          <div className="flex items-center gap-1">
            {star}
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
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          <div className="space-y-1 sm:col-span-3">
            <Label className="text-xs">Medicine Name *</Label>
            <MedicineNameCombobox
              className="h-10" value={item.name} onChange={(name) => onChange({ ...item, name })} placeholder="e.g. Paracetamol"
              doctorId={rx?.doctorId ?? (erx ? clinicId : undefined)} enabled={!!rx}
              erx={erx} onPickDrug={onPickDrug} onPickItem={onPickItem}
            />
            {stockLine}
            {erx && onUseGeneric && canUseGeneric(item) && (
              <Button type="button" variant="outline" size="sm" className="mt-1 h-6 px-2 text-[11px]" onClick={onUseGeneric}>
                Use generic name
              </Button>
            )}
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Strength/Dose *</Label>
            <Input className="h-10" value={item.strength} onChange={(e) => onChange({ ...item, strength: e.target.value })} placeholder="e.g. 500 mg" />
          </div>
        </div>

        {erx && practitionerId !== undefined && (
          <UsualDoseChip item={item} practitionerId={practitionerId} scope={usualScope} touched={touched} onApply={(patch) => onChange({ ...item, ...patch })} />
        )}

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
                onClick={() => onChange({ ...item, ...plain, [t.key]: !item[t.key] })}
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
                  onClick={() => onChange({ ...item, food: f }, ["food"])}
                >
                  {f === "before" ? "Before Food" : "After Food"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {erx && <DoseEditor item={item} onChange={(patch) => onChange({ ...item, ...patch })} />}

        <div className="flex items-center justify-end gap-2 border-t pt-3">
          <Button type="button" size="sm" className="h-9 bg-royal hover:bg-royal/90" onClick={handleSaveMedicine}>
            Save Medicine
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

/** A row as a string, without its link bookkeeping: two rows with the same signature read the same. */
export const lineSignature = (m: MedicineFormItem): string => {
  const { link: _link, ...rest } = m as LinkedItem;
  void _link;
  return JSON.stringify(rest);
};

type RecentStripProps = {
  items: MedicineFormItem[];
  practitionerId: string | null;
  scope: string;
  /** The new line, with its usual dose when one is known; it replaces the blank row. Returns true when the line was added. */
  onAdd: (line: MedicineFormItem, drugId: string | null) => boolean;
  /** Puts the blank row back. Returns false when the doctor has changed the line since. */
  onUndo: () => boolean;
};

/** "Recent" chips (keyboard strip) while the prescription has no medicine yet. Smart prescribing only. */
const RecentStrip = ({ items, practitionerId, scope, onAdd, onUndo }: RecentStripProps) => {
  const { enabled } = useErxAccess();
  const empty = toMedicineItems(items).length === 0;
  const fetched = useRecentMedicines(practitionerId, enabled && empty, scope);
  // The list goes away once a medicine is on the slip, but the strip (its dismissals and its undo) must outlive it.
  const [kept, setKept] = useState<RecentMedicine[]>([]);
  useEffect(() => { if (fetched.length > 0) setKept(fetched); }, [fetched]);
  const pending = useRef(false);
  // `kept` only bridges the moment the list is hidden by a medicine on the slip; never another doctor's list.
  const list = fetched.length > 0 ? fetched : empty ? [] : kept;
  if (!enabled || list.length === 0) return null;

  const accept = async (key: string): Promise<boolean> => {
    const m = list.find((x) => x.key === key);
    if (!m || pending.current) return false; // a second tap while the first is still being answered
    pending.current = true;
    try {
      const usual = (await fetchUsualDoses(practitionerId, [m.key], scope).catch(() => null))?.get(m.key)?.usual ?? null;
      const base: MedicineFormItem = { ...emptyMedicineFormItem(), name: m.name, strength: m.strength, saved: false };
      const line: MedicineFormItem = { ...base, ...(usual ? untouchedPatch(base, usual) : {}) };
      return onAdd(line, m.drugId); // only a line that really went in counts as an accepted suggestion
    } finally {
      pending.current = false;
    }
  };

  return (
    <section aria-label={empty ? "Recent medicines" : undefined} className="space-y-1">
      {empty && <p className="flex items-center gap-1 text-xs text-muted-foreground"><History className="h-3 w-3" aria-hidden /> Recent</p>}
      <SuggestionStrip
        label="Recent medicines"
        context="recent"
        suspended={!empty}
        items={list.map((m) => ({ id: m.key, label: `${m.name} ${m.strength}`.trim(), medKey: m.key }))}
        onAccept={accept}
        onDismiss={() => undefined}
        onUndo={onUndo}
      />
    </section>
  );
};

// The "+ Add Medicine" list — one instance rendered in the New Prescription
// dialog, another in the Edit form, each bound to its own state array.
export const MedicinesEditor = ({
  items, onChange, onSaveFavorite, practitionerId, className, hideHeading,
}: {
  items: MedicineFormItem[];
  onChange: (next: MedicineFormItem[]) => void;
  /** Smart prescribing: gives every row a "Save as favourite" star. Absent = no star. */
  onSaveFavorite?: (item: MedicineFormItem) => void;
  /** Whose usual doses and recent medicines to offer. Absent: a doctor login's own; others get the whole clinic in a single-doctor clinic and nothing in a multi-doctor one. */
  practitionerId?: string | null;
  className?: string;
  /** The page draws its own section title: the "Medicines" label stays in the DOM, screen-reader only. */
  hideHeading?: boolean;
}) => {
  const { profile, role, myPractitionerId, authUserId } = useProfile();
  const { isMulti, loading: doctorsLoading } = usePractitioners();
  // Whose history to offer: the caller's pick, else a doctor login's own. In a clinic with several doctors an
  // owner or reception login who has not picked a doctor gets no suggestion (undefined) rather than clinic-wide habits.
  // While the doctors list is still loading nobody can tell a single-doctor clinic from a team: no suggestion yet.
  const unsure = isMulti || doctorsLoading;
  const historyOf: string | null | undefined = practitionerId !== undefined
    ? practitionerId
    : role === "doctor" ? (myPractitionerId ?? (unsure ? undefined : null)) : unsure ? undefined : null;
  const { visible: pharmacyVisible } = usePharmacyAccess();
  const { enabled: erxEnabled } = useErxAccess();
  const doctorId = pharmacyVisible ? profile?.id : undefined;
  const clinicId = profile?.id;
  // The usual-dose answers are cached per clinic AND login (the database functions answer per caller).
  const usualScope = `${clinicId ?? ""}|${authUserId ?? ""}`;
  const suggest = erxEnabled && historyOf !== undefined && !!clinicId;
  // A line with a drug id looks up its stock by id (e-prescribing only); every other line by its text.
  const byId = (m: MedicineFormItem) => erxEnabled && !!m.drug_id;
  const stock = useRxStock(doctorId, items.filter((m) => !byId(m)).map((m) => m.name), !!doctorId, items.filter(byId).map((m) => m.drug_id));
  // Always start with one open, blank medicine so the doctor can type straight away.
  // A blank row is dropped on save (toMedicineItems), so it never reaches the slip.
  useEffect(() => {
    if (items.length === 0) onChange([emptyMedicineFormItem()]);
  }, [items.length, onChange]);

  // The latest rows, so an answer that arrives late is applied to what is on screen now.
  const latest = useRef<LinkedItem[]>(items);
  latest.current = items;

  // ONE way to change a row. The link to a drug is judged once, at the end, by reconcileLink.
  const updateItem = useCallback((index: number, change: (cur: LinkedItem) => LinkedItem) => {
    const rows = latest.current;
    const cur = rows[index];
    if (!cur) return;
    const next = reconcileLink(change(cur));
    if (next === cur) return;
    const out = rows.map((p, pi) => (pi === index ? next : p));
    latest.current = out;
    onChange(out);
  }, [onChange]);

  // Rows that arrive from outside (a saved prescription, a set, a repeat) get their link snapshot,
  // and a row whose name or strength was changed elsewhere loses its drug id and generic.
  useEffect(() => {
    const next = items.map((i) => reconcileLink(initLink(i as LinkedItem)));
    if (next.some((n, i) => n !== items[i])) onChange(next);
  }, [items, onChange]);

  // Set false when the editor goes away, so a late answer never writes into a parent that moved on.
  const mounted = useRef(true);
  // What a Recent chip replaced, so Ctrl+Z can put the blank row back.
  const addedRecent = useRef<{ before: LinkedItem[]; sig: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A clinic catalog item that is linked to a master drug links the row, but only while the row still
  // reads exactly as it did when the request started, and only when its strength is the item's own
  // (a drug id belongs to one strength). It never touches a unit or strength the doctor typed.
  // Known limit: an item with no strength of its own is never linked (nothing to match the row against).
  const linkCatalogItem = (index: number, itemId: string, itemStrength: string | undefined) => {
    const row = latest.current[index];
    const wanted = itemStrength?.trim();
    if (!erxEnabled || !clinicId || !row || !wanted || row.strength.trim() !== wanted) return;
    const { name, strength } = row;
    getPharmacyItemMaster(clinicId, [itemId])
      .then((list) => {
        if (!mounted.current) return;
        const m = list.find((x) => x.itemId === itemId);
        if (!m?.masterDrugId) return;
        const drug = { drug_id: m.masterDrugId, generic: m.genericName ?? "" };
        updateItem(index, (cur) => (cur.name === name && cur.strength === strength && !cur.drug_id ? attachLink(cur, drug) : cur));
      })
      .catch(() => { /* the link is optional */ });
  };
  const pickItem = (index: number, item: RxItem) => {
    updateItem(index, (cur) => ({ ...cur, name: medicineNameFor(item), strength: item.strength?.trim() || cur.strength }));
    linkCatalogItem(index, item.itemId, item.strength);
  };
  const swapSubstitute = (index: number, sub: RxItem) => {
    // With erx on, a blank strength takes the substitute's; a strength the doctor already wrote stays, and
    // then no link is made. With erx off only the name changes, exactly as before.
    updateItem(index, (cur) => ({
      ...cur,
      name: medicineNameFor(sub),
      ...(erxEnabled && !cur.strength.trim() && sub.strength?.trim() ? { strength: sub.strength.trim() } : {}),
    }));
    linkCatalogItem(index, sub.itemId, sub.strength);
  };
  return (
  <div className={cn("space-y-1.5", className)}>
    <Label className={cn("flex items-center gap-1.5", hideHeading && "sr-only")}><Pill className="h-3.5 w-3.5" /> Medicines</Label>
    {suggest && (
      <RecentStrip
        key={`${usualScope}|${historyOf ?? ""}`}
        items={items}
        practitionerId={historyOf ?? null}
        scope={usualScope}
        onAdd={(line, drugId) => {
          // The answer may arrive after the editor went away or the doctor started typing: then it is not wanted.
          if (!mounted.current || toMedicineItems(latest.current).length > 0) return false;
          const added = drugId ? attachLink(line as LinkedItem, { drug_id: drugId, generic: "" }) : line;
          addedRecent.current = { before: latest.current, sig: lineSignature(added) };
          onChange([added]);
          return true;
        }}
        onUndo={() => {
          const u = addedRecent.current;
          addedRecent.current = null;
          const rows = latest.current;
          // Only while the line is exactly the one the chip added; any edit (dose, days, food, saved) makes it theirs.
          if (!u || !mounted.current || rows.length !== 1 || lineSignature(rows[0]) !== u.sig) return false;
          latest.current = u.before;
          onChange(u.before);
          return true;
        }}
      />
    )}
    {items.length > 0 && (
      <div className="space-y-2.5">
        {items.map((m, i) => (
          <MedicineRowEditor
            key={i}
            item={m}
            index={i}
            erx={erxEnabled}
            clinicId={clinicId}
            practitionerId={suggest ? historyOf : undefined}
            usualScope={usualScope}
            onSaveFavorite={erxEnabled ? onSaveFavorite : undefined}
            onChange={(next) => updateItem(i, () => next)}
            onRemove={() => onChange(items.filter((_, pi) => pi !== i))}
            onPickDrug={(patch) => updateItem(i, (cur) => applyPick(cur, patch))}
            onPickItem={(it) => pickItem(i, it)}
            onUseGeneric={() => updateItem(i, applyGenericName)}
            onUseSubstitute={(sub) => swapSubstitute(i, sub)}
            rx={doctorId ? { doctorId, entry: stock.get(rxLineStockKey(m.name, byId(m) ? m.drug_id : "")) } : undefined}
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
