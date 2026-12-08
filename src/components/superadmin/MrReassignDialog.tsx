import { useEffect, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { searchApprovedMrs, setDoctorMr, type MrPick } from "@/lib/mrAdminApi";

interface Props {
  /** the doctor to move; null = closed */
  doctor: { id: string; name: string } | null;
  /** the doctor's current MR, hidden from the picker */
  currentMrId?: string | null;
  onClose: () => void;
  onDone: () => void;
}

// Move a doctor to another MR, or unlink them. Only the doctor's attribution changes: commission already recorded
// stays with the old MR, and new payments from this doctor go to the new MR (counted from cycle 1 for that MR).
const MrReassignDialog = ({ doctor, currentMrId, onClose, onDone }: Props) => {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<MrPick[]>([]);
  const [searching, setSearching] = useState(false);
  const [target, setTarget] = useState<MrPick | null>(null);
  const [unlink, setUnlink] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { setTerm(""); setResults([]); setTarget(null); setUnlink(false); setReason(""); }, [doctor?.id]);

  useEffect(() => {
    if (!doctor || unlink) return;
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await searchApprovedMrs(term, currentMrId);
        if (!cancelled) setResults(r);
      } catch (e) {
        if (!cancelled) toast({ title: "Search failed", description: (e as Error).message, variant: "destructive" });
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [doctor, term, unlink, currentMrId]);

  const reasonOk = reason.trim().length >= 5;
  const choiceOk = unlink || !!target;

  const submit = async () => {
    if (!doctor || !reasonOk || !choiceOk) return;
    setBusy(true);
    try {
      await setDoctorMr(doctor.id, unlink ? null : target!.id, reason.trim());
      toast({ title: unlink ? "Doctor unlinked from MR" : "Doctor reassigned", description: unlink ? undefined : `Now linked to ${target!.fullName}.` });
      onDone();
    } catch (e) {
      toast({ title: "Could not change the MR", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!doctor} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Change MR for {doctor?.name}</DialogTitle>
          <DialogDescription>
            Commission already recorded stays with the previous MR. New payments from this doctor go to the new MR, which
            counts them from cycle 1.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {!unlink && (
            <div className="space-y-2">
              <Label htmlFor="mrPick" className="text-xs">Move to (approved MRs: name, phone or MR code)</Label>
              <Input id="mrPick" value={term} onChange={(e) => { setTerm(e.target.value); setTarget(null); }} placeholder="Search…" autoComplete="off" disabled={busy} />
              <div className="max-h-44 overflow-y-auto rounded-md border">
                {searching && <p className="p-2 text-xs text-muted-foreground">Searching…</p>}
                {!searching && results.length === 0 && <p className="p-2 text-xs text-muted-foreground">No approved MR found.</p>}
                {results.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setTarget(m)}
                    className={`block w-full border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-secondary ${target?.id === m.id ? "bg-secondary" : ""}`}
                  >
                    <span className="font-medium">{m.fullName}</span>
                    <span className="block text-xs text-muted-foreground">
                      {m.phone} · <span className="font-mono">{m.mrCode ?? "no code"}</span>{m.city ? ` · ${m.city}` : ""}
                    </span>
                  </button>
                ))}
              </div>
              {target && <p className="text-xs">Selected: <span className="font-medium">{target.fullName}</span></p>}
            </div>
          )}

          {currentMrId && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={unlink} onChange={(e) => { setUnlink(e.target.checked); setTarget(null); }} disabled={busy} />
              Unlink from MR (no MR)
            </label>
          )}

          <div className="space-y-1">
            <Label htmlFor="mrReassignReason" className="text-xs">Reason (required, kept in the audit log)</Label>
            <Textarea id="mrReassignReason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} disabled={busy} />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !reasonOk || !choiceOk}>
            {busy ? "Saving…" : unlink ? "Unlink" : "Reassign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default MrReassignDialog;
