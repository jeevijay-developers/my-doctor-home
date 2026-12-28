import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useProfile } from "@/hooks/useProfile";
import { usePractitioners } from "@/hooks/usePractitioners";
import { useErxAccess } from "@/hooks/useErxAccess";
import { istDayKey } from "@/lib/istDate";
import {
  INSIGHT_RANGES, fetchInsights, formatShare, insightsRange, metricLabel,
  type Insights, type InsightsErrorCode, type InsightRangeDays,
} from "@/lib/rx/insights";
import PractitionerSelect, { ALL_DOCTORS } from "./PractitionerSelect";

const UNUSUAL_NOTE = "These are statistical flags against your own last six months, not a judgement.";

const MESSAGES: Record<Exclude<InsightsErrorCode, "FAILED" | "PAYLOAD_INVALID"> | "NEEDS_VIEW", string> = {
  NEEDS_VIEW: "Prescribing insights also need the View Prescriptions permission. Ask the clinic owner to give it to you.",
  FORBIDDEN: "You do not have access to prescribing insights. Ask the clinic owner to give you the View prescribing insights permission.",
  FEATURE_OFF: "Smart prescribing is not turned on for this clinic, so there are no insights to show.",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" -> "Nov 2026" (anything else comes back unchanged). */
const monthLabel = (ym: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ym;
};

type State =
  | { kind: "loading" }
  | { kind: "ready"; data: Insights }
  | { kind: "error"; code: InsightsErrorCode };

const Kpi = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <Card className="p-4">
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-heading text-2xl font-bold text-primary">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  </Card>
);

