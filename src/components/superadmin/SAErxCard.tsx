import { useCallback, useEffect, useRef, useState } from "react";
import { Stethoscope } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";

type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };

const SAErxCard = () => {
  const { can } = useSuperAdminAccess();
  const canManage = can("flags.manage");

  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from("platform_settings").select("*");
    if (err) {
      toast({ title: "Could not load settings", description: err.message, variant: "destructive" });
      return;
    }
    const map = Object.fromEntries(((data ?? []) as { key: string; value: unknown }[]).map((r) => [r.key, r.value]));
    setEnabled(map.erx_smart_enabled === true);
    setLoaded(true);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onToggle = async (value: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      // types.ts lags new RPCs, so the call is cast.
      const { data, error: err } = await (supabase as unknown as UntypedRpc).rpc("set_erx_settings", { _changes: { erx_smart_enabled: value } });
      const res = data as unknown as { ok: boolean; error?: string } | null;
      let message: string | null = null;
      if (err || !res) message = err?.message ?? "Please try again.";
      else if (!res.ok) {
        message = res.error === "FORBIDDEN"
          ? "You do not have permission to change this setting."
          : res.error === "INVALID_VALUE"
            ? "Invalid value for this setting."
            : "Please try again.";
      }
      if (message) {
        setError(message);
        toast({ title: "Failed to save", description: message, variant: "destructive" });
        return;
      }
      setEnabled(value);
      toast({ title: value ? "Smart prescribing switched on" : "Smart prescribing switched off" });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <Card className="border-royal/30">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Stethoscope className="h-4 w-4 text-royal" />
          Smart prescribing
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <label htmlFor="erx-smart-enabled" className="text-sm font-medium">Smart prescribing available to clinics</label>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              While off, only clinics with a pilot override see it. Currently <strong>{enabled ? "on" : "off"}</strong>.
            </p>
          </div>
          <Switch
            id="erx-smart-enabled"
            checked={enabled}
            disabled={!canManage || !loaded || saving}
            onCheckedChange={onToggle}
          />
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
};

export default SAErxCard;
