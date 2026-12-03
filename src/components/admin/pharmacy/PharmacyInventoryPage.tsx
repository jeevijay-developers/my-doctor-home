import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import {
  adjustStock,
  expiryStatus,
  fetchBatches,
  fetchInventoryItems,
  fetchMovements,
  fetchReorderAlerts,
  inventoryErrorMessage,
  istDateString,
  summarizeStock,
  validateAdjustment,
  type ExpiryStatus,
  type InventoryBatch,
  type InventoryItem,
  type StockMovement,
} from "@/lib/pharmacy/inventory";
import type { ReorderAlertRow } from "@/lib/pharmacy/inventoryTypes";

const fmtDate = (iso: string) =>
  new Date(iso.length <= 10 ? iso + "T00:00:00Z" : iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

const EXPIRY_STYLE: Record<ExpiryStatus, { label: string; className: string }> = {
  expired: { label: "Expired - cannot be sold", className: "bg-destructive text-destructive-foreground" },
  critical: { label: "Expires within 30 days", className: "bg-destructive/15 text-destructive" },
  warning: { label: "Expires within 90 days", className: "bg-warning/20 text-warning" },
  ok: { label: "OK", className: "bg-success/15 text-success" },
};

const ExpiryBadge = ({ status }: { status: ExpiryStatus }) => (
  <Badge variant="outline" className={`border-transparent ${EXPIRY_STYLE[status].className}`}>
    {EXPIRY_STYLE[status].label}
  </Badge>
);

type BatchFilter = "all" | "expiring" | "expired";

const PharmacyInventoryPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, can } = useProfile();
  const doctorId = profile?.id as string | undefined;
  const canManage = can("pharmacy.manage");

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [alerts, setAlerts] = useState<ReorderAlertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stockSearch, setStockSearch] = useState("");
  const [batchSearch, setBatchSearch] = useState("");
  const [filter, setFilter] = useState<BatchFilter>("all");

  const [adjusting, setAdjusting] = useState<InventoryBatch | null>(null);
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [historyFor, setHistoryFor] = useState<InventoryBatch | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movLoading, setMovLoading] = useState(false);
  const [movError, setMovError] = useState<string | null>(null);

  const today = istDateString();
  const itemName = useMemo(() => new Map(items.map((i) => [i.id, i.name])), [items]);

  const load = useCallback(async () => {
    if (!doctorId) return;
    setError(null);
    try {
      const [i, b, a] = await Promise.all([fetchInventoryItems(doctorId), fetchBatches(doctorId), fetchReorderAlerts(doctorId)]);
      setItems(i);
      setBatches(b);
      setAlerts(a);
    } catch (e) {
      setError(inventoryErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [doctorId]);

  useEffect(() => {
    if (visible && doctorId) void load();
  }, [visible, doctorId, load]);

  const summaries = useMemo(() => summarizeStock(items, batches, today), [items, batches, today]);
  const stockRows = summaries.filter((s) => s.item.name.toLowerCase().includes(stockSearch.trim().toLowerCase()));

  const batchRows = batches.filter((b) => {
    const st = expiryStatus(b.expiry_date, today);
    if (filter === "expired" && st !== "expired") return false;
    if (filter === "expiring" && st === "ok") return false;
    if (filter === "expiring" && st === "expired") return false;
    const q = batchSearch.trim().toLowerCase();
    return !q || b.batch_number.toLowerCase().includes(q) || (itemName.get(b.item_id) ?? "").toLowerCase().includes(q);
  });

  const openAdjust = (b: InventoryBatch) => {
    setAdjusting(b);
    setDelta("");
    setReason("");
    setFormError(null);
  };

  const submitAdjust = async () => {
    if (!adjusting) return;
    const d = Number(delta);
    const check = validateAdjustment({ delta: delta.trim() === "" ? NaN : d, reason, currentStock: Number(adjusting.stock_qty) });
    if (!check.ok) {
      setFormError(check.error ?? "Invalid adjustment.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await adjustStock(adjusting.id, d, reason);
      setAdjusting(null);
      await load();
    } catch (e) {
      setFormError(inventoryErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const openHistory = async (b: InventoryBatch) => {
    setHistoryFor(b);
    setMovements([]);
    setMovError(null);
    setMovLoading(true);
    try {
      setMovements(await fetchMovements(b.id));
    } catch (e) {
      setMovError(inventoryErrorMessage(e));
    } finally {
      setMovLoading(false);
    }
  };

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Pharmacy is not available for this account.</p>
      </div>
    );
  }

  const BatchActions = ({ b }: { b: InventoryBatch }) => (
    <div className="flex gap-2">
      {canManage && (
        <Button size="sm" variant="outline" onClick={() => openAdjust(b)}>
          Adjust stock
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => void openHistory(b)}>
        History
      </Button>
    </div>
  );

  const Empty = ({ children }: { children: string }) => (
    <p className="text-sm text-muted-foreground py-6 text-center">{children}</p>
  );
  const Loading = () => <p className="text-sm text-muted-foreground py-6 text-center">Loading...</p>;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Inventory</h1>
        <p className="text-sm text-muted-foreground">Stock levels, batches and expiry. Expired stock cannot be sold.</p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="stock">
        <TabsList>
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="batches">Batches</TabsTrigger>
          <TabsTrigger value="reorder">Reorder</TabsTrigger>
        </TabsList>

        <TabsContent value="stock" className="space-y-3">
          <Input placeholder="Search items" aria-label="Search items" value={stockSearch} onChange={(e) => setStockSearch(e.target.value)} className="max-w-xs" />
          {loading ? (
            <Loading />
          ) : stockRows.length === 0 ? (
            <Empty>No items found.</Empty>
          ) : (
            <>
              <Card className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Sellable stock</TableHead>
                      <TableHead>Expired</TableHead>
                      <TableHead>Batches</TableHead>
                      <TableHead>Nearest expiry</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stockRows.map((s) => (
                      <TableRow key={s.item.id}>
                        <TableCell className="font-medium">
                          {s.item.name} {s.lowStock && <Badge variant="outline" className="ml-2 bg-warning/20 text-warning border-transparent">Low stock</Badge>}
                        </TableCell>
                        <TableCell>{s.sellableQty}</TableCell>
                        <TableCell>{s.expiredQty > 0 ? `${s.expiredQty} (cannot be sold)` : "0"}</TableCell>
                        <TableCell>{s.batchCount}</TableCell>
                        <TableCell>{s.nearestExpiry ? fmtDate(s.nearestExpiry) : "-"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
              <div className="md:hidden space-y-2">
                {stockRows.map((s) => (
                  <Card key={s.item.id}>
                    <CardContent className="p-3 text-sm space-y-1">
                      <div className="font-medium">
                        {s.item.name} {s.lowStock && <Badge variant="outline" className="ml-1 bg-warning/20 text-warning border-transparent">Low stock</Badge>}
                      </div>
                      <div>Sellable: {s.sellableQty}</div>
                      {s.expiredQty > 0 && <div className="text-destructive">Expired: {s.expiredQty} (cannot be sold)</div>}
                      <div className="text-muted-foreground">
                        {s.batchCount} batches{s.nearestExpiry ? `, nearest expiry ${fmtDate(s.nearestExpiry)}` : ""}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="batches" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input placeholder="Search item or batch" aria-label="Search batches" value={batchSearch} onChange={(e) => setBatchSearch(e.target.value)} className="max-w-xs" />
            {(
              [
                ["all", "All"],
                ["expiring", "Expiring <=90d"],
                ["expired", "Expired"],
              ] as const
            ).map(([key, label]) => (
              <Button key={key} size="sm" variant={filter === key ? "default" : "outline"} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {label}
              </Button>
            ))}
          </div>
          {loading ? (
            <Loading />
          ) : batchRows.length === 0 ? (
            <Empty>No batches found.</Empty>
          ) : (
            <>
              <Card className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead>Qty</TableHead>
                      <TableHead>MRP</TableHead>
                      <TableHead>Shelf</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {batchRows.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="font-medium">{itemName.get(b.item_id) ?? "Unknown item"}</TableCell>
                        <TableCell>{b.batch_number}</TableCell>
                        <TableCell className="space-y-1">
                          <div>{fmtDate(b.expiry_date)}</div>
                          <ExpiryBadge status={expiryStatus(b.expiry_date, today)} />
                        </TableCell>
                        <TableCell>{b.stock_qty}</TableCell>
                        <TableCell>{b.mrp}</TableCell>
                        <TableCell>{b.shelf_location ?? "-"}</TableCell>
                        <TableCell>
                          <BatchActions b={b} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
              <div className="md:hidden space-y-2">
                {batchRows.map((b) => (
                  <Card key={b.id}>
                    <CardContent className="p-3 text-sm space-y-1">
                      <div className="font-medium">{itemName.get(b.item_id) ?? "Unknown item"}</div>
                      <div>Batch {b.batch_number}, qty {b.stock_qty}, MRP {b.mrp}</div>
                      <div>Expiry {fmtDate(b.expiry_date)}</div>
                      <ExpiryBadge status={expiryStatus(b.expiry_date, today)} />
                      {b.shelf_location && <div className="text-muted-foreground">Shelf {b.shelf_location}</div>}
                      <BatchActions b={b} />
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="reorder" className="space-y-3">
          {loading ? (
            <Loading />
          ) : alerts.length === 0 ? (
            <Empty>Nothing needs reordering right now.</Empty>
          ) : (
            <>
              <Card className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Current stock</TableHead>
                      <TableHead>Reorder level</TableHead>
                      <TableHead>Suggested reorder qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {alerts.map((a) => (
                      <TableRow key={a.itemId}>
                        <TableCell className="font-medium">{a.itemName}</TableCell>
                        <TableCell>{a.currentStock}</TableCell>
                        <TableCell>{a.reorderLevel}</TableCell>
                        <TableCell>{a.reorderQty}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
              <div className="md:hidden space-y-2">
                {alerts.map((a) => (
                  <Card key={a.itemId}>
                    <CardContent className="p-3 text-sm space-y-1">
                      <div className="font-medium">{a.itemName}</div>
                      <div>Current {a.currentStock} / level {a.reorderLevel}</div>
                      <div>Suggested reorder: {a.reorderQty}</div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={!!adjusting} onOpenChange={(o) => !o && setAdjusting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust stock</DialogTitle>
            <DialogDescription>
              {adjusting ? `${itemName.get(adjusting.item_id) ?? "Item"}, batch ${adjusting.batch_number}. Current stock: ${adjusting.stock_qty}.` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="adj-delta">Change (use - to remove)</Label>
              <Input id="adj-delta" type="number" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="e.g. -5 or 10" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-reason">Reason (required)</Label>
              <Textarea id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
            </div>
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjusting(null)}>
              Cancel
            </Button>
            <Button onClick={() => void submitAdjust()} disabled={saving}>
              {saving ? "Saving..." : "Save adjustment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!historyFor} onOpenChange={(o) => !o && setHistoryFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stock history</DialogTitle>
            <DialogDescription>
              {historyFor ? `${itemName.get(historyFor.item_id) ?? "Item"}, batch ${historyFor.batch_number}` : ""}
            </DialogDescription>
          </DialogHeader>
          {movError && (
            <Alert variant="destructive">
              <AlertDescription>{movError}</AlertDescription>
            </Alert>
          )}
          {movLoading ? (
            <Loading />
          ) : movements.length === 0 && !movError ? (
            <Empty>No movements recorded.</Empty>
          ) : (
            <ul className="max-h-80 overflow-y-auto divide-y text-sm">
              {movements.map((m) => (
                <li key={m.id} className="py-2">
                  <div className="flex justify-between">
                    <span className="font-medium">{m.movement_type.replace(/_/g, " ")}</span>
                    <span className={m.qty_delta < 0 ? "text-destructive" : "text-success"}>
                      {m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}
                    </span>
                  </div>
                  {m.reason && <div className="text-muted-foreground">{m.reason}</div>}
                  <div className="text-xs text-muted-foreground">{fmtDateTime(m.created_at)}</div>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PharmacyInventoryPage;
