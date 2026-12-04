import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import {
  closePoShort,
  fetchPoDetail,
  PO_STATUS_LABEL,
  procurementIssue,
  setPoStatus,
  type PoDetail,
} from "@/lib/pharmacy/procurement";
import { buildPoHtml, poTotal, poWhatsAppHref, printPoHtml } from "@/lib/pharmacy/poDocument";
import { usePharmacyLicence } from "@/hooks/usePharmacyLicence";
import type { ReceiveTarget } from "./ReceiveStockDialog";
import { dmy, inr, qty, STATUS_TONE } from "./poFormat";

type Confirm = null | "cancel" | "close";

export default function PoDetailDialog({
  poId,
  canWrite,
  onClose,
  onChanged,
  onEdit,
  onReceive,
}: {
  poId: string | null;
  canWrite: boolean;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (po: PoDetail) => void;
  onReceive: (target: ReceiveTarget) => void;
}) {
  const { toast } = useToast();
  const { profile } = useProfile();
  const { licenceNo, pharmacistReg } = usePharmacyLicence();
  const [po, setPo] = useState<PoDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reason, setReason] = useState("");
  const latest = useRef(0);

  const load = useCallback(async (id: string) => {
    const n = ++latest.current;
    try {
      const d = await fetchPoDetail(id);
      if (n === latest.current) {
        setPo(d);
        setError(null);
      }
    } catch (e) {
      if (n === latest.current) setError(procurementIssue(e));
    }
  }, []);

  useEffect(() => {
    setPo(null);
    setError(null);
    setConfirm(null);
    setReason("");
    if (poId) void load(poId);
    return () => {
      latest.current++;
    };
  }, [poId, load]);

  const run = async (fn: () => Promise<void>, done: string) => {
    if (!po) return;
    setBusy(true);
    try {
      await fn();
      toast({ title: done });
      setConfirm(null);
      setReason("");
      onChanged();
      await load(po.id);
    } catch (e) {
      toast({ title: procurementIssue(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const clinic = { name: profile?.clinic_name ?? null, address: [profile?.address, profile?.city, profile?.pincode].filter(Boolean).join(", ") || null, gstin: profile?.gstin ?? null, licenceNo, pharmacistReg };
  const doc = () => (po ? buildPoHtml(po, clinic) : "");
  const waHref = po && canWrite && ["draft", "sent", "partially_received"].includes(po.status) ? poWhatsAppHref(po, clinic.name) : null;

  const status = po?.status;
  const canEditDraft = canWrite && status === "draft";

  return (
    <Dialog open={!!poId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{po ? `Purchase order ${po.po_number}` : "Purchase order"}</DialogTitle>
        </DialogHeader>

        {error && (
          <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
            <span>{error}</span>
            {poId && <Button size="sm" variant="outline" onClick={() => void load(poId)}>Retry</Button>}
          </div>
        )}
        {!po && !error && <p className="text-sm text-muted-foreground py-6 text-center">Loading...</p>}

        {po && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div className="space-y-0.5">
                <p className="font-medium">{po.supplier.name}</p>
                {po.supplier.contact_person && <p>{po.supplier.contact_person}</p>}
                {po.supplier.phone && <p>Phone: {po.supplier.phone}</p>}
                {po.supplier.email && <p>{po.supplier.email}</p>}
                {po.supplier.gstin && <p>GSTIN: {po.supplier.gstin}</p>}
                {po.supplier.address && <p className="text-muted-foreground">{po.supplier.address}</p>}
              </div>
              <div className="space-y-0.5">
                <p><Badge className={STATUS_TONE[po.status]}>{PO_STATUS_LABEL[po.status]}</Badge></p>
                <p>Ordered: {dmy(po.order_date)}</p>
                <p>Expected: {dmy(po.expected_date)}</p>
                {po.closed_reason && <p>Closed because: <span className="font-medium">{po.closed_reason}</span></p>}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="p-2">Medicine</th>
                    <th className="p-2 text-right">Ordered</th>
                    <th className="p-2 text-right">Received</th>
                    <th className="p-2 text-right">Remaining</th>
                    <th className="p-2 text-right">Unit cost</th>
                    <th className="p-2 text-right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {po.lines.map((l) => (
                    <tr key={l.line_id} className="border-b last:border-0">
                      <td className="p-2">{[l.name, l.strength].filter(Boolean).join(" ")}{l.form ? ` (${l.form})` : ""}</td>
                      <td className="p-2 text-right">{qty(l.ordered_qty)}</td>
                      <td className="p-2 text-right">{qty(l.received_qty)}</td>
                      <td className="p-2 text-right">{qty(l.remaining_qty)}</td>
                      <td className="p-2 text-right">{inr(l.unit_cost)}</td>
                      <td className="p-2 text-right">{inr(l.line_value)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-medium">
                    <td className="p-2">Total</td>
                    <td className="p-2 text-right">{qty(po.lines.reduce((s, l) => s + l.ordered_qty, 0))}</td>
                    <td className="p-2 text-right">{qty(po.lines.reduce((s, l) => s + l.received_qty, 0))}</td>
                    <td className="p-2 text-right">{qty(po.lines.reduce((s, l) => s + l.remaining_qty, 0))}</td>
                    <td className="p-2" />
                    <td className="p-2 text-right">{inr(poTotal(po))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div>
              <h3 className="text-sm font-medium mb-1">Receipts</h3>
              {po.receipts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing received against this order yet.</p>
              ) : (
                <ul className="text-sm divide-y border rounded-md">
                  {po.receipts.map((g) => (
                    <li key={g.id} className="flex flex-wrap justify-between gap-2 p-2">
                      <span className="font-medium">{g.grn_number}</span>
                      <span>{dmy(g.received_date)}</span>
                      <span className="text-muted-foreground">{g.supplier_invoice_number ? `Invoice ${g.supplier_invoice_number}` : "No invoice no."}</span>
                      <span>{inr(g.value)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {confirm === "cancel" && (
              <div role="group" aria-label="Confirm cancel" className="rounded-md border p-3 space-y-2 text-sm">
                <p>Cancel {po.po_number}? It cannot be reopened.</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => run(() => setPoStatus(po.id, "cancelled"), "Order cancelled")}>Yes, cancel order</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Keep order</Button>
                </div>
              </div>
            )}
            {confirm === "close" && (
              <div role="group" aria-label="Confirm close short" className="rounded-md border p-3 space-y-2 text-sm">
                <p>Closing short stops this order from receiving the remaining quantity. Stock already received stays. Use it when the supplier will not deliver the rest.</p>
                <Label htmlFor="po-close-reason">Reason *</Label>
                <Textarea id="po-close-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Supplier out of stock" />
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" disabled={busy || !reason.trim()} onClick={() => run(() => closePoShort(po.id, reason.trim()), "Order closed short")}>Close order short</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Back</Button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 justify-end">
              {canEditDraft && <Button size="sm" variant="outline" onClick={() => onEdit(po)}>Edit</Button>}
              {canEditDraft && (
                <Button size="sm" disabled={busy} onClick={() => run(() => setPoStatus(po.id, "sent"), "Marked as sent")}>Mark sent</Button>
              )}
              {canWrite && (status === "sent" || status === "partially_received") && (
                <Button size="sm" onClick={() => onReceive({ id: po.id, supplier_id: po.supplier_id, po_number: po.po_number })}>Receive</Button>
              )}
              {canWrite && status === "partially_received" && (
                <Button size="sm" variant="outline" onClick={() => setConfirm("close")}>Close short</Button>
              )}
              {canWrite && (status === "draft" || status === "sent") && (
                <Button size="sm" variant="ghost" onClick={() => setConfirm("cancel")}>Cancel order</Button>
              )}
              {waHref && (
                <Button size="sm" variant="outline" asChild>
                  <a href={waHref} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => { if (!printPoHtml(doc())) toast({ title: "Allow pop-ups to print, or use Download PDF", variant: "destructive" }); }}>Print</Button>
              <Button size="sm" variant="outline" onClick={async () => { const { downloadPoPdf } = await import("@/lib/pharmacy/poPdf"); downloadPoPdf(po, clinic); }}>Download PDF</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
