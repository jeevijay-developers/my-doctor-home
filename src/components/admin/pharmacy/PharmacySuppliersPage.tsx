import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, MessageCircle, Phone, Plus, Search, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { whatsappNumber } from "@/lib/pharmacySuppliers";
import { fetchSuppliersOverview, procurementIssue, type SupplierRow } from "@/lib/pharmacy/procurement";
import { csvCell, downloadCsv } from "@/lib/pharmacy/inventoryList";
import SupplierDetailDialog from "./suppliers/SupplierDetailDialog";
import SupplierFormDialog from "./suppliers/SupplierFormDialog";
import { asError, fmtDate, inr } from "./suppliers/format";

type Status = "" | "active" | "inactive";
const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const PhoneLinks = ({ s }: { s: SupplierRow }) => {
  if (!s.phone) return <span className="text-muted-foreground">—</span>;
  const wa = whatsappNumber(s.phone);
  return (
    <span className="inline-flex items-center gap-2">
      <a href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} onClick={(e) => e.stopPropagation()}
        className="inline-flex items-center gap-1 text-primary hover:underline" aria-label={`Call ${s.name}`}>
        <Phone className="h-3 w-3" aria-hidden />{s.phone}
      </a>
      {wa && (
        <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
          className="text-success" aria-label={`WhatsApp ${s.name}`}>
          <MessageCircle className="h-4 w-4" aria-hidden />
        </a>
      )}
    </span>
  );
};

const StatusBadge = ({ active }: { active: boolean }) => (
  <Badge variant={active ? "default" : "secondary"}>{active ? "Active" : "Inactive"}</Badge>
);

const Stat = ({ label, value }: { label: string; value: string }) => (
  <Card className="p-3">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="font-heading font-bold text-lg tabular-nums">{value}</div>
  </Card>
);

const PharmacySuppliersPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, isStaff, can } = useProfile();
  const canWrite = !isStaff || can("pharmacy.purchase");
  const doctorId = profile?.id as string | undefined;

  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("");
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setSearch(input), 300);
    return () => clearTimeout(t);
  }, [input]);

  const load = useCallback(async () => {
    if (!doctorId) return;
    const mine = ++seq.current;
    setLoading(true);
    setError("");
    try {
      const data = await fetchSuppliersOverview(doctorId, search, status);
      if (mine === seq.current) setRows(data);
    } catch (e) {
      if (mine === seq.current) setError(procurementIssue(asError(e)));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [doctorId, search, status]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  const totals = useMemo(() => ({
    suppliers: rows.length,
    active: rows.filter((r) => r.is_active).length,
    openPos: rows.reduce((a, r) => a + r.open_po_count, 0),
    received: rows.reduce((a, r) => a + r.received_value, 0),
  }), [rows]);

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">The pharmacy module is not available for your account.</p>
      </div>
    );
  }

  const selected = rows.find((r) => r.id === selectedId) ?? null;
  const filtered = search.trim() !== "" || status !== "";

  const exportCsv = () => {
    const head = ["Supplier", "Contact person", "Phone", "Email", "GSTIN", "Drug licence", "Credit days", "Orders", "Open orders", "Last order", "Last received", "Received value", "Status"];
    const lines = rows.map((r) => [
      r.name, r.contact_person, r.phone, r.email, r.gstin, r.drug_licence_no, r.credit_days, r.po_count,
      r.open_po_count, r.last_order_date, r.last_received_date, r.received_value, r.is_active ? "Active" : "Inactive",
    ].map(csvCell).join(","));
    downloadCsv("pharmacy-suppliers.csv", [head.map(csvCell).join(","), ...lines].join("\r\n"));
  };

  const openNew = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (s: SupplierRow) => { setEditing(s); setFormOpen(true); };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-heading font-bold text-xl text-primary">Suppliers</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={rows.length === 0}>
            <Download className="h-4 w-4 mr-1" aria-hidden />Export CSV
          </Button>
          {canWrite && <Button onClick={openNew}><Plus className="h-4 w-4 mr-1" aria-hidden />Add supplier</Button>}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2" aria-label="Summary">
        <Stat label="Suppliers" value={String(totals.suppliers)} />
        <Stat label="Active" value={String(totals.active)} />
        <Stat label="Open purchase orders" value={String(totals.openPos)} />
        <Stat label="Total received value" value={inr(totals.received)} />
      </div>

      <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Search suppliers"
            placeholder="Search name, contact, phone or GSTIN"
            className="pl-8"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </div>
        <div role="group" aria-label="Status filter" className="inline-flex rounded-md border p-0.5 bg-muted/40">
          {STATUS_OPTIONS.map((o) => (
            <Button
              key={o.value || "all"}
              size="sm"
              type="button"
              variant={status === o.value ? "default" : "ghost"}
              aria-pressed={status === o.value}
              onClick={() => setStatus(o.value)}
            >
              {o.label}
            </Button>
          ))}
        </div>
      </div>

      {error ? (
        <Card className="p-6 text-center space-y-2" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => void load()}>Retry</Button>
        </Card>
      ) : loading && rows.length === 0 ? (
        <div className="space-y-2" aria-label="Loading suppliers" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <Truck className="h-8 w-8 mx-auto text-muted-foreground" aria-hidden />
          <p className="font-medium">{filtered ? "No suppliers match your search." : "No suppliers yet."}</p>
          {!filtered && <p className="text-sm text-muted-foreground">Add the distributors you buy medicines from to raise purchase orders and receive stock.</p>}
          {!filtered && canWrite && <Button onClick={openNew}><Plus className="h-4 w-4 mr-1" aria-hidden />Add your first supplier</Button>}
          {filtered && (
            <Button variant="outline" onClick={() => { setInput(""); setSearch(""); setStatus(""); }}>Clear filters</Button>
          )}
        </Card>
      ) : (
        <div className={loading ? "opacity-60 transition-opacity" : ""} aria-busy={loading}>
          <Card className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="p-3 font-medium">Supplier</th>
                  <th scope="col" className="p-3 font-medium">Phone</th>
                  <th scope="col" className="p-3 font-medium">GSTIN</th>
                  <th scope="col" className="p-3 font-medium text-right">Credit days</th>
                  <th scope="col" className="p-3 font-medium text-right">Open POs</th>
                  <th scope="col" className="p-3 font-medium">Last order</th>
                  <th scope="col" className="p-3 font-medium text-right">Received value</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="border-b last:border-0 hover:bg-muted/40 cursor-pointer" onClick={() => setSelectedId(s.id)}>
                    <td className="p-3">
                      <button type="button" className="text-left font-medium hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring rounded-sm"
                        onClick={() => setSelectedId(s.id)}>
                        {s.name}
                      </button>
                      {s.contact_person && <div className="text-xs text-muted-foreground">{s.contact_person}</div>}
                    </td>
                    <td className="p-3"><PhoneLinks s={s} /></td>
                    <td className="p-3 font-mono text-xs">{s.gstin || "—"}</td>
                    <td className="p-3 text-right tabular-nums">{s.credit_days ?? "—"}</td>
                    <td className="p-3 text-right tabular-nums">{s.open_po_count}</td>
                    <td className="p-3">{fmtDate(s.last_order_date)}</td>
                    <td className="p-3 text-right tabular-nums">{inr(s.received_value)}</td>
                    <td className="p-3"><StatusBadge active={s.is_active} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="md:hidden space-y-2">
            {rows.map((s) => (
              <Card key={s.id} className="p-3 space-y-1.5 cursor-pointer" onClick={() => setSelectedId(s.id)}>
                <div className="flex items-start justify-between gap-2">
                  <button type="button" className="text-left font-medium" onClick={() => setSelectedId(s.id)}>{s.name}</button>
                  <StatusBadge active={s.is_active} />
                </div>
                {s.contact_person && <div className="text-xs text-muted-foreground">{s.contact_person}</div>}
                <PhoneLinks s={s} />
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span>GSTIN: <span className="font-mono">{s.gstin || "—"}</span></span>
                  <span>Credit days: {s.credit_days ?? "—"}</span>
                  <span>Open POs: {s.open_po_count}</span>
                  <span>Last order: {fmtDate(s.last_order_date)}</span>
                  <span className="col-span-2">Received: <span className="text-foreground tabular-nums">{inr(s.received_value)}</span></span>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      <SupplierDetailDialog
        supplier={selected}
        canWrite={canWrite}
        onClose={() => setSelectedId(null)}
        onEdit={(s) => { setSelectedId(null); openEdit(s); }}
        onChanged={() => void load()}
      />
      <SupplierFormDialog open={formOpen} onOpenChange={setFormOpen} supplier={editing} onSaved={() => void load()} />
    </div>
  );
};

export default PharmacySuppliersPage;
