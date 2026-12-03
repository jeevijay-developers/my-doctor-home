import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { BarcodeLookupError, lookupItemByBarcode } from "@/lib/pharmacy/barcodeLookup";
import { ScanBar, type ScanMessage } from "@/components/admin/pharmacy/scan/ScanBar";
import { istDayKey } from "@/lib/istDate";
import {
  calculatePoLineTotal,
  calculatePoTotal,
  canCancelPo,
  canReceiveAgainst,
  createPurchaseOrder,
  procurementErrorMessage,
  receiveGrn,
  updatePoStatus,
  validateGrnLine,
  type PharmacyGRNLineInput,
  type PharmacyPOLineInput,
  type PharmacyPoLine,
  type PharmacyPurchaseOrder,
  type PharmacySupplier,
  type PoStatus,
} from "@/lib/pharmacySuppliers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type ItemOption = { id: string; name: string; strength: string | null; form: string };

const STATUS_STYLE: Record<PoStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  sent: "bg-warning/20 text-warning",
  partially_received: "bg-teal/20 text-teal",
  received: "bg-success/20 text-success",
  cancelled: "bg-destructive/20 text-destructive",
};

const STATUS_LABEL: Record<PoStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

const itemLabel = (i: ItemOption) => [i.name, i.strength].filter(Boolean).join(" ") + ` (${i.form})`;
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

// ---------- Create PO ----------

type PoDraftLine = { item_id: string; ordered_qty: string; unit_cost: string };

export const PO_PREFILL_MAX_LINES = 200;
export type PoPrefill = { source: string; lines: { itemId: string; qty: number }[] };

/** Turns the Reorder tab's router-state prefill into draft PO lines, listing what was left out. */
export function buildPrefillLines(prefill: PoPrefill | null | undefined, items: ItemOption[]) {
  const known = new Map(items.map((i) => [i.id, i]));
  const lines: PoDraftLine[] = [];
  let skipped = 0;
  let truncated = false;
  const seen = new Set<string>();
  for (const l of prefill?.lines ?? []) {
    if (!l || typeof l.itemId !== "string" || !known.has(l.itemId) || seen.has(l.itemId)) {
      skipped++;
      continue;
    }
    if (lines.length >= PO_PREFILL_MAX_LINES) {
      truncated = true;
      continue;
    }
    seen.add(l.itemId);
    const qty = Number(l.qty);
    lines.push({ item_id: l.itemId, ordered_qty: qty > 0 ? String(qty) : "", unit_cost: "" });
  }
  return { lines, skipped, truncated };
}

