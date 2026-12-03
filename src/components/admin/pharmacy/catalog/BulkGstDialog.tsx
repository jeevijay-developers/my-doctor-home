import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BULK_LIMIT, catalogErrorMessage, GST_SLABS, setGstRateBulk } from "@/lib/pharmacy/catalogList";
import { istDateString } from "@/lib/pharmacy/inventory";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itemIds: string[];
  onDone: (changed: number, total: number) => void;
}

export default function BulkGstDialog({ open, onOpenChange, itemIds, onDone }: Props) {
  const [rate, setRate] = useState<string>("");
  const [from, setFrom] = useState(istDateString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setRate(""); setFrom(istDateString()); setError(null); }
  }, [open]);

  const submit = async () => {
    if (rate === "") { setError("Choose a GST slab."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) { setError("Pick the date the rate starts."); return; }
    setBusy(true);
    setError(null);
    try {
      const changed = await setGstRateBulk(itemIds, Number(rate), from);
      onDone(changed, itemIds.length);
      onOpenChange(false);
    } catch (e) {
      setError(catalogErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Set GST rate for {itemIds.length} medicine{itemIds.length === 1 ? "" : "s"}</DialogTitle>
          <DialogDescription>
            All or none are changed. Medicines already at this rate are left alone, and earlier rates are kept as history.
          </DialogDescription>
        </DialogHeader>
        {itemIds.length >= BULK_LIMIT && (
          <Alert><AlertDescription>This is the most that can be changed at once ({BULK_LIMIT}). Repeat for the rest afterwards.</AlertDescription></Alert>
        )}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="bulk-gst">GST rate</Label>
            <Select value={rate} onValueChange={setRate}>
              <SelectTrigger id="bulk-gst"><SelectValue placeholder="Choose a slab" /></SelectTrigger>
              <SelectContent>
                {GST_SLABS.map((g) => <SelectItem key={g} value={String(g)}>{g}%</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="bulk-gst-from">Starts on</Label>
            <Input id="bulk-gst-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Applying..." : "Apply rate"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
