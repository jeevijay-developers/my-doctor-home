import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { toast } from "@/hooks/use-toast";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
  created_at: string;
};

const statusBadge = (s: string) => {
  const cls: Record<string, string> = {
    pending: "bg-amber-500/15 text-amber-700",
    approved: "bg-success/15 text-success",
    suspended: "bg-muted text-muted-foreground",
    rejected: "bg-destructive/15 text-destructive",
  };
  return <Badge className={`capitalize text-[10px] border-0 hover:bg-transparent ${cls[s] ?? ""}`}>{s}</Badge>;
};

const SAMrReview = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("mr.manage");

  const [rows, setRows] = useState<MrRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await (supabase.from("mr_profiles" as any) as any)
      .select("id, full_name, phone, state, city, company, email, status, created_at")
      .order("created_at", { ascending: false });
    if (error) toast({ title: "Failed to load MRs", description: error.message, variant: "destructive" });
    setRows((data as MrRow[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const review = async (id: string, decision: "approve" | "reject") => {
    setBusyId(id);
    const { error } = await supabase.rpc("review_mr_signup" as any, { _mr_id: id, _decision: decision });
    setBusyId(null);
    if (error) return toast({ title: "Failed", description: error.message, variant: "destructive" });
    toast({ title: decision === "approve" ? "MR approved" : "MR rejected" });
    load();
  };

  const pending = rows.filter((r) => r.status === "pending");
  const reviewed = rows.filter((r) => r.status !== "pending");

  if (loading) return <div className="p-6 text-center text-muted-foreground">Loading…</div>;

  const actions = (r: MrRow) => (
    <div className="flex gap-2">
      <Button size="sm" disabled={!canManage || busyId === r.id} onClick={() => review(r.id, "approve")}>Approve</Button>
      <Button size="sm" variant="outline" disabled={!canManage || busyId === r.id} onClick={() => review(r.id, "reject")}>Reject</Button>
    </div>
  );

  return (
    <div className="space-y-6">
      {!canManage && (
        <p className="text-xs text-muted-foreground">You can view MR signups but don't have permission to approve or reject them.</p>
      )}

      <div>
        <h2 className="font-heading font-semibold text-sm text-primary mb-2">Pending ({pending.length})</h2>

        <Card className="hidden md:block">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-left p-3">Name</th>
                  <th className="text-left p-3">Phone</th>
                  <th className="text-left p-3">Email</th>
                  <th className="text-left p-3">State</th>
                  <th className="text-left p-3">City</th>
                  <th className="text-left p-3">Company</th>
                  <th className="text-left p-3">Signed up</th>
                  <th className="text-left p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.id} className="border-t align-top">
                    <td className="p-3 font-medium">{r.full_name}</td>
                    <td className="p-3 text-xs">{r.phone}</td>
                    <td className="p-3 text-xs">{r.email || "—"}</td>
                    <td className="p-3">{r.state || "—"}</td>
                    <td className="p-3">{r.city || "—"}</td>
                    <td className="p-3">{r.company || "—"}</td>
                    <td className="p-3 text-xs text-muted-foreground whitespace-nowrap">{new Date(r.created_at).toLocaleDateString()}</td>
                    <td className="p-3">{actions(r)}</td>
                  </tr>
                ))}
                {pending.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">No pending MR signups.</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <div className="md:hidden space-y-2">
          {pending.length === 0 ? (
            <Card><CardContent className="p-6 text-center text-muted-foreground">No pending MR signups.</CardContent></Card>
          ) : (
            pending.map((r) => (
              <Card key={r.id}>
                <CardContent className="p-4 space-y-2">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground truncate">{r.full_name}</div>
                    <div className="text-xs text-muted-foreground truncate">{r.phone}{r.email ? ` · ${r.email}` : ""}</div>
                    <div className="text-xs text-muted-foreground truncate">{[r.city, r.state].filter(Boolean).join(", ")}{r.company ? ` · ${r.company}` : ""}</div>
                  </div>
                  {actions(r)}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>

      <div>
        <h2 className="font-heading font-semibold text-sm text-primary mb-2">Reviewed</h2>
        <Card className="hidden md:block">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-left p-3">Name</th>
                  <th className="text-left p-3">Phone</th>
                  <th className="text-left p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {reviewed.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="p-3 font-medium">{r.full_name}</td>
                    <td className="p-3 text-xs">{r.phone}</td>
                    <td className="p-3">{statusBadge(r.status)}</td>
                  </tr>
                ))}
                {reviewed.length === 0 && <tr><td colSpan={3} className="p-6 text-center text-muted-foreground">No reviewed MRs yet.</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <div className="md:hidden space-y-2">
          {reviewed.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-4 flex items-center justify-between">
                <div className="min-w-0">
                  <div className="font-medium text-foreground truncate">{r.full_name}</div>
                  <div className="text-xs text-muted-foreground truncate">{r.phone}</div>
                </div>
                {statusBadge(r.status)}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
};

export default SAMrReview;
