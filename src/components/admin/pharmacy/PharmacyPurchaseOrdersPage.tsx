import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { fetchSuppliersOverview, type PoDetail, type SupplierRow } from "@/lib/pharmacy/procurement";
import OrdersTab from "./purchase/OrdersTab";
import PoDetailDialog from "./purchase/PoDetailDialog";
import PoEditorDialog, { type EditorLine } from "./purchase/PoEditorDialog";
import ReceiveStockDialog, { type ReceiveTarget } from "./purchase/ReceiveStockDialog";
import ReceiptsTab from "./purchase/ReceiptsTab";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type ItemOption = { id: string; name: string; strength: string | null; form: string };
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

const itemLabel = (i: ItemOption) => [i.name, i.strength].filter(Boolean).join(" ") + ` (${i.form})`;

const PharmacyPurchaseOrdersPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, isStaff, can } = useProfile();
  const { toast } = useToast();
  const doctorId = profile?.id ?? null;
  const canWrite = !isStaff || can("pharmacy.purchase");
  const location = useLocation();
  const navigate = useNavigate();

  const [tab, setTab] = useState("orders");
  const [refreshKey, setRefreshKey] = useState(0);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [items, setItems] = useState<ItemOption[]>([]);
  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<PoDetail | null>(null);
  const [prefillLines, setPrefillLines] = useState<EditorLine[] | undefined>();
  const [prefillNote, setPrefillNote] = useState<string | null>(null);
  const [receive, setReceive] = useState<{ po: ReceiveTarget | null } | null>(null);

  const bump = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    if (!visible || !doctorId) return;
    let cancelled = false;
    fetchSuppliersOverview(doctorId, "", "")
      .then((s) => { if (!cancelled) setSuppliers(s); })
      .catch(() => { if (!cancelled) toast({ title: "Could not load suppliers", variant: "destructive" }); });
    return () => { cancelled = true; };
  }, [visible, doctorId, refreshKey, toast]);

  // Active items are only needed to validate a Reorder prefill.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    (async () => {
      const { data } = await db.from("pharmacy_items").select("id, name, strength, form").eq("is_active", true).order("name");
      if (cancelled) return;
      setItems((data ?? []) as ItemOption[]);
      setItemsLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [visible]);

  // Reorder tab -> new PO: consume location.state.prefill once, then clear it so a refresh does not reopen it.
  const prefill = (location.state as { prefill?: PoPrefill } | null)?.prefill;
  const consumedPrefill = useRef(false);
  useEffect(() => {
    if (!prefill || consumedPrefill.current || !visible || !itemsLoaded) return;
    consumedPrefill.current = true;
    if (canWrite) {
      const { lines, skipped, truncated } = buildPrefillLines(prefill, items);
      if (lines.length) {
        const byId = new Map(items.map((i) => [i.id, i]));
        const notes = [`${lines.length} item${lines.length === 1 ? "" : "s"} added from reorder suggestions. Choose a supplier and fill in the costs.`];
        if (skipped) notes.push(`${skipped} item${skipped === 1 ? " was" : "s were"} left out (not in your active catalog).`);
        if (truncated) notes.push(`Only the first ${PO_PREFILL_MAX_LINES} items were added.`);
        setEditing(null);
        setPrefillLines(lines.map((l) => ({ ...l, label: itemLabel(byId.get(l.item_id)!) })));
        setPrefillNote(notes.join(" "));
        setEditorOpen(true);
      } else {
        toast({ title: "None of the suggested items are in your active catalog", variant: "destructive" });
      }
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [prefill, visible, itemsLoaded, canWrite, items, navigate, location.pathname, toast]);

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">The pharmacy module is not available for your account.</p>
      </div>
    );
  }

  const openNew = () => {
    setEditing(null);
    setPrefillLines(undefined);
    setPrefillNote(null);
    setEditorOpen(true);
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="font-heading font-bold text-xl text-primary">Purchase Orders</h1>
        {canWrite && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setReceive({ po: null })}>Receive without PO</Button>
            <Button onClick={openNew}>New purchase order</Button>
          </div>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="receipts">Receipts</TabsTrigger>
        </TabsList>
        <TabsContent value="orders" className="mt-4">
          <OrdersTab active={tab === "orders"} refreshKey={refreshKey} suppliers={suppliers} onOpen={setDetailId} />
        </TabsContent>
        <TabsContent value="receipts" className="mt-4">
          <ReceiptsTab active={tab === "receipts"} refreshKey={refreshKey} />
        </TabsContent>
      </Tabs>

      <PoDetailDialog
        poId={detailId}
        canWrite={canWrite}
        onClose={() => setDetailId(null)}
        onChanged={bump}
        onEdit={(po) => {
          setDetailId(null);
          setEditing(po);
          setPrefillLines(undefined);
          setPrefillNote(null);
          setEditorOpen(true);
        }}
        onReceive={(target) => {
          setDetailId(null);
          setReceive({ po: target });
        }}
      />

      <PoEditorDialog
        open={editorOpen}
        onOpenChange={(o) => {
          setEditorOpen(o);
          if (!o) {
            setEditing(null);
            setPrefillLines(undefined);
            setPrefillNote(null);
          }
        }}
        suppliers={suppliers}
        editing={editing}
        initialLines={prefillLines}
        prefillNote={prefillNote}
        onSaved={() => bump()}
      />

      {receive && (
        <ReceiveStockDialog
          po={receive.po}
          onClose={() => setReceive(null)}
          onDone={() => {
            setReceive(null);
            bump();
          }}
        />
      )}
    </div>
  );
};

export default PharmacyPurchaseOrdersPage;
