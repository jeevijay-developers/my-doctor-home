import { useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { fetchBatchPage, type BatchFilters, type BatchRow } from "@/lib/pharmacy/inventoryList";
import { Empty, ExpiryBadge, Pager } from "../inventory/InventoryShared";
import { fmtDate, fmtQty } from "../inventory/inventoryFormat";
import { usePagedList } from "../inventory/usePagedList";

type Chip = "stock" | "expiring" | "expired" | "all";
const CHIPS: [Chip, string][] = [["stock", "With stock"], ["expiring", "Expiring soon"], ["expired", "Expired"], ["all", "All"]];

const chipFilters = (chip: Chip): Pick<BatchFilters, "status" | "showEmpty"> =>
  chip === "expiring" ? { status: "expiring", showEmpty: false }
    : chip === "expired" ? { status: "expired", showEmpty: false }
      : chip === "all" ? { status: "all", showEmpty: true }
        : { status: "all", showEmpty: false };

interface Props {
  doctorId: string;
  enabled: boolean;
  refreshKey: number;
  onRecall: (b: BatchRow) => void;
}

const RecallStartTab = ({ doctorId, enabled, refreshKey, onRecall }: Props) => {
  const [search, setSearch] = useState("");
  const [chip, setChip] = useState<Chip>("stock");
  const debounced = useDebouncedValue(search, 300);
  const filters = useMemo<BatchFilters>(() => ({ search: debounced, itemId: null, ...chipFilters(chip) }), [debounced, chip]);
  const key = JSON.stringify(filters);
  const list = usePagedList<BatchRow>(enabled, key, refreshKey, (p) => fetchBatchPage(doctorId, filters, p));

  const name = (b: BatchRow) => `${b.item_name}${b.strength ? ` ${b.strength}` : ""}`;
  const action = (b: BatchRow) => (
    <Button size="sm" variant="outline" className="text-destructive" onClick={() => onRecall(b)} aria-label={`Recall ${name(b)} batch ${b.batch_number}`}>Recall</Button>
  );

  return (
    <div className="space-y-3">
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>A recall is a serious action</AlertTitle>
        <AlertDescription>
          Recalling a batch sets its remaining stock to zero, messages every patient who bought it on WhatsApp
          (the message does not name the medicine) and keeps a permanent record of the recall. It cannot be undone.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Search by medicine or batch number" aria-label="Search batches" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        {CHIPS.map(([k, label]) => (
          <Button key={k} size="sm" variant={chip === k ? "default" : "outline"} aria-pressed={chip === k} onClick={() => setChip(k)}>{label}</Button>
        ))}
      </div>
      {list.error && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>Could not load batches: {list.error}</span>
            <Button size="sm" variant="outline" onClick={list.retry}>Try again</Button>
          </AlertDescription>
        </Alert>
      )}
      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>No batches found.</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead>
                  <TableHead className="text-right">In stock</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">{name(b)}</TableCell>
                    <TableCell>{b.batch_number}</TableCell>
                    <TableCell className="space-y-1"><div>{fmtDate(b.expiry_date)}</div><ExpiryBadge status={b.expiry_status} /></TableCell>
                    <TableCell className="text-right">{fmtQty(b.stock_qty)}</TableCell>
                    <TableCell className="text-right">{action(b)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((b) => (
              <Card key={b.id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="font-medium">{name(b)}</div>
                  <div>Batch {b.batch_number}, {fmtQty(b.stock_qty)} in stock</div>
                  <div>Expiry {fmtDate(b.expiry_date)}</div>
                  <ExpiryBadge status={b.expiry_status} />
                  <div className="pt-1">{action(b)}</div>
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

export default RecallStartTab;
