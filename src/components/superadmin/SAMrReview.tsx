import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { toast } from "@/hooks/use-toast";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from "lucide-react";
import { fetchMrSummaries, type MrSummary } from "@/lib/mrAdminApi";
import MrDeleteDialog from "./MrDeleteDialog";

type MrRow = {
  id: string;
  full_name: string;
  phone: string;
  state: string | null;
  city: string | null;
  company: string | null;
  email: string | null;
  mr_code: string | null;
  status: "pending" | "approved" | "suspended" | "rejected";
  payout_verified: boolean;
  created_at: string;
};

type SortKey = "name" | "created" | "doctors" | "paidDoctors" | "earned" | "pending" | "paidOut";
const SORT_LABELS: Record<SortKey, string> = {
  name: "Name", created: "Signed up", doctors: "Doctors linked", paidDoctors: "Paid doctors",
  earned: "Earned", pending: "Pending", paidOut: "Paid out",
};

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const ZERO: MrSummary = { mrId: "", doctorsLinked: 0, paidDoctors: 0, earned: 0, pending: 0, paidOut: 0 };

const statusBadge = (s: string) => {
  const cls: Record<string, string> = {
    approved: "bg-success/15 text-success",
    suspended: "bg-muted text-muted-foreground",
    pending: "bg-amber-500/15 text-amber-700",
    rejected: "bg-destructive/15 text-destructive",
  };
  return <Badge className={`capitalize text-[10px] border-0 hover:bg-transparent ${cls[s] ?? ""}`}>{s}</Badge>;
};

