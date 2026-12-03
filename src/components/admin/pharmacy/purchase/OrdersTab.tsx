import { useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useProfile } from "@/hooks/useProfile";
import { fetchPoPage, PO_PAGE_SIZE, PO_STATUS_LABEL, procurementIssue, type PoFilter, type PoPage, type PoListRow } from "@/lib/pharmacy/procurement";
import type { SupplierRow } from "@/lib/pharmacy/procurement";
import { Empty, NativeSelect, Pager } from "../inventory/InventoryShared";
import { dmy, inr, monthStartKey, qty, STATUS_TONE } from "./poFormat";

const CHIPS: { value: PoFilter; label: string; count: keyof PoPage["counts"] }[] = [
  { value: "", label: "All", count: "all" },
  { value: "open", label: "Open", count: "open" },
  { value: "draft", label: "Draft", count: "draft" },
  { value: "sent", label: "Sent", count: "sent" },
  { value: "partially_received", label: "Part received", count: "partially_received" },
  { value: "received", label: "Received", count: "received" },
  { value: "cancelled", label: "Closed", count: "cancelled" },
  { value: "overdue", label: "Overdue", count: "overdue" },
];

type Range = "all" | "month" | "3m";
const RANGES: { value: Range; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "3m", label: "Last 3 months" },
  { value: "all", label: "All" },
];

const Progress = ({ row }: { row: PoListRow }) => {
  const pct = row.ordered_qty > 0 ? Math.min(100, Math.round((row.received_qty / row.ordered_qty) * 100)) : 0;
  return (
    <div className="min-w-[8rem]">
      <div className="h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden>
        <div className="h-full bg-teal" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-muted-foreground">{qty(row.received_qty)} of {qty(row.ordered_qty)} received</span>
    </div>
  );
};

const StatusBadge = ({ row }: { row: PoListRow }) => (
  <span className="inline-flex items-center gap-1 flex-wrap">
    <Badge className={STATUS_TONE[row.status]}>{PO_STATUS_LABEL[row.status]}</Badge>
    {row.is_overdue && <Badge className="bg-destructive/20 text-destructive">Overdue</Badge>}
  </span>
);

export default function OrdersTab({
  active,
  refreshKey,
  suppliers,
  onOpen,
}: {
  active: boolean;
  refreshKey: number;
  suppliers: SupplierRow[];
  onOpen: (poId: string) => void;
}) {
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PoFilter>("");
  const [supplierId, setSupplierId] = useState("");
  const [range, setRange] = useState<Range>("all");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PoPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const from = range === "month" ? monthStartKey(0) : range === "3m" ? monthStartKey(2) : "";

  useEffect(() => {
    if (!active || !doctorId) return;
    const id = ++latest.current;
    setLoading(true);
    fetchPoPage(doctorId, { search, status, supplierId, from, to: "" }, page)
      .then((r) => {
        if (id !== latest.current) return;
        setData(r);
        setError(null);
      })
      .catch((e) => {
        if (id === latest.current) setError(procurementIssue(e));
      })
      .finally(() => {
        if (id === latest.current) setLoading(false);
      });
  }, [active, doctorId, search, status, supplierId, from, page, refreshKey, nonce]);

  const counts = data?.counts;
  const rows = data?.rows ?? [];
  const supplierOptions = useMemo(() => suppliers.slice().sort((a, b) => a.name.localeCompare(b.name)), [suppliers]);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };
  const filtered = !!(search || status || supplierId || range !== "all");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2" data-testid="po-summary">
        <Card className="p-3"><p className="text-xs text-muted-foreground">Open orders</p><p className="font-heading font-bold text-lg">{counts ? counts.open : "-"}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">Still to receive (at cost)</p><p className="font-heading font-bold text-lg">{data ? inr(data.open_value) : "-"}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">Overdue</p><p className="font-heading font-bold text-lg">{counts ? counts.overdue : "-"}</p></Card>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {CHIPS.map((c) => (
          <Button
            key={c.label}
            size="sm"
            variant={status === c.value ? "default" : "outline"}
            aria-pressed={status === c.value}
            onClick={() => reset(setStatus)(c.value)}
          >
            {c.label}{counts ? ` (${counts[c.count] ?? 0})` : ""}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <Input
          className="max-w-xs"
          placeholder="Search PO no., supplier or medicine"
          aria-label="Search purchase orders"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <NativeSelect aria-label="Supplier" className="max-w-[14rem]" value={supplierId} onChange={(e) => reset(setSupplierId)(e.target.value)}>
          <option value="">All suppliers</option>
          {supplierOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </NativeSelect>
        <div className="flex gap-1" role="group" aria-label="Order date">
          {RANGES.map((r) => (
            <Button key={r.value} size="sm" variant={range === r.value ? "default" : "outline"} aria-pressed={range === r.value} onClick={() => reset(setRange)(r.value)}>
              {r.label}
            </Button>
          ))}
        </div>
      </div>

      {error ? (
        <Card className="p-4 flex items-center justify-between gap-2" role="alert">
          <span className="text-sm text-destructive">{error}</span>
          <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>Retry</Button>
        </Card>
      ) : loading && !data ? (
        <p className="text-sm text-muted-foreground py-6 text-center">Loading purchase orders...</p>
      ) : rows.length === 0 ? (
        <Empty>{filtered ? "No purchase orders match these filters." : "No purchase orders yet."}</Empty>
      ) : (
        <>
          <Card className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="p-3">PO no.</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3">Ordered</th>
                  <th className="p-3">Expected</th>
                  <th className="p-3 text-right">Lines</th>
                  <th className="p-3 text-right">Value</th>
                  <th className="p-3">Received</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0 cursor-pointer hover:bg-muted/40" onClick={() => onOpen(r.id)}>
                    <td className="p-3 font-medium">
                      <button type="button" className="underline-offset-2 hover:underline text-left" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>{r.po_number}</button>
                    </td>
                    <td className="p-3">{r.supplier_name}</td>
                    <td className="p-3">{dmy(r.order_date)}</td>
                    <td className="p-3">{dmy(r.expected_date)}</td>
                    <td className="p-3 text-right">{r.line_count}</td>
                    <td className="p-3 text-right">{inr(r.ordered_value)}</td>
                    <td className="p-3"><Progress row={r} /></td>
                    <td className="p-3"><StatusBadge row={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="md:hidden space-y-2">
            {rows.map((r) => (
              <Card key={r.id} className="p-3 space-y-2 cursor-pointer" onClick={() => onOpen(r.id)}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{r.po_number}</span>
                  <StatusBadge row={r} />
                </div>
                <div className="text-sm text-muted-foreground">{r.supplier_name} - {dmy(r.order_date)}</div>
                <div className="flex justify-between text-sm">
                  <span>{r.line_count} line{r.line_count === 1 ? "" : "s"}</span>
                  <span>{inr(r.ordered_value)}</span>
                </div>
                {r.expected_date && <div className="text-xs text-muted-foreground">Expected {dmy(r.expected_date)}</div>}
                <Progress row={r} />
              </Card>
            ))}
          </div>
        </>
      )}

      <Pager page={page} total={data?.total ?? 0} loading={loading} onPage={setPage} pageSize={PO_PAGE_SIZE} />
    </div>
  );
}