const CreatePoDialog = ({
  open,
  onOpenChange,
  suppliers,
  items,
  onCreated,
  initialLines,
  prefillNote,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  suppliers: PharmacySupplier[];
  items: ItemOption[];
  onCreated: () => void;
  initialLines?: PoDraftLine[];
  prefillNote?: string | null;
}) => {
  const { toast } = useToast();
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const [scanMsg, setScanMsg] = useState<ScanMessage | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [expected, setExpected] = useState("");
  const [lines, setLines] = useState<PoDraftLine[]>([{ item_id: "", ordered_qty: "", unit_cost: "" }]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setSupplierId("");
      setExpected("");
      setLines(initialLines && initialLines.length ? initialLines : [{ item_id: "", ordered_qty: "", unit_cost: "" }]);
      setScanMsg(null);
    }
    // initialLines is read only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleScan = useCallback(
    async (code: string) => {
      if (!doctorId) return;
      try {
        const found = await lookupItemByBarcode(doctorId, code);
        if (!found) return setScanMsg({ tone: "warn", text: "Barcode not in your catalog" });
        const { item } = found;
        const label = [item.name, item.strength].filter(Boolean).join(" ");
        if (!item.is_active) return setScanMsg({ tone: "warn", text: `${label} is inactive` });
        setLines((ls) => {
          if (ls.some((l) => l.item_id === item.item_id)) {
            return ls.map((l) => (l.item_id === item.item_id ? { ...l, ordered_qty: String((Number(l.ordered_qty) || 0) + 1) } : l));
          }
          const fresh = { item_id: item.item_id, ordered_qty: "1", unit_cost: "" };
          const blank = ls.findIndex((l) => !l.item_id && !l.ordered_qty && !l.unit_cost);
          return blank >= 0 ? ls.map((l, i) => (i === blank ? fresh : l)) : [...ls, fresh];
        });
        setScanMsg({ tone: "ok", text: `Added ${label}` });
      } catch (e) {
        setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
      }
    },
    [doctorId],
  );
  useBarcodeScanner({ enabled: open, onScan: handleScan });

  const parsed: PharmacyPOLineInput[] = lines.map((l) => ({
    item_id: l.item_id,
    ordered_qty: num(l.ordered_qty),
    unit_cost: num(l.unit_cost),
  }));
  const valid = parsed.map((l) => l.item_id && l.ordered_qty > 0 && l.unit_cost >= 0);
  const total = calculatePoTotal(parsed.filter((_, i) => valid[i]));

  const setLine = (i: number, patch: Partial<PoDraftLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const submit = async () => {
    if (!supplierId) return toast({ title: "Choose a supplier", variant: "destructive" });
    if (!valid.every(Boolean)) {
      return toast({ title: "Each line needs an item, a quantity above zero and a cost", variant: "destructive" });
    }
    setSaving(true);
    try {
      await createPurchaseOrder(supplierId, parsed, expected || null);
      toast({ title: "Purchase order created" });
      onOpenChange(false);
      onCreated();
    } catch (e) {
      toast({ title: procurementErrorMessage(e as { message?: string }), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Supplier *</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger><SelectValue placeholder="Choose supplier" /></SelectTrigger>
                <SelectContent>
                  {suppliers.filter((s) => s.is_active).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="po-expected">Expected date</Label>
              <Input id="po-expected" type="date" min={istDayKey(new Date())} value={expected} onChange={(e) => setExpected(e.target.value)} />
            </div>
          </div>

          {prefillNote && <p role="note" className="text-sm rounded-md bg-muted px-3 py-2">{prefillNote}</p>}
          <ScanBar id="po-scan" label="Scan to add or increase an item" onCode={(c) => void handleScan(c)} message={scanMsg} />

          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 sm:col-span-6 space-y-1">
                  {i === 0 && <Label>Item</Label>}
                  <Select value={l.item_id} onValueChange={(v) => setLine(i, { item_id: v })}>
                    <SelectTrigger><SelectValue placeholder="Choose item" /></SelectTrigger>
                    <SelectContent>
                      {items.map((it) => <SelectItem key={it.id} value={it.id}>{itemLabel(it)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="col-span-4 sm:col-span-2 space-y-1">
                  {i === 0 && <Label>Qty</Label>}
                  <Input inputMode="decimal" value={l.ordered_qty} onChange={(e) => setLine(i, { ordered_qty: e.target.value })} />
                </div>
                <div className="col-span-4 sm:col-span-2 space-y-1">
                  {i === 0 && <Label>Unit cost</Label>}
                  <Input inputMode="decimal" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
                </div>
                <div className="col-span-3 sm:col-span-1 text-sm text-right pb-2">
                  {valid[i] ? calculatePoLineTotal(parsed[i]).toFixed(2) : "—"}
                </div>
                <div className="col-span-1 pb-1">
                  {lines.length > 1 && (
                    <Button size="icon" variant="ghost" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}>×</Button>
                  )}
                </div>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, { item_id: "", ordered_qty: "", unit_cost: "" }])}>
              Add line
            </Button>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-sm text-muted-foreground">Total: <strong>{total.toFixed(2)}</strong></span>
            <Button onClick={submit} disabled={saving}>{saving ? "Saving..." : "Create order"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

// ---------- Receive GRN ----------

type GrnDraftLine = {
  po_line_id?: string;
  item_id: string;
  batch_number: string;
  expiry_date: string;
  manufacturing_date: string;
  received_qty: string;
  unit_cost: string;
  mrp: string;
};

const blankGrnLine = (): GrnDraftLine => ({
  item_id: "", batch_number: "", expiry_date: "", manufacturing_date: "", received_qty: "", unit_cost: "", mrp: "",
});

// target: a PO to receive against, or null for a direct receipt with no PO.
const GrnDialog = ({
  open,
  onOpenChange,
  po,
  suppliers,
  items,
  onReceived,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  po: PharmacyPurchaseOrder | null;
  suppliers: PharmacySupplier[];
  items: ItemOption[];
  onReceived: () => void;
}) => {
  const { toast } = useToast();
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const [scanMsg, setScanMsg] = useState<ScanMessage | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const linesRef = useRef<GrnDraftLine[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState<GrnDraftLine[]>([blankGrnLine()]);
  const [saving, setSaving] = useState(false);
  const today = istDayKey(new Date());
  linesRef.current = lines;

  useEffect(() => {
    if (!open) return;
    setScanMsg(null);
    setActiveLine(null);
    setSupplierId(po?.supplier_id ?? "");
    if (!po) {
      setLines([blankGrnLine()]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await db
        .from("pharmacy_po_lines")
        .select("id, po_id, item_id, ordered_qty, unit_cost, received_qty")
        .eq("po_id", po.id);
      if (cancelled) return;
      if (error) {
        toast({ title: "Could not load the order lines", variant: "destructive" });
        return;
      }
      const open_ = ((data ?? []) as PharmacyPoLine[]).filter((l) => Number(l.received_qty) < Number(l.ordered_qty));
      setLines(
        open_.length
          ? open_.map((l) => ({
              ...blankGrnLine(),
              po_line_id: l.id,
              item_id: l.item_id,
              received_qty: String(Number(l.ordered_qty) - Number(l.received_qty)),
              unit_cost: String(l.unit_cost),
            }))
          : [blankGrnLine()],
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [open, po, toast]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const setLine = (i: number, patch: Partial<GrnDraftLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  // Scanning a pack selects its line and fills batch/expiry from a GS1 code. Never posts anything.
  const handleScan = useCallback(
    async (code: string) => {
      if (!doctorId) return;
      try {
        const found = await lookupItemByBarcode(doctorId, code);
        if (!found) return setScanMsg({ tone: "warn", text: "Barcode not in your catalog" });
        const { item, gs1 } = found;
        const label = [item.name, item.strength].filter(Boolean).join(" ");
        const current = linesRef.current;
        let idx = current.findIndex((l) => l.item_id === item.item_id && !l.batch_number);
        if (idx < 0) idx = current.findIndex((l) => l.item_id === item.item_id);
        if (idx < 0) {
          if (po) return setScanMsg({ tone: "warn", text: "Not on this purchase order" });
          if (!item.is_active) return setScanMsg({ tone: "warn", text: `${label} is inactive` });
          const blank = current.findIndex((l) => !l.item_id && !l.batch_number && !l.expiry_date && !l.received_qty);
          const fresh: GrnDraftLine = { ...blankGrnLine(), item_id: item.item_id };
          idx = blank >= 0 ? blank : current.length;
          setLines((ls) => (blank >= 0 ? ls.map((l, i) => (i === blank ? fresh : l)) : [...ls, fresh]));
          linesRef.current = blank >= 0 ? current.map((l, i) => (i === blank ? fresh : l)) : [...current, fresh];
        }
        const existing = linesRef.current[idx];
        const patch: Partial<GrnDraftLine> = {};
        if (gs1?.batch && !existing.batch_number.trim()) patch.batch_number = gs1.batch;
        if (gs1?.expiry && !existing.expiry_date) patch.expiry_date = gs1.expiry;
        if (gs1?.qty && !existing.po_line_id && !existing.received_qty) patch.received_qty = String(gs1.qty);
        if (Object.keys(patch).length) setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
        setActiveLine(idx);
        const filled = patch.batch_number || patch.expiry_date ? " - batch/expiry filled from the pack" : "";
        setScanMsg({ tone: "ok", text: `Line ${idx + 1}: ${label}${filled}` });
      } catch (e) {
        setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
      }
    },
    [doctorId, po],
  );
  useBarcodeScanner({ enabled: open, onScan: handleScan });

  const toInput = (l: GrnDraftLine): PharmacyGRNLineInput => ({
    ...(l.po_line_id ? { po_line_id: l.po_line_id } : {}),
    item_id: l.item_id,
    batch_number: l.batch_number,
    expiry_date: l.expiry_date,
    ...(l.manufacturing_date ? { manufacturing_date: l.manufacturing_date } : {}),
    received_qty: num(l.received_qty),
    unit_cost: num(l.unit_cost),
    mrp: num(l.mrp),
  });

  const submit = async () => {
    if (!supplierId) return toast({ title: "Choose a supplier", variant: "destructive" });
    const inputs = lines.map(toInput);
    for (let i = 0; i < inputs.length; i++) {
      const problem = validateGrnLine(inputs[i], today);
      if (problem) return toast({ title: `Line ${i + 1}: ${problem}`, variant: "destructive" });
    }
    setSaving(true);
    try {
      await receiveGrn(po?.id ?? null, supplierId, inputs);
      toast({ title: "Stock received" });
      onOpenChange(false);
      onReceived();
    } catch (e) {
      toast({ title: procurementErrorMessage(e as { message?: string }), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{po ? `Receive against ${po.po_number}` : "Receive stock without a purchase order"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {!po && (
            <div className="space-y-1">
              <Label>Supplier *</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger><SelectValue placeholder="Choose supplier" /></SelectTrigger>
                <SelectContent>
                  {suppliers.filter((s) => s.is_active).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <ScanBar id="grn-scan" label="Scan a pack to select its line" onCode={(c) => void handleScan(c)} message={scanMsg} />

          {lines.map((l, i) => (
            <Card key={i} className={`p-3 space-y-2 ${activeLine === i ? "ring-2 ring-royal" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                {l.po_line_id ? (
                  <span className="font-medium text-sm">{itemById.get(l.item_id) ? itemLabel(itemById.get(l.item_id)!) : "Item"}</span>
                ) : (
                  <Select value={l.item_id} onValueChange={(v) => setLine(i, { item_id: v })}>
                    <SelectTrigger className="max-w-sm"><SelectValue placeholder="Choose item" /></SelectTrigger>
                    <SelectContent>
                      {items.map((it) => <SelectItem key={it.id} value={it.id}>{itemLabel(it)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                {!l.po_line_id && lines.length > 1 && (
                  <Button size="icon" variant="ghost" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}>×</Button>
                )}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Batch no. *</Label>
                  <Input value={l.batch_number} onChange={(e) => setLine(i, { batch_number: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Expiry *</Label>
                  <Input type="date" min={today} value={l.expiry_date} onChange={(e) => setLine(i, { expiry_date: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Manufactured</Label>
                  <Input type="date" max={today} value={l.manufacturing_date} onChange={(e) => setLine(i, { manufacturing_date: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Quantity *</Label>
                  <Input inputMode="decimal" value={l.received_qty} onChange={(e) => setLine(i, { received_qty: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Unit cost *</Label>
                  <Input inputMode="decimal" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">MRP *</Label>
                  <Input inputMode="decimal" value={l.mrp} onChange={(e) => setLine(i, { mrp: e.target.value })} />
                </div>
              </div>
            </Card>
          ))}

          {!po && (
            <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, blankGrnLine()])}>Add line</Button>
          )}
          <Button onClick={submit} disabled={saving} className="w-full">{saving ? "Receiving..." : "Confirm receipt"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

// ---------- Page ----------

const PharmacyPurchaseOrdersPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { isStaff, can } = useProfile();
  const { toast } = useToast();
  const canWrite = !isStaff || can("pharmacy.purchase");
  const location = useLocation();
  const navigate = useNavigate();
  const [prefillLines, setPrefillLines] = useState<PoDraftLine[] | undefined>();
  const [prefillNote, setPrefillNote] = useState<string | null>(null);

  const [pos, setPos] = useState<PharmacyPurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<PharmacySupplier[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [grnOpen, setGrnOpen] = useState(false);
  const [grnPo, setGrnPo] = useState<PharmacyPurchaseOrder | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [poRes, supRes, itemRes] = await Promise.all([
      db.from("pharmacy_purchase_orders")
        .select("id, supplier_id, po_number, status, order_date, expected_date")
        .order("created_at", { ascending: false }),
      db.from("pharmacy_suppliers")
        .select("id, name, contact_person, phone, email, gstin, address, is_active")
        .order("name"),
      db.from("pharmacy_items").select("id, name, strength, form").eq("is_active", true).order("name"),
    ]);
    if (poRes.error || supRes.error || itemRes.error) {
      toast({ title: "Could not load purchase orders", variant: "destructive" });
    }
    setPos((poRes.data ?? []) as PharmacyPurchaseOrder[]);
    setSuppliers((supRes.data ?? []) as PharmacySupplier[]);
    setItems((itemRes.data ?? []) as ItemOption[]);
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  // Reorder tab -> new PO: consume location.state.prefill once, then clear it so a refresh does not reopen it.
  const prefill = (location.state as { prefill?: PoPrefill } | null)?.prefill;
  const consumedPrefill = useRef(false);
  useEffect(() => {
    if (!prefill || consumedPrefill.current || !visible || loading) return;
    consumedPrefill.current = true;
    if (canWrite) {
      const { lines, skipped, truncated } = buildPrefillLines(prefill, items);
      if (lines.length) {
        const notes = [`${lines.length} item${lines.length === 1 ? "" : "s"} added from reorder suggestions. Choose a supplier and fill in the costs.`];
        if (skipped) notes.push(`${skipped} item${skipped === 1 ? " was" : "s were"} left out (not in your active catalog).`);
        if (truncated) notes.push(`Only the first ${PO_PREFILL_MAX_LINES} items were added.`);
        setPrefillLines(lines);
        setPrefillNote(notes.join(" "));
        setCreateOpen(true);
      } else {
        toast({ title: "None of the suggested items are in your active catalog", variant: "destructive" });
      }
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [prefill, visible, loading, canWrite, items, navigate, location.pathname, toast]);

  const supplierName = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">The pharmacy module is not available for your account.</p>
      </div>
    );
  }

  const changeStatus = async (po: PharmacyPurchaseOrder, status: PoStatus) => {
    try {
      await updatePoStatus(po.id, status);
      await load();
    } catch (e) {
      toast({ title: procurementErrorMessage(e as { message?: string }), variant: "destructive" });
    }
  };

  const openReceive = (po: PharmacyPurchaseOrder | null) => {
    setGrnPo(po);
    setGrnOpen(true);
  };

  const actions = (po: PharmacyPurchaseOrder) =>
    canWrite && (
      <div className="flex flex-wrap gap-2 justify-end">
        {po.status === "draft" && (
          <Button size="sm" variant="outline" onClick={() => changeStatus(po, "sent")}>Mark sent</Button>
        )}
        {canReceiveAgainst(po.status) && (
          <Button size="sm" variant="outline" onClick={() => openReceive(po)}>Receive</Button>
        )}
        {canCancelPo(po.status) && (
          <Button size="sm" variant="ghost" onClick={() => changeStatus(po, "cancelled")}>Cancel</Button>
        )}
      </div>
    );

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="font-heading font-bold text-xl text-primary">Purchase Orders</h1>
        {canWrite && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => openReceive(null)}>Receive without PO</Button>
            <Button onClick={() => setCreateOpen(true)}>New purchase order</Button>
          </div>
        )}
      </div>

      <Card className="hidden md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-3">PO number</th>
              <th className="p-3">Supplier</th>
              <th className="p-3">Status</th>
              <th className="p-3">Order date</th>
              <th className="p-3">Expected</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {pos.map((po) => (
              <tr key={po.id} className="border-b last:border-0">
                <td className="p-3 font-medium">{po.po_number}</td>
                <td className="p-3">{supplierName.get(po.supplier_id) ?? "—"}</td>
                <td className="p-3"><Badge className={STATUS_STYLE[po.status]}>{STATUS_LABEL[po.status]}</Badge></td>
                <td className="p-3">{po.order_date}</td>
                <td className="p-3">{po.expected_date ?? "—"}</td>
                <td className="p-3">{actions(po)}</td>
              </tr>
            ))}
            {!loading && pos.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No purchase orders yet.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="md:hidden space-y-2">
        {pos.map((po) => (
          <Card key={po.id} className="p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium">{po.po_number}</span>
              <Badge className={STATUS_STYLE[po.status]}>{STATUS_LABEL[po.status]}</Badge>
            </div>
            <div className="text-sm text-muted-foreground">{supplierName.get(po.supplier_id) ?? "—"} · {po.order_date}</div>
            {actions(po)}
          </Card>
        ))}
        {!loading && pos.length === 0 && (
          <p className="text-center text-sm text-muted-foreground p-6">No purchase orders yet.</p>
        )}
      </div>

      <CreatePoDialog
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) {
            setPrefillLines(undefined);
            setPrefillNote(null);
          }
        }}
        suppliers={suppliers}
        items={items}
        onCreated={load}
        initialLines={prefillLines}
        prefillNote={prefillNote}
      />
      <GrnDialog open={grnOpen} onOpenChange={setGrnOpen} po={grnPo} suppliers={suppliers} items={items} onReceived={load} />
    </div>
  );
};

export default PharmacyPurchaseOrdersPage;
