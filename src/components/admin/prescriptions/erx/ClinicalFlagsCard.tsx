// Pregnancy, lactation and kidney status on the patient record. They feed the prescribing safety
// checks, so they sit in the Overview. Smart prescribing only: nothing renders when it is off.
import { useCallback, useEffect, useState } from "react";
import { HeartPulse } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useErxAccess } from "@/hooks/useErxAccess";
import { useProfile } from "@/hooks/useProfile";
import {
  DEFAULT_FLAGS, fetchClinicalFlags, saveClinicalFlags,
  type ClinicalFlags, type KidneyStatus, type PregnancyStatus,
} from "@/lib/rx/patientFlags";

const PREGNANCY_LABEL: Record<PregnancyStatus, string> = { unknown: "Not known", no: "Not pregnant", yes: "Pregnant" };
const KIDNEY_LABEL: Record<KidneyStatus, string> = {
  unknown: "Not known", normal: "Normal", mild: "Mild impairment", moderate: "Moderate impairment", severe: "Severe impairment",
};
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-70";

const ClinicalFlagsCard = ({ patientId }: { patientId: string }) => {
  const { enabled } = useErxAccess();
  const { can } = useProfile();
  const canEdit = can("patients.medical_records");
  const [flags, setFlags] = useState<ClinicalFlags>({ ...DEFAULT_FLAGS });
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [found, setFound] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    // Without the permission the database hides the row, so an empty read would be shown as a recorded
    // "Not known": do not ask and do not show values.
    if (!enabled || !canEdit) return;
    let live = true;
    setLoad("loading"); setMessage(null); setFlags({ ...DEFAULT_FLAGS });
    fetchClinicalFlags(patientId)
      .then((r) => { if (live) { setFlags(r.flags); setFound(r.found); setLoad("ready"); } })
      .catch(() => { if (live) setLoad("error"); });
    return () => { live = false; };
  }, [enabled, canEdit, patientId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (!enabled) return null;

  const change = (patch: Partial<ClinicalFlags>) => { setFlags((f) => ({ ...f, ...patch })); setMessage(null); };

  const save = async () => {
    if (load !== "ready") return;
    setSaving(true);
    const err = await saveClinicalFlags(patientId, flags);
    setSaving(false);
    setMessage(err ? { ok: false, text: err } : { ok: true, text: "Saved." });
    if (!err) setFound(true);
  };

  const editable = canEdit && load === "ready";
  const fieldsLocked = !editable || saving;

  return (
    <Card className="border-border/60 shadow-none">
      <CardContent className="p-4 space-y-3">
        <h3 className="font-heading font-semibold text-sm text-foreground flex items-center gap-2">
          <HeartPulse className="h-4 w-4 text-royal" /> Clinical flags
        </h3>
        {editable && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div className="space-y-1.5">
            <Label htmlFor="flag-pregnancy">Pregnancy</Label>
            <select id="flag-pregnancy" className={selectClass} disabled={fieldsLocked} value={flags.pregnancy}
              onChange={(e) => change({ pregnancy: e.target.value as PregnancyStatus })}>
              {(Object.keys(PREGNANCY_LABEL) as PregnancyStatus[]).map((v) => <option key={v} value={v}>{PREGNANCY_LABEL[v]}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2 h-10">
            <Switch id="flag-lactating" checked={flags.lactating} disabled={fieldsLocked}
              onCheckedChange={(v) => change({ lactating: v })} />
            <Label htmlFor="flag-lactating">Breastfeeding</Label>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="flag-kidney">Kidney function</Label>
            <select id="flag-kidney" className={selectClass} disabled={fieldsLocked} value={flags.kidney}
              onChange={(e) => change({ kidney: e.target.value as KidneyStatus })}>
              {(Object.keys(KIDNEY_LABEL) as KidneyStatus[]).map((v) => <option key={v} value={v}>{KIDNEY_LABEL[v]}</option>)}
            </select>
          </div>
        </div>
        )}
        {!canEdit ? (
          <p className="text-xs text-muted-foreground">You need medical records access to see these.</p>
        ) : (
          <>
            {load === "loading" && <p className="text-xs text-muted-foreground" aria-live="polite">Loading…</p>}
            {load === "error" && (
              <div className="flex items-center gap-3">
                <p role="alert" className="text-xs text-destructive">Could not load the clinical flags.</p>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={retry}>Retry</Button>
              </div>
            )}
            {load === "ready" && !found && (
              <p className="text-xs text-muted-foreground">Nothing recorded yet, or not visible to you.</p>
            )}
            <div className="flex items-center gap-3">
              <Button size="sm" className="h-8 text-xs bg-royal hover:bg-royal/90" onClick={save} disabled={!editable || saving}>
                {saving ? "Saving…" : "Save flags"}
              </Button>
              <p aria-live="polite" className={`text-xs ${message && !message.ok ? "text-destructive" : "text-muted-foreground"}`}>
                {message?.text ?? ""}
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default ClinicalFlagsCard;
