import { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useErxAccess } from "@/hooks/useErxAccess";
import { useProfile } from "@/hooks/useProfile";
import { istDayKey } from "@/lib/istDate";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { logErxEvent } from "@/lib/rx/events";
import { findLookAlikes } from "@/lib/rx/lookAlike";
import { findDuplicateTherapy, type AlertTier, type CurrentMedicine } from "@/lib/rx/safety";
import {
  CHECK_TIMEOUT_MS, DETAIL_KINDS, alertKeys, carryAlerts, checkSafety, dailyDoseKnown, fetchPatientDetails, mergeAlerts,
  type KnownAlerts, type PatientDetails, type Recorded, type SafetyAlert, type SafetyChecked, type SafetyOverride,
} from "@/lib/rx/safetyApi";
import { usualKey } from "@/lib/rx/usual";
import { toMedicineItems, type MedicineFormItem } from "../rxShared";
import { useCurrentMedicines, type CurrentMedicinesStatus } from "./useCurrentMedicines";

/** What the form needs to know before it saves. */
export type SafetyState = {
  /** The checks have answered (or failed) for the medicines as they are now, and not too long ago. */
  settled: boolean;
  /** Serious alerts that still need a reason. */
  missing: number;
  /** Null when the server check was unavailable. */
  checked: SafetyChecked | null;
  alerts: SafetyAlert[];
  overrides: Omit<SafetyOverride, "at">[];
};

type Props = {
  patientId: string;
  medicines: MedicineFormItem[];
  consultMode?: string;
  /** Do not wait for a pause in the typing: the form is about to be saved. */
  flush?: boolean;
  /** Told about every change, and null when the panel goes away. */
  onState?: (state: SafetyState | null) => void;
  /** Alerts already logged in this form session. */
  logged?: MutableRefObject<Set<string>>;
  className?: string;
};

/** The patient's record can change while the form is open: Save does not rely on an answer older than this. */
export const RECHECK_AFTER_MS = 60_000;
const MIN_REASON = 5;
const MAX_REASON = 300;

const TIERS: { tier: AlertTier; title: string; box: string; heading: string; Icon: typeof Info }[] = [
  { tier: "block", title: "Serious", box: "border-destructive/40 bg-destructive/10", heading: "text-destructive", Icon: OctagonAlert },
  { tier: "warn", title: "Warning", box: "border-warning/40 bg-warning/10", heading: "text-warning", Icon: AlertTriangle },
  { tier: "info", title: "Note", box: "border-border bg-background", heading: "text-muted-foreground", Icon: Info },
];

// What the footer adds when the patient's own medicines were not part of the check.
const NOT_CHECKED: Record<CurrentMedicinesStatus, string> = {
  ready: "",
  loading: "Loading current medicines…",
  no_patient: "Current medicines not checked: no patient record. Allergies and other patient details were not checked either.",
  no_access: "Current medicines not checked: no access to medical records.",
  hidden: "Current medicines not checked: they may be hidden by the clinic's visibility setting.",
  error: "Current medicines could not be loaded, so they were not checked.",
};

const KIND_LABELS: Record<string, string> = {
  allergy: "allergies", allergy_class: "allergy groups", interaction: "interactions", dose_limit: "daily dose limits",
  banned_combo: "banned combinations",
  schedule: "medicine schedules", schedule_policy: "consultation type limits",
};
// The server names a kind when a rule of it is enabled, but these say nothing without a patient record.
const NEEDS_PATIENT = ["allergy", "allergy_class", "pregnancy", "kidney", "elderly"];

// What a kind of rule needs from the patient's record. A kind that is not here needs nothing that can be missing.
const DETAILS: Record<string, [keyof PatientDetails, string][]> = {
  pregnancy: [["pregnancy", "pregnancy"], ["breastfeeding", "breastfeeding"]],
  kidney: [["kidney", "kidney function"]],
  elderly: [["age", "age"]],
};

const medicineName = (l: MedicineItem) => `${l.name} ${l.strength}`.trim();
const note = (start: string, list: string[]) => (list.length > 0 ? ` ${start}: ${list.join(", ")}.` : "");

