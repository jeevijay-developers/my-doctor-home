import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { BarcodeLookupError, lookupItemByBarcode } from "@/lib/pharmacy/barcodeLookup";
import { ScanBar, type ScanMessage } from "@/components/admin/pharmacy/scan/ScanBar";
import { NativeSelect } from "@/components/admin/pharmacy/inventory/InventoryShared";
import { fmtMoney } from "@/components/admin/pharmacy/inventory/inventoryFormat";
import { fetchPoDetail, fetchSuppliersOverview, procurementIssue, receiveStock, type SupplierRow } from "@/lib/pharmacy/procurement";
import { invoiceDateIssue, lineIssues, marginPct, shelfIssue, toNum } from "@/lib/pharmacy/receiveRules";
import { istDateString } from "@/lib/pharmacy/inventory";

export interface ReceiveTarget { id: string; supplier_id: string; po_number: string }

interface Props { po: ReceiveTarget | null; onClose: () => void; onDone: () => void }

interface Line {
  key: number;
  poLineId: string | null;
  itemId: string;
  label: string;
  remaining: number | null;
  batch: string; expiry: string; mfg: string; qty: string; cost: string; mrp: string;
  shelf: string; shelfTouched: boolean;
  /** The person has moved on from this line, so its required-field errors may show. */
  touched: boolean;
}
interface ItemOption { id: string; name: string; strength: string | null; form: string; shelf_location?: string | null }

let seq = 0;
const blank = (): Line => ({ key: ++seq, poLineId: null, itemId: "", label: "", remaining: null, batch: "", expiry: "", mfg: "", qty: "", cost: "", mrp: "", shelf: "", shelfTouched: false, touched: false });
const itemLabel = (i: { name: string; strength: string | null; form?: string | null }) =>
  [i.name, i.strength].filter(Boolean).join(" ") + (i.form ? ` (${i.form})` : "");

