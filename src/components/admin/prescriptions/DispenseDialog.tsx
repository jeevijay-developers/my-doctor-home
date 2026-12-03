import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronsUpDown } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { formatIstDate } from "@/lib/istDate";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { getPharmacySubstitutes, searchPharmacyForPrescribing, type RxItem } from "@/lib/pharmacy/rxStock";
import { SEARCH_CONFIRM_TEXT, SubstitutesPopover } from "./RxStock";
import { dispensePrescription, dispensingErrorMessage } from "@/lib/pharmacy/dispensing";
import {
  buildSaleLines, defaultQuantity, loadRememberedMatches, normalizeMedicineName, rememberMatches, suggestCatalogMatch,
} from "@/lib/pharmacy/dispenseMatch";

interface CatalogItem {
  id: string;
  name: string;
  brand_name: string | null;
  generic_name: string | null;
  strength: string | null;
  unit_of_measure: string;
}

interface RowState {
  itemId: string | null;
  qty: string;
  skip: boolean;
}

interface DispenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prescriptionId: string;
  medicines: MedicineItem[];
  onDispensed: (saleId: string) => void;
}

const itemLabel = (i: CatalogItem) => `${i.name}${i.strength && !i.name.includes(i.strength) ? ` ${i.strength}` : ""}`;

