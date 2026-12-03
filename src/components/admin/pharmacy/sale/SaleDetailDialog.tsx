import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { usePharmacyLicence } from "@/hooks/usePharmacyLicence";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchSaleDetail, markSalePaid, PAYMENT_LABEL, STATUS_LABEL, type SaleDetail, type SaleStatus } from "@/lib/pharmacy/sales";
import { dispensingErrorMessage, returnSaleLine, type PaymentMethod } from "@/lib/pharmacy/dispensing";
import { buildSaleReceiptHtml, formatExpiry, formatIstDateTime, printSaleReceipt, saleBillNo, type ReceiptClinic } from "@/lib/pharmacy/saleReceipt";
import { fmtRupees } from "../reports/reportFormat";

export const STATUS_CLASS: Record<SaleStatus, string> = {
  paid: "bg-success/15 text-success",
  unpaid: "bg-warning/20 text-warning",
  refunded: "bg-muted text-muted-foreground",
};
export const SaleStatusBadge = ({ status }: { status: SaleStatus }) => (
  <Badge variant="outline" className={`border-transparent ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</Badge>
);

const REASONS = ["Wrong item", "Customer changed mind", "Damaged/expired", "Doctor changed prescription"];
const PAY_METHODS: PaymentMethod[] = ["cash", "upi", "card"];

interface Props {
  saleId: string | null;
  onClose: () => void;
  canDispense: boolean;
  clinic: ReceiptClinic;
  /** Called after any change (return, mark paid) so the list can refresh. */
  onChanged: () => void;
}

const SaleDetailDialog = ({ saleId, onClose, canDispense, clinic, onChanged }: Props) => {
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "return">("view");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [payRef, setPayRef] = useState("");
  const [paying, setPaying] = useState(false);
  const latest = useRef(0);
  const licence = usePharmacyLicence();

  const load = useCallback(async (id: string) => {
    const n = ++latest.current;
    setLoading(true);
    try {
      const d = await fetchSaleDetail(id);
      if (n === latest.current) { setSale(d); setLoadError(null); }
    } catch (e) {
      if (n === latest.current) setLoadError(dispensingErrorMessage(e));
    } finally {
      if (n === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setSale(null); setMode("view"); setQtys({}); setReason(""); setActionError(null); setPayRef(""); setPayMethod("cash");
    if (saleId) void load(saleId);
    else latest.current++;
  }, [saleId, load]);

  const lines = sale?.lines ?? [];
  const qtyOf = (id: string, max: number) => Math.min(max, Math.max(0, Number(qtys[id]) || 0));
  const selected = lines.filter((l) => qtyOf(l.line_id, l.returnable_qty) > 0);
  const refund = Math.round(selected.reduce((s, l) => s + l.unit_price * qtyOf(l.line_id, l.returnable_qty), 0) * 100) / 100;
  const anyReturnable = lines.some((l) => l.returnable_qty > 0);

  const setQty = (id: string, max: number, raw: string) => {
    if (raw === "") return setQtys((q) => ({ ...q, [id]: "" }));
    const n = Math.min(max, Math.max(0, Number(raw) || 0));
    setQtys((q) => ({ ...q, [id]: String(n) }));
  };
  const returnAll = () => setQtys(Object.fromEntries(lines.map((l) => [l.line_id, String(l.returnable_qty)])));

  const submitReturn = async () => {
    if (!sale || busy) return;
    if (selected.length === 0) return setActionError("Enter a quantity for at least one item.");
    if (!reason.trim()) return setActionError("Give a reason for the return.");
    setBusy(true); setActionError(null);
    let done = 0;
    try {
      for (const l of selected) {
        await returnSaleLine(l.line_id, qtyOf(l.line_id, l.returnable_qty), reason.trim());
        done++;
      }
      toast.success(`Returned ${done} item${done === 1 ? "" : "s"}`);
      setMode("view"); setQtys({}); setReason("");
    } catch (e) {
      const name = selected[done].name;
      setActionError(`${name}: ${dispensingErrorMessage(e)}${done > 0 ? ` (${done} earlier item${done === 1 ? "" : "s"} already returned)` : ""}`);
    } finally {
      setBusy(false);
      if (done > 0) { onChanged(); setQtys({}); }
      await load(sale.id);
    }
  };

  const submitPaid = async () => {
    if (!sale || paying) return;
    setPaying(true); setActionError(null);
    try {
      await markSalePaid(sale.id, payMethod, payRef.trim() || null);
      toast.success("Marked as paid");
      onChanged();
      await load(sale.id);
    } catch (e) {
      setActionError(dispensingErrorMessage(e));
    } finally {
      setPaying(false);
    }
  };

  const billClinic: ReceiptClinic = { ...clinic, licenceNo: licence.licenceNo, pharmacistReg: licence.pharmacistReg };
  const print = () => { if (sale) printSaleReceipt(buildSaleReceiptHtml(sale, billClinic)); };

  return (
    <Dialog open={!!saleId} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{sale ? `Bill ${saleBillNo(sale) || ""}`.trim() : "Sale details"}</DialogTitle>
          <DialogDescription>{sale ? formatIstDateTime(sale.created_at) : "Loading the bill."}</DialogDescription>
        </DialogHeader>

        {loading && !sale && <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-royal" aria-label="Loading" /></div>}
        {loadError && (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-destructive">{loadError}</p>
            {saleId && <Button size="sm" variant="outline" onClick={() => void load(saleId)}>Retry</Button>}
          </div>
        )}

        {sale && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div><span className="text-muted-foreground">Customer: </span>{sale.patient_name || "Walk-in"}</div>
              <div className="flex items-center gap-2"><span className="text-muted-foreground">Status:</span><SaleStatusBadge status={sale.payment_status} /></div>
              {sale.prescriber_name && <div><span className="text-muted-foreground">Prescriber: </span>{sale.prescriber_name}</div>}
              <div>
                <span className="text-muted-foreground">Payment: </span>
                {sale.payment_method ? (PAYMENT_LABEL[sale.payment_method] ?? sale.payment_method) : "-"}
                {sale.payment_reference ? ` (ref ${sale.payment_reference})` : ""}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Items on this bill</caption>
                <thead>
                  <tr className="text-left text-muted-foreground border-b">
                    <th className="py-1 pr-2 font-medium">Item</th><th className="pr-2 font-medium">Batch</th><th className="pr-2 font-medium">Expiry</th>
                    <th className="pr-2 text-right font-medium">Qty</th><th className="pr-2 text-right font-medium">Unit price</th>
                    <th className="pr-2 text-right font-medium">GST %</th><th className="pr-2 text-right font-medium">Total</th>
                    <th className="text-right font-medium">{mode === "return" ? "Return qty" : "Returned"}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.line_id} className="border-b last:border-0 align-top">
                      <td className="py-1.5 pr-2">{l.strength ? `${l.name} ${l.strength}` : l.name}</td>
                      <td className="pr-2">{l.batch_number}</td>
                      <td className="pr-2 whitespace-nowrap">{formatExpiry(l.expiry_date)}</td>
                      <td className="pr-2 text-right tabular-nums">{l.qty}</td>
                      <td className="pr-2 text-right tabular-nums">{fmtRupees(l.unit_price)}</td>
                      <td className="pr-2 text-right tabular-nums">{l.gst_rate}%</td>
                      <td className="pr-2 text-right tabular-nums">{fmtRupees(l.line_total)}</td>
                      <td className="text-right tabular-nums">
                        {mode === "return" ? (
                          <Input
                            type="number" inputMode="numeric" min={0} max={l.returnable_qty} step={1}
                            className="h-8 w-20 ml-auto text-right"
                            aria-label={`Return quantity for ${l.name}`}
                            disabled={l.returnable_qty === 0 || busy}
                            value={qtys[l.line_id] ?? ""}
                            onChange={(e) => setQty(l.line_id, l.returnable_qty, e.target.value)}
                          />
                        ) : l.returned_qty > 0 ? l.returned_qty : "-"}
                        {mode === "return" && <div className="text-xs text-muted-foreground">max {l.returnable_qty}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="text-sm text-right space-y-0.5">
              <div className="font-semibold">Total: {fmtRupees(sale.total_amount)}</div>
              <div className="text-muted-foreground">GST included: {fmtRupees(sale.gst_amount)}</div>
            </div>

            {actionError && <p className="text-sm text-destructive" role="alert">{actionError}</p>}

            {!licence.loading && !licence.licenceNo && (
              <p className="text-xs text-muted-foreground rounded-md border border-dashed p-2" data-testid="licence-notice">
                Your drug licence number is not set, so it will not print on bills.{" "}
                <Link to="/admin/pharmacy/compliance" className="underline text-royal">Add it in Compliance.</Link>
              </p>
            )}

            {mode === "return" ? (
              <div className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="return-reason">Reason for return</Label>
                  <Button type="button" size="sm" variant="outline" onClick={returnAll} disabled={busy}>Return all</Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {REASONS.map((r) => (
                    <Button key={r} type="button" size="sm" variant={reason === r ? "default" : "outline"} onClick={() => setReason(r)} disabled={busy}>{r}</Button>
                  ))}
                </div>
                <Input id="return-reason" value={reason} maxLength={200} placeholder="Or type a reason" onChange={(e) => setReason(e.target.value)} disabled={busy} />
                <p className="text-sm">Refund (approx): <b>{fmtRupees(refund)}</b> <span className="text-muted-foreground">The exact amount is worked out when you confirm.</span></p>
                <div className="flex gap-2 justify-end">
                  <Button variant="outline" onClick={() => { setMode("view"); setActionError(null); }} disabled={busy}>Cancel</Button>
                  <Button onClick={() => void submitReturn()} disabled={busy}>
                    {busy && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Confirm return
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {canDispense && sale.payment_status === "unpaid" && (
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm font-medium">Collect payment</p>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Payment method">
                      {PAY_METHODS.map((m) => (
                        <Button key={m} type="button" size="sm" variant={payMethod === m ? "default" : "outline"} aria-pressed={payMethod === m} onClick={() => setPayMethod(m)}>
                          {PAYMENT_LABEL[m]}
                        </Button>
                      ))}
                    </div>
                    <Input value={payRef} maxLength={60} placeholder="Reference (optional)" aria-label="Payment reference" onChange={(e) => setPayRef(e.target.value)} />
                    <Button onClick={() => void submitPaid()} disabled={paying}>
                      {paying && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Mark as paid
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 justify-end">
                  <Button variant="outline" onClick={print}>Print bill</Button>
                  {canDispense && anyReturnable && sale.payment_status !== "refunded" && (
                    <Button variant="outline" onClick={() => { setMode("return"); setActionError(null); }}>Return items</Button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default SaleDetailDialog;