/** Plain div bars: the width is a share of the biggest row, the number is always written out. */
const BarRows = ({ title, rows, empty }: { title: string; rows: { key: string; label: React.ReactNode; count: number }[]; empty: string }) => {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card className="p-4">
      <h2 className="font-heading text-base font-semibold text-primary">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.key} className="text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words">{r.label}</span>
                <span className="shrink-0 font-medium tabular-nums">{r.count}</span>
              </div>
              <div className="mt-1 h-2 rounded bg-muted" aria-hidden>
                <div className="h-2 rounded bg-primary" style={{ width: `${Math.max(2, Math.round((r.count / max) * 100))}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const PrescribingInsightsPage = ({ today }: { today?: string }) => {
  const { role, isStaff, can } = useProfile();
  const { isMulti } = usePractitioners();
  const { enabled: erxEnabled, loading: erxLoading } = useErxAccess();
  const [days, setDays] = useState<InsightRangeDays>(30);
  const [doctor, setDoctor] = useState<string>(ALL_DOCTORS);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });
  const latest = useRef(0);

  // Only the owner of a multi-doctor clinic picks a doctor; a doctor login is held to its own rows by the database.
  const showDoctorFilter = isMulti && !isStaff && role === "owner";
  const practitionerId = showDoctorFilter && doctor !== ALL_DOCTORS ? doctor : null;
  const day = today ?? istDayKey(new Date());
  // The report reads prescriptions as the caller: without View Prescriptions it would show false zeros.
  const needsView = isStaff && !can("prescriptions.view");

  useEffect(() => {
    if (erxLoading || !erxEnabled || needsView) return;
    const id = ++latest.current;
    setState({ kind: "loading" });
    const { from, to } = insightsRange(day, days);
    void fetchInsights({ from, to, practitionerId }).then((a) => {
      if (id !== latest.current) return;
      setState("data" in a ? { kind: "ready", data: a.data } : { kind: "error", code: a.error });
    });
    return () => { latest.current++; };
  }, [erxLoading, erxEnabled, needsView, days, practitionerId, day, attempt]);

  const off = !erxLoading && !erxEnabled;
  const refusal = off ? "FEATURE_OFF" : needsView ? "NEEDS_VIEW" : state.kind === "error" && (state.code === "FORBIDDEN" || state.code === "FEATURE_OFF") ? state.code : null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Link to="/admin/prescriptions" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back to prescriptions
          </Link>
          <h1 className="mt-1 flex items-center gap-2 font-heading text-2xl font-bold text-primary">
            <BarChart3 className="h-6 w-6 text-ai-purple" aria-hidden /> Prescribing insights
          </h1>
        </div>
        {!refusal && (
          <div className="flex flex-wrap items-center gap-2">
            {showDoctorFilter && <PractitionerSelect value={doctor} onChange={setDoctor} allowAll className="w-52" />}
            <select
              aria-label="Date range"
              value={days}
              onChange={(e) => setDays(Number(e.target.value) as InsightRangeDays)}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            >
              {INSIGHT_RANGES.map((n) => <option key={n} value={n}>Last {n} days</option>)}
            </select>
          </div>
        )}
      </div>

      <div aria-live="polite">
        {refusal && (
          <Card className="p-6 text-sm text-muted-foreground">{MESSAGES[refusal]}</Card>
        )}
        {!refusal && state.kind === "loading" && <p className="text-sm text-muted-foreground">Loading insights...</p>}
        {!refusal && state.kind === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            <span>Could not load the insights.</span>
            <Button size="sm" variant="outline" onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
          </div>
        )}
      </div>

      {!refusal && state.kind === "ready" && <Report data={state.data} />}
    </div>
  );
};

const Report = ({ data }: { data: Insights }) => (
  <div className="space-y-5">
    <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-5">
      <Kpi label="Prescriptions" value={String(data.totals.prescriptions)} />
      <Kpi label="Medicine lines" value={String(data.totals.lines)} />
      <Kpi label="Patients" value={String(data.totals.patients)} />
      <Kpi label="Generic share" value={formatShare(data.genericShare)} />
      <Kpi
        label="Antibacterial share"
        value={formatShare(data.antibacterial.share)}
        note={`${data.antibacterial.lines} antibacterial lines, as a share of medicines picked from the drug list`}
      />
    </div>

    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <BarRows
        title="Top diagnoses"
        empty="No diagnoses written in this period."
        rows={data.topDiagnoses.map((d) => ({ key: d.diagnosis, label: d.diagnosis, count: d.count }))}
      />
      <BarRows
        title="Top medicines"
        empty="No medicines prescribed in this period."
        rows={data.topMedicines.map((m, i) => ({
          key: `${i}-${m.name}`,
          label: (
            <>
              {[m.name, m.strength].filter(Boolean).join(" ")}
              {m.generic && <span className="text-muted-foreground"> ({m.generic})</span>}
            </>
          ),
          count: m.uses,
        }))}
      />
    </div>

    <Card className="p-4">
      <h2 className="font-heading text-base font-semibold text-primary">By month</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Covers {data.range.from} to {data.range.to}. The first and last months count only the days inside this range.
      </p>
      <table className="mt-3 hidden w-full text-sm md:table" aria-label="Prescriptions by month">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th scope="col" className="py-2 font-medium">Month</th>
            <th scope="col" className="py-2 text-right font-medium">Prescriptions</th>
            <th scope="col" className="py-2 text-right font-medium">Medicine lines</th>
          </tr>
        </thead>
        <tbody>
          {data.byMonth.map((b) => (
            <tr key={b.month} className="border-b last:border-0">
              <th scope="row" className="py-2 text-left font-normal">{monthLabel(b.month)}</th>
              <td className="py-2 text-right tabular-nums">{b.prescriptions}</td>
              <td className="py-2 text-right tabular-nums">{b.lines}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-3 space-y-2 md:hidden">
        {data.byMonth.map((b) => (
          <li key={b.month} className="flex items-center justify-between text-sm">
            <span>{monthLabel(b.month)}</span>
            <span className="text-muted-foreground">{b.prescriptions} prescriptions · {b.lines} lines</span>
          </li>
        ))}
      </ul>
    </Card>

    <Card className="p-4">
      <h2 className="font-heading text-base font-semibold text-primary">Unusual this month</h2>
      <p className="mt-1 text-sm text-muted-foreground">{UNUSUAL_NOTE}</p>
      {data.unusual.length === 0 ? (
        <p className="mt-2 text-sm">Nothing unusual this month.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {data.unusual.map((u) => (
            <li key={u.metric}>
              <span className="font-medium">{metricLabel(u.metric)}</span>
              {`: ${u.current} this month, against about ${u.baseline_avg} a month over the last six months`}
            </li>
          ))}
        </ul>
      )}
    </Card>
  </div>
);

export default PrescribingInsightsPage;