const payoutBadge = (verified: boolean) => (
  <Badge
    className={`text-[10px] border-0 hover:bg-transparent ${verified ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}
  >
    {verified ? "Verified" : "Not verified"}
  </Badge>
);

// A spreadsheet treats a cell that starts with = + - @ as a formula; phone-like "+91 ..." text is left alone.
const csvCell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=@\t\r]/.test(s) || (/^[-+]/.test(s) && !/^[-+][\d\s]*$/.test(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const SAMrReview = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("mr.manage");
  const navigate = useNavigate();
  // The whole row / card opens the MR, except clicks on the buttons and links inside it.
  const openMr = (e: React.MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest("a, button, input, select, [role=dialog]")) return;
    navigate(`/superadmin/mr-program/${id}`);
  };

  const [rows, setRows] = useState<MrRow[]>([]);
  const [summaries, setSummaries] = useState<Record<string, MrSummary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [fStatus, setFStatus] = useState("all");
  const [fState, setFState] = useState("all");
  const [fCity, setFCity] = useState("all");
  const [fPayout, setFPayout] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("created");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const load = useCallback(async () => {
    const { data, error } = await (supabase.from("mr_profiles" as any) as any)
      .select("id, full_name, phone, state, city, company, email, mr_code, status, payout_verified, created_at")
      .order("created_at", { ascending: false });
    if (error) toast({ title: "Failed to load MRs", description: error.message, variant: "destructive" });
    setRows((data as MrRow[]) ?? []);
    setLoading(false);
    // One call for every MR's numbers. If it fails (for example the database is not updated yet) the list still works.
    try {
      setSummaries(await fetchMrSummaries());
    } catch (e) {
      setSummaries(null);
      toast({ title: "Couldn't load the summary numbers", description: (e as Error).message, variant: "destructive" });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const setStatus = async (id: string, status: "approved" | "suspended") => {
    setBusyId(id);
    const { error } = await supabase.rpc("set_mr_status" as any, { _mr_id: id, _status: status });
    setBusyId(null);
    if (error) return toast({ title: "Failed", description: error.message, variant: "destructive" });
    toast({ title: status === "suspended" ? "MR suspended" : "MR reactivated" });
    load();
  };

  const sumOf = useCallback((id: string): MrSummary => summaries?.[id] ?? ZERO, [summaries]);

  const states = useMemo(() => [...new Set(rows.map((r) => r.state).filter(Boolean) as string[])].sort(), [rows]);
  const cities = useMemo(
    () => [...new Set(rows.filter((r) => fState === "all" || r.state === fState).map((r) => r.city).filter(Boolean) as string[])].sort(),
    [rows, fState],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, "");
    const fromMs = from ? new Date(`${from}T00:00:00+05:30`).getTime() : null;
    const toMs = to ? new Date(`${to}T23:59:59.999+05:30`).getTime() : null;
    const list = rows.filter((r) => {
      if (q) {
        const hit = r.full_name.toLowerCase().includes(q)
          || (r.mr_code ?? "").toLowerCase().includes(q)
          || r.phone.toLowerCase().includes(q)
          || (qDigits.length >= 3 && r.phone.replace(/\D/g, "").includes(qDigits));
        if (!hit) return false;
      }
      if (fStatus !== "all" && r.status !== fStatus) return false;
      if (fState !== "all" && r.state !== fState) return false;
      if (fCity !== "all" && r.city !== fCity) return false;
      if (fPayout === "yes" && !r.payout_verified) return false;
      if (fPayout === "no" && r.payout_verified) return false;
      const t = new Date(r.created_at).getTime();
      if (fromMs !== null && t < fromMs) return false;
      if (toMs !== null && t > toMs) return false;
      return true;
    });
    const val = (r: MrRow): string | number => {
      const s = sumOf(r.id);
      switch (sortKey) {
        case "name": return r.full_name.toLowerCase();
        case "created": return new Date(r.created_at).getTime();
        case "doctors": return s.doctorsLinked;
        case "paidDoctors": return s.paidDoctors;
        case "earned": return s.earned;
        case "pending": return s.pending;
        case "paidOut": return s.paidOut;
      }
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x < y) return -1 * dir;
      if (x > y) return 1 * dir;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [rows, search, fStatus, fState, fCity, fPayout, from, to, sortKey, sortDir, sumOf]);

  const filtersActive = !!search.trim() || fStatus !== "all" || fState !== "all" || fCity !== "all" || fPayout !== "all" || !!from || !!to;
  const clearFilters = () => { setSearch(""); setFStatus("all"); setFState("all"); setFCity("all"); setFPayout("all"); setFrom(""); setTo(""); };

  const sortBy = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir(k === "name" ? "asc" : "desc"); }
  };

  const exportCsv = () => {
    const head = ["Name", "Phone", "MR code", "State", "City", "Company", "Status", "Payout verified", "Signed up",
      "Doctors linked", "Paid doctors", "Earned (INR)", "Pending (INR)", "Paid out (INR)"];
    const lines = [head.map(csvCell).join(",")];
    for (const r of visible) {
      const s = sumOf(r.id);
      lines.push([
        r.full_name, r.phone, r.mr_code, r.state, r.city, r.company, r.status, r.payout_verified ? "Yes" : "No",
        new Date(r.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
        summaries ? s.doctorsLinked : "", summaries ? s.paidDoctors : "",
        summaries ? s.earned.toFixed(2) : "", summaries ? s.pending.toFixed(2) : "", summaries ? s.paidOut.toFixed(2) : "",
      ].map(csvCell).join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mrs-${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ title: "CSV exported", description: `${visible.length} MR${visible.length === 1 ? "" : "s"}` });
  };

  if (loading) return <div className="p-6 text-center text-muted-foreground">Loading…</div>;

  const actions = (r: MrRow) => {
    const deleteBtn = canManage ? (
      <Button size="sm" variant="destructive" disabled={busyId === r.id} onClick={() => setDeleteId(r.id)}>
        Delete
      </Button>
    ) : null;
    let main: JSX.Element | null = null;
    if (r.status === "approved") {
      main = (
        <Button size="sm" variant="outline" disabled={!canManage || busyId === r.id} onClick={() => setStatus(r.id, "suspended")}>
          Suspend
        </Button>
      );
    } else if (r.status === "suspended") {
      main = (
        <Button size="sm" disabled={!canManage || busyId === r.id} onClick={() => setStatus(r.id, "approved")}>
          Reactivate
        </Button>
      );
    }
    if (!main && !deleteBtn) return <span className="text-xs text-muted-foreground">—</span>;
    return <div className="flex flex-wrap gap-2">{main}{deleteBtn}</div>;
  };

  // Email is no longer asked of an MR; the column only appears while some MR still has one on file.
  const showEmail = rows.some((r) => !!r.email);
  const num = (n: number) => (summaries ? n.toLocaleString("en-IN") : "—");
  const money = (n: number) => (summaries ? inr(n) : "—");

  const sortHead = (k: SortKey, label: string, right = false) => (
    <th className={`p-3 ${right ? "text-right" : "text-left"}`} aria-sort={sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 uppercase hover:text-foreground">
        {label}
        {sortKey === k ? (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </th>
  );

  const colSpan = (showEmail ? 10 : 9) + 5;

  return (
    <div className="space-y-4">
      {!canManage && (
        <p className="text-xs text-muted-foreground">You can view MRs but don't have permission to suspend, reactivate or delete them.</p>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1 space-y-1">
            <Label htmlFor="mrSearch" className="text-xs">Search</Label>
            <Input id="mrSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone or MR code" className="h-9" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Status</Label>
            <Select value={fStatus} onValueChange={setFStatus}>
              <SelectTrigger className="h-9 w-[130px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">State</Label>
            <Select value={fState} onValueChange={(v) => { setFState(v); setFCity("all"); }}>
              <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All states</SelectItem>
                {states.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">City</Label>
            <Select value={fCity} onValueChange={setFCity}>
              <SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All cities</SelectItem>
                {cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Payout</Label>
            <Select value={fPayout} onValueChange={setFPayout}>
              <SelectTrigger className="h-9 w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="yes">Verified</SelectItem>
                <SelectItem value="no">Not verified</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mrFrom" className="text-xs">Joined from</Label>
            <Input id="mrFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-9 w-[150px]" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mrTo" className="text-xs">Joined to</Label>
            <Input id="mrTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-9 w-[150px]" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading font-semibold text-sm text-primary">
            {filtersActive ? `${visible.length} of ${rows.length} MRs` : `All MRs (${rows.length})`}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {/* Sorting for the card layout (the table sorts from its headers) */}
            <div className="flex items-center gap-1 md:hidden">
              <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
                <SelectTrigger className="h-9 w-[150px]" aria-label="Sort by"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => <SelectItem key={k} value={k}>{SORT_LABELS[k]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button type="button" size="sm" variant="outline" className="h-9" aria-label="Toggle sort direction" onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}>
                {sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
              </Button>
            </div>
            {filtersActive && <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={visible.length === 0}>
              <Download className="mr-1.5 h-4 w-4" />Export CSV
            </Button>
          </div>
        </div>
        {summaries === null && (
          <p className="text-xs text-muted-foreground">The summary numbers (doctors, earned, pending, paid out) are not available right now.</p>
        )}
      </div>

      <Card className="hidden md:block">
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-secondary text-xs uppercase text-muted-foreground">
              <tr>
                {sortHead("name", "Name")}
                <th className="text-left p-3">Phone</th>
                <th className="text-left p-3">Code</th>
                {showEmail && <th className="text-left p-3">Email</th>}
                <th className="text-left p-3">State</th>
                <th className="text-left p-3">City</th>
                <th className="text-left p-3">Status</th>
                <th className="text-left p-3">Payout</th>
                {sortHead("doctors", "Doctors", true)}
                {sortHead("paidDoctors", "Paid doctors", true)}
                {sortHead("earned", "Earned", true)}
                {sortHead("pending", "Pending", true)}
                {sortHead("paidOut", "Paid out", true)}
                {sortHead("created", "Signed up")}
                <th className="text-left p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const s = sumOf(r.id);
                return (
                  <tr key={r.id} className="border-t align-top cursor-pointer hover:bg-secondary/40" onClick={(e) => openMr(e, r.id)}>
                    <td className="p-3 font-medium">
                      <Link to={`/superadmin/mr-program/${r.id}`} className="text-primary hover:underline">{r.full_name}</Link>
                      {r.company && <div className="text-xs font-normal text-muted-foreground">{r.company}</div>}
                    </td>
                    <td className="p-3 text-xs">{r.phone}</td>
                    <td className="p-3 font-mono text-xs">{r.mr_code ?? "—"}</td>
                    {showEmail && <td className="p-3 text-xs">{r.email || "—"}</td>}
                    <td className="p-3">{r.state || "—"}</td>
                    <td className="p-3">{r.city || "—"}</td>
                    <td className="p-3">{statusBadge(r.status)}</td>
                    <td className="p-3">{payoutBadge(r.payout_verified)}</td>
                    <td className="p-3 text-right tabular-nums">{num(s.doctorsLinked)}</td>
                    <td className="p-3 text-right tabular-nums">{num(s.paidDoctors)}</td>
                    <td className="p-3 text-right tabular-nums">{money(s.earned)}</td>
                    <td className="p-3 text-right tabular-nums">{money(s.pending)}</td>
                    <td className="p-3 text-right tabular-nums">{money(s.paidOut)}</td>
                    <td className="p-3 text-xs text-muted-foreground whitespace-nowrap">{new Date(r.created_at).toLocaleDateString()}</td>
                    <td className="p-3">{actions(r)}</td>
                  </tr>
                );
              })}
              {visible.length === 0 && (
                <tr><td colSpan={colSpan} className="p-6 text-center text-muted-foreground">{rows.length === 0 ? "No MRs yet." : "No MRs match these filters."}</td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="md:hidden space-y-2">
        {visible.length === 0 ? (
          <Card><CardContent className="p-6 text-center text-muted-foreground">{rows.length === 0 ? "No MRs yet." : "No MRs match these filters."}</CardContent></Card>
        ) : (
          visible.map((r) => {
            const s = sumOf(r.id);
            return (
              <Card key={r.id} className="cursor-pointer" onClick={(e) => openMr(e, r.id)}>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link to={`/superadmin/mr-program/${r.id}`} className="block font-medium text-primary truncate hover:underline">{r.full_name}</Link>
                      <div className="text-xs text-muted-foreground truncate">
                        {r.phone}{r.mr_code ? ` · ${r.mr_code}` : ""}{r.email ? ` · ${r.email}` : ""}
                      </div>
                      <div className="text-xs text-muted-foreground truncate">{[r.city, r.state].filter(Boolean).join(", ")}{r.company ? ` · ${r.company}` : ""}</div>
                      <div className="text-xs text-muted-foreground">Joined {new Date(r.created_at).toLocaleDateString()}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {statusBadge(r.status)}
                      {payoutBadge(r.payout_verified)}
                    </div>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 rounded-md bg-secondary/50 p-2 text-xs">
                    <div><dt className="text-muted-foreground">Doctors</dt><dd className="font-medium tabular-nums">{num(s.doctorsLinked)}</dd></div>
                    <div><dt className="text-muted-foreground">Paid doctors</dt><dd className="font-medium tabular-nums">{num(s.paidDoctors)}</dd></div>
                    <div><dt className="text-muted-foreground">Earned</dt><dd className="font-medium tabular-nums">{money(s.earned)}</dd></div>
                    <div><dt className="text-muted-foreground">Pending</dt><dd className="font-medium tabular-nums">{money(s.pending)}</dd></div>
                    <div><dt className="text-muted-foreground">Paid out</dt><dd className="font-medium tabular-nums">{money(s.paidOut)}</dd></div>
                  </dl>
                  {actions(r)}
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      <MrDeleteDialog
        mrId={deleteId}
        onClose={() => setDeleteId(null)}
        onDeleted={() => { setDeleteId(null); load(); }}
        onSuspendInstead={async (id) => { setDeleteId(null); await setStatus(id, "suspended"); }}
      />
    </div>
  );
};

export default SAMrReview;
