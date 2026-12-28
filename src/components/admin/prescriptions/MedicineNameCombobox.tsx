import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { StockChip } from "./RxStock";
import { medicineNameFor, searchPharmacyForPrescribing, type RxItem } from "@/lib/pharmacy/rxStock";
import { drugToLinePatch, searchDrugMaster, type DrugRow } from "@/lib/rx/drugMaster";
import type { DrugPatch } from "@/lib/rx/drugLink";

interface Props {
  value: string;
  onChange: (next: string) => void;
  /** Clinic id; with `enabled` and `erx` both false this renders the plain input it always was (no network). */
  doctorId?: string;
  /** Pharmacy suggestions (clinic catalog with stock). */
  enabled: boolean;
  /** E-prescribing: adds a "Drug master" group. Needs `onPickDrug` to carry the pick up. */
  erx?: boolean;
  /** A master drug was picked: the parent applies the patch (name, strength, unit, drug_id, generic) to the line. */
  onPickDrug?: (patch: DrugPatch) => void;
  /** A clinic catalog item was picked (erx on): the parent sets the name and links the drug. Falls back to onChange. */
  onPickItem?: (item: RxItem) => void;
  placeholder?: string;
  className?: string;
  id?: string;
}

type Option = { kind: "item"; item: RxItem } | { kind: "drug"; drug: DrugRow };

const drugLabel = (d: DrugRow) => [d.brandName || d.genericName, d.strength].filter(Boolean).join(" ");

const alnumLen = (s: string) => s.replace(/[^a-z0-9]/gi, "").length;
const SEARCH_DEBOUNCE_MS = 250;
// Licence notice for the imported national drug list. search_drug_master does not return a row's source, so the line
// is shown whenever the drug-list group has rows.
export const DRUG_DATA_ATTRIBUTION = "Drug data: NRCeS Common Drug Codes for India (CC BY 4.0)";

/**
 * Medicine name input with an optional pharmacy suggestion list (ARIA combobox, listbox popup).
 * Free text is always allowed: the list never blocks typing and is only a screen-only aid.
 */
export function MedicineNameCombobox({ value, onChange, doctorId, enabled, erx = false, onPickDrug, onPickItem, placeholder, className, id }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Option[]>([]);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const userTyped = useRef(false);

  const masterOn = erx && !!onPickDrug;
  const live = (enabled || masterOn) && !!doctorId;

  useEffect(() => {
    if (!live || !doctorId || !userTyped.current) return;
    if (alnumLen(value) < 2) { setResults([]); setOpen(false); return; }
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      const text = value.trim();
      // Each source may fail on its own: the other one still shows.
      const items = enabled ? searchPharmacyForPrescribing(doctorId, text).catch((): RxItem[] => []) : Promise.resolve<RxItem[]>([]);
      const drugs = masterOn ? searchDrugMaster(doctorId, text).catch((): DrugRow[] => []) : Promise.resolve<DrugRow[]>([]);
      Promise.all([items, drugs]).then(([i, d]) => {
        if (mine !== seq.current) return;
        const r: Option[] = [...i.map((item): Option => ({ kind: "item", item })), ...d.map((drug): Option => ({ kind: "drug", drug }))];
        setResults(r);
        setActive(-1);
        setOpen(r.length > 0);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [live, enabled, masterOn, doctorId, value]);

  const expandedNow = open && results.length > 0;
  // A parent Dialog closes on Escape from a capture listener on document; a window capture
  // listener runs first, so Escape closes only the suggestion list while it is showing.
  useEffect(() => {
    if (!live || !expandedNow) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      seq.current++;
      setOpen(false);
      setActive(-1);
    };
    window.addEventListener("keydown", onEsc, true);
    return () => window.removeEventListener("keydown", onEsc, true);
  }, [live, expandedNow]);

  if (!live) {
    return <Input id={id} className={className} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />;
  }

  const close = () => { seq.current++; setOpen(false); setActive(-1); };
  const pick = (o: Option) => {
    userTyped.current = false; // do not re-search for the text we just filled in
    close();
    if (o.kind === "drug") { onPickDrug?.(drugToLinePatch(o.drug)); return; }
    if (masterOn && onPickItem) onPickItem(o.item);
    else onChange(medicineNameFor(o.item));
  };
  const firstDrug = results.findIndex((o) => o.kind === "drug");
  const firstItem = results.findIndex((o) => o.kind === "item");
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const expanded = open && results.length > 0;
  const showAttribution = masterOn && firstDrug >= 0;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (results.length === 0) return;
      e.preventDefault();
      if (!expanded) { setOpen(true); setActive(0); return; }
      setActive((a) => (a + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      if (!expanded) return;
      e.preventDefault();
      setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === "Enter") {
      if (expanded && active >= 0) { e.preventDefault(); pick(results[active]); }
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        className={className}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => { userTyped.current = true; onChange(e.target.value); }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={masterOn ? "Medicine suggestions" : "Pharmacy suggestions"}
          className="absolute z-50 mt-1 max-h-64 w-full min-w-[16rem] overflow-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {results.map((r, i) => (
            <Fragment key={r.kind === "item" ? `i-${r.item.itemId}` : `d-${r.drug.id}`}>
              {masterOn && i === (r.kind === "item" ? firstItem : firstDrug) && (
                <li role="presentation" className="px-2 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase text-muted-foreground">
                  {r.kind === "item" ? "Clinic catalog" : "Drug master"}
                </li>
              )}
              <li
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm ${i === active ? "bg-accent text-accent-foreground" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                onMouseEnter={() => setActive(i)}
              >
                {r.kind === "item" ? (
                  <>
                    <span className="min-w-0 truncate">
                      {medicineNameFor(r.item)}
                      {r.item.form ? <span className="ml-1 text-xs text-muted-foreground">{r.item.form}</span> : null}
                    </span>
                    <StockChip qty={r.item.sellableQty} expiring90={r.item.expiring90Qty} className="shrink-0" />
                  </>
                ) : (
                  <span className="min-w-0 truncate">
                    {drugLabel(r.drug)}
                    {r.drug.brandName ? <span className="ml-1 text-xs text-muted-foreground">{r.drug.genericName}</span> : null}
                    {r.drug.form ? <span className="ml-1 text-xs text-muted-foreground">{r.drug.form}</span> : null}
                  </span>
                )}
              </li>
            </Fragment>
          ))}
          {showAttribution && (
            <li role="presentation" className="px-2 pb-1 pt-1.5 text-[11px] text-muted-foreground">{DRUG_DATA_ATTRIBUTION}</li>
          )}
        </ul>
      )}
    </div>
  );
}

export default MedicineNameCombobox;
