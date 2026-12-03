import type { SalesRow } from "@/lib/pharmacy/reports";
import { fmtCompact, fmtDay, fmtMonth, fmtRupees } from "./reportFormat";

const W = 640, H = 200, L = 52, R = 8, T = 10, B = 24;

/**
 * Net sales per day or month as plain SVG bars. The chart is a visual aid: the table below it
 * carries every number, so the SVG is one labelled image rather than a hundred tab stops.
 */
const SalesChart = ({ rows, group }: { rows: SalesRow[]; group: "day" | "month" }) => {
  if (rows.length === 0) return null;
  const label = group === "month" ? fmtMonth : fmtDay;
  const max = Math.max(...rows.map((r) => r.net_sales), 1);
  const plotW = W - L - R, plotH = H - T - B;
  const slot = plotW / rows.length;
  const barW = Math.max(1, Math.min(40, slot * 0.7));
  const y = (v: number) => T + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const total = rows.reduce((a, r) => a + r.net_sales, 0);
  return (
    <figure className="rounded-lg border bg-card p-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img"
        aria-label={`Net sales by ${group}, ${rows.length} ${group}s, ${fmtRupees(total)} in total. The table below lists every value.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="hsl(var(--border))" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))">{fmtCompact(t)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x = L + i * slot + (slot - barW) / 2;
          const top = y(r.net_sales);
          return (
            <rect key={r.period} x={x} y={top} width={barW} height={Math.max(0, T + plotH - top)} rx={2} fill="hsl(var(--primary))">
              <title>{`${label(r.period)}: ${fmtRupees(r.net_sales)} net, ${r.bills} bill${r.bills === 1 ? "" : "s"}`}</title>
            </rect>
          );
        })}
        <text x={L} y={H - 6} fontSize={11} fill="hsl(var(--muted-foreground))">{label(rows[0].period)}</text>
        {rows.length > 1 && <text x={W - R} y={H - 6} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))">{label(rows[rows.length - 1].period)}</text>}
      </svg>
      <figcaption className="text-xs text-muted-foreground mt-1">Net sales per {group}, GST included.</figcaption>
    </figure>
  );
};

export default SalesChart;
