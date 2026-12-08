// Shared "how is the customer paying" control for pharmacy screens (counter sale, dispensing a prescription).
// The parent owns the state; this only renders it. Reference is optional and only offered for UPI / card.
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export type PayChoice = "cash" | "upi" | "card" | "later";

export const PAY_OPTIONS: { value: PayChoice; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "later", label: "Pay later" },
];

/** What to send to the database: null method means "unpaid". Reference only goes with UPI / card. */
export function paymentArgs(method: PayChoice, reference: string): { method: "cash" | "upi" | "card" | null; reference: string | null } {
  if (method === "later") return { method: null, reference: null };
  return { method, reference: method === "upi" || method === "card" ? reference.trim() || null : null };
}

interface Props {
  method: PayChoice;
  reference: string;
  onChange: (method: PayChoice, reference: string) => void;
  disabled?: boolean;
  /** Prefix for element ids, so two pickers on one screen never clash. */
  idPrefix?: string;
  laterHint?: string;
  /** Hide "Pay later" (when settling a bill that is already unpaid). */
  hideLater?: boolean;
}

export default function PaymentPicker({ method, reference, onChange, disabled, idPrefix = "pay", laterHint, hideLater }: Props) {
  const labelId = `${idPrefix}-label`;
  const refId = `${idPrefix}-reference`;
  const options = hideLater ? PAY_OPTIONS.filter((o) => o.value !== "later") : PAY_OPTIONS;
  return (
    <div className="space-y-2">
      <Label id={labelId}>Payment</Label>
      <div role="group" aria-labelledby={labelId} className={cn("grid gap-1 rounded-lg bg-muted p-1", hideLater ? "grid-cols-3" : "grid-cols-4")}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            disabled={disabled}
            aria-pressed={method === o.value}
            onClick={() => onChange(o.value, o.value === "upi" || o.value === "card" ? reference : "")}
            className={cn(
              "h-11 rounded-md px-1 text-sm font-medium transition-colors disabled:opacity-60 md:h-9",
              method === o.value ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:bg-background",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {(method === "upi" || method === "card") && (
        <div className="space-y-1">
          <Label htmlFor={refId}>Reference (optional)</Label>
          <Input
            id={refId}
            maxLength={40}
            className="h-11"
            disabled={disabled}
            value={reference}
            onChange={(e) => onChange(method, e.target.value)}
            placeholder={method === "upi" ? "UPI: 12-digit UTR" : "Card: approval code or last 4 digits"}
          />
        </div>
      )}
      {method === "later" && (
        <p className="text-xs text-muted-foreground">{laterHint ?? "Recorded as unpaid. Mark it paid later from Recent sales."}</p>
      )}
    </div>
  );
}
