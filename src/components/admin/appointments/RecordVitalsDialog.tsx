import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import VitalsFormFields from "./VitalsFormFields";
import {
  blankVitalsForm, buildVitalsPayload, fetchRecordedVitals, formFromRecorded, istTime, recordAppointmentVitals,
  validateVitalsForm, type RecordVitalKey, type VitalsFormValues,
} from "@/lib/rx/recordVitals";

type Props = {
  appointmentId: string;
  patientName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save (the caller refreshes what it shows). */
  onSaved: () => void;
};

/** Record or edit the vitals taken at the counter for one appointment. */
const RecordVitalsDialog = ({ appointmentId, patientName, open, onOpenChange, onSaved }: Props) => {
  const [initial, setInitial] = useState<VitalsFormValues>(blankVitalsForm);
  const [values, setValues] = useState<VitalsFormValues>(blankVitalsForm);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastAt, setLastAt] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverField, setServerField] = useState<RecordVitalKey | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true); setServerError(null); setServerField(null); setLastAt(null);
    fetchRecordedVitals(appointmentId).then((row) => {
      if (!alive) return;
      const form = formFromRecorded(row);
      setInitial(form); setValues(form); setLastAt(row?.created_at ?? null); setLoading(false);
    });
    return () => { alive = false; };
  }, [open, appointmentId]);

  const errors = useMemo(() => {
    const e = validateVitalsForm(values);
    if (serverField && serverError && !e[serverField]) e[serverField] = serverError;
    return e;
  }, [values, serverField, serverError]);
  const payload = useMemo(() => buildVitalsPayload(initial, values), [initial, values]);
  const invalid = Object.keys(validateVitalsForm(values)).length > 0;
  const canSave = !!payload && !invalid && !loading && !saving;

  const onChange = (k: RecordVitalKey, v: string) => {
    setValues((prev) => ({ ...prev, [k]: v }));
    setServerError(null); setServerField(null);
  };

  const save = async () => {
    if (savingRef.current || !payload || invalid) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await recordAppointmentVitals(appointmentId, payload);
      if (res.ok === false) {
        setServerError(res.message); setServerField(res.field ?? null);
        return;
      }
      toast.success("Vitals saved");
      onSaved();
      onOpenChange(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record vitals</DialogTitle>
          <DialogDescription>
            {patientName}
            {lastAt ? ` · Last recorded ${istTime(lastAt)}` : ""}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); void save(); }}
          aria-busy={loading}
        >
          <VitalsFormFields idPrefix="rv" values={values} errors={errors} onChange={onChange} disabled={loading} />
          {serverError && !serverField && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
          <div className="flex gap-2 justify-end">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!canSave} className="bg-royal hover:bg-royal/90">{saving ? "Saving…" : "Save vitals"}</Button>
          </div>
          {!payload && !loading && <p className="text-[11px] text-muted-foreground text-right">Change a value to save.</p>}
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default RecordVitalsDialog;
