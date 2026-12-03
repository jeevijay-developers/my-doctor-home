import { useEffect, useMemo, useState } from "react";
import { Download, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  batchesToCsv, downloadCsv, fetchBatchesForExport, fetchBatchPage,
  type BatchFilters, type BatchRow, type BatchStatusFilter,
} from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { Empty, ExpiryBadge, Pager } from "./InventoryShared";
import { fmtDate, fmtQty } from "./inventoryFormat";
import { usePagedList } from "./usePagedList";

const STATUS_CHIPS: [BatchStatusFilter, string][] = [["all", "All"], ["expiring", "Expiring within 90 days"], ["critical", "Within 30 days"], ["expired", "Expired"]];

interface Props {
  doctorId: string;
  enabled: boolean;
  refreshKey: number;
  filters: BatchFilters;
  onFilters: (f: BatchFilters) => void;
  /** Name of the item the list is narrowed to, for the chip. */
  itemLabel: string | null;
  canManage: boolean;
  onAdjust: (b: BatchRow) => void;
  onHistory: (b: BatchRow) => void;
  onWriteOff: (b: BatchRow) => void;
}

const BatchesTab = ({ doctorId, enabled, refreshKey, filters, onFilters, itemLabel, canManage, onAdjust, onHistory, onWriteOff }: Props) => {
  const debouncedSearch = useDebouncedValue(filters.search, 300);
  const effective = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
  const key = JSON.stringify(effective);
  const list = usePagedList<BatchRow>(enabled, key, refreshKey, (p) => fetchBatchPage(doctorId, effective, p));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  useEffect(() => setExportError(null), [key]);

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      downloadCsv(`batches-${istDateString()}.csv`, batchesToCsv(await fetchBatchesForExport(doctorId, effective)));
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const actions = (b: BatchRow) => (
    <div className="flex flex-wrap gap-2 justify-end">
      {canManage && <Button size="sm" variant="outline" onClick={() => onAdjust(b)}>Adjust stock</Button>}
      {canManage && b.expiry_status === "expired" && b.stock_qty > 0 && (
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => onWriteOff(b)} aria-label={`Write off ${b.item_name} batch ${b.batch_number}`}>Write off</Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => onHistory(b)}>History</Button>
    </div>
  );

  const when = (b: BatchRow) => b.days_to_expiry < 0 ? `${-b.days_to_expiry} days ago` : b.days_to_expiry === 0 ? "today" : `in ${b.days_to_expiry} days`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Search item or batch" aria-label="Search batches" value={filters.search} onChange={(e) => onFilters({ ...filters, search: e.target.value })} className="max-w-xs" />
        {STATUS_CHIPS.map(([k, label]) => (
          <Button key={k} size="sm" variant={filters.status === k ? "default" : "outline"} aria-pressed={filters.status === k} onClick={() => onFilters({ ...filters, status: k })}>{label}</Button>
        ))}
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={filters.showEmpty} onChange={(e) => onFilters({ ...filters, showEmpty: e.target.checked })} />
          Show empty batches
        </label>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => void exportCsv()} disabled={exporting || list.total === 0}>
          <Download className="h-4 w-4 mr-1" />{exporting ? "Preparing..." : "Export CSV"}
        </Button>
      </div>
      {filters.itemId && (
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1">
            Item: <span className="font-medium">{itemLabel ?? "selected item"}</span>
            <button type="button" aria-label="Show all items" className="ml-1 rounded-full hover:bg-background" onClick={() => onFilters({ ...filters, itemId: null })}><X className="h-3.5 w-3.5" /></button>
          </span>
        </div>
      )}
      {(list.error || exportError) && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>{list.error ? `Could not load batches: ${list.error}` : `Could not export: ${exportError}`}</span>
            {list.error && <Button size="sm" variant="outline" onClick={list.retry}>Try again</Button>}
          </AlertDescription>
        </Alert>
      )}
      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>No batches found.</Empty>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Oldest expiry first, the order stock should be sold in.</p>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">MRP</TableHead>
                  <TableHead>Shelf</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">{b.item_name}{b.strength ? ` ${b.strength}` : ""}</TableCell>
                    <TableCell>{b.batch_number}</TableCell>
                    <TableCell className="space-y-1">
                      <div>{fmtDate(b.expiry_date)} <span className="text-xs text-muted-foreground">({when(b)})</span></div>
                      <ExpiryBadge status={b.expiry_status} />
                    </TableCell>
                    <TableCell className="text-right">{fmtQty(b.stock_qty)}</TableCell>
                    <TableCell className="text-right">{b.mrp}</TableCell>
                    <TableCell>{b.shelf_location ?? "-"}</TableCell>
                    <TableCell>{actions(b)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((b) => (
              <Card key={b.id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="font-medium">{b.item_name}{b.strength ? ` ${b.strength}` : ""}</div>
                  <div>Batch {b.batch_number}, qty {fmtQty(b.stock_qty)}, MRP {b.mrp}</div>
                  <div>Expiry {fmtDate(b.expiry_date)} ({when(b)})</div>
                  <ExpiryBadge status={b.expiry_status} />
                  {b.shelf_location && <div className="text-muted-foreground">Shelf {b.shelf_location}</div>}
                  {actions(b)}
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

export default BatchesTab;
