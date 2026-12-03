import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchMovements, inventoryErrorMessage, type StockMovement } from "@/lib/pharmacy/inventory";
import { movementLabel } from "@/lib/pharmacy/inventoryList";
import { Empty } from "./InventoryShared";
import { fmtDateTime, fmtQty } from "./inventoryFormat";

export interface HistoryTarget { id: string; item_name: string; batch_number: string; stock_qty: number }

const HistoryDialog = ({ batch, onClose }: { batch: HistoryTarget | null; onClose: () => void }) => {
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!batch) return;
    let live = true;
    setMovements([]); setError(null); setLoading(true);
    fetchMovements(batch.id)
      .then((m) => live && setMovements(m))
      .catch((e) => live && setError(inventoryErrorMessage(e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [batch]);

  // Newest first: the newest movement ended at today's stock, and each older one ended where the next began.
  const balances: number[] = [];
  let running = Number(batch?.stock_qty ?? 0);
  for (const m of movements) { balances.push(running); running -= Number(m.qty_delta); }

  return (
    <Dialog open={!!batch} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stock history</DialogTitle>
          <DialogDescription>{batch ? `${batch.item_name}, batch ${batch.batch_number}` : ""}</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {loading ? (
          <Empty>Loading...</Empty>
        ) : movements.length === 0 && !error ? (
          <Empty>No movements recorded.</Empty>
        ) : (
          <ul className="max-h-80 overflow-y-auto divide-y text-sm">
            {movements.map((m, i) => (
              <li key={m.id} className="py-2">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{movementLabel(m.movement_type)}</span>
                  <span className={m.qty_delta < 0 ? "text-destructive" : "text-success"}>{m.qty_delta > 0 ? `+${fmtQty(m.qty_delta)}` : fmtQty(m.qty_delta)}</span>
                </div>
                {m.reason && <div className="text-muted-foreground">{m.reason}</div>}
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{fmtDateTime(m.created_at)}</span>
                  <span>Balance after: {fmtQty(balances[i])}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default HistoryDialog;
