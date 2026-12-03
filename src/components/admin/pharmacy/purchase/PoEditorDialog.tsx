import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { BarcodeLookupError, lookupItemByBarcode } from "@/lib/pharmacy/barcodeLookup";
import { ScanBar, type ScanMessage } from "@/components/admin/pharmacy/scan/ScanBar";
import { searchPharmacyForPrescribing, type RxItem } from "@/lib/pharmacy/rxStock";
import { createPurchaseOrder, procurementIssue, replaceDraftPo, setPoStatus, type PoDetail, type SupplierRow } from "@/lib/pharmacy/procurement";
import { istDayKey } from "@/lib/istDate";
import { NativeSelect } from "../inventory/InventoryShared";
import { inr } from "./poFormat";

export interface EditorLine {
  item_id: string;
  ordered_qty: string;
  unit_cost: string;
  label?: string;
  stock?: number;
}

const itemLabel = (i: { name: string; strength: string | null; form?: string | null }) =>
  [i.name, i.strength].filter(Boolean).join(" ") + (i.form ? ` (${i.form})` : "");
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Merges lines for the same medicine (quantities add up, first cost wins). */
export function mergeLines(lines: EditorLine[]): EditorLine[] {
  const out: EditorLine[] = [];
  for (const l of lines) {
    const hit = l.item_id ? out.find((o) => o.item_id === l.item_id) : undefined;
    if (hit) {
      hit.ordered_qty = String((Number(hit.ordered_qty) || 0) + (Number(l.ordered_qty) || 0));
      if (!hit.unit_cost && l.unit_cost) hit.unit_cost = l.unit_cost;
    } else out.push({ ...l });
  }
  return out;
}

