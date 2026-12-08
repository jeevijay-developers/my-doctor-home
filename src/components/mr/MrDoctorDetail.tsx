import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Check, Circle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatInr } from "@/hooks/useMrEarnings";
import { useMrDoctorDetail } from "@/hooks/useMrDoctorDetail";
import { useMrDoctors } from "@/hooks/useMrDoctors";
import { planLine, resolveStatus } from "@/lib/mrDoctorStatus";
import type { MrCommissionLine, MrDoctorDetail as Detail } from "@/lib/mrCommissionApi";
import { formatIstDate } from "@/lib/istDate";
import { cn } from "@/lib/utils";
import DoctorStatusBadge from "./DoctorStatusBadge";
import StatusPill from "./StatusPill";

const LINE_TONE: Record<string, string> = {
  paid: "bg-success/15 text-success",
  approved: "bg-royal/10 text-royal",
  pending: "bg-warning/15 text-warning",
  reversed: "bg-destructive/10 text-destructive",
  scheduled: "bg-muted text-muted-foreground",
  estimated: "bg-muted text-muted-foreground",
};
const LINE_LABEL: Record<string, string> = {
  paid: "Paid", approved: "Approved", pending: "Pending", reversed: "Reversed", scheduled: "Scheduled", estimated: "Estimated",
};

const dash = (v: string | null | undefined) => (v && v.trim() ? v : "—");

interface TimelineStep { label: string; detail?: string; done: boolean }

// Built only from what the database returns: sign-up, set-up, trial, first payment. Commission lines are the table below.
function timelineOf(d: Detail): TimelineStep[] {
  const steps: TimelineStep[] = [
    { label: "Signed up with your code", detail: formatIstDate(d.doctor.signedUpAt), done: true },
    { label: "Clinic set up", detail: d.doctor.onboardingCompleted ? undefined : "Not finished yet", done: d.doctor.onboardingCompleted },
  ];
  if (d.doctor.trialStart && d.doctor.trialEnd) {
    steps.push({
      label: "Free trial",
      detail: `${formatIstDate(d.doctor.trialStart)} – ${formatIstDate(d.doctor.trialEnd)}`,
      done: new Date(d.doctor.trialEnd) < new Date() || d.firstPaymentAt !== null,
    });
  }
  steps.push(
    d.firstPaymentAt
      ? { label: "First plan payment", detail: formatIstDate(d.firstPaymentAt), done: true }
      : { label: "First plan payment", detail: "Not paid yet", done: false },
  );
  return steps;
}

const lineWhen = (l: MrCommissionLine) =>
  l.paidAt ? `Paid ${formatIstDate(l.paidAt)}` : l.estimated ? `Expected ${formatIstDate(l.dueAt)}` : `Due ${formatIstDate(l.dueAt)}`;

const lineName = (l: MrCommissionLine) =>
  l.slicesTotal > 1 ? `Payment ${l.cycleNo} · part ${l.sliceNo} of ${l.slicesTotal}` : `Payment ${l.cycleNo}`;

