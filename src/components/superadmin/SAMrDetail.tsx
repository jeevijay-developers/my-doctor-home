import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";
import { toast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fetchMrOverride, fetchMrSettings, saveMrOverride, type MrOverride } from "@/lib/mrAdminApi";
import SAMrCommissions from "./SAMrCommissions";
import MrDeleteDialog from "./MrDeleteDialog";
import MrCodeRegenerateDialog from "./MrCodeRegenerateDialog";
import MrDoctorsSection from "./MrDoctorsSection";

interface MrRow {
  id: string; full_name: string; phone: string; email: string | null; state: string | null; city: string | null;
  company: string | null; status: string; mr_code: string | null; created_at: string;
}

const numOrNull = (s: string): number | null => (s.trim() === "" ? null : Number(s));

// One MR: who they are, the commission rates that apply to them (global unless overridden here, with a reason),
// and their commission lines.
const SAMrDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [doctorsKey, setDoctorsKey] = useState(0);
  const { can } = useSuperAdminAccess();
  const canManage = can("mr.manage");

  const [mr, setMr] = useState<MrRow | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [settings, setSettings] = useState<Record<string, number>>({});
  const [override, setOverride] = useState<MrOverride | null>(null);
  const [t1, setT1] = useState("");
  const [t2, setT2] = useState("");
  const [max, setMax] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const { data, error } = await (supabase.from("mr_profiles" as any) as any)
      .select("id, full_name, phone, email, state, city, company, status, mr_code, created_at").eq("id", id).maybeSingle();
    if (error || !data) { setNotFound(true); return; }
    setMr(data as MrRow);
    if (canManage) {
      try {
        const [s, o] = await Promise.all([fetchMrSettings(), fetchMrOverride(id)]);
        setSettings(s);
        setOverride(o);
        setT1(o?.tier1_percent != null ? String(o.tier1_percent) : "");
        setT2(o?.tier2_percent != null ? String(o.tier2_percent) : "");
        setMax(o?.max_cycles != null ? String(o.max_cycles) : "");
      } catch (e) {
        toast({ title: "Couldn't load the commission rates", description: (e as Error).message, variant: "destructive" });
      }
    }
  }, [id, canManage]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!id) return;
    const errs: Record<string, string> = {};
    const p1 = numOrNull(t1), p2 = numOrNull(t2), mc = numOrNull(max);
    if (p1 !== null && (!Number.isFinite(p1) || p1 < 0 || p1 > 100)) errs.t1 = "Between 0 and 100, or leave empty";
    if (p2 !== null && (!Number.isFinite(p2) || p2 < 0 || p2 > 100)) errs.t2 = "Between 0 and 100, or leave empty";
    if (mc !== null && (!Number.isInteger(mc) || mc < 1 || mc > 60)) errs.max = "Whole number 1 to 60, or leave empty";
    if (reason.trim().length < 3) errs.reason = "Give a reason (at least 3 characters)";
    if (p1 === null && p2 === null && mc === null && !override) errs.t1 = "Nothing to change: all three use the global value already";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      await saveMrOverride(id, { tier1: p1, tier2: p2, maxCycles: mc }, reason.trim());
      toast({ title: p1 === null && p2 === null && mc === null ? "Custom rates removed" : "Custom rates saved", description: "Applies to this MR's new payments. The change is in the audit log." });
      setReason("");
      await load();
    } catch (e) {
      toast({ title: "Couldn't save", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5 text-muted-foreground">
      <Link to="/superadmin/mr-program"><ArrowLeft className="h-4 w-4" />MR Program</Link>
    </Button>
  );
  if (notFound) return <div className="space-y-3">{back}<p className="text-sm text-muted-foreground">MR not found.</p></div>;
  if (!mr) return <div className="space-y-3">{back}<p className="text-sm text-muted-foreground">Loading…</p></div>;

  const g1 = settings.mr_commission_tier1_percent, g2 = settings.mr_commission_tier2_percent, gm = settings.mr_commission_max_cycles;
  const c1 = settings.mr_commission_tier1_cycles;

  const field = (idn: string, labelText: string, value: string, set: (v: string) => void, global: number | undefined, suffix: string, err?: string) => (
    <div className="space-y-1">
      <Label htmlFor={idn} className="text-xs">{labelText}</Label>
      <div className="flex items-center gap-2">
        <Input id={idn} inputMode="decimal" value={value} onChange={(e) => { set(e.target.value); setErrors((x) => ({ ...x, [idn]: "" })); }}
          placeholder={global !== undefined ? `Global: ${global}` : "Global"} disabled={!canManage || saving} className="h-9 w-32" aria-invalid={!!err} />
        <span className="text-xs text-muted-foreground">{suffix}</span>
      </div>
      <p className={err ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{err || "Empty = use the global value"}</p>
    </div>
  );

  return (
    <div className="space-y-4">
      {back}
      <Card>
        <CardContent className="space-y-1 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-bold">{mr.full_name}</h2>
            <div className="flex items-center gap-2">
              <Badge className="border-0 capitalize hover:bg-transparent">{mr.status}</Badge>
              {canManage && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setRegenerating(true)}>Regenerate MR code</Button>
                  <Button size="sm" variant="destructive" onClick={() => setDeleting(true)}>Delete MR</Button>
                </>
              )}
            </div>
          </div>
          <p className="text-sm text-muted-foreground">{mr.phone}{mr.email ? ` · ${mr.email}` : ""}</p>
          <p className="text-sm text-muted-foreground">{[mr.city, mr.state].filter(Boolean).join(", ") || "—"}{mr.company ? ` · ${mr.company}` : ""}</p>
          <p className="text-xs text-muted-foreground">Code {mr.mr_code ?? "—"} · joined {new Date(mr.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
        </CardContent>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Commission rates for this MR</CardTitle>
            <CardDescription>
              {override ? "This MR has custom rates." : "This MR uses the global rates."}
              {c1 !== undefined && ` Cycles 1 to ${c1} use the first rate (set globally).`}
              {" "}Changes apply to new payments only; recorded commission keeps its rate.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              {field("t1", "Commission, first cycles", t1, setT1, g1, "%", errors.t1)}
              {field("t2", "Commission, later cycles", t2, setT2, g2, "%", errors.t2)}
              {field("max", "Maximum cycles that earn", max, setMax, gm, "cycles", errors.max)}
            </div>
            <div className="space-y-1">
              <Label htmlFor="ovReason" className="text-xs">Reason (required, kept in the audit log)</Label>
              <Textarea id="ovReason" value={reason} onChange={(e) => { setReason(e.target.value); setErrors((x) => ({ ...x, reason: "" })); }} rows={2} maxLength={300} disabled={saving} />
              {errors.reason && <p className="text-xs text-destructive">{errors.reason}</p>}
              {override?.reason && <p className="text-xs text-muted-foreground">Last reason: {override.reason}</p>}
            </div>
            <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save rates"}</Button>
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-muted-foreground">You can view this MR but don't have permission to see or change their commission rates.</p>
      )}

      <MrDoctorsSection mrId={mr.id} canManage={canManage} refreshKey={doctorsKey} />

      <div className="space-y-2">
        <h3 className="font-heading text-sm font-semibold text-primary">Commissions</h3>
        <SAMrCommissions canManage={canManage} mrId={mr.id} />
      </div>

      <MrCodeRegenerateDialog
        mrId={mr.id}
        mrName={mr.full_name}
        open={regenerating}
        onClose={() => setRegenerating(false)}
        onDone={() => { setDoctorsKey((k) => k + 1); load(); }}
      />

      <MrDeleteDialog
        mrId={deleting ? mr.id : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => { setDeleting(false); toast({ title: "MR deleted" }); navigate("/superadmin/mr-program"); }}
        onSuspendInstead={async (mrId) => {
          const { error } = await supabase.rpc("set_mr_status" as any, { _mr_id: mrId, _status: "suspended" });
          setDeleting(false);
          if (error) return toast({ title: "Failed", description: error.message, variant: "destructive" });
          toast({ title: "MR suspended" });
          load();
        }}
      />
    </div>
  );
};

export default SAMrDetail;