export default function PoEditorDialog({
  open,
  onOpenChange,
  suppliers,
  editing,
  initialLines,
  prefillNote,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  suppliers: SupplierRow[];
  editing: PoDetail | null;
  initialLines?: EditorLine[];
  prefillNote?: string | null;
  onSaved: (poId?: string) => void;
}) {
  const { toast } = useToast();
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const today = istDayKey(new Date());
  const [supplierId, setSupplierId] = useState("");
  const [expected, setExpected] = useState("");
  const [lines, setLines] = useState<EditorLine[]>([]);
  const [scanMsg, setScanMsg] = useState<ScanMessage | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RxItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setScanMsg(null);
    setQuery("");
    setResults([]);
    if (editing) {
      setSupplierId(editing.supplier_id);
      setExpected(editing.expected_date ?? "");
      setLines(
        editing.lines.map((l) => ({
          item_id: l.item_id,
          ordered_qty: String(l.ordered_qty),
          unit_cost: String(l.unit_cost),
          label: itemLabel(l),
        })),
      );
    } else {
      setSupplierId("");
      setExpected("");
      setLines(initialLines ?? []);
    }
    // inputs are read only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Medicine search (debounced, stale-guarded).
  useEffect(() => {
    const q = query.trim();
    if (!open || !doctorId || q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const id = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(() => {
      searchPharmacyForPrescribing(doctorId, q, 8)
        .then((r) => { if (id === searchSeq.current) setResults(r); })
        .catch(() => { if (id === searchSeq.current) setResults([]); })
        .finally(() => { if (id === searchSeq.current) setSearching(false); });
    }, 300);
    return () => clearTimeout(t);
  }, [query, open, doctorId]);

  const addItem = useCallback((item: { id: string; label: string; stock?: number }, add = 1) => {
    setLines((ls) => {
      if (ls.some((l) => l.item_id === item.id)) {
        return ls.map((l) => (l.item_id === item.id ? { ...l, ordered_qty: String((Number(l.ordered_qty) || 0) + add) } : l));
      }
      return [...ls, { item_id: item.id, ordered_qty: String(add), unit_cost: "", label: item.label, stock: item.stock }];
    });
  }, []);

  const handleScan = useCallback(
    async (code: string) => {
      if (!doctorId) return;
      try {
        const found = await lookupItemByBarcode(doctorId, code);
        if (!found) return setScanMsg({ tone: "warn", text: "Barcode not in your catalog" });
        const { item } = found;
        const label = [item.name, item.strength].filter(Boolean).join(" ");
        if (!item.is_active) return setScanMsg({ tone: "warn", text: `${label} is inactive` });
        addItem({ id: item.item_id, label: itemLabel(item), stock: item.sellable_qty });
        setScanMsg({ tone: "ok", text: `Added ${label}` });
      } catch (e) {
        setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
      }
    },
    [doctorId, addItem],
  );
  useBarcodeScanner({ enabled: open, onScan: handleScan });

  const setLine = (i: number, patch: Partial<EditorLine>) => setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const lineValue = (l: EditorLine) => {
    const q = num(l.ordered_qty);
    const c = num(l.unit_cost);
    return q > 0 && c >= 0 ? round2(q * c) : null;
  };
  const total = round2(lines.reduce((s, l) => s + (lineValue(l) ?? 0), 0));

  const validate = (): { ok: true; lines: EditorLine[] } | { ok: false; msg: string } => {
    if (!editing && !supplierId) return { ok: false, msg: "Choose a supplier" };
    if (expected && expected < today) return { ok: false, msg: "The expected date cannot be in the past" };
    const merged = mergeLines(lines);
    if (merged.length === 0) return { ok: false, msg: "Add at least one medicine" };
    if (!merged.every((l) => l.item_id && num(l.ordered_qty) > 0 && num(l.unit_cost) >= 0)) {
      return { ok: false, msg: "Each line needs a quantity above zero and a cost (0 or more)" };
    }
    return { ok: true, lines: merged };
  };

  const submit = async (markSent: boolean) => {
    const v = validate();
    if (v.ok === false) return toast({ title: v.msg, variant: "destructive" });
    const payload = v.lines.map((l) => ({ itemId: l.item_id, qty: num(l.ordered_qty), unitCost: num(l.unit_cost) }));
    setSaving(true);
    try {
      if (editing) {
        await replaceDraftPo(editing.id, payload, expected || null);
        toast({ title: "Draft saved" });
        onOpenChange(false);
        onSaved(editing.id);
      } else {
        const id = await createPurchaseOrder(supplierId, payload, expected || null);
        let title = "Purchase order created";
        if (markSent) {
          try {
            await setPoStatus(id, "sent");
            title = "Purchase order created and marked sent";
          } catch (e) {
            title = `Saved as a draft, but could not mark it sent: ${procurementIssue(e)}`;
          }
        }
        toast({ title });
        onOpenChange(false);
        onSaved(id);
      }
    } catch (e) {
      toast({ title: procurementIssue(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const supplierOptions = suppliers.filter((s) => s.is_active || s.id === supplierId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.po_number}` : "New purchase order"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="po-supplier">Supplier *</Label>
              <NativeSelect id="po-supplier" value={supplierId} disabled={!!editing} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Choose supplier</option>
                {supplierOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="po-expected">Expected date</Label>
              <Input id="po-expected" type="date" min={today} value={expected} onChange={(e) => setExpected(e.target.value)} />
            </div>
          </div>

          {prefillNote && <p role="note" className="text-sm rounded-md bg-muted px-3 py-2">{prefillNote}</p>}
          <ScanBar id="po-scan" label="Scan to add or increase an item" onCode={(c) => void handleScan(c)} message={scanMsg} />

          <div className="space-y-1 relative">
            <Label htmlFor="po-search">Add medicine</Label>
            <Input id="po-search" autoComplete="off" placeholder="Type a medicine name" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query.trim().length >= 2 && (
              <ul className="border rounded-md divide-y max-h-48 overflow-y-auto text-sm" aria-label="Medicine results">
                {results.map((r) => (
                  <li key={r.itemId}>
                    <button
                      type="button"
                      className="w-full text-left p-2 hover:bg-muted flex justify-between gap-2"
                      onClick={() => { addItem({ id: r.itemId, label: itemLabel(r), stock: r.sellableQty }); setQuery(""); setResults([]); }}
                    >
                      <span>{itemLabel(r)}</span>
                      <span className="text-xs text-muted-foreground">In stock: {r.sellableQty}</span>
                    </button>
                  </li>
                ))}
                {!searching && results.length === 0 && <li className="p-2 text-muted-foreground">No matching medicine</li>}
                {searching && <li className="p-2 text-muted-foreground">Searching...</li>}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            {lines.length === 0 && <p className="text-sm text-muted-foreground">No medicines added yet. Search or scan to add one.</p>}
            {lines.map((l, i) => (
              <div key={l.item_id || i} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 sm:col-span-5 text-sm">
                  <span className="font-medium">{l.label ?? l.item_id}</span>
                  {l.stock !== undefined && <span className="ml-2 text-xs text-muted-foreground">In stock: {l.stock}</span>}
                </div>
                <div className="col-span-4 sm:col-span-2 space-y-1">
                  {i === 0 && <Label htmlFor={`po-qty-${i}`}>Qty</Label>}
                  <Input id={`po-qty-${i}`} aria-label={`Quantity for ${l.label ?? "item"}`} inputMode="decimal" value={l.ordered_qty} onChange={(e) => setLine(i, { ordered_qty: e.target.value })} />
                </div>
                <div className="col-span-4 sm:col-span-2 space-y-1">
                  {i === 0 && <Label htmlFor={`po-cost-${i}`}>Unit cost</Label>}
                  <Input id={`po-cost-${i}`} aria-label={`Unit cost for ${l.label ?? "item"}`} inputMode="decimal" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
                </div>
                <div className="col-span-3 sm:col-span-2 text-sm text-right pb-2">{lineValue(l) !== null ? inr(lineValue(l)!) : "-"}</div>
                <div className="col-span-1 pb-1">
                  <Button size="icon" variant="ghost" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}>&times;</Button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
            <span className="text-sm text-muted-foreground">Total at cost: <strong>{inr(total)}</strong></span>
            <div className="flex gap-2">
              {!editing && <Button variant="outline" disabled={saving} onClick={() => void submit(true)}>Save and mark sent</Button>}
              <Button disabled={saving} onClick={() => void submit(false)}>{saving ? "Saving..." : editing ? "Save changes" : "Create order"}</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
