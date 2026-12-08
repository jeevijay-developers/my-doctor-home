import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SETTING_FIELDS, fetchMrSettings, saveMrSettings, type SettingField } from "@/lib/mrAdminApi";

// One card for the MR commission rates AND the doctor MR discount. Values load from, and save to, the database
// (set_mr_commission_settings: validated, all-or-nothing, audit-logged old -> new). Nothing is pre-filled from code.
const SAMrCommissionSettings = ({ canManage }: { canManage: boolean }) => {
  const [saved, setSaved] = useState<Record<string, number> | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await fetchMrSettings();
      setSaved(s);
      setDraft(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])));
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const validate = (f: SettingField, raw: string): string | null => {
    if (raw.trim() === "") return "Required";
    const n = Number(raw);
    if (!Number.isFinite(n)) return "Enter a number";
    if (f.integer && !Number.isInteger(n)) return "Whole number only";
    if (n < f.min || n > f.max) return `Between ${f.min} and ${f.max}`;
    return null;
  };

  const changed = useMemo(
    () => (saved ? SETTING_FIELDS.filter((f) => f.key in saved && Number(draft[f.key]) !== saved[f.key]) : []),
    [saved, draft],
  );

  const save = async () => {
    const errs: Record<string, string> = {};
    for (const f of changed) { const e = validate(f, draft[f.key] ?? ""); if (e) errs[f.key] = e; }
    setErrors(errs);
    if (Object.keys(errs).length > 0 || changed.length === 0) return;
    setSaving(true);
    try {
      await saveMrSettings(Object.fromEntries(changed.map((f) => [f.key, Number(draft[f.key])])));
      toast({ title: "Settings saved", description: "The change is in the audit log. It applies to new payments only." });
      await load();
    } catch (e) {
      toast({ title: "Couldn't save", description: (e as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const group = (g: SettingField["group"], title: string, note: string) => (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {SETTING_FIELDS.filter((f) => f.group === g && saved && f.key in saved).map((f) => (
          <div key={f.key} className="space-y-1">
            <Label htmlFor={f.key} className="text-xs">{f.label}</Label>
            <div className="flex items-center gap-2">
              <Input
                id={f.key} inputMode="decimal" value={draft[f.key] ?? ""} disabled={!canManage || saving}
                onChange={(e) => { setDraft((d) => ({ ...d, [f.key]: e.target.value })); setErrors((x) => ({ ...x, [f.key]: "" })); }}
                aria-invalid={!!errors[f.key]} className="h-9 w-28"
              />
              <span className="text-xs text-muted-foreground">{f.suffix}</span>
            </div>
            <p className={errors[f.key] ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{errors[f.key] || f.hint}</p>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">MR commission and doctor discount</CardTitle>
        <CardDescription>
          Changes apply to new payments only. Commission already recorded keeps the rate it was recorded with.
          A single MR can have their own rates on their MR page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {loadError ? (
          <p className="text-sm text-destructive">Couldn't load the settings: {loadError}</p>
        ) : !saved ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {group("commission", "MR commission", "What an MR earns on the amount a referred doctor actually pays (after any discount).")}
            {group("discount", "Doctor discount", "Given to a doctor linked to an MR, on their first real plan payments. It never stacks with another discount: the biggest one wins.")}
            {canManage ? (
              <div className="flex items-center gap-3">
                <Button onClick={save} disabled={saving || changed.length === 0}>{saving ? "Saving…" : "Save changes"}</Button>
                {changed.length > 0 && <span className="text-xs text-muted-foreground">{changed.length} unsaved change{changed.length === 1 ? "" : "s"}</span>}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">You can view these settings but don't have permission to change them.</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default SAMrCommissionSettings;
