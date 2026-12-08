import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface MrInfo {
  id: string;
  full_name: string;
  phone: string;
  mr_code: string | null;
  status: string;
  linked_doctors: number;
  support_tickets: number;
  invites: number;
  paid_total: number;
  unpaid_total: number;
  unpaid_count: number;
}

interface Props {
  /** the MR to delete; null = closed */
  mrId: string | null;
  onClose: () => void;
  /** called after the MR is gone */
  onDeleted: () => void;
  /** offered when there is unpaid commission; suspends the MR instead */
  onSuspendInstead?: (mrId: string) => void;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function callDelete(body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: any }> {
  const { data: { session } } = await supabase.auth.getSession();
  const { data, error } = await supabase.functions.invoke("admin-delete-mr", {
    headers: { Authorization: `Bearer ${session?.access_token}` },
    body,
  });
  if (!error) return { ok: true, status: 200, data };
  const res = (error as { context?: Response }).context;
  let parsed: any = null;
  try { parsed = res && typeof res.json === "function" ? await res.json() : null; } catch { /* no body */ }
  return { ok: false, status: res?.status ?? 0, data: parsed };
}

// Permanent delete of one MR. Server-side rules live in the admin-delete-mr function; this only asks and shows.
const MrDeleteDialog = ({ mrId, onClose, onDeleted, onSuspendInstead }: Props) => {
  const [info, setInfo] = useState<MrInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  // Set when the server says unpaid commission appeared after the preview was read.
  const [serverUnpaid, setServerUnpaid] = useState<{ amount: number } | null>(null);

  useEffect(() => {
    setInfo(null); setLoadError(null); setTyped(""); setReason(""); setServerUnpaid(null);
    if (!mrId) return;
    let cancelled = false;
    (async () => {
      const r = await callDelete({ action: "preview", mr_id: mrId });
      if (cancelled) return;
      if (r.ok && r.data?.mr) setInfo(r.data.mr as MrInfo);
      else setLoadError(r.data?.error ?? "Could not load this MR");
    })();
    return () => { cancelled = true; };
  }, [mrId]);

  const unpaidAmount = serverUnpaid?.amount ?? (info && info.unpaid_count > 0 ? info.unpaid_total : null);
  const blocked = unpaidAmount !== null;
  const codeOk = !!info?.mr_code && typed.trim().toUpperCase() === info.mr_code.toUpperCase();
  const reasonOk = reason.trim().length >= 5;

  const confirm = async () => {
    if (!mrId || !info || blocked || !codeOk || !reasonOk) return;
    setBusy(true);
    const r = await callDelete({ action: "delete", mr_id: mrId, mr_code: typed.trim(), reason: reason.trim() });
    setBusy(false);
    if (r.ok && r.data?.ok) {
      toast({
        title: "MR deleted",
        description: r.data.auth_delete_failed
          ? "The MR's data is gone but their login could not be removed. Delete the user from the Auth dashboard."
          : `${info.full_name} was deleted. Their phone number can sign up again.`,
      });
      onDeleted();
      return;
    }
    if (r.data?.error === "UNPAID_COMMISSION") {
      setServerUnpaid({ amount: Number(r.data.unpaid_amount ?? 0) });
      return;
    }
    toast({ title: "Could not delete the MR", description: r.data?.message ?? r.data?.error ?? "Try again", variant: "destructive" });
  };

  return (
    <Dialog open={!!mrId} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this MR?</DialogTitle>
          <DialogDescription>This permanently removes the MR and their login. It cannot be undone.</DialogDescription>
        </DialogHeader>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {!info && !loadError && <p className="text-sm text-muted-foreground">Loading…</p>}

        {info && (
          <div className="space-y-4">
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 rounded-md border bg-secondary/40 p-3 text-sm">
              <dt className="text-muted-foreground">Name</dt><dd className="font-medium">{info.full_name}</dd>
              <dt className="text-muted-foreground">Phone</dt><dd>{info.phone}</dd>
              <dt className="text-muted-foreground">MR code</dt><dd className="font-mono">{info.mr_code ?? "—"}</dd>
              <dt className="text-muted-foreground">Linked doctors</dt><dd>{info.linked_doctors}</dd>
              <dt className="text-muted-foreground">Support tickets</dt><dd>{info.support_tickets}</dd>
              <dt className="text-muted-foreground">Commission paid</dt><dd>{inr(info.paid_total)}</dd>
            </dl>

            {blocked ? (
              <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/10 p-3">
                <p className="text-sm text-destructive">
                  This MR has unpaid commission ({inr(unpaidAmount ?? 0)}). Pay or reverse it first, or suspend the MR instead.
                </p>
                {onSuspendInstead && info.status !== "suspended" && (
                  <Button size="sm" variant="outline" onClick={() => onSuspendInstead(info.id)}>Suspend instead</Button>
                )}
              </div>
            ) : (
              <>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  <li>
                    {info.linked_doctors} doctor{info.linked_doctors === 1 ? "" : "s"} will no longer be linked to an MR.
                    {" "}Doctors are never deleted.
                  </li>
                  <li>Paid and reversed commission rows are kept for accounting, with the MR's name and code.</li>
                  <li>
                    Their {info.support_tickets} support ticket{info.support_tickets === 1 ? "" : "s"}, {info.invites} invite{info.invites === 1 ? "" : "s"} and rate overrides are removed.
                  </li>
                </ul>
                <div className="space-y-1">
                  <Label htmlFor="mrDelReason" className="text-xs">Reason (required, kept in the audit log)</Label>
                  <Textarea id="mrDelReason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} disabled={busy} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mrDelCode" className="text-xs">
                    Type the MR code <span className="font-mono font-semibold">{info.mr_code}</span> to confirm
                  </Label>
                  <Input id="mrDelCode" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={busy} className="font-mono" />
                </div>
              </>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={confirm} disabled={!info || blocked || !codeOk || !reasonOk || busy || !info?.mr_code}>
            {busy ? "Deleting…" : "Delete MR"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default MrDeleteDialog;
