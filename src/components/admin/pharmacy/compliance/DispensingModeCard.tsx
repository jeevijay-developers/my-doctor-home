// How this pharmacy dispenses (proposal 2.2). The mode only binds once the owner has confirmed it,
// so an unconfirmed clinic sees a prompt (exported separately so the overview can mount it).
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  complianceErrorMessage,
  DISPENSING_MODE_LABEL,
  dmy,
  fetchDispensingMode,
  fetchModeChangeLog,
  setDispensingMode,
  type DispensingMode,
  type DispensingModeState,
  type ModeChangeLogRow,
} from "@/lib/pharmacyCompliance";

const MODE_COPY: Record<DispensingMode, { title: string; body: string }> = {
  doctor_dispensary: {
    title: "Doctor dispensary (Schedule K)",
    body: "You dispense to your own patients. Every sale is linked to a patient and numbered with a label number, kept in the Schedule K register.",
  },
  licensed_pharmacy: {
    title: "Licensed pharmacy",
    body: "Counter sales to the public. No patient is required. Schedule H1, NDPS and Schedule X registers are kept as they apply.",
  },
};
const MODES = Object.keys(MODE_COPY) as DispensingMode[];

const DISMISS_KEY = "pharmacy-mode-prompt-dismissed";

function useModeState(doctorId: string) {
  const [state, setState] = useState<DispensingModeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setState(await fetchDispensingMode(doctorId));
      setError(null);
    } catch (e) {
      setError(complianceErrorMessage(e));
    }
  }, [doctorId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { state, error, reload };
}

/** Banner for the Pharmacy overview: shown only while the mode is unconfirmed. */
export function DispensingModePrompt({ doctorId, isOwner = true }: { doctorId: string; isOwner?: boolean }) {
  const { state } = useModeState(doctorId);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  if (!state || state.confirmed || dismissed) return null;
  return (
    <Alert role="region" aria-label="Dispensing mode not chosen" className="border-primary/40 bg-primary/5">
      <AlertTitle>Choose how this pharmacy dispenses</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>
          Until a mode is confirmed, sales do not need a patient and no label numbers are issued. Doctor dispensaries
          must link every sale to a patient.
        </p>
        <div className="flex flex-wrap gap-2">
          {isOwner ? (
            <Button asChild size="sm">
              <Link to="/admin/pharmacy/compliance">Choose dispensing mode</Link>
            </Button>
          ) : (
            <span className="text-sm">Ask the clinic owner to choose it in Compliance.</span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              try {
                sessionStorage.setItem(DISMISS_KEY, "1");
              } catch {
                /* private mode: dismiss for this render only */
              }
              setDismissed(true);
            }}
          >
            Remind me later
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

export default function DispensingModeCard({ doctorId, isOwner, onChanged }: { doctorId: string; isOwner: boolean; onChanged?: () => void }) {
  const { state, error: loadError, reload } = useModeState(doctorId);
  const [log, setLog] = useState<ModeChangeLogRow[]>([]);
  const [pending, setPending] = useState<DispensingMode | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLog = useCallback(async () => {
    try {
      setLog(await fetchModeChangeLog(doctorId, 5));
    } catch {
      setLog([]);
    }
  }, [doctorId]);
  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  const confirmChange = async () => {
    if (!pending) return;
    setSaving(true);
    setError(null);
    try {
      await setDispensingMode(pending);
      setPending(null);
      await Promise.all([reload(), loadLog()]);
      onChanged?.();
    } catch (e) {
      setError(complianceErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const current = state?.confirmed ? state.mode : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dispensing mode</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {state && !state.confirmed && (
          <Alert className="border-primary/40 bg-primary/5">
            <AlertTitle>Choose how this pharmacy dispenses</AlertTitle>
            <AlertDescription>
              No mode has been confirmed yet, so sales behave as before. {isOwner ? "Pick one below to confirm it." : "The clinic owner needs to confirm it."}
            </AlertDescription>
          </Alert>
        )}
        {current && (
          <p className="text-sm">
            Current mode: <strong>{DISPENSING_MODE_LABEL[current]}</strong> (confirmed)
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="group" aria-label="Dispensing mode options">
          {MODES.map((m) => {
            const selected = current === m;
            return (
              <div key={m} className={`rounded-lg border p-3 space-y-2 ${selected ? "border-primary bg-primary/5" : ""}`}>
                <p className="font-medium text-sm">{MODE_COPY[m].title}</p>
                <p className="text-sm text-muted-foreground">{MODE_COPY[m].body}</p>
                {selected ? (
                  <p className="text-xs font-medium text-primary">Selected</p>
                ) : isOwner ? (
                  <Button type="button" size="sm" variant="outline" disabled={!state} onClick={() => { setError(null); setPending(m); }}>
                    {state?.confirmed ? "Switch to this mode" : "Use this mode"}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
        {!isOwner && <p className="text-xs text-muted-foreground">Only the clinic owner can change the dispensing mode.</p>}

        {log.length > 0 && (
          <div>
            <p className="text-sm font-medium">Recent changes</p>
            <ul className="text-sm text-muted-foreground">
              {log.map((l) => (
                <li key={l.id}>
                  {dmy(l.changed_at)}: {l.from_mode ? `${DISPENSING_MODE_LABEL[l.from_mode]} to ` : "Set to "}
                  {DISPENSING_MODE_LABEL[l.to_mode]}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>

      <Dialog open={pending !== null} onOpenChange={(o) => !o && !saving && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending ? `Switch to ${DISPENSING_MODE_LABEL[pending]}?` : "Change mode"}</DialogTitle>
            <DialogDescription>
              {pending === "doctor_dispensary"
                ? "From now on every sale must be linked to a patient and gets a label number."
                : "From now on sales no longer need a patient."}{" "}
              Past sales keep the mode they were made in. Label numbers already issued are never changed and continue
              from where they stopped if you switch back. This change is recorded.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setPending(null)}>Cancel</Button>
            <Button type="button" disabled={saving} onClick={confirmChange}>{saving ? "Saving..." : "Confirm change"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