const checkedText = (
  checked: SafetyChecked | null, lines: MedicineItem[], hasPatient: boolean, consultMode: string, details: PatientDetails | null,
  scheduleUnknown?: number[],
): string => {
  if (!checked) return "Checked: duplicate therapy.";
  const kinds = checked.kinds.filter((k) => hasPatient || !NEEDS_PATIENT.includes(k));
  // The server skips a rule without a word when the medicine itself does not say enough. A kind that could be checked
  // for none of the medicines is not named as checked.
  // The server lists the lines whose schedule it could not know (also imported drugs whose source gives none).
  // An older answer has no list: fall back to the lines with no drug link.
  const noSchedule = scheduleUnknown ? lines.filter((_, i) => scheduleUnknown.includes(i)) : lines.filter((l) => !l.drug_id);
  const noDose = kinds.includes("dose_limit") ? lines.filter((l) => !dailyDoseKnown(l)) : [];
  const all = (skipped: MedicineItem[]) => skipped.length > 0 && skipped.length === lines.length;
  const lineNotes = note("Schedule not known, so limits by schedule were not checked", noSchedule.map(medicineName))
    + note(`Daily dose not known, so dose limits not checked for ${noDose.length} line(s)`, noDose.map(medicineName));
  if (checked.rules === 0) {
    return `No clinical rules are active yet: only duplicate therapy${kinds.includes("allergy") ? ", allergy" : ""} and schedule checks ran.${lineNotes}`;
  }
  const names = ["duplicate therapy"];
  const missing: Record<Recorded | "loading", string[]> = { yes: names, no: [], unreadable: [], not_applicable: [], loading: [] };
  for (const k of kinds) {
    if ((k === "schedule" || k === "schedule_policy") && all(noSchedule)) continue;
    if (k === "schedule_policy" && !consultMode) continue;
    if (k === "dose_limit" && all(noDose)) continue;
    if (DETAILS[k]) DETAILS[k].forEach(([detail, label]) => missing[details?.[detail] ?? "loading"].push(label));
    else names.push(KIND_LABELS[k] ?? k.replace(/_/g, " "));
    // Such a rule may be for some ages only, and is then skipped without an age.
    if (k === "dose_limit" && hasPatient && details?.age !== "yes") missing[details?.age ?? "loading"].push("age-based dose limits");
  }
  return `Checked: ${names.join(", ")}. ${checked.rules} clinical ${checked.rules === 1 ? "rule" : "rules"} active (version ${checked.version}).`
    + lineNotes
    + note("Not checked, because the patient's record does not say enough", missing.no)
    + note("May not have been checked, because the patient's record could not be read", missing.unreadable)
    + note("Still reading the patient's record for", missing.loading)
    + (consultMode ? "" : " Limits by consultation type need a consultation type.");
};

type AlertListProps = {
  alerts: SafetyAlert[];
  /** One per alert (alertKeys). */
  keys: string[];
  lines: MedicineItem[];
  /** Start of the element ids: the text of alert i is `${id}-alert-${i}`. */
  id: string;
  /** What a serious alert asks for, under its text. */
  serious: (key: string, i: number, medicine: string) => ReactNode;
};

/** The alerts by tier, most serious first. Shared with the dispense dialog. */
export const SafetyAlertList = ({ alerts, keys, lines, id, serious }: AlertListProps) => (
  <>
    {TIERS.map(({ tier, title, box, heading, Icon }) => {
      const group = alerts.map((a, i) => ({ a, key: keys[i], i })).filter(({ a }) => a.tier === tier);
      if (group.length === 0) return null;
      return (
        <div key={tier} className={`rounded-md border p-2 ${box}`}>
          <p className={`flex items-center gap-1 font-semibold ${heading}`}>
            <Icon className="h-3.5 w-3.5" aria-hidden /> {title}
          </p>
          <ul aria-label={title} className="mt-1 space-y-1 text-foreground">
            {group.map(({ a, key, i }) => {
              const line = a.line === undefined ? undefined : lines[a.line];
              const medicine = line ? medicineName(line) : "";
              const named = !line || a.message.toLowerCase().includes(line.name.toLowerCase());
              return (
                <li key={key}>
                  <p id={`${id}-alert-${i}`}>{!named && <span className="font-medium">{medicine}: </span>}{a.message}</p>
                  {tier === "block" && serious(key, i, medicine)}
                </li>
              );
            })}
          </ul>
        </div>
      );
    })}
  </>
);

