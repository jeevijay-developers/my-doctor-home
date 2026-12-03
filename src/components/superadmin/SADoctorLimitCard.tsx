import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { includedInPlan, type ClinicDoctorAccess } from "@/lib/practitioners/types";

type Props = { doctorId: string; canManage: boolean };

const MIN_LIMIT = 1;
const MAX_LIMIT = 500;
const FORBIDDEN_TEXT = "You are not allowed to change the doctor limit.";

const saveErrorText = (code: string | undefined) => {
  switch (code) {
    case "FORBIDDEN":
      return FORBIDDEN_TEXT;
    case "INVALID":
    case "INVALID_LIMIT":
      return `The limit must be a whole number between ${MIN_LIMIT} and ${MAX_LIMIT}.`;
    case "NOT_FOUND":
      return "This clinic could not be found. Refresh and try again.";
    default:
      return code || "Unknown error";
  }
};

type Pending = { limit: number | null };

// Superadmin view of a clinic's doctor limit. Multiple doctors is included in Premium (and the trial) at no
// extra cost; the limit is the platform maximum unless a superadmin sets a clinic-specific one. The override
// is written only through set_clinic_doctor_limit (superadmin only, audited by the database).
const SADoctorLimitCard = ({ doctorId, canManage }: Props) => {
  const [access, setAccess] = useState<ClinicDoctorAccess | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // synchronous guard: a double-click fires before state re-renders
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    const acc = await supabase.rpc("get_clinic_doctor_access" as never, { _doctor_id: doctorId } as never);
    if (seq !== loadSeq.current) return; // a newer load (other doctor) superseded this one
    const data = acc.data as unknown as (ClinicDoctorAccess & { error?: string }) | null;
    if (acc.error || !data || data.error) {
      setAccess(null);
      setLoadError(data?.error === "FORBIDDEN" ? FORBIDDEN_TEXT.replace("change", "view") : acc.error?.message || "No data returned");
    } else {
      setAccess(data);
      setValue(data.doctor_limit_source === "override" && data.seat_limit != null ? String(data.seat_limit) : "");
    }
    setLoading(false);
  }, [doctorId]);

  useEffect(() => {
    // Different clinic: drop the previous clinic's data and any half-filled form.
    setAccess(null);
    setValue("");
    setInputError(null);
    setPending(null);
    void load();
    return () => {
      loadSeq.current++;
    };
  }, [load]);

  const askSave = () => {
    const raw = value.trim();
    const n = Number(raw);
    if (raw === "" || !Number.isInteger(n) || n < MIN_LIMIT || n > MAX_LIMIT) {
      setInputError(saveErrorText("INVALID"));
      return;
    }
    setInputError(null);
    setPending({ limit: n });
  };

  const confirm = async () => {
    if (!pending || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const { data, error } = await supabase.rpc("set_clinic_doctor_limit" as never, { _doctor_id: doctorId, _limit: pending.limit } as never);
    savingRef.current = false;
    setSaving(false);
    const res = data as unknown as { ok?: boolean; error?: string; seat_limit?: number } | null;
    if (error || !res?.ok) {
      toast({ title: "Could not save", description: error ? error.message : saveErrorText(res?.error), variant: "destructive" });
      return;
    }
    toast({
      title: pending.limit == null ? "Plan default restored" : "Doctor limit saved",
      description: res.seat_limit != null ? `This clinic can now have up to ${res.seat_limit} doctors.` : undefined,
    });
    setPending(null);
    void load();
  };

  if (loading && !access) {
    return (
      <Card>
        <CardContent className="p-4 flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading doctor limit...
        </CardContent>
      </Card>
    );
  }

  if (!access) {
    return (
      <Card>
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-destructive" role="alert">
            Could not load the doctor limit{loadError ? `: ${loadError}` : "."}
          </p>
          <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
        </CardContent>
      </Card>
    );
  }

  const isOverride = access.doctor_limit_source === "override";
  const eligible = access.enabled;
  const eligibility = !access.has_feature
    ? "Not eligible: the clinic's plan does not include Multiple doctors (it is included in Premium and the free trial). Enable it in Feature access above to grant one clinic."
    : !access.enabled
      ? "Eligible, but Multiple doctors is not launched yet and this clinic is not in the pilot."
      : includedInPlan(access) || !isOverride
        ? "Eligible: included in the clinic's plan (Premium or trial), no extra cost."
        : "Eligible through a feature override.";

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-heading font-semibold text-foreground">Doctor limit</h3>
          <span className={`text-xs font-medium ${eligible ? "text-success" : "text-muted-foreground"}`}>
            {eligible ? "Multiple doctors is on" : "Multiple doctors is off"}
          </span>
        </div>
        <p className="text-xs text-muted-foreground break-words">{eligibility}</p>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Current limit</dt>
            <dd className="font-semibold" data-testid="doctor-limit">{access.seat_limit ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Source</dt>
            <dd className="font-semibold" data-testid="doctor-limit-source">{isOverride ? "Clinic override" : "Plan default"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Doctors in use</dt>
            <dd className="font-semibold" data-testid="doctors-in-use">{access.seats_used}</dd>
          </div>
        </dl>

        {canManage && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              <Label htmlFor="sa-doctor-limit">Maximum doctors for this clinic</Label>
              <Input
                id="sa-doctor-limit"
                type="number"
                min={MIN_LIMIT}
                max={MAX_LIMIT}
                step={1}
                value={value}
                aria-invalid={!!inputError}
                aria-describedby="sa-doctor-limit-help"
                onChange={(e) => { setValue(e.target.value); setInputError(null); }}
              />
              <p id="sa-doctor-limit-help" className={`text-xs ${inputError ? "text-destructive" : "text-muted-foreground"}`} role={inputError ? "alert" : undefined}>
                {inputError ?? `${MIN_LIMIT} to ${MAX_LIMIT}. Overrides the platform maximum for this clinic only.`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={saving || value.trim() === ""} onClick={askSave}>Save limit</Button>
              <Button size="sm" variant="outline" disabled={saving || !isOverride} onClick={() => setPending({ limit: null })}>
                Use the plan default
              </Button>
            </div>
          </div>
        )}
      </CardContent>

      <AlertDialog open={pending !== null} onOpenChange={(o) => !o && !saving && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.limit == null ? "Use the plan default?" : `Set the limit to ${pending.limit} doctors?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.limit == null
                ? "This clinic goes back to the platform maximum for Premium clinics."
                : "This replaces the platform maximum for this clinic only. Doctors already added are never removed."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <Button onClick={() => void confirm()} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
              Confirm
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default SADoctorLimitCard;
