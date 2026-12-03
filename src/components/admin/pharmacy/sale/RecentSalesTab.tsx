import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useProfile } from "@/hooks/useProfile";
import { fetchSalesPage, PAYMENT_LABEL, SALES_PAGE_SIZE, type SaleFilters, type SaleListRow, type SaleStatus } from "@/lib/pharmacy/sales";
import { dispensingErrorMessage } from "@/lib/pharmacy/dispensing";
import { defaultRange, validateRange, type RangePreset } from "@/lib/pharmacy/reports";
import { csvCell, downloadCsv } from "@/lib/pharmacy/inventoryList";
import { formatIstDateTime, saleBillNo, type ReceiptClinic } from "@/lib/pharmacy/saleReceipt";
import { Empty, Pager } from "../inventory/InventoryShared";
import { usePagedList } from "../inventory/usePagedList";
import { fmtRupees } from "../reports/reportFormat";
import SaleDetailDialog, { SaleStatusBadge } from "./SaleDetailDialog";

interface Props { active: boolean; focusSaleId: string | null; onFocusHandled: () => void; /** Switches to the Pay later tab (customer view). */ onOpenPayLater?: () => void }

type Preset = Extract<RangePreset, "today" | "last7" | "thisMonth"> | "all";
const PRESETS: { key: Preset; label: string }[] = [
  { key: "today", label: "Today" }, { key: "last7", label: "Last 7 days" }, { key: "thisMonth", label: "This month" }, { key: "all", label: "All time" },
];
const STATUSES: { key: "" | SaleStatus; label: string }[] = [
  { key: "", label: "All" }, { key: "paid", label: "Paid" }, { key: "unpaid", label: "Pay later" }, { key: "refunded", label: "Refunded" },
];

const itemsText = (r: SaleListRow) => {
  const more = r.line_count - (r.items ? r.items.split(",").length : 0);
  return { text: r.items || `${r.line_count} item${r.line_count === 1 ? "" : "s"}`, more: more > 0 && r.items ? more : 0 };
};

const Stat = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="text-lg font-semibold tabular-nums">{children}</div></CardContent></Card>
);

