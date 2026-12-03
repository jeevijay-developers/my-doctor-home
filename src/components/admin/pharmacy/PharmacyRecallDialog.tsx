import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import {
  fetchRecallContext, procurementIssue, RECALL_REASONS, startBatchRecall,
  type RecallContext, type RecallReason, type RecallResult,
} from "@/lib/pharmacy/procurement";
import { confirmationMatches, RECALL_NOTE_MAX, recallFormIssue, type RecallTraceRow } from "@/lib/pharmacy/recall";
import { NativeSelect } from "./inventory/InventoryShared";
import RecallAffectedSales from "./recall/RecallAffectedSales";
import RecallContextCard from "./recall/RecallContextCard";
import RecallResultView from "./recall/RecallResultView";

type Props = {
  batchId: string;
  batchNumber: string;
  itemName: string;
  onClose: () => void;
  /** Called as soon as the recall is recorded, so lists can refresh. */
  onRecalled?: () => void;
};

type Loaded = { ctx: RecallContext; rows: RecallTraceRow[] };

export function PharmacyRecallDialog({ batchId, batchNumber, itemName, onClose, onRecalled }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [reason, setReason] = useState<RecallReason | "">("");
  const [note, setNote] = useState("");
  const [typed, setTyped] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<RecallResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    setLoadError(null);
    Promise.all([
      fetchRecallContext(batchId),
      supabase.rpc("get_batch_recall_trace", { _batch_id: batchId }).then(({ data, error }) => {
        if (error) throw new Error(error.message);
        return ((data ?? []) as unknown as RecallTraceRow[]).map((r) => ({ ...r, qty: Number(r.qty) }));
      }),
    ]).then(([ctx, rows]) => { if (!cancelled) setLoaded({ ctx, rows }); })
      .catch((e) => { if (!cancelled) setLoadError(procurementIssue(e)); });
    return () => { cancelled = true; };
  }, [batchId, nonce]);

  const formIssue = recallFormIssue(reason, note);
  const canSubmit = !!loaded && !formIssue && confirmationMatches(typed, batchNumber) && !submitting;

  const close = useCallback(() => { if (!submitting) onClose(); }, [submitting, onClose]);

  async function confirm() {
    if (!canSubmit || !reason) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const r = await startBatchRecall(batchId, reason, note);
      setResult(r);
      onRecalled?.();
    } catch (e) {
      const msg = procurementIssue(e);
      setSubmitError(msg);
      toast({ title: "Recall failed", description: msg, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{result ? "Recall complete" : `Recall batch ${batchNumber} (${itemName})`}</DialogTitle>
          <DialogDescription>
            {result
              ? "The recall has been recorded permanently."
              : "Sets the remaining stock to zero, messages each patient who bought this batch (the message names no medicine) and keeps a permanent record."}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <RecallResultView
            onDone={onClose}
            record={{
              itemName: loaded?.ctx.item_name ?? itemName, strength: loaded?.ctx.strength ?? null, batchNumber,
              expiryDate: loaded?.ctx.expiry_date ?? null, reason: reason as RecallReason, note, result,
            }}
          />
        ) : loadError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-2">
              <span>Could not load this batch: {loadError}</span>
              <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>Try again</Button>
            </AlertDescription>
          </Alert>
        ) : !loaded ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : (
          <div className="space-y-4">
            <RecallContextCard ctx={loaded.ctx} />

            <div className="space-y-2">
              <Label htmlFor="recall-reason">Reason for the recall (required)</Label>
              <NativeSelect id="recall-reason" className="w-full" value={reason} onChange={(e) => setReason(e.target.value as RecallReason | "")}>
                <option value="">Choose a reason</option>
                {RECALL_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
              </NativeSelect>
              <Label htmlFor="recall-note">Note{reason === "other" ? " (required)" : " (optional)"}</Label>
              <Textarea
                id="recall-note"
                placeholder="Internal note for your own records"
                maxLength={RECALL_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Kept in your records, not sent to patients. {note.length}/{RECALL_NOTE_MAX}</p>
            </div>

            <RecallAffectedSales rows={loaded.rows} batchNumber={batchNumber} />

            <div className="space-y-2 rounded-md border border-destructive/40 p-3">
              <Label htmlFor="recall-confirm">Type the batch number <span className="font-mono font-semibold">{batchNumber}</span> to confirm</Label>
              <Input id="recall-confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
            {submitError && <Alert variant="destructive"><AlertDescription>{submitError}</AlertDescription></Alert>}
          </div>
        )}

        {!result && (
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={submitting}>Cancel</Button>
            <Button variant="destructive" disabled={!canSubmit} onClick={() => void confirm()}>
              {submitting ? "Recalling..." : "Recall batch"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default PharmacyRecallDialog;
