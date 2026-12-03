// Searchable patient combobox for doctor-dispensary sales. Shows only name, phone and age of the
// clinic's own patients while picking; the sale itself stores a minimal snapshot server-side.
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { searchClinicPatients, type PatientOption, type SalePatient } from "@/lib/pharmacy/salePatient";

interface Props {
  clinicId: string;
  value: SalePatient | null;
  onChange: (patient: SalePatient | null) => void;
  disabled?: boolean;
  /** Message shown under the field, e.g. the PATIENT_REQUIRED text from saleErrorMessage. */
  error?: string | null;
}

export default function SalePatientPicker({ clinicId, value, onChange, disabled, error }: Props) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const [text, setText] = useState("");
  const [options, setOptions] = useState<PatientOption[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const debounced = useDebouncedValue(text, 300);
  const seq = useRef(0);

  useEffect(() => {
    if (value) return;
    const mine = ++seq.current;
    if (debounced.trim().length < 2) {
      setOptions([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    setFailed(false);
    searchClinicPatients(clinicId, debounced)
      .then((r) => mine === seq.current && setOptions(r))
      .catch(() => mine === seq.current && (setOptions([]), setFailed(true)))
      .finally(() => mine === seq.current && setSearching(false));
  }, [debounced, clinicId, value]);

  const pick = (p: PatientOption) => {
    onChange({ patientId: p.patientId, name: p.name });
    setText("");
    setOpen(false);
    setActive(-1);
  };

  if (value) {
    return (
      <div className="space-y-1">
        <Label>Patient</Label>
        <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{value.name}</span>
          {!disabled && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              Change patient
            </Button>
          )}
        </div>
      </div>
    );
  }

  const showList = open && text.trim().length >= 2;
  return (
    <div className="space-y-1 relative">
      <Label htmlFor={`${baseId}-input`}>Patient (required)</Label>
      <Input
        id={`${baseId}-input`}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${baseId}-opt-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        placeholder="Search by name or phone"
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && options.length) {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === "ArrowUp" && options.length) {
            e.preventDefault();
            setActive((a) => (a <= 0 ? options.length - 1 : a - 1));
          } else if (e.key === "Enter" && active >= 0 && options[active]) {
            e.preventDefault();
            pick(options[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Matching patients"
        hidden={!showList}
        className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border bg-popover text-popover-foreground shadow-md"
      >
        {options.map((p, i) => (
          <li
            key={p.patientId}
            id={`${baseId}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-accent" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(p)}
          >
            <span className="font-medium">{p.name}</span>
            <span className="ml-2 text-xs text-muted-foreground">
              {[p.phone, p.age != null ? `${p.age} yrs` : null].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground" role="status">
        {showList && searching
          ? "Searching..."
          : failed
            ? "Could not search patients. Try again."
            : showList && options.length === 0 && !searching && debounced === text
              ? "No matching patient. Add the patient first, then come back."
              : ""}
      </p>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>
  );
}
