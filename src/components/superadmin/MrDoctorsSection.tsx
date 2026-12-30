import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchMrDoctorsFull, type MrDoctorFull } from "@/lib/mrAdminApi";
import { STATUS_FILTERS, statusBadgeOf, statusDetail, type MrStatusFilter } from "@/lib/mrDoctorStatus";
import { formatIstDate } from "@/lib/istDate";
import MrReassignDialog from "./MrReassignDialog";

type SortKey = "name" | "signup" | "status" | "planEnd" | "earned";
const SORT_LABELS: Record<SortKey, string> = { name: "Name", signup: "Signed up", status: "Status", planEnd: "Plan ends", earned: "Earned" };
const STATUS_ORDER: Record<string, number> = { onboarding: 0, unpaid: 1, paid: 2, expired: 3 };

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const toFields = (d: MrDoctorFull) => ({
  status: d.status,
  is_test: d.isTest,
  plan_tier: d.planTier,
  plan_billing_period: d.planBillingPeriod,
  plan_end: d.planEnd,
  trial_active: d.trialActive,
  trial_days_left: d.trialDaysLeft,
});

// A spreadsheet treats a cell that starts with = + - @ as a formula; phone-like "+91 ..." text is left alone.
const csvCell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=@\t\r]/.test(s) || (/^[-+]/.test(s) && !/^[-+][\d\s]*$/.test(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Every doctor linked to one MR, with the same status rules and colours as the MR panel. Reassign needs mr.manage.
const MrDoctorsSection = ({ mrId, mrCode, canManage, refreshKey, onChanged }: {
  mrId: string; mrCode?: string | null; canManage: boolean; refreshKey?: number; onChanged?: () => void;
}) => {
  const [rows, setRows] = useState<MrDoctorFull[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<MrStatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("signup");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const load = useCallback(async () => {
    try {
      setRows(await fetchMrDoctorsFull(mrId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      toast({ title: "Couldn't load this MR's doctors", description: (e as Error).message, variant: "destructive" });
    }
  }, [mrId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const visible = useMemo(() => {
    if (!rows) return [];
    const q = search.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, "");
    const list = rows.filter((d) => {
      if (status !== "all" && d.status !== status) return false;
      if (!q) return true;
      return [d.fullName, d.clinicName ?? "", d.specialization ?? "", d.city ?? "", d.phone ?? ""].some((x) => x.toLowerCase().includes(q))
        || (qDigits.length >= 3 && (d.phone ?? "").replace(/\D/g, "").includes(qDigits));
    });
    const val = (d: MrDoctorFull): string | number => {
      switch (sortKey) {
        case "name": return d.fullName.toLowerCase();
        case "signup": return new Date(d.signedUpAt).getTime();
        case "status": return STATUS_ORDER[d.status] ?? 9;
        case "planEnd": return d.planEnd ? new Date(d.planEnd).getTime() : 0;
        case "earned": return d.earned;
      }
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x < y) return -1 * dir;
      if (x > y) return 1 * dir;
      return a.fullName.localeCompare(b.fullName);
    });
  }, [rows, search, status, sortKey, sortDir]);

  const sortBy = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(k === "name" ? "asc" : "desc"); }
  };

  const exportCsv = () => {
    const head = ["Doctor", "Specialty", "Clinic", "City", "Phone", "Signed up", "Status", "Plan", "Plan ends", "Commission earned (INR)"];
    const lines = [head.map(csvCell).join(",")];
    for (const d of visible) {
      const badge = statusBadgeOf(toFields(d));
      const plan = d.planTier ? `${d.planTier === "premium" ? "Premium" : "Pro"} ${d.planBillingPeriod === "yearly" ? "Yearly" : "Monthly"}` : "";
      lines.push([
        d.fullName, d.specialization, d.clinicName, d.city, d.phone,
        new Date(d.signedUpAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
        badge.label, plan,
        d.planEnd ? new Date(d.planEnd).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "",
        d.earned.toFixed(2),
      ].map(csvCell).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mr-${(mrCode ?? "doctors").toLowerCase()}-doctors-${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ title: "CSV exported", description: `${visible.length} doctor${visible.length === 1 ? "" : "s"}` });
  };

  const statusCell = (d: MrDoctorFull) => {
    const f = toFields(d);
    const b = statusBadgeOf(f);
    const lines = statusDetail(f);
    return (
      <div className="space-y-0.5">
        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${b.className}`}>{b.label}</span>
        {lines.map((l) => <div key={l} className="text-xs text-muted-foreground">{l}</div>)}
      </div>
    );
  };

  const action = (d: MrDoctorFull) =>
    canManage ? <Button size="sm" variant="outline" onClick={() => setMoving({ id: d.doctorId, name: d.fullName })}>Reassign / Unlink</Button> : null;

  const sortHead = (k: SortKey, label: string, right = false) => (
    <th className={`p-3 ${right ? "text-right" : "text-left"}`} aria-sort={sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 uppercase hover:text-foreground">
        {label}
        {sortKey === k ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </th>
  );

  const filtersActive = !!search.trim() || status !== "all";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-semibold text-primary">
          Referred doctors{rows ? ` (${filtersActive ? `${visible.length} of ${rows.length}` : rows.length})` : ""}
        </h3>
        {rows && rows.length > 0 && (
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={visible.length === 0}>
            <Download className="mr-1.5 h-4 w-4" />Export CSV
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {rows === null && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">This MR hasn't referred any doctors yet.</p>}

      {rows && rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, clinic, specialty, city or phone" className="h-9 min-w-[220px] flex-1" aria-label="Search doctors" />
            <Select value={status} onValueChange={(v) => setStatus(v as MrStatusFilter)}>
              <SelectTrigger className="h-9 w-[160px]" aria-label="Status filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_FILTERS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1 md:hidden">
              <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
                <SelectTrigger className="h-9 w-[140px]" aria-label="Sort by"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => <SelectItem key={k} value={k}>{SORT_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button type="button" size="sm" variant="outline" className="h-9" aria-label="Toggle sort direction" onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}>
                {sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
              </Button>
            </div>
            {filtersActive && <Button size="sm" variant="ghost" onClick={() => { setSearch(""); setStatus("all"); }}>Clear</Button>}
          </div>

          <Card className="hidden md:block">
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="bg-secondary text-xs uppercase text-muted-foreground">
                  <tr>
                    {sortHead("name", "Doctor")}
                    <th className="p-3 text-left">Specialty</th>
                    <th className="p-3 text-left">City</th>
                    <th className="p-3 text-left">Phone</th>
                    {sortHead("signup", "Signed up")}
                    {sortHead("status", "Status")}
                    {sortHead("planEnd", "Plan ends")}
                    {sortHead("earned", "Earned", true)}
                    {canManage && <th className="p-3 text-left">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((d) => (
                    <tr key={d.doctorId} className="border-t align-top">
                      <td className="p-3 font-medium">
                        <Link to={`/superadmin/doctors/${d.doctorId}`} className="text-primary hover:underline">{d.fullName}</Link>
                        {d.clinicName && <div className="text-xs font-normal text-muted-foreground">{d.clinicName}</div>}
                      </td>
                      <td className="p-3">{d.specialization || "—"}</td>
                      <td className="p-3">{d.city || "—"}</td>
                      <td className="whitespace-nowrap p-3 text-xs">{d.phone || "—"}</td>
                      <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">{formatIstDate(d.signedUpAt)}</td>
                      <td className="p-3">{statusCell(d)}</td>
                      <td className="whitespace-nowrap p-3 text-xs">{d.planEnd ? formatIstDate(d.planEnd) : "—"}</td>
                      <td className="p-3 text-right tabular-nums">{inr(d.earned)}</td>
                      {canManage && <td className="p-3">{action(d)}</td>}
                    </tr>
                  ))}
                  {visible.length === 0 && <tr><td colSpan={canManage ? 9 : 8} className="p-6 text-center text-muted-foreground">No doctors match these filters.</td></tr>}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <div className="space-y-2 md:hidden">
            {visible.length === 0 && <Card><CardContent className="p-6 text-center text-muted-foreground">No doctors match these filters.</CardContent></Card>}
            {visible.map((d) => (
              <Card key={d.doctorId}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link to={`/superadmin/doctors/${d.doctorId}`} className="block truncate font-medium text-primary hover:underline">{d.fullName}</Link>
                      <div className="truncate text-xs text-muted-foreground">{[d.specialization, d.clinicName].filter(Boolean).join(" · ") || "—"}</div>
                      <div className="truncate text-xs text-muted-foreground">{[d.city, d.phone].filter(Boolean).join(" · ") || "—"}</div>
                      <div className="text-xs text-muted-foreground">Signed up {formatIstDate(d.signedUpAt)}</div>
                    </div>
                    <div className="shrink-0 text-right">{statusCell(d)}</div>
                  </div>
                  <div className="flex items-center justify-between rounded-md bg-secondary/50 p-2 text-xs">
                    <span className="text-muted-foreground">Plan ends {d.planEnd ? formatIstDate(d.planEnd) : "—"}</span>
                    <span className="font-medium tabular-nums">Earned {inr(d.earned)}</span>
                  </div>
                  {action(d)}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      <MrReassignDialog
        doctor={moving}
        currentMrId={mrId}
        onClose={() => setMoving(null)}
        onDone={() => { setMoving(null); load(); onChanged?.(); }}
      />
    </div>
  );
};

export default MrDoctorsSection;
