import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DigitsInput } from "@/components/ui/digits-input";
import { AmountInput } from "@/components/ui/amount-input";
import { VITAL_META } from "@/lib/prescriptionTemplate/vitals";
import { RECORD_VITAL_KEYS, type RecordVitalKey, type VitalsFormErrors, type VitalsFormValues } from "@/lib/rx/recordVitals";

type Props = {
  idPrefix: string;
  values: VitalsFormValues;
  errors: VitalsFormErrors;
  onChange: (key: RecordVitalKey, value: string) => void;
  /** Keys to leave out (the booking form already asks for weight). */
  omit?: readonly RecordVitalKey[];
  disabled?: boolean;
};

const MAX_LEN: Record<RecordVitalKey, number> = { blood_pressure: 7, pulse: 3, temperature: 5, spo2: 3, respiratory_rate: 2, height: 5, weight: 5 };

/** The vitals inputs shared by the Record vitals dialog and the booking form. */
const VitalsFormFields = ({ idPrefix, values, errors, onChange, omit = [], disabled }: Props) => (
  <div className="grid grid-cols-2 gap-3">
    {RECORD_VITAL_KEYS.filter((k) => !omit.includes(k)).map((k) => {
      const meta = VITAL_META[k];
      const id = `${idPrefix}-${k}`;
      const common = {
        id, value: values[k], disabled, placeholder: meta.placeholder, maxLength: MAX_LEN[k],
        "aria-invalid": !!errors[k], "aria-describedby": errors[k] ? `${id}-err` : undefined, className: "h-10",
      };
      return (
        <div key={k} className="space-y-1.5">
          <Label htmlFor={id}>
            {meta.label} {meta.unit && <span className="text-muted-foreground text-xs font-normal">({meta.unit})</span>}
          </Label>
          {k === "blood_pressure" ? (
            <Input {...common} inputMode="numeric" onChange={(e) => onChange(k, e.target.value.replace(/[^\d/]/g, ""))} />
          ) : k === "pulse" || k === "spo2" || k === "respiratory_rate" ? (
            <DigitsInput {...common} onChange={(e) => onChange(k, e.target.value)} />
          ) : (
            <AmountInput {...common} onChange={(e) => onChange(k, e.target.value)} />
          )}
          {errors[k] && <p id={`${id}-err`} role="alert" className="text-[11px] text-destructive">{errors[k]}</p>}
        </div>
      );
    })}
  </div>
);

export default VitalsFormFields;
