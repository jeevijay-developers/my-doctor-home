import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchSalesReport, type SalesRow } from "@/lib/pharmacy/reports";
import { istDateString } from "@/lib/pharmacy/inventory";
import { fmtCompact, fmtDay, fmtRupees, fmtRupeesShort } from "../reports/reportFormat";

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** One row per day in [from, to]; days with no sales are zero so the chart tells the truth. */
export function fillDays(rows: SalesRow[], from: string, to: string): { day: string; net: number; bills: number }[] {
  const by = new Map(rows.map((r) => [r.period.slice(0, 10), r]));
  const out: { day: string; net: number; bills: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ day: d, net: by.get(d)?.net_sales ?? 0, bills: by.get(d)?.bills ?? 0 });
  return out;
}

const W = 640, H = 180, L = 44, R = 6, T = 10, B = 22;

const TrendCard = ({ doctorId }: { doctorId: string }) => {
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const [rows, setRows] = useState<SalesRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const to = istDateString();
  const from = addDays(to, -(days - 1));

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setFailed(false);
    fetchSalesReport(doctorId, { from, to }, "day")
      .then((r) => { if (!cancelled) setRows(r); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [doctorId, from, to]);

  const series = useMemo(() => (rows ? fillDays(rows, from, to) : []), [rows, from, to]);
  const total = series.reduce((a, d) => a + d.net, 0);
  const best = series.reduce((a, d) => (d.net > a.net ? d : a), { day: "", net: 0, bills: 0 });
  const max = Math.max(...series.map((d) => d.net), 1);
  const plotW = W - L - R, plotH = H - T - B;
  const slot = plotW / Math.max(series.length, 1);
  const barW = Math.max(3, Math.min(28, slot * 0.68));
  const y = (v: number) => T + plotH - (v / max) * plotH;

  return (
    <Card data-testid="pharmacy-trend" className="h-full">
      <CardHeader className="pb-2 flex-row items-start justify-between space-y-0 gap-2">
        <div>
          <CardTitle className="text-base">Sales trend</CardTitle>
          {rows && <p className="text-xs text-muted-foreground mt-0.5">{fmtRupeesShort(total)} net in the last {days} days, GST included</p>}
        </div>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Trend period">
          {([7, 14, 30] as const).map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
              className={`px-2.5 py-1 text-xs rounded ${days === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>
              {d}d
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {failed && <p className="text-sm text-muted-foreground py-10 text-center">Sales trend could not be loaded.</p>}
        {!failed && !rows && <div className="h-[180px] rounded-md bg-muted/50 animate-pulse" aria-label="Loading sales trend" />}
        {rows && total === 0 && <p className="text-sm text-muted-foreground py-10 text-center">No sales in the last {days} days yet.</p>}
        {rows && total > 0 && (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img"
              aria-label={`Net sales per day for the last ${days} days, ${fmtRupees(total)} in total, best day ${fmtDay(best.day)} at ${fmtRupees(best.net)}.`}>
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke="hsl(var(--border))" />
                  <text x={L - 6} y={y(f * max) + 4} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))">{fmtCompact(f * max)}</text>
                </g>
              ))}
              {series.map((d, i) => {
                const top = y(d.net);
                return (
                  <rect key={d.day} x={L + i * slot + (slot - barW) / 2} y={top} width={barW} height={Math.max(d.net > 0 ? 2 : 0, T + plotH - top)} rx={3}
                    fill={d.day === best.day ? "hsl(var(--primary))" : "hsl(var(--primary) / 0.45)"}>
                    <title>{`${fmtDay(d.day)}: ${fmtRupees(d.net)}, ${d.bills} bill${d.bills === 1 ? "" : "s"}`}</title>
                  </rect>
                );
              })}
              <text x={L} y={H - 5} fontSize={11} fill="hsl(var(--muted-foreground))">{fmtDay(series[0].day)}</text>
              <text x={W - R} y={H - 5} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))">{fmtDay(series[series.length - 1].day)}</text>
            </svg>
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>Best day: <span className="font-medium text-foreground">{fmtDay(best.day)}</span> ({fmtRupeesShort(best.net)})</span>
              <Link to="/admin/pharmacy/reports" className="font-medium text-primary hover:underline">Full report</Link>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default TrendCard;
