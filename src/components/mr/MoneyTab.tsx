import { useState } from "react";
import { ChevronLeft, ChevronRight, IndianRupee } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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

const STATUS_TONE: Record<string, string> = {
  paid: "bg-success/15 text-success",
  approved: "bg-royal/10 text-royal",
  pending: "bg-warning/15 text-warning",
  reversed: "bg-destructive/10 text-destructive",
  scheduled: "bg-muted text-muted-foreground",
  upcoming: "bg-muted text-muted-foreground",
};

const MoneyTab = () => {
  const current = istMonth();
  const [month, setMonth] = useState(current);
  const { summary, doctors, rates, loading } = useMrEarnings(month);

  const totals = [
    { label: "Earned", value: summary.earned },
    { label: "Pending", value: summary.pending },
    { label: "Reversed", value: summary.reversed },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-xl font-bold text-navy">Money</h1>
        <div className="flex items-center gap-1 rounded-lg border border-border bg-white p-1">
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Previous month"
            onClick={() => setMonth((m) => shift(m, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[8.5rem] text-center text-sm font-medium text-navy">{label(month)}</span>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Next month"
            disabled={month >= current} onClick={() => setMonth((m) => shift(m, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {totals.map((t) => (
          <div key={t.label} className="rounded-xl border border-border bg-white p-4 shadow-sm">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="mt-1 font-heading text-lg font-bold text-navy sm:text-2xl">{loading ? "–" : formatInr(t.value)}</div>
          </div>
        ))}
      </div>

      <CommissionRatesCard rates={rates} />

      {doctors.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F0F7FF]">
            <IndianRupee className="h-5 w-5 text-royal" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted-foreground">No earnings yet. Earnings appear here once your referred doctors start paying.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {doctors.map((d) => (
            <div key={d.doctorId} className="rounded-xl border border-border bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-heading font-bold text-navy">{d.doctorName}</div>
                  <div className="text-xs text-muted-foreground">{d.plan}</div>
                </div>
                <span className="text-xs text-muted-foreground">Payment {d.cyclesDone} of {d.maxCycles}</span>
              </div>
              <ul className="mt-3 divide-y divide-border text-sm">
                {d.lines.map((l) => (
                  <li key={l.cycleNo} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-navy">#{l.cycleNo}: {formatInr(l.baseAmount)} × {l.rate}% = {formatInr(l.commission)}</span>
                    <Badge variant="secondary" className={STATUS_TONE[l.status]}>{l.status}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default MoneyTab;
