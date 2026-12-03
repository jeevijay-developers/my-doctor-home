import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { downloadCsv, fetchLowStockForReorder, fetchStockForExport, fetchStockPage, reorderPrefill, reorderToCsv, shortfall, type StockFilters, type StockRow } from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { Empty, Pager, Pill } from "./InventoryShared";
import { fmtQty } from "./inventoryFormat";
import { usePagedList } from "./usePagedList";

// Items under their reorder level, lowest stock first. Same rule as the Low stock flag on the Stock tab.
const FILTERS: StockFilters = { search: "", filter: "low", sort: "stock_asc" };

const ReorderTab = ({ doctorId, enabled, refreshKey, canPurchase }: { doctorId: string; enabled: boolean; refreshKey: number; canPurchase: boolean }) => {
  const key = useMemo(() => JSON.stringify(FILTERS), []);
  const list = usePagedList<StockRow>(enabled, key, refreshKey, (p) => fetchStockPage(doctorId, FILTERS, p));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const navigate = useNavigate();
  // Every low-stock item starts ticked; only the ones the user un-ticks are remembered (across pages).
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const toggle = (id: string, on: boolean) =>
    setUnticked((prev) => { const next = new Set(prev); if (on) next.delete(id); else next.add(id); return next; });
  const allOnPageTicked = list.rows.length > 0 && list.rows.every((r) => !unticked.has(r.item_id));
  const togglePage = (on: boolean) =>
    setUnticked((prev) => { const next = new Set(prev); for (const r of list.rows) { if (on) next.delete(r.item_id); else next.add(r.item_id); } return next; });
  const tickedCount = Math.max(0, list.total - unticked.size);

  const createPurchaseOrder = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      const all = await fetchLowStockForReorder(doctorId);
      const prefill = reorderPrefill(all.filter((r) => !unticked.has(r.item_id)));
      if (prefill.lines.length === 0) { setCreateError("Tick at least one item that needs ordering."); return; }
      navigate("/admin/pharmacy/purchase-orders", { state: { prefill } });
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      downloadCsv(`reorder-${istDateString()}.csv`, reorderToCsv(await fetchStockForExport(doctorId, FILTERS)));
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">Items below their reorder level. Set the level and order quantity on the Catalog page.</p>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => void exportCsv()} disabled={exporting || list.total === 0}>
            <Download className="h-4 w-4 mr-1" />{exporting ? "Preparing..." : "Export CSV"}
          </Button>
          {canPurchase && (
            <Button size="sm" onClick={() => void createPurchaseOrder()} disabled={creating || tickedCount === 0}>
              {creating ? "Preparing..." : tickedCount < list.total ? `Create purchase order (${tickedCount})` : "Create purchase order"}
            </Button>
          )}
        </div>
      </div>
      {createError && <Alert variant="destructive"><AlertDescription>{createError}</AlertDescription></Alert>}
      {(list.error || exportError) && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>{list.error ? `Could not load reorder list: ${list.error}` : `Could not export: ${exportError}`}</span>
            {list.error && <Button size="sm" variant="outline" onClick={list.retry}>Try again</Button>}
          </AlertDescription>
        </Alert>
      )}
      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>Nothing needs reordering right now.</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  {canPurchase && <TableHead className="w-10"><Checkbox aria-label="Tick all on this page" checked={allOnPageTicked} onCheckedChange={(v) => togglePage(v === true)} /></TableHead>}
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Current stock</TableHead>
                  <TableHead className="text-right">Reorder level</TableHead>
                  <TableHead className="text-right">Max level</TableHead>
                  <TableHead className="text-right">Shortfall</TableHead>
                  <TableHead className="text-right">Suggested reorder qty</TableHead>
                  <TableHead className="text-right">Expiring in 90 days</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((r) => (
                  <TableRow key={r.item_id}>
                    {canPurchase && <TableCell><Checkbox aria-label={`Include ${r.name} in purchase order`} checked={!unticked.has(r.item_id)} onCheckedChange={(v) => toggle(r.item_id, v === true)} /></TableCell>}
                    <TableCell className="font-medium">{r.name}{r.strength ? ` ${r.strength}` : ""}{r.sellable_qty === 0 && <Pill tone="danger">Out of stock</Pill>}</TableCell>
                    <TableCell className="text-right">{fmtQty(r.sellable_qty)}</TableCell>
                    <TableCell className="text-right">{fmtQty(r.reorder_level)}</TableCell>
                    <TableCell className="text-right">{r.max_stock_level === null ? "-" : fmtQty(r.max_stock_level)}</TableCell>
                    <TableCell className="text-right">{fmtQty(shortfall(r))}</TableCell>
                    <TableCell className="text-right">{fmtQty(r.suggested_order_qty)}{r.max_stock_level === null && r.reorder_qty <= 0 && <span className="block text-xs text-muted-foreground">no order qty set</span>}</TableCell>
                    <TableCell className={`text-right ${r.expiring_90_qty > 0 ? "text-warning" : ""}`}>{fmtQty(r.expiring_90_qty)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((r) => (
              <Card key={r.item_id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="flex items-start gap-2">
                    {canPurchase && <Checkbox className="mt-0.5" aria-label={`Include ${r.name} in purchase order`} checked={!unticked.has(r.item_id)} onCheckedChange={(v) => toggle(r.item_id, v === true)} />}
                    <div className="font-medium">{r.name}{r.strength ? ` ${r.strength}` : ""}{r.sellable_qty === 0 && <Pill tone="danger">Out of stock</Pill>}</div>
                  </div>
                  <div>Current {fmtQty(r.sellable_qty)} / level {fmtQty(r.reorder_level)}{r.max_stock_level !== null ? ` / max ${fmtQty(r.max_stock_level)}` : ""} (short by {fmtQty(shortfall(r))})</div>
                  <div>Suggested reorder: {fmtQty(r.suggested_order_qty)}</div>
                  {r.expiring_90_qty > 0 && <div className="text-warning">{fmtQty(r.expiring_90_qty)} expiring within 90 days</div>}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
      <Pager page={list.page} total={list.total} loading={list.loading} onPage={list.setPage} />
    </div>
  );
};

export default ReorderTab;
