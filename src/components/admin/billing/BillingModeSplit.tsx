import { memo, useMemo } from "react";
import { PieChart, Wallet } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import PaymentStatusDonut, { type DonutSegment } from "@/components/shared/PaymentStatusDonut";

export interface ModeTotal {
  mode: string;
  label: string;
  count: number;
  total: number;
}

interface Props {
  donutTotal: number;
  paidCount: number;
  pendingCount: number;
  clinicCount: number;
  refundedCount: number;
  modeTotals: ModeTotal[];
  unrecordedCount: number;
  unrecordedTotal: number;
  paidInPeriodTotal: number;
}

const BillingModeSplit = ({
  donutTotal, paidCount, pendingCount, clinicCount, refundedCount,
  modeTotals, unrecordedCount, unrecordedTotal, paidInPeriodTotal,
}: Props) => {
  const buckets = useMemo(
    () => [
      { label: "Paid", count: paidCount, color: "hsl(var(--success))" },
      { label: "Pending", count: pendingCount, color: "hsl(var(--warning))" },
      { label: "Pay at Clinic", count: clinicCount, color: "hsl(var(--royal))" },
      { label: "Refunded", count: refundedCount, color: "hsl(var(--destructive))" },
    ] satisfies DonutSegment[],
    [paidCount, pendingCount, clinicCount, refundedCount],
  );
  return (
    <div className="space-y-4">
      <Card className="border-border/60 shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <PieChart className="h-4 w-4 text-royal" /> Payment Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PaymentStatusDonut total={donutTotal} buckets={buckets} />
        </CardContent>
      </Card>

      <Card className="border-border/60 shadow-none" data-testid="payment-mode-breakdown">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Wallet className="h-4 w-4 text-teal" /> Collected by Mode
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {modeTotals.map((m) => (
            <div key={m.mode} className="flex items-center justify-between text-sm" data-testid={`mode-total-${m.mode}`}>
              <span className="text-muted-foreground">{m.label} <span className="text-[11px]">({m.count})</span></span>
              <span className="font-semibold text-foreground">₹{m.total.toLocaleString("en-IN")}</span>
            </div>
          ))}
          {unrecordedCount > 0 && (
            <div className="flex items-center justify-between text-sm" data-testid="mode-total-unrecorded">
              <span className="text-muted-foreground">Not recorded <span className="text-[11px]">({unrecordedCount})</span></span>
              <span className="font-semibold text-foreground">₹{unrecordedTotal.toLocaleString("en-IN")}</span>
            </div>
          )}
          <div className="flex items-center justify-between text-sm border-t border-border pt-2.5">
            <span className="font-medium text-foreground">Total paid</span>
            <span className="font-heading font-bold text-foreground">₹{paidInPeriodTotal.toLocaleString("en-IN")}</span>
          </div>
          <p className="text-[11px] text-muted-foreground">Gross amounts for the period shown, paid transactions only.</p>
        </CardContent>
      </Card>
    </div>
  );
};

export default memo(BillingModeSplit);
