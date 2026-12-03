import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { StockChip } from "./RxStock";
import { medicineNameFor, searchPharmacyForPrescribing, type RxItem } from "@/lib/pharmacy/rxStock";

interface Props {
  value: string;
  onChange: (next: string) => void;
  /** Clinic id; with `enabled` false this renders the plain input it always was (no network). */
  doctorId?: string;
  enabled: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
}

const alnumLen = (s: string) => s.replace(/[^a-z0-9]/gi, "").length;
const SEARCH_DEBOUNCE_MS = 250;

/**
 * Medicine name input with an optional pharmacy suggestion list (ARIA combobox, listbox popup).
 * Free text is always allowed: the list never blocks typing and is only a screen-only aid.
 */
export function MedicineNameCombobox({ value, onChange, doctorId, enabled, placeholder, className, id }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<RxItem[]>([]);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const userTyped = useRef(false);

  const live = enabled && !!doctorId;

  useEffect(() => {
    if (!live || !doctorId || !userTyped.current) return;
    if (alnumLen(value) < 2) { setResults([]); setOpen(false); return; }
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      searchPharmacyForPrescribing(doctorId, value.trim())
        .then((r) => {
          if (mine !== seq.current) return;
          setResults(r);
          setActive(-1);
          setOpen(r.length > 0);
        })
        .catch(() => { if (mine === seq.current) { setResults([]); setOpen(false); } });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [live, doctorId, value]);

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
  const pick = (item: RxItem) => {
    userTyped.current = false; // do not re-search for the text we just filled in
    close();
    onChange(medicineNameFor(item));
  };
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const expanded = open && results.length > 0;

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
          aria-label="Pharmacy suggestions"
          className="absolute z-50 mt-1 max-h-64 w-full min-w-[16rem] overflow-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {results.map((r, i) => (
            <li
              key={r.itemId}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm ${i === active ? "bg-accent text-accent-foreground" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(r)}
              onMouseEnter={() => setActive(i)}
            >
              <span className="min-w-0 truncate">
                {medicineNameFor(r)}
                {r.form ? <span className="ml-1 text-xs text-muted-foreground">{r.form}</span> : null}
              </span>
              <StockChip qty={r.sellableQty} expiring90={r.expiring90Qty} className="shrink-0" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default MedicineNameCombobox;
