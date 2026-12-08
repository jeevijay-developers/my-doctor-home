import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, IndianRupee } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatInr, useMrEarnings } from "@/hooks/useMrEarnings";
import CommissionRatesCard from "./CommissionRatesCard";

const istMonth = (d = new Date()) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(d);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}`;
};
const shift = (m: string, by: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const label = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
};

// Figures are by due month (IST). "Earned" = pending + approved + paid; "Pending" = not paid out yet.
const MoneyTab = () => {
  const current = istMonth();
  const [month, setMonth] = useState(current);
  const { summary, doctors, rates, loading, unavailable } = useMrEarnings(month);

  const totals = [
    { label: "Earned", value: summary.earned },
    { label: "Paid out", value: summary.paid },
    { label: "Pending", value: summary.pending },
    { label: "Reversed", value: summary.reversed },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-bold text-navy dark:text-foreground">Money</h1>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-white dark:bg-card p-1">
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Previous month"
            onClick={() => setMonth((m) => shift(m, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[8.5rem] text-center text-sm font-medium text-navy dark:text-foreground">{label(month)}</span>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Next month"
            disabled={month >= current} onClick={() => setMonth((m) => shift(m, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {unavailable && (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-4 text-sm text-muted-foreground shadow-sm">
          Your earnings can't be shown right now. Please try again later.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {totals.map((t) => (
          <div key={t.label} className="rounded-xl border border-border bg-white dark:bg-card p-4 shadow-sm">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="mt-1 font-heading text-lg font-bold text-navy dark:text-foreground sm:text-2xl">{loading ? "–" : formatInr(t.value)}</div>
          </div>
        ))}
      </div>

      <CommissionRatesCard rates={rates} />

      {doctors.length === 0 ? (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F0F7FF] dark:bg-muted">
            <IndianRupee className="h-5 w-5 text-royal" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted-foreground">No earnings yet. Earnings appear here once your referred doctors start paying.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <h2 className="font-heading text-base font-bold text-navy dark:text-foreground">By doctor · {label(month)}</h2>
          {doctors.map((d) => {
            const body = (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-heading font-bold text-navy dark:text-foreground">{d.label}</div>
                    <div className="text-xs text-muted-foreground">Payment {d.cyclesDone} of {d.maxCycles}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-heading text-lg font-bold text-navy dark:text-foreground">{formatInr(d.earned)}</div>
                    <div className="text-xs text-muted-foreground">earned</div>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-muted-foreground">
                  <span>Paid out {formatInr(d.paid)}</span>
                  <span>Pending {formatInr(d.pending)}</span>
                  <span>Reversed {formatInr(d.reversed)}</span>
                </div>
              </>
            );
            return d.doctorId ? (
              <Link key={d.doctorId} to={`/mr/doctors/${d.doctorId}`}
                className="block rounded-xl border border-border bg-white dark:bg-card p-5 shadow-sm transition-colors hover:border-royal/40">
                {body}
              </Link>
            ) : (
              <div key={d.label} className="rounded-xl border border-border bg-white dark:bg-card p-5 shadow-sm">{body}</div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default MoneyTab;
