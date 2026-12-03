import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  downloadCsv, fetchStockForExport, fetchStockPage, stockToCsv,
  type StockFilter, type StockFilters, type StockRow, type StockSort,
} from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { Empty, NativeSelect, Pager, Pill } from "./InventoryShared";
import { fmtDate, fmtMoney, fmtQty } from "./inventoryFormat";
import { usePagedList } from "./usePagedList";

const FILTERS: [StockFilter, string][] = [
  ["onhand", "In stock"], ["all", "All items"], ["low", "Low stock"], ["out", "Out of stock"], ["expiring", "Expiring within 90 days"], ["expired", "Has expired stock"],
];
const SORTS: [StockSort, string][] = [["name", "Name"], ["stock_asc", "Lowest stock first"], ["expiry", "Nearest expiry first"]];

interface Props {
  doctorId: string;
  enabled: boolean;
  refreshKey: number;
  filters: StockFilters;
  onFilters: (f: StockFilters) => void;
  showCost: boolean;
  onViewBatches: (row: StockRow) => void;
}

const StockTab = ({ doctorId, enabled, refreshKey, filters, onFilters, showCost, onViewBatches }: Props) => {
  const debouncedSearch = useDebouncedValue(filters.search, 300);
  const effective = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
  const key = JSON.stringify(effective);
  const list = usePagedList<StockRow>(enabled, key, refreshKey, (p) => fetchStockPage(doctorId, effective, p));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  useEffect(() => setExportError(null), [key]);
  const today = istDateString();

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      downloadCsv(`stock-${today}.csv`, stockToCsv(await fetchStockForExport(doctorId, effective), showCost));
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const badges = (s: StockRow) => (
    <>
      {s.is_out_of_stock ? <Pill tone="danger">Out of stock</Pill> : s.is_low_stock ? <Pill tone="warning">Low stock</Pill> : null}
      {!s.is_active && <Pill tone="muted">Inactive</Pill>}
    </>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Search items" aria-label="Search items" value={filters.search} onChange={(e) => onFilters({ ...filters, search: e.target.value })} className="max-w-xs" />
        <NativeSelect aria-label="Show" value={filters.filter} onChange={(e) => onFilters({ ...filters, filter: e.target.value as StockFilter })}>
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Sort by" value={filters.sort} onChange={(e) => onFilters({ ...filters, sort: e.target.value as StockSort })}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </NativeSelect>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => void exportCsv()} disabled={exporting || list.total === 0}>
          <Download className="h-4 w-4 mr-1" />{exporting ? "Preparing..." : "Export CSV"}
        </Button>
      </div>
      {(list.error || exportError) && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>{list.error ? `Could not load stock: ${list.error}` : `Could not export: ${exportError}`}</span>
            {list.error && <Button size="sm" variant="outline" onClick={list.retry}>Try again</Button>}
          </AlertDescription>
        </Alert>
      )}
      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>{filters.filter === "onhand" && !filters.search ? "No stock yet. Receive a purchase order or import opening stock to see items here." : "No items match."}</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Sellable stock</TableHead>
                  <TableHead className="text-right">Expiring in 90 days</TableHead>
                  <TableHead className="text-right">Expired</TableHead>
                  <TableHead className="text-right">Batches</TableHead>
                  <TableHead>Nearest expiry</TableHead>
                  <TableHead className="text-right">Value (MRP)</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((s) => (
                  <TableRow key={s.item_id}>
                    <TableCell className="font-medium">{s.name}{s.strength ? ` ${s.strength}` : ""}{badges(s)}</TableCell>
                    <TableCell className="text-right">{fmtQty(s.sellable_qty)}{s.reorder_level > 0 && <span className="block text-xs text-muted-foreground">reorder at {fmtQty(s.reorder_level)}</span>}</TableCell>
                    <TableCell className={`text-right ${s.expiring_90_qty > 0 ? "text-warning" : ""}`}>{fmtQty(s.expiring_90_qty)}</TableCell>
                    <TableCell className={`text-right ${s.expired_qty > 0 ? "text-destructive" : ""}`}>{s.expired_qty > 0 ? `${fmtQty(s.expired_qty)} (cannot be sold)` : "0"}</TableCell>
                    <TableCell className="text-right">{s.batch_count}</TableCell>
                    <TableCell>{s.nearest_expiry ? fmtDate(s.nearest_expiry) : "-"}</TableCell>
                    <TableCell className="text-right">{fmtMoney(s.value_mrp)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => onViewBatches(s)} disabled={!s.has_batches} aria-label={`View batches of ${s.name}`}>Batches</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((s) => (
              <Card key={s.item_id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="font-medium">{s.name}{s.strength ? ` ${s.strength}` : ""}{badges(s)}</div>
                  <div>Sellable: {fmtQty(s.sellable_qty)}{s.reorder_level > 0 ? ` (reorder at ${fmtQty(s.reorder_level)})` : ""}</div>
                  {s.expiring_90_qty > 0 && <div className="text-warning">Expiring in 90 days: {fmtQty(s.expiring_90_qty)}</div>}
                  {s.expired_qty > 0 && <div className="text-destructive">Expired: {fmtQty(s.expired_qty)} (cannot be sold)</div>}
                  <div className="text-muted-foreground">{s.batch_count} batches{s.nearest_expiry ? `, nearest expiry ${fmtDate(s.nearest_expiry)}` : ""}, {fmtMoney(s.value_mrp)} at MRP</div>
                  {s.has_batches && <Button size="sm" variant="outline" onClick={() => onViewBatches(s)}>View batches</Button>}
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

export default StockTab;
