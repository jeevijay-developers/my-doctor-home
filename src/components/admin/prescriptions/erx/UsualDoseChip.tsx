import { useRef, useState } from "react";
import { History, Sparkles } from "lucide-react";
import { useErxAccess } from "@/hooks/useErxAccess";
import { logErxEvent } from "@/lib/rx/events";
import {
  fetchUsualDoses, untouchedPatch, useRecentMedicines, useUsualDose, usualKey, usualPatchLabel,
  type RecentMedicine,
} from "@/lib/rx/usual";
import { emptyMedicineFormItem, toMedicineItems, type MedicineFormItem } from "../rxShared";

const chipClass =
  "inline-flex h-8 items-center gap-1 rounded-full border border-border bg-background px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type ChipProps = {
  item: MedicineFormItem;
  /** The doctor whose history counts; null = every doctor of the clinic. */
  practitionerId: string | null;
  /** The clinic and login asking: keeps one login's answers from ever reaching the next. */
  scope: string;
  /** Fields the doctor edited in this row (screen only); the chip never fills them. */
  touched?: ReadonlySet<string>;
  /** Receives only the fields the doctor has not touched in this row. */
  onApply: (patch: Partial<MedicineFormItem>) => void;
};

/** One chip with the doctor's usual dose for the medicine on this row. Smart prescribing only. */
export const UsualDoseChip = ({ item, practitionerId, scope, touched, onApply }: ChipProps) => {
  const { enabled } = useErxAccess();
  const named = !!item.name.trim() && !!item.strength.trim();
  const key = named ? usualKey(item) : "";
  const entry = useUsualDose(practitionerId, key, enabled && named, scope);
  if (!enabled || !entry?.usual) return null;
  const patch = untouchedPatch(item, entry.usual, touched);
  if (Object.keys(patch).length === 0) return null; // everything it would fill is already filled
  const label = usualPatchLabel(entry.usual, patch, item.food); // only what a tap will really fill
  return (
    <button
      type="button"
      className={chipClass}
      aria-label={label}
      onClick={() => {
        onApply(patch);
        logErxEvent("suggestion_accepted", { med_key: key, context: "usual" });
      }}
    >
      <Sparkles className="h-3 w-3" aria-hidden /> {label}
    </button>
  );
};

type RecentProps = {
  items: MedicineFormItem[];
  practitionerId: string | null;
  scope: string;
  /** The new line, with its usual dose when one is known; it replaces the blank row. Returns true when the line was added. */
  onAdd: (line: MedicineFormItem, drugId: string | null) => boolean;
};

/** "Recent" chips while the prescription has no medicine yet. Smart prescribing only. */
export const RecentMedicineChips = ({ items, practitionerId, scope, onAdd }: RecentProps) => {
  const { enabled } = useErxAccess();
  const empty = toMedicineItems(items).length === 0;
  const recent = useRecentMedicines(practitionerId, enabled && empty, scope);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  if (!enabled || !empty || recent.length === 0) return null;

  const add = async (m: RecentMedicine) => {
    if (pending.current) return; // a second tap while the first is still being answered
    pending.current = true;
    setBusy(true);
    try {
      await addLine(m);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const addLine = async (m: RecentMedicine) => {
    const usual = (await fetchUsualDoses(practitionerId, [m.key], scope).catch(() => null))?.get(m.key)?.usual ?? null;
    const base: MedicineFormItem = { ...emptyMedicineFormItem(), name: m.name, strength: m.strength, saved: false };
    const line: MedicineFormItem = { ...base, ...(usual ? untouchedPatch(base, usual) : {}) };
    // Only a line that really went in counts as an accepted suggestion.
    if (onAdd(line, m.drugId)) logErxEvent("suggestion_accepted", { med_key: m.key, context: "recent" });
  };

  return (
    <section aria-label="Recent medicines" className="space-y-1">
      <p className="flex items-center gap-1 text-xs text-muted-foreground"><History className="h-3 w-3" aria-hidden /> Recent</p>
      <ul className="flex flex-wrap gap-1.5">
        {recent.map((m) => (
          <li key={m.key}>
            <button type="button" className={chipClass} disabled={busy} aria-label={`Add ${m.name} ${m.strength}`.trim()} onClick={() => void add(m)}>
              {`${m.name} ${m.strength}`.trim()}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
