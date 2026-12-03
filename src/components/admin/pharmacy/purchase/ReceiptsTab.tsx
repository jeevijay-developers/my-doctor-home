import { useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useProfile } from "@/hooks/useProfile";
import { csvCell, downloadCsv } from "@/lib/pharmacy/inventoryList";
import { istDateString } from "@/lib/pharmacy/inventory";
import { fetchGrnPage, GRN_PAGE_SIZE, type GrnListRow } from "@/lib/pharmacy/procurement";
import { Empty, Pager } from "@/components/admin/pharmacy/inventory/InventoryShared";
import { fmtDate, fmtMoney } from "@/components/admin/pharmacy/inventory/inventoryFormat";
import { usePagedList } from "@/components/admin/pharmacy/inventory/usePagedList";

type Preset = "month" | "3months" | "all";
const PRESETS: [Preset, string][] = [["month", "This month"], ["3months", "Last 3 months"], ["all", "All"]];

function presetRange(p: Preset, now: Date = new Date()): { from: string; to: string } {
  const today = istDateString(now);
  if (p === "all") return { from: "", to: "" };
  const [y, m] = today.split("-").map(Number);
  const back = p === "month" ? 0 : 2;
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return { from: d.toISOString().slice(0, 10), to: today };
}

const EXPORT_PAGES_CAP = 200;

const ReceiptsTab = ({ active, refreshKey }: { active: boolean; refreshKey: number }) => {
  const { profile } = useProfile();
  const doctorId = profile?.id ?? "";
  const [search, setSearch] = useState("");
  const [range, setRange] = useState(() => presetRange("all"));
  const [preset, setPreset] = useState<Preset | null>("all");
  const debounced = useDebouncedValue(search, 300);
  const key = useMemo(() => JSON.stringify([debounced, range.from, range.to]), [debounced, range]);
  const latest = useRef(0);
  const list = usePagedList<GrnListRow>(active && !!doctorId, key, refreshKey, async (p) => {
    const id = ++latest.current;
    const r = await fetchGrnPage(doctorId, debounced, range.from, range.to, p);
    if (id === latest.current) setSum(r.sum_value);
    return { rows: r.rows, total: r.total };
  });
  const [sum, setSum] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  useEffect(() => setExportError(null), [key]);

  const pick = (p: Preset) => { setPreset(p); setRange(presetRange(p)); };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const all: GrnListRow[] = [];
      for (let p = 0; p < EXPORT_PAGES_CAP; p++) {
        const r = await fetchGrnPage(doctorId, debounced, range.from, range.to, p);
        all.push(...r.rows);
        if (all.length >= r.total || r.rows.length === 0) break;
      }
      const head = ["GRN no.", "Date", "Supplier", "Supplier invoice no.", "Invoice date", "PO no.", "Lines", "Value at cost"];
      const lines = [head.map(csvCell).join(",")];
      for (const g of all) {
        lines.push([g.grn_number, g.received_date, g.supplier_name, g.supplier_invoice_number ?? "", g.supplier_invoice_date ?? "", g.po_number ?? "", g.line_count, g.value].map(csvCell).join(","));
      }
      downloadCsv(`receipts-${istDateString()}.csv`, lines.join("\r\n"));
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Search GRN, supplier, invoice or PO no." aria-label="Search receipts" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        {PRESETS.map(([k, label]) => (
          <Button key={k} size="sm" variant={preset === k ? "default" : "outline"} aria-pressed={preset === k} onClick={() => pick(k)}>{label}</Button>
        ))}
        <Input type="date" aria-label="From date" value={range.from} max={range.to || undefined} className="w-auto" onChange={(e) => { setPreset(null); setRange((r) => ({ ...r, from: e.target.value })); }} />
        <Input type="date" aria-label="To date" value={range.to} min={range.from || undefined} className="w-auto" onChange={(e) => { setPreset(null); setRange((r) => ({ ...r, to: e.target.value })); }} />
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => void exportCsv()} disabled={exporting || list.total === 0}>
          <Download className="h-4 w-4 mr-1" />{exporting ? "Preparing..." : "Export CSV"}
        </Button>
      </div>

      {(list.error || exportError) && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>{list.error ? `Could not load receipts: ${list.error}` : `Could not export: ${exportError}`}</span>
            {list.error && <Button size="sm" variant="outline" onClick={list.retry}>Retry</Button>}
          </AlertDescription>
        </Alert>
      )}

      {!list.error && (list.total > 0 || !list.loading) && (
        <p className="text-sm text-muted-foreground" data-testid="receipts-summary">
          {list.total.toLocaleString("en-IN")} {list.total === 1 ? "receipt" : "receipts"}, total at cost {fmtMoney(sum)}
        </p>
      )}

      {list.loading && list.rows.length === 0 ? (
        <Empty>Loading...</Empty>
      ) : list.rows.length === 0 && !list.error ? (
        <Empty>No receipts found.</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>GRN no.</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Invoice</TableHead>
                  <TableHead>PO</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead className="text-right">Value at cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="font-medium">{g.grn_number}</TableCell>
                    <TableCell>{fmtDate(g.received_date)}</TableCell>
                    <TableCell>{g.supplier_name}</TableCell>
                    <TableCell>{g.supplier_invoice_number ?? "-"}</TableCell>
                    <TableCell>{g.po_number ?? "No PO"}</TableCell>
                    <TableCell className="text-right">{g.line_count}</TableCell>
                    <TableCell className="text-right">{fmtMoney(g.value)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((g) => (
              <Card key={g.id}>
                <CardContent className="p-3 text-sm space-y-1">
                  <div className="flex justify-between gap-2"><span className="font-medium">{g.grn_number}</span><span>{fmtMoney(g.value)}</span></div>
                  <div>{g.supplier_name}</div>
                  <div className="text-muted-foreground">{fmtDate(g.received_date)} - Invoice {g.supplier_invoice_number ?? "-"} - {g.po_number ?? "No PO"} - {g.line_count} lines</div>
                </CardContent>
              </Card>
            ))}
          </div>
          <Pager page={list.page} total={list.total} loading={list.loading} onPage={list.setPage} pageSize={GRN_PAGE_SIZE} />
        </>
      )}
    </div>
  );
};

export default ReceiptsTab;
