import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

// types.ts lags the new table and function, so they are reached through a cast.
type Untyped = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }> };
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
const db = () => supabase as unknown as Untyped;

/** The clinic's own switch for the AI helper. Owner only; the database refuses everyone else too. */
const AiClinicSwitch = () => {
  const { profile, role } = useProfile();
  const clinicId = role === "owner" ? profile?.id : undefined;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!clinicId) return;
    let live = true;
    setEnabled(null);
    setFailed(false);
    void (async () => {
      try {
        const { data, error } = await db().from("erx_ai_clinic_settings").select("enabled").eq("doctor_id", clinicId).maybeSingle();
        if (error) throw error;
        // No row means off.
        if (live) setEnabled((data as { enabled?: boolean } | null)?.enabled === true);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => { live = false; };
  }, [clinicId]);

  if (!clinicId) return null;

  const toggle = async (on: boolean) => {
    setSaving(true);
    try {
      const { data, error } = await db().rpc("set_erx_ai_clinic", { _on: on });
      if (error || (data as { ok?: boolean } | null)?.ok !== true) throw new Error("refused");
      setEnabled(on);
    } catch {
      toast.error("Could not change the AI helper setting.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-start gap-3 rounded-md border border-border p-3">
      <Switch
        id="erx-ai-clinic"
        checked={enabled === true}
        disabled={enabled === null || saving}
        onCheckedChange={toggle}
        aria-describedby="erx-ai-clinic-note"
      />
      <div className="space-y-0.5">
        <Label htmlFor="erx-ai-clinic">AI helper for patient instructions</Label>
        <p id="erx-ai-clinic-note" className="text-xs text-muted-foreground">
          Sends only medicine names, dose lines (with any instruction typed on them) and no patient details to an AI service,
          so do not type a patient's name in an instruction.
        </p>
        {failed && <p role="alert" className="text-xs text-destructive">Could not load the current setting. Reload the page.</p>}
      </div>
    </div>
  );
};

export default AiClinicSwitch;