/** The server check, a moment after the last change. `alerts` always belong to `lines` as they are now. */
function useServerCheck(lines: MedicineItem[], patientId: string, consultMode: string, flush: boolean) {
  const clinicId = useProfile().profile?.id ?? "";
  const key = JSON.stringify([clinicId, patientId, consultMode, lines]);
  const [answer, setAnswer] = useState<{ key: string; checked: SafetyChecked | null; scheduleUnknown?: number[]; old?: boolean } | null>(null);
  const [known, setKnown] = useState<KnownAlerts | null>(null);
  const answered = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // `flush` going on or off is no reason to ask again.
    if (answered.current === key) return;
    let live = true;
    const timer = setTimeout(async () => {
      const r = await checkSafety({ clinicId, patientId, medicines: lines, consultMode });
      if (!live) return;
      answered.current = key;
      if (r.ok === true) setKnown({ patientId, consultMode, lines, alerts: r.alerts });
      setAnswer({ key, checked: r.ok === true ? r.checked : null, scheduleUnknown: r.ok === true ? r.scheduleUnknownLines : undefined });
    }, flush ? 0 : 600);
    return () => { live = false; clearTimeout(timer); };
  }, [key, clinicId, patientId, consultMode, lines, flush, attempt]);

  const alerts = useMemo(() => carryAlerts(known, patientId, consultMode, lines), [known, patientId, consultMode, lines]);
  const current = answer?.key === key ? answer : null;
  const retry = useCallback(() => { answered.current = null; setAnswer(null); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    if (!answer || answer.old) return;
    const timer = setTimeout(() => setAnswer((a) => (a === answer ? { ...a, old: true } : a)), RECHECK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [answer]);

  // `answered`: there is an answer to show. `fresh`: it is also recent enough to save on.
  return { alerts, answered: !!current, fresh: !!current && !current.old, checked: current?.checked ?? null, scheduleUnknown: current?.scheduleUnknown, retry, attempt };
}

/** Which details the active rules need are on the patient's record. Null while reading; asks nothing until a rule needs one. */
function usePatientDetails(patientId: string, checked: SafetyChecked | null, attempt: number): PatientDetails | null {
  const { can, profile, role } = useProfile();
  const clinicId = profile?.id ?? "";
  const canReadRecord = can("patients.medical_records");
  const isDoctorLogin = role === "doctor";
  const [needed, setNeeded] = useState(false);
  useEffect(() => { if (checked?.kinds.some((k) => DETAIL_KINDS.includes(k))) setNeeded(true); }, [checked]);
  const [result, setResult] = useState<{ patientId: string; details: PatientDetails } | null>(null);
  useEffect(() => {
    if (!needed || !patientId) return;
    let live = true;
    void fetchPatientDetails({ clinicId, patientId, canReadRecord, isDoctorLogin })
      .then((details) => { if (live) setResult({ patientId, details }); });
    return () => { live = false; };
  }, [needed, patientId, attempt, clinicId, canReadRecord, isDoctorLogin]);
  return result?.patientId === patientId ? result.details : null;
}

/**
 * Whether Save still has to wait for the first read of the patient's current medicines. Not for ever: after the same
 * limit as the server check, a stalled read no longer holds it up, and the footer keeps saying they are loading.
 */
function useFirstLoadPending(patientId: string, loading: boolean): boolean {
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setGaveUp(patientId), CHECK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [patientId, loading]);
  return loading && gaveUp !== patientId;
}