// One doctor, for the MR who brought them: how far they got, and what each payment earned. Nothing about patients,
// appointments or the clinic's own money.
const MrDoctorDetail = () => {
  const { doctorId } = useParams();
  const { data, isLoading, isError, refetch } = useMrDoctorDetail(doctorId);
  // The one status comes from the doctor list (same rule as My Doctors), not from the commission detail.
  const listed = useMrDoctors().doctors.find((d) => d.doctor_id === doctorId);

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5 text-muted-foreground">
      <Link to="/mr/doctors"><ArrowLeft className="h-4 w-4" aria-hidden="true" />My Doctors</Link>
    </Button>
  );

  if (isLoading) {
    return <div className="space-y-4">{back}<div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center text-sm text-muted-foreground shadow-sm">Loading…</div></div>;
  }
  if (isError || !data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center shadow-sm">
          <p className="text-sm text-destructive">Couldn't load this doctor.</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
        </div>
      </div>
    );
  }

  const { doctor } = data;
  const status = listed ? resolveStatus(listed) : null;
  const plan = listed && status === "paid"
    ? [planLine(listed), listed.plan_end ? `ends on ${formatIstDate(listed.plan_end)}` : null].filter(Boolean).join(" · ")
    : listed && status
      ? { onboarding: "Not started (onboarding)", unpaid: listed.trial_active ? "Free trial" : "Trial ended", expired: "Plan expired" }[status]
      : doctor.paying
        ? `${doctor.planTier === "premium" ? "Premium" : "Pro"} · ${doctor.billingPeriod === "annual" ? "yearly" : "monthly"}${doctor.planEnd ? ` · ends on ${formatIstDate(doctor.planEnd)}` : ""}`
        : doctor.planStatus === "trial" ? "Free trial" : "No active plan";
  const steps = timelineOf(data);
  const counted = data.lines.filter((l) => !l.estimated && l.status !== "reversed");
  const earned = data.lines.filter((l) => ["pending", "approved", "paid"].includes(l.status)).reduce((a, l) => a + l.commission, 0);

  return (
    <div className="space-y-5">
      {back}

      <div className="rounded-xl border border-border bg-white dark:bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-heading text-xl font-bold text-navy dark:text-foreground">{dash(doctor.fullName)}</h1>
            <p className="text-sm text-muted-foreground">{dash(doctor.specialization)} · {dash(doctor.city)}</p>
            {doctor.clinicName && <p className="text-xs text-muted-foreground">{doctor.clinicName}</p>}
          </div>
          {listed ? (
            <DoctorStatusBadge doctor={listed} detail={false} />
          ) : (
            <div className="flex items-center gap-1.5">
              <StatusPill status={doctor.onboardingCompleted ? "live" : "onboarding"} />
              <StatusPill status={doctor.paying ? "paying" : doctor.planStatus === "trial" ? "trial" : "expired"} />
            </div>
          )}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Plan</dt><dd className="font-medium text-navy dark:text-foreground">{plan}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Payments counted</dt><dd className="font-medium text-navy dark:text-foreground">{data.cyclesDone} of {data.maxCycles}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Earned from this doctor</dt><dd className="font-medium text-navy dark:text-foreground">{formatInr(earned)}</dd></div>
        </dl>
      </div>

      <div className="rounded-xl border border-border bg-white dark:bg-card p-5 shadow-sm">
        <h2 className="font-heading text-base font-bold text-navy dark:text-foreground">Timeline</h2>
        <ol className="mt-3 space-y-0">
          {steps.map((s, i) => (
            <li key={s.label} className="relative flex gap-3 pb-4 last:pb-0">
              {i < steps.length - 1 && <span className="absolute left-[11px] top-6 h-full w-px bg-border" aria-hidden="true" />}
              <span className={cn("relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                s.done ? "bg-success text-white" : "border border-border bg-white dark:bg-card text-muted-foreground")}>
                {s.done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Circle className="h-2.5 w-2.5" aria-hidden="true" />}
              </span>
              <div>
                <div className="text-sm font-medium text-navy dark:text-foreground">{s.label}</div>
                {s.detail && <div className="text-xs text-muted-foreground">{s.detail}</div>}
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-2">
        <h2 className="font-heading text-base font-bold text-navy dark:text-foreground">Your commission on each payment</h2>
        {data.lines.length === 0 ? (
          <div className="rounded-xl border border-border bg-white dark:bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
            No commission yet. It appears here after this doctor's first paid plan payment.
          </div>
        ) : (
          <>
            <Card className="hidden overflow-hidden md:block">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr><th className="px-4 py-2">Payment</th><th className="px-4 py-2">When</th><th className="px-4 py-2 text-right">Doctor paid</th><th className="px-4 py-2 text-right">Rate</th><th className="px-4 py-2 text-right">You earn</th><th className="px-4 py-2">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.lines.map((l) => (
                    <tr key={`${l.cycleNo}-${l.sliceNo}-${l.estimated ? "e" : "s"}`} className={l.estimated ? "text-muted-foreground" : ""}>
                      <td className="px-4 py-2 font-medium text-navy dark:text-foreground">{lineName(l)}</td>
                      <td className="px-4 py-2">{lineWhen(l)}</td>
                      <td className="px-4 py-2 text-right">{formatInr(l.amountPaid)}</td>
                      <td className="px-4 py-2 text-right">{l.rate}%</td>
                      <td className="px-4 py-2 text-right font-semibold">{l.estimated ? "≈ " : ""}{formatInr(l.commission)}</td>
                      <td className="px-4 py-2"><Badge variant="secondary" className={LINE_TONE[l.status]}>{LINE_LABEL[l.status] ?? l.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <div className="space-y-2 md:hidden">
              {data.lines.map((l) => (
                <Card key={`${l.cycleNo}-${l.sliceNo}-${l.estimated ? "e" : "s"}`} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-navy dark:text-foreground">{lineName(l)}</div>
                      <div className="text-xs text-muted-foreground">{lineWhen(l)}</div>
                    </div>
                    <Badge variant="secondary" className={LINE_TONE[l.status]}>{LINE_LABEL[l.status] ?? l.status}</Badge>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span>Doctor paid {formatInr(l.amountPaid)} × {l.rate}%</span>
                    <span className="font-semibold text-navy dark:text-foreground">{l.estimated ? "≈ " : ""}{formatInr(l.commission)}</span>
                  </div>
                </Card>
              ))}
            </div>
            {counted.length < data.lines.length && (
              <p className="text-xs text-muted-foreground">
                Estimated and scheduled lines are not earned yet. A reversed line (for example after a refund) does not count towards your payments.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default MrDoctorDetail;
