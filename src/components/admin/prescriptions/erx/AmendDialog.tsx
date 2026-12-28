import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { amendPrescription, friendlyRxError } from "@/lib/rx/issue";

type Props = {
  prescriptionId: string;
  /** Only the changed clinical fields (see amendPatch). */
  patch: Record<string, unknown>;
  /** Asked just before saving: why the change must not be saved any more, or null. */
  findBlocker: () => Promise<string | null>;
  onClose: () => void;
  onAmended: () => void;
};

const errorText = (code: string | undefined): string =>
  friendlyRxError(code)
  ?? (code?.includes("FORBIDDEN")
    ? "Only the prescribing doctor or the clinic owner can amend this prescription."
    : "Could not save the change. Please try again.");

/** Asks why an issued prescription is being changed, then saves the change as a new version. Mount it to open it. */
const AmendDialog = ({ prescriptionId, patch, findBlocker, onClose, onAmended }: Props) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const text = reason.trim();
    const length = [...text].length;
    if (length < 5 || length > 300) { setError(friendlyRxError("REASON_REQUIRED")); return; }
    setBusy(true);
    setError(null);
    const blocker = await findBlocker();
    if (blocker) { setBusy(false); setError(blocker); return; }
    const result = await amendPrescription(prescriptionId, patch, text);
    setBusy(false);
    if (!result.ok) { setError(errorText(result.error)); return; }
    onAmended();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Amend prescription</DialogTitle>
          <DialogDescription>This prescription was already issued. The earlier version is kept in its history.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="rx-amend-reason">Reason for the change</Label>
          <Textarea
            id="rx-amend-reason" value={reason} maxLength={300} rows={3} aria-describedby="rx-amend-error"
            onChange={(e) => setReason(e.target.value)} placeholder="e.g. Corrected the strength"
          />
          <p id="rx-amend-error" role="alert" className="min-h-4 text-xs text-destructive">{error}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="button" className="bg-royal hover:bg-royal/90" disabled={busy} onClick={submit}>Save amendment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AmendDialog;
