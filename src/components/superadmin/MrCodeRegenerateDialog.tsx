import { useEffect, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { regenerateMrCode } from "@/lib/mrAdminApi";

interface Props {
  mrId: string;
  mrName: string;
  open: boolean;
  onClose: () => void;
  /** called after the code changed (the page reloads the MR) */
  onDone: (newCode: string) => void;
}

const MrCodeRegenerateDialog = ({ mrId, mrName, open, onClose, onDone }: Props) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);

  useEffect(() => { if (open) { setReason(""); setNewCode(null); } }, [open]);

  const submit = async () => {
    if (reason.trim().length < 5) return;
    setBusy(true);
    try {
      const code = await regenerateMrCode(mrId, reason.trim());
      setNewCode(code);
      toast({ title: "MR code regenerated", description: `New code: ${code}` });
      onDone(code);
    } catch (e) {
      toast({ title: "Could not regenerate the code", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Regenerate MR code for {mrName}</DialogTitle>
          <DialogDescription>
            The old code and link will stop working for NEW signups. Doctors already linked stay with this MR.
          </DialogDescription>
        </DialogHeader>

        {newCode ? (
          <div className="space-y-2 rounded-md border bg-secondary/40 p-3 text-sm">
            <p className="text-muted-foreground">New MR code</p>
            <p className="font-mono text-lg font-semibold">{newCode}</p>
            <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(newCode); toast({ title: "Copied" }); }}>Copy</Button>
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="mrRegenReason" className="text-xs">Reason (required, kept in the audit log)</Label>
            <Textarea id="mrRegenReason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} disabled={busy} />
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          {newCode ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button onClick={submit} disabled={busy || reason.trim().length < 5}>{busy ? "Saving…" : "Regenerate code"}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default MrCodeRegenerateDialog;
