import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { rankReasons } from "@/lib/rx/visitReason";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Reasons of this clinic's (or doctor's) past appointments, newest first. */
  history: string[];
  /** Approved wording for the doctor's speciality, shown after the clinic's own. */
  suggestions?: string[];
  invalid: boolean;
};

/** The problem the patient came with. Free text; frequent past reasons are one tap away. */
const ReasonForVisitField = ({ value, onChange, history, suggestions = [], invalid }: Props) => {
  const own = rankReasons(history, value);
  const seen = new Set(own.map((r) => r.toLowerCase()));
  const listed = suggestions.filter((r) => !seen.has(r.toLowerCase()) && r.toLowerCase().includes(value.trim().toLowerCase()));
  const chips = [...own, ...listed].slice(0, 8).filter((r) => r !== value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor="new-appt-reason">Reason for visit *</Label>
      <Input
        id="new-appt-reason" maxLength={200} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. knee pain, fever, follow-up" aria-invalid={invalid} className="h-10"
      />
      {invalid ? (
        <p className="text-[11px] text-destructive">Reason for visit is required</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">Problem or illness the patient came with</p>
      )}
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Suggested reasons">
          {chips.map((r) => (
            <button
              key={r} type="button" onClick={() => onChange(r)}
              className="max-w-full truncate rounded-full border border-border px-2.5 py-1 text-xs text-foreground hover:bg-accent"
            >
              {r}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default ReasonForVisitField;
