import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ChevronDown, ChevronRight, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useErxAccess } from "@/hooks/useErxAccess";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { istDayKey } from "@/lib/istDate";
import {
  FOLLOWUP_LIMIT, fetchFollowupsDue, followupMessage, followupWhatsAppUrl, followupWindow, formatDdMmYyyy, type FollowupRow,
} from "@/lib/rx/followups";
import { drName } from "../rxShared";

type Props = {
  /** The doctor filter of the page (null = every doctor). */
  practitionerId: string | null;
  /** Changes whenever the page reloaded its prescriptions, so the booked state never goes stale. */
  refreshKey?: unknown;
  /** IST day key (yyyy-MM-dd); only tests pass it. */
  today?: string;
};

/**
 * Patients whose follow-up is due or overdue, with whether they already have a later visit.
 * The reminder is a prefilled WhatsApp chat that opens on a click: nothing is ever sent from here.
 */
const FollowUpsDue = ({ practitionerId, refreshKey, today }: Props) => {
  const { enabled } = useErxAccess();
  const { profile, can } = useProfile();
  const { byId, isMulti, loading: practitionersLoading } = usePractitioners();
  const allowed = enabled && can("prescriptions.view");
  const canPatients = can("patients.view");
  const day = today ?? istDayKey(new Date());

  const [ahead, setAhead] = useState<7 | 30>(7);
  const [rows, setRows] = useState<FollowupRow[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const shownFor = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    // A reload of the page's list keeps the rows on screen; a new window or doctor starts clean.
    const scope = `${day}|${ahead}|${practitionerId ?? ""}`;
    if (shownFor.current !== scope) { setRows([]); setTruncated(false); setState("loading"); }
    const { from, to } = followupWindow(day, ahead);
    fetchFollowupsDue({ from, to, today: day, practitionerId })
      .then((r) => { if (live) { shownFor.current = scope; setRows(r.rows); setTruncated(r.truncated); setState("ready"); } })
      .catch(() => { if (live) { shownFor.current = null; setState("error"); } });
    return () => { live = false; };
  }, [allowed, day, ahead, practitionerId, refreshKey, attempt]);

  const remind = useCallback((r: FollowupRow) => {
    // The owner's name is only a safe guess in a single-doctor clinic whose doctors have loaded.
    const ownerGuess = !isMulti && !practitionersLoading ? profile?.full_name ?? "" : "";
    const doctor = byId(r.practitioner_id)?.display_name || ownerGuess;
    const text = followupMessage({
      patientName: r.patient_name,
      doctorName: doctor ? drName(doctor) : "",
      clinicName: profile?.clinic_name ?? "",
      date: r.follow_up_date,
    });
    const url = followupWhatsAppUrl(r.phone, text);
    if (url) window.open(url, "_blank", "noopener");
  }, [byId, profile, isMulti, practitionersLoading]);

  if (!allowed) return null;

  return (
    <Collapsible defaultOpen className="rounded-lg border bg-card">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-left font-medium">
        <CalendarClock className="h-4 w-4 text-primary" aria-hidden />
        <span>Follow-ups due{state === "ready" ? ` (${rows.length}${truncated ? "+" : ""})` : ""}</span>
        <ChevronRight className="ml-auto h-4 w-4 group-data-[state=open]:hidden" aria-hidden />
        <ChevronDown className="ml-auto hidden h-4 w-4 group-data-[state=open]:block" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Overdue 14 days and the next</span>
          {([7, 30] as const).map((n) => (
            <Button key={n} size="sm" variant={ahead === n ? "default" : "outline"} aria-pressed={ahead === n}
              aria-label={`Next ${n} days`} onClick={() => setAhead(n)}>
              {n} days
            </Button>
          ))}
        </div>

        <div aria-live="polite">
          {state === "loading" && <p className="text-sm text-muted-foreground">Loading follow-ups...</p>}
          {state === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
              <span>Could not load follow-ups.</span>
              <Button size="sm" variant="outline" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
            </div>
          )}
          {state === "ready" && truncated && (
            <p className="text-sm text-muted-foreground">
              Showing the oldest {FOLLOWUP_LIMIT} in each part. Choose a doctor to narrow the list.
            </p>
          )}
          {state === "ready" && rows.length === 0 && <p className="text-sm text-muted-foreground">No follow-ups due.</p>}
        </div>

        {state === "ready" && rows.length > 0 && (
          <ul className="divide-y">
            {rows.map((r) => {
              const overdue = r.follow_up_date < day;
              const doctor = byId(r.practitioner_id)?.display_name;
              const hasNumber = !!followupWhatsAppUrl(r.phone, "");
              const noNumberTitle = canPatients ? "No valid WhatsApp number saved" : "You do not have access to patient phone numbers";
              return (
                <li key={r.prescription_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
                  <div className="min-w-0 flex-1 basis-full space-y-0.5 sm:basis-0">
                    <p className="font-medium">{r.patient_name}</p>
                    <p className={overdue ? "text-destructive" : "text-muted-foreground"}>
                      {overdue && <span className="font-medium">Overdue</span>}
                      {overdue && ": "}
                      <span>{formatDdMmYyyy(r.follow_up_date)}</span>
                      {doctor && <span className="text-muted-foreground"> · {drName(doctor)}</span>}
                    </p>
                    {r.follow_up_instructions && <p className="text-muted-foreground">{r.follow_up_instructions}</p>}
                  </div>
                  {r.already_booked && <Badge variant="secondary">Already booked</Badge>}
                  {canPatients && (
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/admin/patients/${r.patient_id}`} aria-label={`Open patient ${r.patient_name}`}>Open patient</Link>
                    </Button>
                  )}
                  <Button size="sm" variant="outline" disabled={!hasNumber} onClick={() => remind(r)}
                    aria-label={`Remind ${r.patient_name} on WhatsApp`}
                    title={hasNumber ? undefined : noNumberTitle}>
                    <MessageCircle className="mr-1 h-4 w-4" aria-hidden /> Remind on WhatsApp
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};

export default FollowUpsDue;