const RecentSalesTab = ({ active, focusSaleId, onFocusHandled, onOpenPayLater }: Props) => {
  const { profile, can } = useProfile();
  const doctorId = profile?.id ?? "";
  const canDispense = can("pharmacy.dispense");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | SaleStatus>("");
  const [preset, setPreset] = useState<Preset | "custom">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [summary, setSummary] = useState({ sum_total: 0, sum_gst: 0, unpaid_count: 0, unpaid_amount: 0 });

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const rangeError = from && to ? validateRange(from, to) : null;
  const filters: SaleFilters = useMemo(() => ({ search, status, from, to }), [search, status, from, to]);
  const key = `${doctorId}|${search}|${status}|${from}|${to}`;
  const keyRef = useRef(key);
  keyRef.current = key;

  const list = usePagedList<SaleListRow>(active && !!doctorId && !rangeError, key, refresh, async (page) => {
    const requested = key;
    const p = await fetchSalesPage(doctorId, filters, page);
    if (requested === keyRef.current) setSummary({ sum_total: p.sum_total, sum_gst: p.sum_gst, unpaid_count: p.unpaid_count, unpaid_amount: p.unpaid_amount });
    return { rows: p.rows, total: p.total };
  });

  // A sale was just recorded: load fresh and open its bill once.
  useEffect(() => {
    if (!focusSaleId || !active) return;
    setRefresh((n) => n + 1);
    setDetailId(focusSaleId);
    onFocusHandled();
  }, [focusSaleId, active, onFocusHandled]);

  const choosePreset = (p: Preset) => {
    setPreset(p);
    if (p === "all") { setFrom(""); setTo(""); return; }
    const r = defaultRange(p);
    setFrom(r.from); setTo(r.to);
  };
  const reset = () => { setSearchInput(""); setSearch(""); setStatus(""); choosePreset("all"); };

  const exportCsv = () => {
    const head = ["Date (IST)", "Bill no", "Customer", "Items", "Payment method", "Status", "Total", "GST"];
    const lines = [head.map(csvCell).join(",")];
    for (const r of list.rows) {
      lines.push([formatIstDateTime(r.created_at), saleBillNo(r), r.patient_name || "Walk-in", r.items ?? "", r.payment_method ? PAYMENT_LABEL[r.payment_method] ?? r.payment_method : "",
        r.payment_status, r.total_amount.toFixed(2), r.gst_amount.toFixed(2)].map(csvCell).join(","));
    }
    downloadCsv("pharmacy-sales.csv", lines.join("\n"));
  };

  const clinic: ReceiptClinic = { name: profile?.clinic_name || profile?.full_name, address: profile?.address, city: profile?.city, gstin: profile?.gstin, phone: profile?.phone };
  const dash = <span className="text-muted-foreground">-</span>;
  const statusCell = (r: SaleListRow) => (
    <span className="inline-flex flex-wrap items-center gap-1">
      <SaleStatusBadge status={r.payment_status} />
      {r.has_returns && <Badge variant="outline" className="text-[10px] px-1.5 py-0">Returned</Badge>}
    </span>
  );
  const itemsCell = (r: SaleListRow) => { const i = itemsText(r); return <>{i.text}{i.more > 0 && <span className="text-muted-foreground"> +{i.more} more</span>}</>; };
  const open = (r: SaleListRow) => setDetailId(r.id);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Bills">{list.total.toLocaleString("en-IN")}</Stat>
        <Stat label="Sales total (GST incl.)">{fmtRupees(summary.sum_total)}</Stat>
        <Stat label="GST">{fmtRupees(summary.sum_gst)}</Stat>
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Pay later</div>
            {summary.unpaid_count > 0 ? (
              <button type="button" className="text-left text-lg font-semibold text-warning underline-offset-2 hover:underline" onClick={() => setStatus("unpaid")}>
                Pay later: {summary.unpaid_count} bill{summary.unpaid_count === 1 ? "" : "s"}, {fmtRupees(summary.unpaid_amount)}
              </button>
            ) : <div className="text-lg font-semibold">Pay later: 0 bills</div>}
            {summary.unpaid_count > 0 && onOpenPayLater && (
              <button type="button" className="mt-1 text-xs text-royal underline-offset-2 hover:underline" onClick={onOpenPayLater}>View by customer</button>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" aria-label="Search sales" placeholder="Search patient, bill no., item or label no." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Status">
            {STATUSES.map((s) => (
              <Button key={s.label} size="sm" variant={status === s.key ? "default" : "outline"} aria-pressed={status === s.key} onClick={() => setStatus(s.key)}>{s.label}</Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Date range">
            {PRESETS.map((p) => (
              <Button key={p.key} size="sm" variant={preset === p.key ? "default" : "outline"} aria-pressed={preset === p.key} onClick={() => choosePreset(p.key)}>{p.label}</Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" className="w-40" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPreset("custom"); }} />
          <span className="text-sm text-muted-foreground">to</span>
          <Input type="date" className="w-40" aria-label="To date" value={to} onChange={(e) => { setTo(e.target.value); setPreset("custom"); }} />
          <Button size="sm" variant="ghost" onClick={reset}>Reset</Button>
          <Button size="sm" variant="outline" className="ml-auto" disabled={list.rows.length === 0} onClick={exportCsv}>Export CSV</Button>
        </div>
        {rangeError && <p className="text-sm text-destructive" role="alert">{rangeError}</p>}
      </div>

      {rangeError ? null : list.error ? (
        <div className="py-6 text-center space-y-2" role="alert">
          <p className="text-sm text-destructive">{dispensingErrorMessage(new Error(list.error))}</p>
          <Button size="sm" variant="outline" onClick={list.retry}>Retry</Button>
        </div>
      ) : list.loading && list.rows.length === 0 ? (
        <div className="space-y-2" aria-label="Loading sales">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : list.rows.length === 0 ? (
        <Empty>No sales match these filters</Empty>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <caption className="sr-only">Sales</caption>
              <TableHeader>
                <TableRow>
                  <TableHead>Date and time</TableHead><TableHead>Bill</TableHead><TableHead>Customer</TableHead><TableHead>Items</TableHead>
                  <TableHead>Payment</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => open(r)}>
                    <TableCell className="whitespace-nowrap">{formatIstDateTime(r.created_at)}</TableCell>
                    <TableCell>{saleBillNo(r) || dash}</TableCell>
                    <TableCell>{r.patient_name || "Walk-in"}</TableCell>
                    <TableCell className="max-w-[16rem]">{itemsCell(r)}</TableCell>
                    <TableCell>{r.payment_method ? PAYMENT_LABEL[r.payment_method] ?? r.payment_method : dash}</TableCell>
                    <TableCell>{statusCell(r)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRupees(r.total_amount)}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" aria-label={`View sale ${saleBillNo(r)}`} onClick={(e) => { e.stopPropagation(); open(r); }}>View</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <div className="md:hidden space-y-2">
            {list.rows.map((r) => (
              <Card key={r.id} role="button" tabIndex={0} className="cursor-pointer" onClick={() => open(r)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(r); } }}>
                <CardContent className="p-3 space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{r.patient_name || "Walk-in"}</span>
                    <span className="font-semibold tabular-nums">{fmtRupees(r.total_amount)}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">{formatIstDateTime(r.created_at)}{saleBillNo(r) ? ` | ${saleBillNo(r)}` : ""}</div>
                  <div className="text-sm">{itemsCell(r)}</div>
                  <div className="flex items-center justify-between text-sm">
                    {statusCell(r)}
                    <span className="text-muted-foreground">{r.payment_method ? PAYMENT_LABEL[r.payment_method] ?? r.payment_method : ""}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {!rangeError && !list.error && <Pager page={list.page} total={list.total} loading={list.loading} onPage={list.setPage} pageSize={SALES_PAGE_SIZE} />}

      <SaleDetailDialog
        saleId={detailId}
        onClose={() => setDetailId(null)}
        canDispense={canDispense}
        clinic={clinic}
        onChanged={() => setRefresh((n) => n + 1)}
      />
    </div>
  );
};

export default RecentSalesTab;
