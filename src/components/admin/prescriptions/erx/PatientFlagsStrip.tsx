import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fetchPatientContext, type PatientContext } from "@/lib/rx/patientContext";
import { useProfile } from "@/hooks/useProfile";
import { cn } from "@/lib/utils";

const chip = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium";
const RED = "border-destructive/40 bg-destructive/10 text-destructive";
const AMBER = "border-warning/40 bg-warning/10 text-warning";
const GREY = "border-border bg-secondary text-muted-foreground";

/**
 * In a clinic where doctors see only the patients they treat, the database hides these rows from a doctor login
 * without an error. Asks the same function the policy uses; anything but a clear yes counts as hidden.
 */
async function mayBeHidden(clinicId: string | undefined, patientId: string): Promise<boolean> {
  if (!clinicId) return true;
  try {
    // The generated types do not know that the last argument may be null (these rows have no doctor of their own).
    const args = { _doctor_id: clinicId, _patient_id: patientId, _practitioner_id: null as unknown as string };
    const { data, error } = await supabase.rpc("clinical_row_visible", args);
    if (error) return true;
    return data !== true;
  } catch {
    return true;
  }
}

type Loaded = { patientId: string; ctx: PatientContext; hidden: boolean };

/** Allergies and clinical flags of the chosen patient, shown as soon as a patient is picked (smart prescribing only). */
const PatientFlagsStrip = ({ patientId, className }: { patientId: string; className?: string }) => {
  const { can, role, profile } = useProfile();
  const allowed = can("patients.medical_records");
  const clinicId = profile?.id;
  // Kept with the patient it belongs to, so a slow answer is never shown for the next patient.
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!patientId || !allowed) { setLoaded(null); return; }
    let live = true;
    void (async () => {
      const ctx = await fetchPatientContext(patientId);
      const nothing = ctx.ok && ctx.allergies.length === 0 && !ctx.flagsFound;
      const hidden = nothing && role === "doctor" && (await mayBeHidden(clinicId, patientId));
      if (live) setLoaded({ patientId, ctx, hidden });
    })();
    return () => { live = false; };
  }, [patientId, allowed, attempt, role, clinicId]);

  // The record opens in another tab, so the form is never lost; read again when this window is back.
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!patientId || !allowed) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [patientId, allowed, refresh]);

  if (!patientId) return null;
  if (!allowed) {
    return <p className={cn("text-xs text-muted-foreground rounded-md border bg-card px-3 py-2", className)} role="status">Allergies not shown: no access to medical records.</p>;
  }
  // While reading again after a refresh the last answer for this patient stays on screen.
  const current = loaded?.patientId === patientId ? loaded : null;
  const ctx = current?.ctx ?? null;

  const { pregnancy, lactating, kidney } = ctx?.flags ?? { pregnancy: "unknown", lactating: false, kidney: "unknown" };
  const isDrug = (a: { type: string; drug_id: string | null }) => a.type === "drug" || !!a.drug_id;

  return (
    <div className={cn("space-y-1.5 rounded-md border bg-card px-3 py-2", className)} aria-label="Patient allergies and flags" aria-live="polite">
      {!ctx ? (
        <p className="text-xs text-muted-foreground">Checking allergies and flags...</p>
      ) : !ctx.ok ? (
        <p className="text-xs text-warning" role="status">Could not check allergies and flags. Check the patient record.</p>
      ) : current?.hidden ? (
        <p className="text-xs text-warning" role="status">Allergies and flags may be hidden by the clinic's visibility setting. Check the patient record.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {ctx.allergies.length === 0 && <li className={`${chip} ${GREY}`}>No allergies recorded</li>}
          {ctx.allergies.map((a, i) => (
            <li key={`${a.name}-${i}`} className={`${chip} ${a.severity === "severe" ? RED : AMBER}`} title={a.reaction ?? undefined}>
              Allergy{isDrug(a) ? "" : ` (${a.type})`}: {a.name}{a.severity === "severe" ? " (severe)" : ""}
            </li>
          ))}
          {pregnancy === "yes" && <li className={`${chip} ${AMBER}`}>Pregnant</li>}
          {lactating && <li className={`${chip} ${AMBER}`}>Lactating</li>}
          {kidney !== "unknown" && kidney !== "normal" && (
            <li className={`${chip} ${kidney === "severe" ? RED : AMBER}`}>Kidney: {kidney}</li>
          )}
        </ul>
      )}
      <a href={`/admin/patients/${patientId}`} target="_blank" rel="noopener noreferrer" className="text-xs text-primary underline">
        Edit in patient record (opens in a new tab)
      </a>
    </div>
  );
};

export default PatientFlagsStrip;
