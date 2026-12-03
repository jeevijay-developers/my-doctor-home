import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { classifyRecallRow, summarizeRecallTrace, type RecallTraceRow } from "@/lib/pharmacy/recall";

// The generated Supabase types do not know these RPCs yet.
type RpcResult = { data: unknown; error: { message: string } | null };
const callRpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult>)(fn, args);

type Props = { batchId: string; batchNumber: string; itemName: string; onClose: () => void };

const KIND_LABEL = {
  reachable: "Will be notified",
  anonymous: "Anonymous sale, cannot notify",
  record_missing: "Patient record no longer available",
  no_phone: "No phone number on record",
} as const;

export function PharmacyRecallDialog({ batchId, batchNumber, itemName, onClose }: Props) {
  const [rows, setRows] = useState<RecallTraceRow[] | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void callRpc("get_batch_recall_trace", { _batch_id: batchId }).then(
      ({ data, error }) => {
        if (cancelled) return;
        if (error) {
          toast({ title: "Could not load recall trace", description: error.message, variant: "destructive" });
          onClose();
          return;
        }
        setRows(((data ?? []) as RecallTraceRow[]).map((r) => ({ ...r, qty: Number(r.qty) })));
      },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId]);

  const summary = summarizeRecallTrace(rows ?? []);

  async function confirm() {
    setSubmitting(true);
    const { data, error } = await callRpc("enqueue_batch_recall_notifications", {
      _batch_id: batchId, _message_note: note.trim() || null,
    });
    setSubmitting(false);
    if (error) {
      toast({ title: "Recall failed", description: error.message, variant: "destructive" });
      return;
    }
    const n = Number(data ?? 0);
    toast({ title: "Recall started", description: `${n} patient${n === 1 ? "" : "s"} queued for a WhatsApp message. Remaining stock has been set to zero.` });
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Recall batch {batchNumber} ({itemName})</DialogTitle>
          <DialogDescription>
            Sets the remaining stock to zero and messages each patient who bought this batch. The message names no medicine.
          </DialogDescription>
        </DialogHeader>

        {rows === null ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-medium">
              {summary.reachablePatients} patient{summary.reachablePatients === 1 ? "" : "s"} will be notified.
            </p>
            {summary.anonymousSales > 0 && (
              <p className="text-sm text-muted-foreground">
                {summary.anonymousSales} anonymous sale{summary.anonymousSales === 1 ? "" : "s"} cannot be notified.
              </p>
            )}
            {summary.recordMissingSales > 0 && (
              <p className="text-sm text-muted-foreground">
                {summary.recordMissingSales} sale{summary.recordMissingSales === 1 ? "" : "s"}: patient record no longer available.
              </p>
            )}
            {summary.noPhoneSales > 0 && (
              <p className="text-sm text-muted-foreground">
                {summary.noPhoneSales} sale{summary.noPhoneSales === 1 ? "" : "s"}: no phone number on record.
              </p>
            )}

            {rows.length > 0 && (
              <div className="max-h-56 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left">
                    <tr><th className="p-2">Date</th><th className="p-2">Patient</th><th className="p-2">Qty</th><th className="p-2">Status</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={`${r.sale_id}-${i}`} className="border-t">
                        <td className="p-2">{new Date(r.sale_date).toLocaleDateString("en-IN")}</td>
                        <td className="p-2">{r.patient_name ?? "-"}</td>
                        <td className="p-2">{r.qty}</td>
                        <td className="p-2">{KIND_LABEL[classifyRecallRow(r)]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <Textarea
              placeholder="Internal note for your own records (not sent to patients)"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={rows === null || submitting} onClick={confirm}>
            Zero stock and notify patients
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default PharmacyRecallDialog;
