import { Card, CardContent } from "@/components/ui/card";
import type { MarginTotals, SalesTotals } from "@/lib/pharmacy/reports";
import { fmtInt, fmtPercent, fmtRupeesShort } from "./reportFormat";

const Kpi = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <Card className="h-full">
    <CardContent className="p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-heading font-bold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </CardContent>
  </Card>
);

interface Props { totals: SalesTotals | null; margin: MarginTotals | null; showCost: boolean }

const ReportKpis = ({ totals, margin, showCost }: Props) => {
  if (!totals) return <div className="grid grid-cols-2 lg:grid-cols-5 gap-2" aria-hidden>{Array.from({ length: 5 }).map((_, i) => <Card key={i}><CardContent className="p-3 h-[66px] animate-pulse" /></Card>)}</div>;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2" data-testid="report-kpis">
      <Kpi label="Net sales" value={fmtRupeesShort(totals.net_sales)} hint="GST included" />
      <Kpi label="Bills" value={fmtInt(totals.bills)} />
      <Kpi label="GST collected" value={fmtRupeesShort(totals.gst_collected)} />
      <Kpi label="Average bill" value={fmtRupeesShort(totals.average_bill)} />
      <Kpi label="Returns" value={fmtRupeesShort(totals.returns_amount)} />
      {showCost && <Kpi label="Margin" value={margin ? fmtPercent(margin.margin_percent) : "-"} hint={margin ? `${fmtRupeesShort(margin.margin)} on current batch cost` : undefined} />}
      {showCost && <Kpi label="Cost of goods sold" value={margin ? fmtRupeesShort(margin.cost) : "-"} hint="Current batch cost" />}
    </div>
  );
};

export default ReportKpis;
