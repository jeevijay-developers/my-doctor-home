import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, MessageCircle, Phone, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useProfile } from "@/hooks/useProfile";
import {
  agingLabel, fetchOutstanding, OUTSTANDING_CUSTOMER_LIMIT, outstandingErrorMessage, reminderHref, reminderText,
  type Outstanding, type OutstandingCustomer,
} from "@/lib/pharmacy/outstanding";
import { csvCell, downloadCsv } from "@/lib/pharmacy/inventoryList";
import { formatIstDateTime, saleBillNo, type ReceiptClinic } from "@/lib/pharmacy/saleReceipt";
import { Empty } from "../inventory/InventoryShared";
import { fmtRupees } from "../reports/reportFormat";
import CollectDialog from "./CollectDialog";
import SaleDetailDialog from "./SaleDetailDialog";

interface Props {
  active: boolean;
  /** Reports the number of unpaid bills whenever it is known (for the tab badge). */
  onBillCount?: (n: number) => void;
}

const Stat = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="text-lg font-semibold tabular-nums">{children}</div></CardContent></Card>
);

const AgeBar = ({ data }: { data: Outstanding["aging"] }) => {
  const segs = [
    { key: "d0_7", label: "0-7 days", b: data.d0_7, cls: "bg-success" },
    { key: "d8_30", label: "8-30 days", b: data.d8_30, cls: "bg-warning" },
    { key: "d31_plus", label: "31+ days", b: data.d31_plus, cls: "bg-destructive" },
  ];
  const total = segs.reduce((s, x) => s + x.b.amount, 0);
  return (
    <div className="space-y-2" aria-label="Ageing of unpaid bills">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {total > 0 && segs.map((s) => s.b.amount > 0 && <div key={s.key} className={s.cls} style={{ width: `${(s.b.amount / total) * 100}%` }} />)}
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
        {segs.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${s.cls}`} aria-hidden="true" />
            <span><b>{s.label}:</b> {s.b.count} bill{s.b.count === 1 ? "" : "s"}, {fmtRupees(s.b.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const OutstandingTab = ({ active, onBillCount }: Props) => {
  const { profile, can } = useProfile();
  const doctorId = profile?.id ?? "";
  const canCollect = can("pharmacy.dispense");

  const [data, setData] = useState<Outstanding | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [collecting, setCollecting] = useState<OutstandingCustomer | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const latest = useRef(0);
  const countCb = useRef(onBillCount);
  countCb.current = onBillCount;

  const load = useCallback(async () => {
    if (!doctorId) return;
    const n = ++latest.current;
    setLoading(true);
    try {
      const d = await fetchOutstanding(doctorId);
      if (n !== latest.current) return;
      setData(d); setError(null);
      countCb.current?.(d.bill_count);
    } catch (e) {
      if (n === latest.current) setError(outstandingErrorMessage(e));
    } finally {
      if (n === latest.current) setLoading(false);
    }
  }, [doctorId]);

  useEffect(() => {
    if (active) void load();
    else latest.current++;
  }, [active, load]);

  const customers = useMemo(() => {
    const all = [...(data?.customers ?? [])].sort((a, b) => b.total - a.total);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    const digits = q.replace(/\D/g, "");
    return all.filter((c) => c.name.toLowerCase().includes(q) || (digits.length > 0 && (c.phone ?? "").replace(/\D/g, "").includes(digits)));
  }, [data, query]);

  const toggle = (key: string) => setExpanded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const clinicName = profile?.clinic_name || profile?.full_name || "";
  const clinic: ReceiptClinic = { name: clinicName, address: profile?.address, city: profile?.city, gstin: profile?.gstin, phone: profile?.phone };

  const exportCsv = () => {
    const lines = [["Customer", "Phone", "Bills", "Total", "Oldest (days)"].map(csvCell).join(",")];
    for (const c of customers) lines.push([c.name, c.phone ?? "", c.bill_count, c.total.toFixed(2), c.oldest_days].map(csvCell).join(","));
    downloadCsv("pharmacy-pay-later.csv", lines.join("\n"));
  };

  const phoneCell = (c: OutstandingCustomer) =>
    c.phone ? <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 text-royal hover:underline"><Phone className="h-3 w-3" aria-hidden="true" />{c.phone}</a>
      : <span className="text-muted-foreground">-</span>;

  const actions = (c: OutstandingCustomer) => {
    const href = reminderHref(c.phone, reminderText(clinicName, c));
    return (
      <div className="flex flex-wrap justify-end gap-1.5">
        {href && (
          <Button asChild size="sm" variant="outline">
            <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Remind ${c.name} on WhatsApp`}><MessageCircle className="h-3.5 w-3.5 mr-1" aria-hidden="true" />Remind on WhatsApp</a>
          </Button>
        )}
        {canCollect && <Button size="sm" aria-label={`Collect from ${c.name}`} onClick={() => setCollecting(c)}>Collect</Button>}
      </div>
    );
  };

  const billList = (c: OutstandingCustomer) => (
    <ul className="divide-y rounded-md border bg-background">
      {c.bills.map((b) => (
        <li key={b.id}>
          <button type="button" className="flex w-full items-center justify-between gap-2 p-2 text-left text-sm hover:bg-muted/50" onClick={() => setDetailId(b.id)}>
            <span><b>{saleBillNo(b) || "Bill"}</b> <span className="text-muted-foreground">{formatIstDateTime(b.created_at)} | {agingLabel(b.days)}</span></span>
            <span className="tabular-nums">{fmtRupees(b.amount)}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  const expandBtn = (c: OutstandingCustomer) => {
    const open = expanded.has(c.key);
    return (
      <Button type="button" size="sm" variant="ghost" className="h-7 px-1.5" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} bills of ${c.name}`} onClick={() => toggle(c.key)}>
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </Button>
    );
  };

  let body: React.ReactNode;
  if (error && !data) {
    body = (
      <div className="py-6 text-center space-y-2" role="alert">
        <p className="text-sm text-destructive">{error}</p>
        <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
      </div>
    );
  } else if (!data) {
    body = <div className="space-y-2" aria-label="Loading pay later list">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
  } else if (data.bill_count === 0 && data.customers.length === 0) {
    body = <Empty>Nothing outstanding. Every bill is paid.</Empty>;
  } else {
    body = (
      <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat label="Total outstanding">{fmtRupees(data.total_amount)}</Stat>
          <Stat label="Customers">{data.customer_count.toLocaleString("en-IN")}</Stat>
          <Stat label="Unpaid bills">{data.bill_count.toLocaleString("en-IN")}</Stat>
          <Stat label="Oldest">{agingLabel(data.oldest_days)}</Stat>
        </div>
        <Card><CardContent className="p-3"><AgeBar data={data.aging} /></CardContent></Card>
        {data.truncated && <p className="text-sm text-muted-foreground">Showing the {OUTSTANDING_CUSTOMER_LIMIT} largest balances</p>}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" aria-label="Search customers" placeholder="Search by name or phone" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Button size="sm" variant="outline" disabled={customers.length === 0} onClick={exportCsv}>Export CSV</Button>
        </div>

        {customers.length === 0 ? <Empty>No customers match this search</Empty> : (
          <>
            <Card className="hidden md:block">
              <Table>
                <caption className="sr-only">Customers with unpaid bills</caption>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10"><span className="sr-only">Bills</span></TableHead><TableHead>Customer</TableHead><TableHead>Phone</TableHead>
                    <TableHead className="text-right">Bills</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Oldest</TableHead><TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customers.map((c) => (
                    <Fragment key={c.key}>
                      <TableRow>
                        <TableCell>{expandBtn(c)}</TableCell>
                        <TableCell className="font-medium">{c.name}</TableCell>
                        <TableCell>{phoneCell(c)}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.bill_count}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtRupees(c.total)}</TableCell>
                        <TableCell>{agingLabel(c.oldest_days)}</TableCell>
                        <TableCell>{actions(c)}</TableCell>
                      </TableRow>
                      {expanded.has(c.key) && <TableRow><TableCell /><TableCell colSpan={6}>{billList(c)}</TableCell></TableRow>}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </Card>
            <div className="md:hidden space-y-2">
              {customers.map((c) => (
                <Card key={c.key}>
                  <CardContent className="p-3 space-y-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{c.name}</span>
                      <span className="font-semibold tabular-nums">{fmtRupees(c.total)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      {phoneCell(c)}
                      <span className="text-muted-foreground">{c.bill_count} bill{c.bill_count === 1 ? "" : "s"} | oldest {agingLabel(c.oldest_days)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      {expandBtn(c)}
                      {actions(c)}
                    </div>
                    {expanded.has(c.key) && billList(c)}
                  </CardContent>
                </Card>
              ))}
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className="space-y-4">
      {body}
      <CollectDialog customer={collecting} onClose={() => setCollecting(null)} onCollected={() => void load()} />
      <SaleDetailDialog saleId={detailId} onClose={() => setDetailId(null)} canDispense={canCollect} clinic={clinic} onChanged={() => void load()} />
    </div>
  );
};

export default OutstandingTab;
