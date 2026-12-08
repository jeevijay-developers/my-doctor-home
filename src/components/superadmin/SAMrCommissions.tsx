import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  COMMISSION_LIMIT, approveCommissions, fetchAdminCommissions, markCommissionsPaid, reverseCommission,
  type AdminCommissionRow,
} from "@/lib/mrAdminApi";

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—");

const TONE: Record<string, string> = {
  paid: "bg-success/15 text-success",
  approved: "bg-royal/10 text-royal",
  pending: "bg-amber-500/15 text-amber-700",
  reversed: "bg-destructive/15 text-destructive",
  scheduled: "bg-muted text-muted-foreground",
};

const STATUS_FILTERS = ["all", "pending", "approved", "paid", "reversed", "scheduled"] as const;

type Modal = { kind: "paid" } | { kind: "reverse"; row: AdminCommissionRow } | null;

interface Props {
  canManage: boolean;
  /** limit the list to one MR (their detail page) */
  mrId?: string;
}

// Money state machine: scheduled -> pending -> (Approve) approved -> (Mark paid + UTR) paid, or (Reverse) reversed.
// Every action is a database function that checks mr.manage and writes the audit log.
const SAMrCommissions = ({ canManage, mrId }: Props) => {
  const [rows, setRows] = useState<AdminCommissionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("all");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<Modal>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await fetchAdminCommissions({ mrId, status, month }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [mrId, status, month]);
  useEffect(() => { load(); }, [load]);
  // A new filter starts a new selection, so a hidden row can never be paid by accident.
  useEffect(() => { setSelected(new Set()); }, [status, month, mrId]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.mrName, r.mrCode ?? "", r.doctorLabel, r.reference ?? ""].some((x) => x.toLowerCase().includes(q)));
  }, [rows, search]);

  const sums = useMemo(() => {
    const s: Record<string, number> = { pending: 0, approved: 0, paid: 0, reversed: 0, scheduled: 0 };
    for (const r of visible) s[r.status] = (s[r.status] ?? 0) + r.commission;
    return s;
  }, [visible]);

  const selectable = (r: AdminCommissionRow) => canManage && (r.status === "pending" || r.status === "approved");
  const picked = visible.filter((r) => selected.has(r.id));
  const pickedPending = picked.filter((r) => r.status === "pending");
  const pickedApproved = picked.filter((r) => r.status === "approved");
  const allSelectable = visible.filter(selectable);

  const toggle = (id: string) =>
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () =>
    setSelected(allSelectable.length > 0 && allSelectable.every((r) => selected.has(r.id)) ? new Set() : new Set(allSelectable.map((r) => r.id)));

  const closeModal = () => { setModal(null); setText(""); };

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast({ title: await fn() });
      closeModal();
      setSelected(new Set());
      await load();
    } catch (e) {
      toast({ title: "Couldn't complete that", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const approve = () => run(async () => {
    const n = await approveCommissions(pickedPending.map((r) => r.id));
    return n === pickedPending.length ? `${n} approved` : `${n} of ${pickedPending.length} approved (the rest changed meanwhile)`;
  });
  const markPaid = () => run(async () => {
    const n = await markCommissionsPaid(pickedApproved.map((r) => r.id), text.trim());
    return n === pickedApproved.length ? `${n} marked paid` : `${n} of ${pickedApproved.length} marked paid (the rest changed meanwhile)`;
  });
  const reverse = () => run(async () => {
    if (modal?.kind !== "reverse" || !modal.row.paymentId) throw new Error("This commission has no payment to reverse.");
    const n = await reverseCommission(modal.row.paymentId, text.trim());
    return `${n} commission line${n === 1 ? "" : "s"} reversed`;
  });

  const label = (r: AdminCommissionRow) => (r.slicesTotal > 1 ? `#${r.cycleNo} · ${r.sliceNo}/${r.slicesTotal}` : `#${r.cycleNo}`);
  const sumOfPicked = (list: AdminCommissionRow[]) => list.reduce((a, r) => a + r.commission, 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { k: "pending", t: "To approve" },
          { k: "approved", t: "To pay out" },
          { k: "paid", t: "Paid" },
          { k: "reversed", t: "Reversed" },
        ].map((x) => (
          <Card key={x.k}><CardContent className="p-3">
            <div className="text-xs text-muted-foreground">{x.t}</div>
            <div className="font-heading text-lg font-bold">{loading ? "–" : inr(sums[x.k] ?? 0)}</div>
          </CardContent></Card>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <Label className="text-xs">Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-full sm:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{STATUS_FILTERS.map((s) => <SelectItem key={s} value={s} className="capitalize">{s === "all" ? "All statuses" : s}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="mrCommMonth" className="text-xs">Due month</Label>
          <Input id="mrCommMonth" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 sm:w-40" />
        </div>
        <div className="flex-1 space-y-1">
          <Label htmlFor="mrCommSearch" className="text-xs">Search</Label>
          <Input id="mrCommSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={mrId ? "Doctor or UTR" : "MR, doctor or UTR"} className="h-9" />
        </div>
      </div>

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={pickedPending.length === 0 || busy} onClick={approve}>
            Approve{pickedPending.length > 0 ? ` (${pickedPending.length} · ${inr(sumOfPicked(pickedPending))})` : ""}
          </Button>
          <Button size="sm" variant="outline" disabled={pickedApproved.length === 0 || busy} onClick={() => { setText(""); setModal({ kind: "paid" }); }}>
            Mark paid{pickedApproved.length > 0 ? ` (${pickedApproved.length} · ${inr(sumOfPicked(pickedApproved))})` : ""}
          </Button>
          {picked.length > 0 && pickedPending.length > 0 && pickedApproved.length > 0 && (
            <span className="text-xs text-muted-foreground">Each button acts only on rows in the right status.</span>
          )}
        </div>
      )}
      {!canManage && <p className="text-xs text-muted-foreground">You can view commissions but don't have permission to approve, pay or reverse them.</p>}

      {error ? (
        <Card><CardContent className="p-6 text-center text-sm text-destructive">Couldn't load commissions: {error}</CardContent></Card>
      ) : loading ? (
        <Card><CardContent className="p-6 text-center text-muted-foreground">Loading…</CardContent></Card>
      ) : visible.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-muted-foreground">No commissions match.</CardContent></Card>
      ) : (
        <>
          <Card className="hidden md:block">
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="bg-secondary text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="w-8 p-3">{canManage && <Checkbox aria-label="Select all" checked={allSelectable.length > 0 && allSelectable.every((r) => selected.has(r.id))} onCheckedChange={toggleAll} />}</th>
                    {!mrId && <th className="p-3 text-left">MR</th>}
                    <th className="p-3 text-left">Doctor</th>
                    <th className="p-3 text-left">Cycle</th>
                    <th className="p-3 text-left">Due</th>
                    <th className="p-3 text-right">Doctor paid</th>
                    <th className="p-3 text-right">Rate</th>
                    <th className="p-3 text-right">Commission</th>
                    <th className="p-3 text-left">Status</th>
                    <th className="p-3 text-left">UTR / reason</th>
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id} className="border-t align-top">
                      <td className="p-3">{selectable(r) && <Checkbox aria-label={`Select ${r.doctorLabel}`} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />}</td>
                      {!mrId && <td className="p-3"><div className="font-medium">{r.mrName}</div><div className="text-xs text-muted-foreground">{r.mrCode}{r.mrDeleted ? " · deleted MR" : ""}</div></td>}
                      <td className="p-3">{r.doctorLabel}</td>
                      <td className="whitespace-nowrap p-3">{label(r)}</td>
                      <td className="whitespace-nowrap p-3 text-xs">{day(r.dueAt)}</td>
                      <td className="p-3 text-right">{inr(r.grossAmount)}</td>
                      <td className="p-3 text-right">{r.rate}%</td>
                      <td className="p-3 text-right font-semibold">{inr(r.commission)}</td>
                      <td className="p-3"><Badge className={`border-0 text-[10px] capitalize hover:bg-transparent ${TONE[r.status] ?? ""}`}>{r.status}</Badge></td>
                      <td className="max-w-[12rem] p-3 text-xs text-muted-foreground">{r.status === "paid" ? `${r.reference ?? ""} · ${day(r.paidAt)}` : r.status === "reversed" ? r.reverseReason ?? "—" : "—"}</td>
                      <td className="p-3">
                        {canManage && r.status !== "reversed" && (
                          <Button size="sm" variant="ghost" className="text-destructive" disabled={!r.paymentId || busy}
                            onClick={() => { setText(""); setModal({ kind: "reverse", row: r }); }}>Reverse</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <div className="space-y-2 md:hidden">
            {visible.map((r) => (
              <Card key={r.id}><CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    {selectable(r) && <Checkbox className="mt-1" aria-label={`Select ${r.doctorLabel}`} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />}
                    <div className="min-w-0">
                      <div className="truncate font-medium">{r.doctorLabel}</div>
                      <div className="text-xs text-muted-foreground">{mrId ? "" : `${r.mrName}${r.mrDeleted ? " (deleted MR)" : ""} · `}{label(r)} · due {day(r.dueAt)}</div>
                    </div>
                  </div>
                  <Badge className={`border-0 text-[10px] capitalize hover:bg-transparent ${TONE[r.status] ?? ""}`}>{r.status}</Badge>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Doctor paid {inr(r.grossAmount)} × {r.rate}%</span>
                  <span className="font-semibold text-foreground">{inr(r.commission)}</span>
                </div>
                {r.status === "paid" && <div className="text-xs text-muted-foreground">UTR {r.reference} · {day(r.paidAt)}</div>}
                {r.status === "reversed" && r.reverseReason && <div className="text-xs text-muted-foreground">{r.reverseReason}</div>}
                {canManage && r.status !== "reversed" && (
                  <Button size="sm" variant="ghost" className="text-destructive" disabled={!r.paymentId || busy}
                    onClick={() => { setText(""); setModal({ kind: "reverse", row: r }); }}>Reverse</Button>
                )}
              </CardContent></Card>
            ))}
          </div>
          {rows.length >= COMMISSION_LIMIT && (
            <p className="text-xs text-muted-foreground">Showing the latest {COMMISSION_LIMIT}. Narrow it with the status or month filters to see older ones.</p>
          )}
        </>
      )}

      <Dialog open={modal?.kind === "paid"} onOpenChange={(o) => !o && !busy && closeModal()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark {pickedApproved.length} commission{pickedApproved.length === 1 ? "" : "s"} paid</DialogTitle>
            <DialogDescription>
              {inr(sumOfPicked(pickedApproved))} in total. Make the transfer first, outside this app, then enter its reference. Doctylia sends no money.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="mrUtr">Payment reference (UTR)</Label>
            <Input id="mrUtr" value={text} onChange={(e) => setText(e.target.value)} maxLength={100} placeholder="4 to 100 characters" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeModal} disabled={busy}>Cancel</Button>
            <Button onClick={markPaid} disabled={busy || text.trim().length < 4}>{busy ? "Saving…" : "Mark paid"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={modal?.kind === "reverse"} onOpenChange={(o) => !o && !busy && closeModal()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reverse this commission</DialogTitle>
            <DialogDescription>
              This cancels every commission line from the same doctor payment, including parts of an annual payment. A cancelled cycle can be earned again.
              If a line was already paid out, getting that money back happens outside this app.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="mrRevReason">Reason</Label>
            <Textarea id="mrRevReason" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} rows={3} placeholder="For example: payment refunded in Razorpay" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeModal} disabled={busy}>Cancel</Button>
            <Button variant="destructive" onClick={reverse} disabled={busy || text.trim().length < 3}>{busy ? "Saving…" : "Reverse"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SAMrCommissions;
