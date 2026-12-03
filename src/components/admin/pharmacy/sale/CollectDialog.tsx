import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { agingLabel, collectBills, MAX_COLLECT_BILLS, outstandingErrorMessage, type CollectMethod, type OutstandingCustomer } from "@/lib/pharmacy/outstanding";
import { PAYMENT_LABEL } from "@/lib/pharmacy/sales";
import { formatIstDateTime, saleBillNo } from "@/lib/pharmacy/saleReceipt";
import { fmtRupees } from "../reports/reportFormat";

const METHODS: CollectMethod[] = ["cash", "upi", "card"];

interface Props {
  customer: OutstandingCustomer | null;
  onClose: () => void;
  /** Called after bills were settled, so the list can refresh. */
  onCollected: () => void;
}

const CollectDialog = ({ customer, onClose, onCollected }: Props) => {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [method, setMethod] = useState<CollectMethod>("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPicked(new Set((customer?.bills ?? []).slice(0, MAX_COLLECT_BILLS).map((b) => b.id)));
    setMethod("cash"); setError(null); setBusy(false);
  }, [customer]);

  const bills = useMemo(() => customer?.bills ?? [], [customer]);
  const total = useMemo(
    () => Math.round(bills.filter((b) => picked.has(b.id)).reduce((s, b) => s + b.amount, 0) * 100) / 100,
    [bills, picked],
  );
  const atCap = picked.size >= MAX_COLLECT_BILLS;

  const toggle = (id: string, on: boolean) =>
    setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const allOn = picked.size === Math.min(bills.length, MAX_COLLECT_BILLS);
  const toggleAll = () =>
    setPicked(allOn ? new Set() : new Set(bills.slice(0, MAX_COLLECT_BILLS).map((b) => b.id)));

  const submit = async () => {
    if (!customer || busy) return;
    if (picked.size === 0) return setError("Select at least one bill.");
    setBusy(true); setError(null);
    try {
      const ids = bills.filter((b) => picked.has(b.id)).map((b) => b.id);
      const n = await collectBills(ids, method);
      toast.success(`Collected ${fmtRupees(total)} on ${n} bill${n === 1 ? "" : "s"}`);
      onCollected();
      onClose();
    } catch (e) {
      setError(outstandingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!customer} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Collect from {customer?.name}</DialogTitle>
          <DialogDescription>Choose the bills being paid and how the customer is paying.</DialogDescription>
        </DialogHeader>
        {customer && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Bills ({picked.size} of {bills.length} selected)</span>
              <Button type="button" size="sm" variant="ghost" onClick={toggleAll} disabled={busy}>{allOn ? "Clear all" : "Select all"}</Button>
            </div>
            <ul className="divide-y rounded-md border max-h-64 overflow-y-auto">
              {bills.map((b) => {
                const on = picked.has(b.id);
                const no = saleBillNo(b) || "Bill";
                return (
                  <li key={b.id} className="flex items-center gap-3 p-2 text-sm">
                    <Checkbox
                      checked={on}
                      disabled={busy || (!on && atCap)}
                      aria-label={`Select bill ${no}`}
                      onCheckedChange={(v) => toggle(b.id, v === true)}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium">{no}</div>
                      <div className="text-xs text-muted-foreground">{formatIstDateTime(b.created_at)} | {agingLabel(b.days)} old</div>
                    </div>
                    <span className="tabular-nums">{fmtRupees(b.amount)}</span>
                  </li>
                );
              })}
            </ul>
            {bills.length > MAX_COLLECT_BILLS && (
              <p className="text-xs text-muted-foreground">At most {MAX_COLLECT_BILLS} bills can be collected at once. Collect the rest afterwards.</p>
            )}

            <div className="space-y-1.5">
              <p className="text-sm font-medium">Payment method</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Payment method">
                {METHODS.map((m) => (
                  <Button key={m} type="button" size="sm" variant={method === m ? "default" : "outline"} aria-pressed={method === m} onClick={() => setMethod(m)} disabled={busy}>
                    {PAYMENT_LABEL[m]}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                No payment reference is recorded for combined collections. To attach a UPI or card reference, mark each bill paid from its own bill.
              </p>
            </div>

            <p className="text-sm text-right">Selected total: <b className="tabular-nums">{fmtRupees(total)}</b></p>
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button onClick={() => void submit()} disabled={busy || picked.size === 0}>
                {busy && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Collect {fmtRupees(total)}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default CollectDialog;