function ItemPicker({ items, value, onChange }: { items: CatalogItem[]; value: string | null; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = items.find((i) => i.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className="truncate">{selected ? itemLabel(selected) : "Select catalog item"}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search name, brand or generic" />
          <CommandList>
            <CommandEmpty>No matching item.</CommandEmpty>
            <CommandGroup>
              {items.map((i) => (
                <CommandItem
                  key={i.id}
                  value={`${i.name} ${i.brand_name ?? ""} ${i.generic_name ?? ""} ${i.id}`}
                  onSelect={() => { onChange(i.id); setOpen(false); }}
                >
                  <Check className={cn("mr-2 h-4 w-4", i.id === value ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{itemLabel(i)}</span>
                  {i.generic_name && <span className="ml-2 truncate text-xs text-muted-foreground">{i.generic_name}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function DispenseDialog({ open, onOpenChange, prescriptionId, medicines, onDispensed }: DispenseDialogProps) {
  const { profile } = useProfile();
  const clinicId = profile?.id ?? "";
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [stock, setStock] = useState<Record<string, number>>({});
  const [earlier, setEarlier] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<RowState[]>([]);
  const [confirmAgain, setConfirmAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Callers often pass a freshly parsed array each render; reload only when its content changes.
  const medicinesRef = useRef(medicines);
  medicinesRef.current = medicines;
  const medicinesKey = JSON.stringify(medicines);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoaded(false);
    setLoadError(null);
    setConfirmAgain(false);
    setError(null);
    (async () => {
      const [itemsRes, stockRes, salesRes] = await Promise.all([
        supabase.from("pharmacy_items")
          .select("id, name, brand_name, generic_name, strength, unit_of_measure")
          .eq("is_active", true).order("name").limit(3000),
        supabase.from("pharmacy_sellable_batches").select("item_id, stock_qty").limit(20000),
        supabase.from("pharmacy_sales")
          .select("id, created_at").eq("prescription_id", prescriptionId).neq("payment_status", "refunded"),
      ]);
      if (cancelled) return;
      if (itemsRes.error || stockRes.error || salesRes.error) {
        setLoadError("Could not load your pharmacy catalog. Please try again.");
        return;
      }
      const catalog = (itemsRes.data ?? []) as CatalogItem[];
      const totals: Record<string, number> = {};
      for (const b of stockRes.data ?? []) {
        if (b.item_id) totals[b.item_id] = (totals[b.item_id] ?? 0) + Number(b.stock_qty ?? 0);
      }
      const remembered = clinicId ? loadRememberedMatches(clinicId) : {};
      setItems(catalog);
      setStock(totals);
      setEarlier((salesRes.data ?? []).map((s) => formatIstDate(s.created_at)));
      setRows(medicinesRef.current.map((m) => {
        const rememberedId = remembered[normalizeMedicineName(m.name)];
        const match = (rememberedId && catalog.find((c) => c.id === rememberedId)) || suggestCatalogMatch(m.name, catalog);
        return { itemId: match?.id ?? null, qty: String(defaultQuantity(m)), skip: false };
      }));
      setLoaded(true);
    })().catch(() => { if (!cancelled) setLoadError("Could not load your pharmacy catalog. Please try again."); });
    return () => { cancelled = true; };
  }, [open, prescriptionId, medicinesKey, clinicId]);

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // Quantity wanted per item across all active rows, so two rows on one item cannot oversell it.
  const wanted = useMemo(() => {
    const t: Record<string, number> = {};
    rows.forEach((r) => { if (!r.skip && r.itemId) t[r.itemId] = (t[r.itemId] ?? 0) + (Number(r.qty) || 0); });
    return t;
  }, [rows]);

  const lines = buildSaleLines(rows.map((r) => ({ itemId: r.itemId, qty: Number(r.qty), skip: r.skip })));
  const rowProblem = (r: RowState): string | null => {
    if (r.skip || !r.itemId) return null;
    const qty = Number(r.qty);
    if (!(qty > 0)) return "Enter a quantity above zero.";
    const avail = stock[r.itemId] ?? 0;
    if (avail <= 0) return "Out of stock";
    if ((wanted[r.itemId] ?? 0) > avail) return `Only ${avail} available`;
    return null;
  };
  const hasProblem = rows.some((r) => rowProblem(r) !== null);
  const needsConfirm = earlier.length > 0 && !confirmAgain;
  const canSubmit = loaded && !busy && lines.length > 0 && !hasProblem && !needsConfirm;

  const update = (i: number, patch: Partial<RowState>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  // The pharmacist picks an in-stock equivalent for one line; the prescription itself is untouched.
  const swapItem = (i: number, sub: RxItem) => {
    setItems((list) => (list.some((c) => c.id === sub.itemId) ? list : [...list, {
      id: sub.itemId, name: sub.name, brand_name: null, generic_name: sub.genericName, strength: sub.strength, unit_of_measure: "unit",
    }]));
    setStock((st) => (sub.itemId in st ? st : { ...st, [sub.itemId]: sub.sellableQty }));
    update(i, { itemId: sub.itemId });
  };

  async function handleDispense() {
    setBusy(true);
    setError(null);
    try {
      const saleId = await dispensePrescription(prescriptionId, lines);
      if (clinicId) {
        rememberMatches(clinicId, rows.flatMap((r, i) => (!r.skip && r.itemId ? [{ medicineName: medicines[i].name, itemId: r.itemId }] : [])));
      }
      toast.success(`Dispensed. Sale ref ${saleId.slice(0, 8).toUpperCase()}`);
      onDispensed(saleId);
      onOpenChange(false);
    } catch (e) {
      setError(dispensingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Dispense from prescription</DialogTitle>
          <DialogDescription>Match each medicine to an item in your catalog, then confirm the quantities.</DialogDescription>
        </DialogHeader>

        {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        {!loaded && !loadError && <p className="text-sm text-muted-foreground">Loading…</p>}

        {loaded && earlier.length > 0 && (
          <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm space-y-2">
            <p className="font-medium">Already dispensed on {earlier.join(", ")}</p>
            <div className="flex items-center gap-2">
              <Checkbox id="dispense-again" checked={confirmAgain} onCheckedChange={(v) => setConfirmAgain(v === true)} />
              <Label htmlFor="dispense-again">Dispense this prescription again</Label>
            </div>
          </div>
        )}

        {loaded && (
          <div className="space-y-3">
            {medicines.map((m, i) => {
              const row = rows[i];
              if (!row) return null;
              const item = row.itemId ? byId.get(row.itemId) : undefined;
              const problem = rowProblem(row);
              return (
                <div key={i} className={cn("rounded-md border p-3 space-y-2", row.skip && "opacity-60")}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{m.name}{m.strength ? ` ${m.strength}` : ""}</p>
                    <div className="flex items-center gap-2">
                      <Checkbox id={`skip-${i}`} checked={row.skip} onCheckedChange={(v) => update(i, { skip: v === true })} />
                      <Label htmlFor={`skip-${i}`} className="text-xs">Skip this medicine</Label>
                    </div>
                  </div>
                  {!row.skip && (
                    <div className="grid grid-cols-[1fr_7rem] gap-2 items-start">
                      <ItemPicker items={items} value={row.itemId} onChange={(id) => update(i, { itemId: id })} />
                      <div>
                        <Input
                          type="number" min={0} step="any" inputMode="decimal" aria-label={`Quantity for ${m.name}`}
                          value={row.qty} onChange={(e) => update(i, { qty: e.target.value })}
                        />
                        {item && <p className="mt-0.5 text-xs text-muted-foreground">{item.unit_of_measure}</p>}
                      </div>
                    </div>
                  )}
                  {!row.skip && !row.itemId && <p className="text-xs text-muted-foreground">Not matched yet: this medicine will not be dispensed.</p>}
                  {!row.skip && item && (
                    <p className={cn("text-xs", problem ? "text-destructive" : "text-muted-foreground")}>
                      {problem ?? `${stock[item.id] ?? 0} available`}
                    </p>
                  )}
                  {!row.skip && item && normalizeMedicineName(item.name) !== normalizeMedicineName(m.name) && (
                    <p className="text-xs" data-testid={`dispense-record-${i}`}>
                      Prescribed: {m.name}{m.strength ? ` ${m.strength}` : ""}, dispensing: {itemLabel(item)}
                    </p>
                  )}
                  {!row.skip && clinicId && item && problem && (
                    <SubstitutesPopover
                      load={() => getPharmacySubstitutes(clinicId, item.id)}
                      onPick={(sub) => swapItem(i, sub)}
                      triggerLabel="Substitutes"
                      ariaLabel={`Substitutes for ${m.name}`}
                    />
                  )}
                  {!row.skip && clinicId && !row.itemId && (
                    <SubstitutesPopover
                      load={() => searchPharmacyForPrescribing(clinicId, m.name.trim())}
                      onPick={(sub) => swapItem(i, sub)}
                      triggerLabel="Find in stock"
                      ariaLabel={`Find in-stock items for ${m.name}`}
                      title="In-stock items matching the prescribed name"
                      confirmText={SEARCH_CONFIRM_TEXT}
                      emptyText="No in-stock item found for this name."
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground">The total is calculated when you dispense.</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={handleDispense} disabled={!canSubmit}>{busy ? "Dispensing…" : "Dispense"}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default DispenseDialog;
