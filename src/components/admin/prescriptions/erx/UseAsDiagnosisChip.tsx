import { Button } from "@/components/ui/button";

type Props = {
  /** The appointment's "Reason for visit" ("" = no offer). */
  reason: string;
  /** What the Diagnosis field holds now: the chip is only offered while it is empty. */
  diagnosis: string;
  onUse: (diagnosis: string) => void;
};

/** A reason is often a symptom, not a diagnosis, so it becomes the diagnosis only by a tap. */
const UseAsDiagnosisChip = ({ reason, diagnosis, onUse }: Props) => {
  if (!reason || diagnosis.trim()) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Reason for visit">
      <span className="min-w-0 break-words">Came for: <span className="font-medium text-foreground">{reason}</span></span>
      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onUse(reason)}>Use as diagnosis</Button>
    </div>
  );
};

export default UseAsDiagnosisChip;
