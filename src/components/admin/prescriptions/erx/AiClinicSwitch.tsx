import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { checkAiAccess, fetchAiClinicSwitch } from "@/lib/rx/aiAssist";

type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** The clinic's own switch for the AI helper. Owner only; the database refuses everyone else too. */
const AiClinicSwitch = () => {
  const { profile, role } = useProfile();
  const clinicId = role === "owner" ? profile?.id : undefined;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Only the answer to the newest request (toggle or clinic) may change the screen.
  const request = useRef(0);

  useEffect(() => {
    if (!clinicId) return;
    const mine = ++request.current;
    setEnabled(null);
    setFailed(false);
    setSaving(false);
    setNote(null);
    void fetchAiClinicSwitch(clinicId).then((on) => {
      if (mine !== request.current) return;
      if (on === null) setFailed(true);
      else setEnabled(on);
    });
    return () => { request.current++; };
  }, [clinicId]);

  if (!clinicId) return null;

  const toggle = async (on: boolean) => {
    const mine = ++request.current;
    setSaving(true);
    setNote(null);
    try {
      // types.ts lags the new function, so it is called through a cast.
      const { data, error } = await (supabase as unknown as UntypedRpc).rpc("set_erx_ai_clinic", { _on: on });
      if (error || (data as { ok?: boolean } | null)?.ok !== true) throw new Error("refused");
      if (mine !== request.current) return;
      setEnabled(on);
      if (on) {
        const available = await checkAiAccess();
        if (mine !== request.current) return;
        if (available === null) setNote("Saved. Could not confirm whether the helper is available right now.");
        else if (!available) setNote("Saved. The helper is switched off for all clinics at the moment.");
      }
    } catch {
      if (mine === request.current) toast.error("Could not change the AI helper setting.");
    } finally {
      if (mine === request.current) setSaving(false);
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
        {note && <p role="status" className="text-xs text-muted-foreground">{note}</p>}
      </div>
    </div>
  );
};

export default AiClinicSwitch;
