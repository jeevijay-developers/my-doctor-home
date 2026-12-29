import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useErxAccess } from "@/hooks/useErxAccess";
import { istDayKey } from "@/lib/istDate";
import { lastDiagnosisOffer, ddmmyyyy } from "@/lib/rx/lastDiagnosis";
import { fetchPreviousPrescriptions } from "@/lib/rx/previous";

type Props = {
  patientId: string;
  /** What the Diagnosis field holds now: the chip is only offered while it is empty. */
  diagnosis: string;
  onUse: (diagnosis: string) => void;
};

/**
 * "Last time: <diagnosis> (dd/mm/yyyy) - Use": the diagnosis of the patient's latest prescription, when it is recent.
 * A new illness must not inherit an old one, so it is only ever put on the form by a tap. Smart prescribing only.
 */
const LastDiagnosisChip = ({ patientId, diagnosis, onUse }: Props) => {
  const { enabled } = useErxAccess();
  const [offer, setOffer] = useState<{ diagnosis: string; date: string } | null>(null);

  useEffect(() => {
    setOffer(null);
    if (!enabled || !patientId) return;
    let live = true;
    void fetchPreviousPrescriptions(patientId, null, 1).then((rows) => {
      if (live) setOffer(lastDiagnosisOffer(rows, istDayKey(new Date())));
    });
    return () => { live = false; };
  }, [enabled, patientId]);

  if (!enabled || !offer || diagnosis.trim()) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Last diagnosis">
      <span>Last time: <span className="font-medium text-foreground">{offer.diagnosis}</span> ({ddmmyyyy(offer.date)})</span>
      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onUse(offer.diagnosis)}>Use</Button>
    </div>
  );
};

export default LastDiagnosisChip;
