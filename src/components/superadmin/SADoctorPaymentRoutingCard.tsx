import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { usePaymentMode } from "@/hooks/usePaymentMode";

// Superadmin: the clinic's Easebuzz split label. Online booking payments are split by Easebuzz to the
// settlement account behind this label (created for the doctor in the Easebuzz dashboard). On live
// keys a clinic without a label cannot take online payments; on test keys it pays without a split.
// Saved through set_doctor_easebuzz_split_label (owner or doctors.edit, audited).

const LABEL_RE = /^[A-Za-z0-9_.-]{1,64}$/;

type Props = { doctorId: string; canManage: boolean };

const SADoctorPaymentRoutingCard = ({ doctorId, canManage }: Props) => {
  const { gatewayEnv, isEasebuzz } = usePaymentMode();
  const [label, setLabel] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    const { data, error } = await (supabase as any)
      .from("doctor_payment_routing")
      .select("easebuzz_split_label")
      .eq("doctor_id", doctorId)
      .maybeSingle();
    if (seq !== loadSeq.current) return;
    if (error) {
      setLoadError(error.message);
    } else {
      const current = (data?.easebuzz_split_label as string | null) ?? null;
      setLabel(current);
      setDraft(current ?? "");
    }
    setLoading(false);
  }, [doctorId]);

  useEffect(() => {
    setLabel(null);
    setDraft("");
    void load();
    return () => {
      loadSeq.current++;
    };
  }, [load]);

  const save = async (next: string | null) => {
    if (savingRef.current) return;
    const value = next?.trim() ?? "";
    if (value && !LABEL_RE.test(value)) {
      toast({ title: "Invalid label", description: "Use letters, digits, '.', '_' or '-' (up to 64).", variant: "destructive" });
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const { error } = await (supabase as any).rpc("set_doctor_easebuzz_split_label", { _doctor_id: doctorId, _label: value || null });
    savingRef.current = false;
    setSaving(false);
    if (error) {
      toast({ title: "Could not save", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: value ? "Split label saved" : "Split label removed" });
    void load();
  };

  const live = isEasebuzz && gatewayEnv === "prod";

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-heading font-semibold text-foreground">Online payments (Easebuzz)</h3>
          {!loading && !loadError && (
            <span className={`text-xs font-medium ${label ? "text-success" : live ? "text-destructive" : "text-muted-foreground"}`}>
              {label ? "Split set up" : live ? "Online payment off" : "No split label"}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Patient booking payments are split by Easebuzz to the doctor's settlement account behind this label. Create the
          split label for this doctor in the Easebuzz dashboard first, then enter it here.
          {!label && (live
            ? " Without a label this clinic cannot take online payments."
            : " Test keys: without a label, payments go through without a split.")}
        </p>
        {loading ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2" role="status">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading...
          </p>
        ) : loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-destructive" role="alert">Could not load: {loadError}</p>
            <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor={`ebz-label-${doctorId}`} className="text-xs">Easebuzz split label</Label>
            <div className="flex gap-2">
              <Input
                id={`ebz-label-${doctorId}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="e.g. label_dr_sharma"
                maxLength={64}
                disabled={!canManage || saving}
                className="h-9"
              />
              <Button size="sm" onClick={() => void save(draft)} disabled={!canManage || saving || draft.trim() === (label ?? "")}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
              </Button>
              {label && (
                <Button size="sm" variant="outline" onClick={() => void save(null)} disabled={!canManage || saving}>
                  Remove
                </Button>
              )}
            </div>
            {!canManage && <p className="text-xs text-muted-foreground">You need the "Edit Doctors" permission to change this.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default SADoctorPaymentRoutingCard;