const Panel = ({ patientId, medicines, consultMode = "", flush = false, onState, logged, className }: Props) => {
  const id = useId();
  const currentMeds = useCurrentMedicines(patientId);
  // While the list is read again, the last one read for this patient still counts.
  const lastMeds = useRef<{ patientId: string; medicines: CurrentMedicine[] } | null>(null);
  useEffect(() => {
    if (currentMeds.status === "ready") lastMeds.current = { patientId, medicines: currentMeds.medicines };
  }, [currentMeds.status, currentMeds.medicines, patientId]);
  const medsNow = currentMeds.status === "loading" && lastMeds.current?.patientId === patientId ? lastMeds.current.medicines : currentMeds.medicines;
  const medsPending = useFirstLoadPending(patientId, currentMeds.status === "loading" && lastMeds.current?.patientId !== patientId);
  // The same array for as long as the content is the same (opening or collapsing a row changes nothing here).
  const linesKey = JSON.stringify(toMedicineItems(medicines));
  const lines = useMemo(() => JSON.parse(linesKey) as MedicineItem[], [linesKey]);
  const paused = useDebouncedValue(lines, 300);
  const clientLines = flush || lines.length === 0 ? lines : paused;
  const server = useServerCheck(lines, patientId, consultMode, flush);
  const details = usePatientDetails(patientId, server.checked, server.attempt);

  // The patient's record opens in another tab, and others can write in it. So everything is asked again when this
  // window is back, and at Save when the answer is old.
  const { retry: retryCheck } = server;
  const { retry: retryMeds } = currentMeds;
  const recheck = useCallback(() => { retryCheck(); retryMeds(); }, [retryCheck, retryMeds]);
  useEffect(() => {
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [recheck]);
  const old = server.answered && !server.fresh;
  useEffect(() => { if (flush && old) recheck(); }, [flush, old, recheck]);

  const alerts = useMemo(() => {
    const found = [...findDuplicateTherapy(clientLines, medsNow, istDayKey(new Date())), ...findLookAlikes(clientLines)];
    // For a moment these may belong to the lines before the last change.
    const client = carryAlerts({ patientId, consultMode, lines: clientLines, alerts: found }, patientId, consultMode, lines);
    return mergeAlerts(server.alerts, client);
  }, [server.alerts, clientLines, medsNow, lines, patientId, consultMode]);
  // With the patient: a reason written for one is never used for another who has the same allergy.
  const keys = useMemo(() => alertKeys(alerts, lines).map((k) => patientId + k), [alerts, lines, patientId]);

  // An empty prescription has nothing to wait for.
  const settled = lines.length === 0 || (server.fresh && clientLines === lines && !medsPending);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  // A reason goes with its alert. Not while a check is running: the alert may be back in a moment.
  useEffect(() => {
    if (!settled) return;
    setReasons((prev) => {
      const kept = Object.entries(prev).filter(([k]) => keys.includes(k));
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept);
    });
  }, [settled, keys]);

  const checked = server.checked;
  const state = useMemo<SafetyState>(() => {
    const blocks = alerts.flatMap((a, i) => (a.tier === "block" ? [{ code: a.code, line: a.line ?? null, reason: (reasons[keys[i]] ?? "").trim() }] : []));
    const overrides = blocks.filter((b) => b.reason.length >= MIN_REASON);
    return { settled, missing: blocks.length - overrides.length, checked, alerts, overrides };
  }, [settled, checked, alerts, keys, reasons]);
  useEffect(() => { onState?.(state); }, [onState, state]);
  useEffect(() => () => onState?.(null), [onState]);

  // Codes only: the event log is open to every login that may view prescriptions, also where doctors see only the
  // patients they treat. The texts and the reasons are on the prescription itself.
  const ownLog = useRef(new Set<string>());
  const log = logged ?? ownLog;
  useEffect(() => {
    if (!settled) return;
    alerts.forEach((a, i) => {
      if (log.current.has(keys[i])) return;
      log.current.add(keys[i]);
      const line = a.line === undefined ? undefined : lines[a.line];
      logErxEvent("safety_alert", {
        code: a.code, tier: a.tier, line: a.line ?? null,
        ...(line ? { med_key: usualKey(line) } : {}), ...(a.rule_id ? { rule_id: a.rule_id } : {}),
      });
    });
  }, [settled, alerts, keys, lines, log]);

  const unavailable = server.answered && !checked;
  const serious = alerts.some((a) => a.tier === "block");

  return (
    <section aria-label="Safety checks" className={cn("space-y-2 rounded-md border border-border/60 bg-secondary/30 p-3 text-xs", className)}>
      <div aria-live="polite" className="space-y-2">
        <SafetyAlertList
          alerts={alerts} keys={keys} lines={lines} id={id}
          serious={(key, i, medicine) => (
            <div className="mt-1 space-y-1">
              <label htmlFor={`${id}-reason-${i}`} className="font-medium">
                Reason to continue *{medicine && <span className="sr-only"> for {medicine}</span>}
              </label>
              <Textarea
                id={`${id}-reason-${i}`} aria-describedby={`${id}-alert-${i}`} required rows={2} maxLength={MAX_REASON} className="min-h-[44px]"
                placeholder={`At least ${MIN_REASON} characters`}
                value={reasons[key] ?? ""}
                onChange={(e) => setReasons((prev) => ({ ...prev, [key]: e.target.value }))}
              />
            </div>
          )}
        />
        {unavailable && (
          <p className="flex flex-wrap items-center gap-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-foreground">
            <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-hidden />
            <span>
              <strong>Safety check unavailable.</strong>{" "}
              {serious
                ? "The latest check failed. Earlier alerts are kept; write a reason for each serious one to save."
                : "Allergies and clinical rules were not checked. You can still save."}
            </span>
            <button type="button" className="font-medium underline" onClick={server.retry}>Check again</button>
          </p>
        )}
      </div>
      <p className="text-muted-foreground">
        {checkedText(checked, lines, !!patientId, consultMode, details, server.scheduleUnknown)}
        {!server.answered && " Checking allergies and clinical rules…"}
        {NOT_CHECKED[currentMeds.status] && ` ${NOT_CHECKED[currentMeds.status]}`}
        {currentMeds.status === "error" && (
          <button type="button" className="ml-1 font-medium text-foreground underline" onClick={currentMeds.retry}>Try again</button>
        )}
      </p>
    </section>
  );
};

/** Safety alerts for the prescription being written. Serious ones ask for a reason; the form reads that through onState. Smart prescribing only. */
const SafetyPanel = (props: Props) => {
  const { enabled } = useErxAccess();
  return enabled ? <Panel {...props} /> : null;
};

export default SafetyPanel;
