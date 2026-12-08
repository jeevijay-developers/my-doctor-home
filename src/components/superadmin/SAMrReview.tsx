import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { toast } from "@/hooks/use-toast";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

type MrRow = {
  id: string;
  full_name: string;
  phone: string;
  state: string | null;
  city: string | null;
  company: string | null;
  email: string | null;
  status: "pending" | "approved" | "suspended" | "rejected";
  payout_verified: boolean;
  created_at: string;
};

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

const SAMrReview = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("mr.manage");

  const [rows, setRows] = useState<MrRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await (supabase.from("mr_profiles" as any) as any)
      .select("id, full_name, phone, state, city, company, email, status, payout_verified, created_at")
      .order("created_at", { ascending: false });
    if (error) toast({ title: "Failed to load MRs", description: error.message, variant: "destructive" });
    setRows((data as MrRow[]) ?? []);
    setLoading(false);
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

  if (loading) return <div className="p-6 text-center text-muted-foreground">Loading…</div>;

  const actions = (r: MrRow) => {
    if (r.status === "approved") {
      return (
        <Button size="sm" variant="outline" disabled={!canManage || busyId === r.id} onClick={() => setStatus(r.id, "suspended")}>
          Suspend
        </Button>
      );
    }
    if (r.status === "suspended") {
      return (
        <Button size="sm" disabled={!canManage || busyId === r.id} onClick={() => setStatus(r.id, "approved")}>
          Reactivate
        </Button>
      );
    }
    return <span className="text-xs text-muted-foreground">—</span>;
  };

  // Email is no longer asked of an MR; the column only appears while some MR still has one on file.
  const showEmail = rows.some((r) => !!r.email);

  return (
    <div className="space-y-4">
      {!canManage && (
        <p className="text-xs text-muted-foreground">You can view MRs but don't have permission to suspend or reactivate them.</p>
      )}

      <h2 className="font-heading font-semibold text-sm text-primary">All MRs ({rows.length})</h2>

      <Card className="hidden md:block">
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-secondary text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left p-3">Name</th>
                <th className="text-left p-3">Phone</th>
                {showEmail && <th className="text-left p-3">Email</th>}
                <th className="text-left p-3">State</th>
                <th className="text-left p-3">City</th>
                <th className="text-left p-3">Company</th>
                <th className="text-left p-3">Status</th>
                <th className="text-left p-3">Payout</th>
                <th className="text-left p-3">Signed up</th>
                <th className="text-left p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t align-top">
                  <td className="p-3 font-medium"><Link to={`/superadmin/mr-program/${r.id}`} className="text-primary hover:underline">{r.full_name}</Link></td>
                  <td className="p-3 text-xs">{r.phone}</td>
                  {showEmail && <td className="p-3 text-xs">{r.email || "—"}</td>}
                  <td className="p-3">{r.state || "—"}</td>
                  <td className="p-3">{r.city || "—"}</td>
                  <td className="p-3">{r.company || "—"}</td>
                  <td className="p-3">{statusBadge(r.status)}</td>
                  <td className="p-3">{payoutBadge(r.payout_verified)}</td>
                  <td className="p-3 text-xs text-muted-foreground whitespace-nowrap">{new Date(r.created_at).toLocaleDateString()}</td>
                  <td className="p-3">{actions(r)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={showEmail ? 10 : 9} className="p-6 text-center text-muted-foreground">No MRs yet.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="md:hidden space-y-2">
        {rows.length === 0 ? (
          <Card><CardContent className="p-6 text-center text-muted-foreground">No MRs yet.</CardContent></Card>
        ) : (
          rows.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link to={`/superadmin/mr-program/${r.id}`} className="block font-medium text-primary truncate hover:underline">{r.full_name}</Link>
                    <div className="text-xs text-muted-foreground truncate">{r.phone}{r.email ? ` · ${r.email}` : ""}</div>
                    <div className="text-xs text-muted-foreground truncate">{[r.city, r.state].filter(Boolean).join(", ")}{r.company ? ` · ${r.company}` : ""}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {statusBadge(r.status)}
                    {payoutBadge(r.payout_verified)}
                  </div>
                </div>
                {actions(r)}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
};

export default SAMrReview;
