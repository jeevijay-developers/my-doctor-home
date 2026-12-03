import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adjustStock, inventoryErrorMessage, validateAdjustment } from "@/lib/pharmacy/inventory";
import { ADJUST_REASONS, buildAdjustReason, deltaFromCount, type AdjustReason } from "@/lib/pharmacy/inventoryList";
import { NativeSelect } from "./InventoryShared";
import { fmtQty } from "./inventoryFormat";

export interface AdjustTarget { id: string; item_name: string; batch_number: string; stock_qty: number }

type Mode = "change" | "count";

const AdjustDialog = ({ batch, onClose, onDone }: { batch: AdjustTarget | null; onClose: () => void; onDone: () => void }) => {
  const [mode, setMode] = useState<Mode>("change");
  const [qty, setQty] = useState("");
  const [preset, setPreset] = useState<AdjustReason>("Stock count correction");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (batch) { setMode("change"); setQty(""); setPreset("Stock count correction"); setNote(""); setError(null); }
  }, [batch]);

  if (!batch) return null;
  const current = Number(batch.stock_qty);
  const entered = qty.trim() === "" ? NaN : Number(qty);
  const delta = mode === "count" ? (Number.isFinite(entered) && entered >= 0 ? deltaFromCount(current, entered) : NaN) : entered;
  const preview = Number.isFinite(delta) ? current + delta : null;

  const submit = async () => {
    if (mode === "count" && !(Number.isFinite(entered) && entered >= 0)) { setError("Enter the quantity you counted (0 or more)."); return; }
    if (mode === "count" && delta === 0) { setError("The counted quantity matches the system, so there is nothing to adjust."); return; }
    const why = buildAdjustReason(preset, note);
    if (!why.ok) { setError(why.error ?? "Invalid reason."); return; }
    const check = validateAdjustment({ delta, reason: why.reason, currentStock: current });
    if (!check.ok) { setError(check.error ?? "Invalid adjustment."); return; }
    setSaving(true);
    setError(null);
    try {
      await adjustStock(batch.id, delta, why.reason);
      onDone();
    } catch (e) {
      setError(inventoryErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>{`${batch.item_name}, batch ${batch.batch_number}. Current stock: ${fmtQty(current)}.`}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="inline-flex rounded-md border p-0.5 text-sm" role="group" aria-label="Adjustment type">
            {([["change", "Add or remove"], ["count", "I counted the shelf"]] as const).map(([m, label]) => (
              <Button key={m} type="button" size="sm" variant={mode === m ? "default" : "ghost"} aria-pressed={mode === m} onClick={() => { setMode(m); setQty(""); setError(null); }}>
                {label}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor="adj-qty">{mode === "count" ? "Counted quantity" : "Change (use - to remove)"}</Label>
            <Input id="adj-qty" type="number" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={mode === "count" ? "e.g. 42" : "e.g. -5 or 10"} />
            {preview !== null && delta !== 0 && (
              <p className="text-xs text-muted-foreground">
                {delta > 0 ? "Adds" : "Removes"} {fmtQty(Math.abs(delta))}. New stock: <span className="font-medium text-foreground">{fmtQty(preview)}</span>
              </p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="adj-reason">Reason</Label>
            <NativeSelect id="adj-reason" className="w-full" value={preset} onChange={(e) => setPreset(e.target.value as AdjustReason)}>
              {ADJUST_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="adj-note">{preset === "Other" ? "Describe the reason (required)" : "Note (optional)"}</Label>
            <Textarea id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={150} rows={2} />
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={saving}>{saving ? "Saving..." : "Save adjustment"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdjustDialog;
