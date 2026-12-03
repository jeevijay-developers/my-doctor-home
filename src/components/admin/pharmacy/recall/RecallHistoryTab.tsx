import { Fragment, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchRecallHistory, recallReasonLabel, RECALL_PAGE_SIZE, type RecallHistoryRow } from "@/lib/pharmacy/procurement";
import { downloadCsv } from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { recallHistoryToCsv } from "@/lib/pharmacy/recall";
import { Empty, Pager } from "../inventory/InventoryShared";
import { fmtDateTime, fmtQty } from "../inventory/inventoryFormat";
import { usePagedList } from "../inventory/usePagedList";

const Delivery = ({ row }: { row: RecallHistoryRow }) => {
  if (row.patients_notified === 0) return <span className="text-muted-foreground">No messages</span>;
  const d = row.delivery;
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant="outline" className="border-transparent bg-success/15 text-success">Sent {d.sent}</Badge>
      <Badge variant="outline" className="border-transparent bg-warning/20 text-warning">Waiting {d.waiting}</Badge>
      <Badge variant="outline" className={d.failed > 0 ? "border-transparent bg-destructive/15 text-destructive" : "border-transparent bg-muted text-muted-foreground"}>Failed {d.failed}</Badge>
    </span>
  );
};

interface Props { doctorId: string; enabled: boolean; refreshKey: number }

const RecallHistoryTab = ({ doctorId, enabled, refreshKey }: Props) => {
  const list = usePagedList<RecallHistoryRow>(enabled, "history", refreshKey, (p) => fetchRecallHistory(doctorId, p));
  const [open, setOpen] = useState<string | null>(null);
  const name = (r: RecallHistoryRow) => `${r.item_name}${r.strength ? ` ${r.strength}` : ""}`;
  const noteToggle = (r: RecallHistoryRow) => r.note ? (
    <Button size="sm" variant="ghost" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
      {open === r.id ? "Hide note" : "Show note"}
    </Button>
  ) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <p className="text-sm text-muted-foreground">A permanent record of every recall. Message delivery changes over time, so refresh to see the latest.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={list.retry} disabled={list.loading}><RefreshCw className="h-4 w-4 mr-1" />Refresh</Button>
          <Button size="sm" variant="outline" disabled={list.rows.length === 0} onClick={() => downloadCsv(`recalls-${istDateString()}.csv`, recallHistoryToCsv(list.rows))}>
            <Download className="h-4 w-4 mr-1" />Export CSV
          </Button>
        </div>
      </div>
      {list.error && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>Could not load recall history: {list.error}</span>
            <Button size="sm" variant="outline" onClick={list.retry}>Retry</Button>
          </AlertDescription>
        </Alert>
      )}
      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>No recalls yet.</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead><TableHead>Medicine</TableHead><TableHead>Batch</TableHead><TableHead>Supplier</TableHead>
                  <TableHead>Reason</TableHead><TableHead className="text-right">Stock zeroed</TableHead><TableHead className="text-right">Sales</TableHead>
                  <TableHead className="text-right">Notified</TableHead><TableHead>Delivery</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((r) => (
                  <Fragment key={r.id}>
                    <TableRow>
                      <TableCell>{fmtDateTime(r.created_at)}</TableCell>
                      <TableCell className="font-medium">{name(r)}</TableCell>
                      <TableCell>{r.batch_number}</TableCell>
                      <TableCell>{r.supplier_name ?? "-"}</TableCell>
                      <TableCell>{recallReasonLabel(r.reason_code)}<div>{noteToggle(r)}</div></TableCell>
                      <TableCell className="text-right">{fmtQty(r.stock_zeroed)}</TableCell>
                      <TableCell className="text-right">{r.sales_count}</TableCell>
                      <TableCell className="text-right">{r.patients_notified}</TableCell>
                      <TableCell><Delivery row={r} /></TableCell>
                    </TableRow>
                    {open === r.id && r.note && (
                      <TableRow><TableCell colSpan={9} className="text-sm bg-muted/40">Note: {r.note}</TableCell></TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((r) => (
              <Card key={r.id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="font-medium">{name(r)}</div>
                  <div>Batch {r.batch_number}, {fmtDateTime(r.created_at)}</div>
                  <div>Reason: {recallReasonLabel(r.reason_code)}</div>
                  <div>Supplier: {r.supplier_name ?? "-"}</div>
                  <div>{fmtQty(r.stock_zeroed)} stock zeroed, {r.sales_count} sales, {r.patients_notified} patients notified</div>
                  <Delivery row={r} />
                  <div>{noteToggle(r)}</div>
                  {open === r.id && r.note && <p className="rounded bg-muted/40 p-2">Note: {r.note}</p>}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
      <Pager page={list.page} total={list.total} loading={list.loading} onPage={list.setPage} pageSize={RECALL_PAGE_SIZE} />
    </div>
  );
};

export default RecallHistoryTab;
