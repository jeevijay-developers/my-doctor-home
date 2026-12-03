import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Minus, Phone, MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { priceChangePercent, saveSupplier, whatsappNumber } from "@/lib/pharmacySuppliers";
import { fetchSupplierDetail, PO_STATUS_LABEL, procurementIssue, type SupplierDetail, type SupplierRow } from "@/lib/pharmacy/procurement";
import { asError, fmtDate, inr } from "./format";

interface Props {
  supplier: SupplierRow | null;
  canWrite: boolean;
  onClose: () => void;
  onEdit: (s: SupplierRow) => void;
  onChanged: () => void;
}

export const PriceChange = ({ last, previous }: { last: number; previous: number | null }) => {
  const pct = priceChangePercent(last, previous);
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  if (pct === 0) {
    return <span className="inline-flex items-center gap-1 text-muted-foreground"><Minus className="h-3 w-3" aria-hidden />No change</span>;
  }
  const up = pct > 0;
  return (
    <span className={`inline-flex items-center gap-1 font-medium ${up ? "text-destructive" : "text-success"}`}>
      {up ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />}
      {up ? "Up" : "Down"} {Math.abs(pct)}%
    </span>
  );
};

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm break-words">{children || "—"}</dd>
  </div>
);

const SupplierDetailDialog = ({ supplier, canWrite, onClose, onEdit, onChanged }: Props) => {
  const { toast } = useToast();
  const [detail, setDetail] = useState<SupplierDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const id = supplier?.id ?? null;

  const load = useCallback(async () => {
    if (!id) return;
    const mine = ++seq.current;
    setLoading(true);
    setError("");
    try {
      const d = await fetchSupplierDetail(id);
      if (mine === seq.current) setDetail(d);
    } catch (e) {
      if (mine === seq.current) setError(procurementIssue(asError(e)));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    if (id) void load();
    return () => { seq.current++; };
  }, [id, load]);

  if (!supplier) return null;
  const s = supplier;
  const wa = whatsappNumber(s.phone);

  const setActive = async (active: boolean) => {
    setBusy(true);
    try {
      await saveSupplier(s.id, {
        name: s.name, contact_person: s.contact_person ?? "", phone: s.phone ?? "",
        email: s.email ?? "", gstin: s.gstin ?? "", address: s.address ?? "",
      }, active);
      toast({ title: active ? "Supplier activated" : "Supplier deactivated" });
      setConfirmOff(false);
      onChanged();
      onClose();
    } catch (e) {
      toast({ title: procurementIssue(asError(e)), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2 pr-6">
              <DialogTitle>{s.name}</DialogTitle>
              <Badge variant={s.is_active ? "default" : "secondary"}>{s.is_active ? "Active" : "Inactive"}</Badge>
            </div>
            <DialogDescription>Supplier details, terms, recent orders, receipts and price history.</DialogDescription>
          </DialogHeader>

          {canWrite && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => onEdit(s)}>Edit</Button>
              {s.is_active ? (
                <Button size="sm" variant="outline" onClick={() => setConfirmOff(true)}>Deactivate</Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setActive(true)}>Activate</Button>
              )}
            </div>
          )}

          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Row label="Contact person">{s.contact_person}</Row>
            <Row label="Phone">
              {s.phone && (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <a href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                    <Phone className="h-3 w-3" aria-hidden />{s.phone}
                  </a>
                  {wa && (
                    <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${s.name}`}
                      className="inline-flex items-center gap-1 text-success hover:underline">
                      <MessageCircle className="h-3 w-3" aria-hidden />WhatsApp
                    </a>
                  )}
                </span>
              )}
            </Row>
            <Row label="Email">{s.email}</Row>
            <Row label="GSTIN"><span className="font-mono">{s.gstin}</span></Row>
            <Row label="Drug licence no.">{s.drug_licence_no}</Row>
            <Row label="Credit days">{s.credit_days === null ? "" : `${s.credit_days} days`}</Row>
            <Row label="Address">{s.address}</Row>
            <Row label="Notes">{s.notes}</Row>
            <Row label="Received value">{inr(s.received_value)}</Row>
          </dl>

          {loading && !detail && (
            <div className="space-y-2" aria-label="Loading supplier history"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
          )}
          {error && (
            <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">
              <span>{error}</span>
              <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
            </div>
          )}

          {detail && (
            <div className="space-y-5">
              <section aria-labelledby="sup-orders">
                <div className="flex items-center justify-between">
                  <h3 id="sup-orders" className="font-heading font-semibold text-sm">Recent orders</h3>
                  <Link to="/admin/pharmacy/purchase-orders" className="text-xs text-primary hover:underline">All purchase orders</Link>
                </div>
                {detail.recent_pos.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2">No orders yet.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {detail.recent_pos.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <Link to="/admin/pharmacy/purchase-orders" className="font-medium text-primary hover:underline">{p.po_number}</Link>
                        <span className="text-muted-foreground">{fmtDate(p.order_date)}</span>
                        <Badge variant="outline">{PO_STATUS_LABEL[p.status] ?? p.status}</Badge>
                        <span className="tabular-nums">{inr(p.value)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="sup-receipts">
                <h3 id="sup-receipts" className="font-heading font-semibold text-sm">Recent receipts</h3>
                {detail.recent_grns.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2">No receipts yet.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {detail.recent_grns.map((g) => (
                      <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <span className="font-medium">{g.grn_number}</span>
                        <span className="text-muted-foreground">{fmtDate(g.received_date)}</span>
                        <span>Invoice {g.supplier_invoice_number || "—"}</span>
                        <span className="tabular-nums">{inr(g.value)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="sup-prices">
                <h3 id="sup-prices" className="font-heading font-semibold text-sm">Price history</h3>
                {detail.item_prices.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2">No purchase prices recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-muted-foreground">
                          <th className="py-2 pr-3 font-medium">Medicine</th>
                          <th className="py-2 pr-3 font-medium text-right">Last cost</th>
                          <th className="py-2 pr-3 font-medium text-right">Previous</th>
                          <th className="py-2 pr-3 font-medium">Change</th>
                          <th className="py-2 pr-3 font-medium text-right">Last MRP</th>
                          <th className="py-2 font-medium">Last date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.item_prices.map((p) => (
                          <tr key={p.item_id} className="border-b last:border-0">
                            <td className="py-2 pr-3">{p.name}{p.strength ? ` ${p.strength}` : ""}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{inr(p.last_unit_cost)}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{p.previous_unit_cost === null ? "—" : inr(p.previous_unit_cost)}</td>
                            <td className="py-2 pr-3"><PriceChange last={p.last_unit_cost} previous={p.previous_unit_cost} /></td>
                            <td className="py-2 pr-3 text-right tabular-nums">{inr(p.last_mrp)}</td>
                            <td className="py-2">{fmtDate(p.last_date)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate {s.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              You will not be able to raise new purchase orders for this supplier. Open purchase orders and past receipts are kept. You can activate it again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void setActive(false); }}>
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default SupplierDetailDialog;
