// Shown after a prescription was dispensed: bill number, total, Print bill, Mark paid (when unpaid), View in Sales.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyLicence } from "@/hooks/usePharmacyLicence";
import { dispensingErrorMessage } from "@/lib/pharmacy/dispensing";
import { fetchSaleDetail, markSalePaid, PAYMENT_LABEL, type SaleDetail } from "@/lib/pharmacy/sales";
import { buildSaleReceiptHtml, printSaleReceipt, saleBillNo, type ReceiptClinic } from "@/lib/pharmacy/saleReceipt";
import PaymentPicker, { paymentArgs, type PayChoice } from "@/components/admin/pharmacy/PaymentPicker";
import { fmtRupees } from "@/components/admin/pharmacy/reports/reportFormat";

interface Props {
  saleId: string;
  onClose: () => void;
}

export default function DispenseDone({ saleId, onClose }: Props) {
  const { profile, can } = useProfile();
  const licence = usePharmacyLicence();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [method, setMethod] = useState<PayChoice>("cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    fetchSaleDetail(saleId).then((d) => { if (!off) setSale(d); }).catch(() => { if (!off) setFailed(true); });
    return () => { off = true; };
  }, [saleId]);

  const clinic: ReceiptClinic = {
    name: profile?.clinic_name || profile?.full_name, address: profile?.address, city: profile?.city, gstin: profile?.gstin,
    phone: profile?.phone, licenceNo: licence.licenceNo, pharmacistReg: licence.pharmacistReg,
  };
  const unpaid = sale?.payment_status === "unpaid";
  const canCollect = unpaid && can("pharmacy.dispense");

  async function collect() {
    const p = paymentArgs(method, reference);
    if (!p.method || !sale) return;
    setBusy(true);
    setError(null);
    try {
      await markSalePaid(sale.id, p.method, p.reference);
      toast.success("Payment recorded.");
      setSale(await fetchSaleDetail(sale.id));
      setCollecting(false);
    } catch (e) {
      setError(dispensingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="dispense-done">
      <div className="flex items-start gap-3 rounded-md border border-success/40 bg-success/10 p-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
        <div className="text-sm">
          <p className="font-medium">Prescription dispensed.</p>
          {!sale && !failed && <p className="text-muted-foreground"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />Loading the bill…</p>}
          {failed && <p className="text-muted-foreground">The sale was recorded. Open it from Sales to print the bill.</p>}
          {sale && (
            <p className="text-muted-foreground">
              Bill {saleBillNo(sale) || saleId.slice(0, 8).toUpperCase()} · {fmtRupees(sale.total_amount)} ·{" "}
              {unpaid ? "Not paid yet (pay later)" : `Paid${sale.payment_method ? ` by ${PAYMENT_LABEL[sale.payment_method] ?? sale.payment_method}` : ""}`}
            </p>
          )}
        </div>
      </div>

      {canCollect && collecting && (
        <div className="space-y-3 rounded-md border p-3">
          <PaymentPicker
            method={method} reference={reference} idPrefix="done-pay" disabled={busy}
            onChange={(m, r) => { setMethod(m === "later" ? "cash" : m); setReference(r); }}
            hideLater
          />
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={() => void collect()} disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button>
            <Button variant="outline" onClick={() => setCollecting(false)} disabled={busy}>Back</Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {canCollect && !collecting && <Button variant="outline" onClick={() => setCollecting(true)}>Mark paid</Button>}
        {sale && <Button variant="outline" onClick={() => printSaleReceipt(buildSaleReceiptHtml(sale, clinic))}>Print bill</Button>}
        <Button variant="outline" asChild><Link to="/admin/pharmacy/sales" onClick={onClose}>View in Sales</Link></Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}