const ReceiveStockDialog = ({ po, onClose, onDone }: Props) => {
  const { toast } = useToast();
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const today = istDateString();

  const [supplierId, setSupplierId] = useState(po?.supplier_id ?? "");
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [lines, setLines] = useState<Line[]>(po ? [] : [blank()]);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [loading, setLoading] = useState(!!po);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [scanMsg, setScanMsg] = useState<ScanMessage | null>(null);
  const [activeKey, setActiveKey] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const linesRef = useRef<Line[]>(lines);
  linesRef.current = lines;

  // PO mode: prefill from what is still due. No-PO mode: load suppliers and items for the pickers.
  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    if (po) {
      setLoading(true);
      fetchPoDetail(po.id)
        .then((d) => {
          if (cancelled) return;
          const open = d.lines.filter((l) => l.remaining_qty > 0);
          setLines(open.map((l) => ({
            ...blank(), poLineId: l.line_id, itemId: l.item_id, label: itemLabel(l), remaining: l.remaining_qty,
            qty: String(l.remaining_qty), cost: String(l.unit_cost),
          })));
          // Prefill each line's shelf from the catalog (never over what the user already typed).
          const ids = [...new Set(open.map((l) => l.item_id))];
          if (ids.length > 0) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            void Promise.resolve((supabase as any).from("pharmacy_items").select("id, shelf_location").in("id", ids))
              .then((r: { data: { id: string; shelf_location: string | null }[] | null; error: unknown }) => {
                if (cancelled || r.error || !r.data) return;
                const by = new Map(r.data.map((x) => [x.id, x.shelf_location ?? ""]));
                setLines((ls) => ls.map((l) => (l.shelfTouched || l.shelf ? l : { ...l, shelf: by.get(l.itemId) ?? "" })));
              })
              .catch(() => { /* shelf prefill is a convenience only */ });
          }
        })
        .catch((e) => { if (!cancelled) setLoadError(procurementIssue(e)); })
        .finally(() => { if (!cancelled) setLoading(false); });
    } else if (doctorId) {
      fetchSuppliersOverview(doctorId, "", "active")
        .then((s) => { if (!cancelled) setSuppliers(s); })
        .catch((e) => { if (!cancelled) setLoadError(procurementIssue(e)); });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void (supabase as any).from("pharmacy_items").select("id, name, strength, form, shelf_location").eq("is_active", true).order("name")
        .then(({ data, error }: { data: ItemOption[] | null; error: unknown }) => {
          if (cancelled) return;
          if (error) setLoadError("Could not load the medicine list.");
          else setItems(data ?? []);
        });
    }
    return () => { cancelled = true; };
  }, [po, doctorId, nonce]);

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const handleScan = useCallback(async (code: string) => {
    if (!doctorId) return;
    try {
      const found = await lookupItemByBarcode(doctorId, code);
      if (!found) return setScanMsg({ tone: "warn", text: "Barcode not in your catalog" });
      const { item, gs1 } = found;
      const label = [item.name, item.strength].filter(Boolean).join(" ");
      const current = linesRef.current;
      let idx = current.findIndex((l) => l.itemId === item.item_id && !l.batch);
      if (idx < 0) idx = current.findIndex((l) => l.itemId === item.item_id);
      let next = current;
      if (idx < 0) {
        if (po) return setScanMsg({ tone: "warn", text: "Not on this purchase order" });
        if (!item.is_active) return setScanMsg({ tone: "warn", text: `${label} is inactive` });
        const emptyAt = current.findIndex((l) => !l.itemId && !l.batch && !l.expiry && !l.qty);
        const fresh: Line = { ...blank(), itemId: item.item_id, label: itemLabel(item), shelf: (item as { shelf_location?: string | null }).shelf_location ?? "" };
        if (emptyAt >= 0) { next = current.map((l, i) => (i === emptyAt ? { ...fresh, key: l.key } : l)); idx = emptyAt; }
        else { next = [...current, fresh]; idx = current.length; }
      }
      const existing = next[idx];
      const patch: Partial<Line> = {};
      if (gs1?.batch && !existing.batch.trim()) patch.batch = gs1.batch;
      if (gs1?.expiry && !existing.expiry) patch.expiry = gs1.expiry;
      if (gs1?.qty && !existing.poLineId && !existing.qty) patch.qty = String(gs1.qty);
      next = next.map((l, i) => (i === idx ? { ...l, ...patch } : l));
      linesRef.current = next;
      setLines(next);
      setActiveKey(existing.key);
      const filled = patch.batch || patch.expiry ? " - batch/expiry filled from the pack" : "";
      setScanMsg({ tone: "ok", text: `Line ${idx + 1}: ${label}${filled}` });
    } catch (e) {
      setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
    }
  }, [doctorId, po]);
  useBarcodeScanner({ enabled: true, onScan: handleScan });

  const analysed = useMemo(() => lines.map((l) => ({ l, issues: lineIssues(l, today, l.remaining) })), [lines, today]);
  const total = lines.reduce((s, l) => {
    const q = toNum(l.qty), c = toNum(l.cost);
    return q > 0 && c >= 0 ? s + q * c : s;
  }, 0);
  const units = lines.reduce((s, l) => (toNum(l.qty) > 0 ? s + toNum(l.qty) : s), 0);
  const dateIssue = invoiceDateIssue(invoiceDate, today);
  const hasErrors = analysed.some(({ l, issues }) => issues.errors.length > 0 || !l.itemId || !!shelfIssue(l.shelf));

  const receiveAllRemaining = () => setLines((ls) => ls.map((l) => (l.remaining !== null ? { ...l, qty: String(l.remaining) } : l)));

  const submit = async () => {
    setSubmitError(null);
    if (!supplierId) return setSubmitError("Choose a supplier.");
    if (lines.length === 0) return setSubmitError("Add at least one line.");
    if (dateIssue) return setSubmitError(dateIssue);
    if (hasErrors) { setAttempted(true); return setSubmitError("Fix the lines marked with errors first."); }
    setSaving(true);
    try {
      await receiveStock(
        po?.id ?? null, supplierId,
        lines.map((l) => ({
          poLineId: l.poLineId, itemId: l.itemId, qty: toNum(l.qty), unitCost: toNum(l.cost), mrp: toNum(l.mrp),
          batchNumber: l.batch.trim(), expiryDate: l.expiry, manufacturingDate: l.mfg || null, shelfLocation: l.shelf.trim() || null,
        })),
        invoiceNo.trim(), invoiceDate || null,
      );
      toast({ title: "Stock received" });
      onDone();
    } catch (e) {
      setSubmitError(procurementIssue(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{po ? `Receive stock against ${po.po_number}` : "Receive stock without a purchase order"}</DialogTitle>
          <DialogDescription>Enter what actually arrived, with the batch and expiry printed on each pack.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {!po && (
            <div className="space-y-1">
              <Label htmlFor="rcv-supplier">Supplier *</Label>
              <NativeSelect id="rcv-supplier" className="w-full" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Choose supplier</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rcv-inv-no">Supplier invoice no.</Label>
              <Input id="rcv-inv-no" value={invoiceNo} maxLength={60} onChange={(e) => setInvoiceNo(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rcv-inv-date">Invoice date</Label>
              <Input id="rcv-inv-date" type="date" max={today} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              {dateIssue && <p className="text-xs text-destructive">{dateIssue}</p>}
            </div>
          </div>
          {!invoiceNo.trim() && (
            <p className="text-xs text-muted-foreground">
              Enter the supplier invoice number from the bill. Purchase records and duplicate-bill checks need it.
            </p>
          )}

          <ScanBar id="grn-scan" label="Scan a pack to select its line" onCode={(c) => void handleScan(c)} message={scanMsg} />

          {loadError && (
            <Alert variant="destructive">
              <AlertDescription className="flex items-center justify-between gap-2">
                <span>{loadError}</span>
                <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>Try again</Button>
              </AlertDescription>
            </Alert>
          )}
          {loading && <p className="text-sm text-muted-foreground py-4 text-center">Loading order lines...</p>}
          {!loading && po && lines.length === 0 && !loadError && (
            <p className="text-sm text-muted-foreground py-4 text-center">Nothing is left to receive on this order.</p>
          )}

          {po && lines.length > 0 && (
            <Button size="sm" variant="outline" onClick={receiveAllRemaining}>Receive all remaining</Button>
          )}

          {analysed.map(({ l, issues }, i) => {
            const m = marginPct(toNum(l.cost), toNum(l.mrp));
            const showErrors = attempted || l.touched;
            return (
              <Card key={l.key} className={`p-3 space-y-2 ${activeKey === l.key ? "ring-2 ring-royal" : ""}`} data-testid={`rcv-line-${i}`}
                onBlur={(e) => { if (!l.touched && !e.currentTarget.contains(e.relatedTarget as Node | null)) setLine(l.key, { touched: true }); }}>
                <div className="flex items-center justify-between gap-2">
                  {l.poLineId ? (
                    <span className="font-medium text-sm">
                      {l.label}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">{l.remaining} still due</span>
                    </span>
                  ) : (
                    <NativeSelect aria-label={`Medicine for line ${i + 1}`} className="max-w-sm" value={l.itemId}
                      onChange={(e) => {
                        const it = items.find((x) => x.id === e.target.value);
                        setLine(l.key, {
                          itemId: e.target.value, label: it ? itemLabel(it) : "",
                          ...(!l.shelfTouched && !l.shelf.trim() ? { shelf: it?.shelf_location ?? "" } : {}),
                        });
                      }}>
                      <option value="">Choose medicine</option>
                      {items.map((it) => <option key={it.id} value={it.id}>{itemLabel(it)}</option>)}
                    </NativeSelect>
                  )}
                  <Button size="icon" variant="ghost" aria-label={`Remove line ${i + 1}`} title="Remove (did not arrive)"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><X className="h-4 w-4" /></Button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  <Field label="Batch no. *" value={l.batch} onChange={(v) => setLine(l.key, { batch: v })} />
                  <Field label="Expiry *" type="date" value={l.expiry} onChange={(v) => setLine(l.key, { expiry: v })} />
                  <Field label="Manufactured" type="date" max={today} value={l.mfg} onChange={(v) => setLine(l.key, { mfg: v })} />
                  <Field label="Quantity *" numeric value={l.qty} onChange={(v) => setLine(l.key, { qty: v })} />
                  <Field label="Unit cost *" numeric value={l.cost} onChange={(v) => setLine(l.key, { cost: v })} />
                  <Field label="MRP *" numeric value={l.mrp} onChange={(v) => setLine(l.key, { mrp: v })} />
                  <Field label="Shelf / rack" placeholder="A-3" maxLength={40} value={l.shelf} onChange={(v) => setLine(l.key, { shelf: v, shelfTouched: true })} />
                </div>
                <div className="space-y-0.5 text-xs">
                  {m !== null && toNum(l.mrp) >= toNum(l.cost) && <p className="text-muted-foreground">Margin: {m}% of MRP</p>}
                  {shelfIssue(l.shelf) && <p className="text-destructive font-medium">Error: {shelfIssue(l.shelf)}</p>}
                  {issues.errors.filter((t) => showErrors || !issues.pending.includes(t)).map((t) => <p key={t} className="text-destructive font-medium">Error: {t}</p>)}
                  {!showErrors && issues.pending.length > 0 && (
                    <p className="text-muted-foreground">Fill in the batch number, expiry date and MRP printed on the pack.</p>
                  )}
                  {issues.warnings.map((t) => <p key={t} className="text-warning font-medium">Warning: {t}</p>)}
                  {issues.info.map((t) => <p key={t} className="text-muted-foreground">Note: {t}</p>)}
                </div>
              </Card>
            );
          })}

          {!po && (
            <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, blank()])}>Add line</Button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm" data-testid="rcv-totals">
            <span>{lines.length} {lines.length === 1 ? "line" : "lines"}, {units} units</span>
            <span className="font-medium">Total at cost: {fmtMoney(total)}</span>
          </div>

          {submitError && (
            <Alert variant="destructive"><AlertDescription>{submitError}</AlertDescription></Alert>
          )}
          <Button onClick={() => void submit()} disabled={saving || loading || lines.length === 0} className="w-full">
            {saving ? "Receiving..." : `Receive stock (${fmtMoney(total)})`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const Field = ({ label, value, onChange, type, max, numeric, placeholder, maxLength }: { label: string; value: string; onChange: (v: string) => void; type?: string; max?: string; numeric?: boolean; placeholder?: string; maxLength?: number }) => (
  <div className="space-y-1">
    <Label className="text-xs">{label}
      <Input className="mt-1 font-normal" type={type} max={max} placeholder={placeholder} maxLength={maxLength} inputMode={numeric ? "decimal" : undefined} value={value} onChange={(e) => onChange(e.target.value)} />
    </Label>
  </div>
);

export default ReceiveStockDialog;
