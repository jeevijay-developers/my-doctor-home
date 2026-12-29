import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useErxAccess } from "@/hooks/useErxAccess";
import { supabase } from "@/integrations/supabase/client";

type Untyped = {
  from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> } } };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: unknown }>;
};

/** Clinic owner's own off switch for guideline suggestions. No row saved yet = on. */
const Inner = ({ clinicId }: { clinicId: string }) => {
  const [on, setOn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void (supabase as unknown as Untyped).from("erx_clinic_prefs").select("kb_suggestions").eq("doctor_id", clinicId).maybeSingle()
      .then(({ data, error }) => {
        // Unknown stays unknown: the switch is not offered when the setting could not be read.
        if (live && !error) setOn((data as { kb_suggestions?: boolean } | null)?.kb_suggestions !== false);
      });
    return () => { live = false; };
  }, [clinicId]);

  const save = async (next: boolean) => {
    setSaving(true);
    const { error } = await (supabase as unknown as Untyped).rpc("set_erx_clinic_prefs", { _kb_suggestions: next });
    setSaving(false);
    if (error) { toast.error("Could not save the setting"); return; }
    setOn(next);
    toast.success(next ? "Guideline suggestions are on" : "Guideline suggestions are off");
  };

  if (on === null) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Guideline suggestions</CardTitle>
        <CardDescription>
          When available for your clinic, prescribing shows medicines listed in public guidelines for the diagnosis you type.
          They are an aid only: you choose the medicine and dose.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3">
        <Label htmlFor="erx-kb-pref">Show guideline suggestions to this clinic</Label>
        <Switch id="erx-kb-pref" checked={on} disabled={saving} onCheckedChange={(v) => void save(v)} />
      </CardContent>
    </Card>
  );
};

const ErxSuggestionPrefsCard = ({ clinicId }: { clinicId: string }) => {
  const { enabled } = useErxAccess();
  return enabled ? <Inner clinicId={clinicId} /> : null;
};

export default ErxSuggestionPrefsCard;
