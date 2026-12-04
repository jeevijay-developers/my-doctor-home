import { memo, type ComponentType } from "react";
import { IndianRupee, Wallet, ArrowDownRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export interface RevenueCard {
  label: string;
  value: number;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

interface Props {
  revenueCards: RevenueCard[];
  totalGrossRev: number;
  totalNetCredited: number;
  periodNetRev: number;
  monthCardLabel: string;
}

const BillingStatCards = ({ revenueCards, totalGrossRev, totalNetCredited, periodNetRev, monthCardLabel }: Props) => (
  <>
    <div className="grid sm:grid-cols-3 gap-4">
      {revenueCards.map((r) => (
        <Card key={r.label} className="border-border/60 shadow-none">
          <CardContent className="p-5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-muted-foreground">{r.label}</div>
              <div className="font-heading font-extrabold text-2xl mt-1 text-foreground tabular-nums">{`₹${r.value.toLocaleString("en-IN")}`}</div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-royal/10 flex items-center justify-center flex-shrink-0">
              <r.icon className="h-5 w-5 text-royal" aria-hidden="true" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>

    {/* Gross / Net Credited summary cards */}
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Card className="border-border/60 shadow-none">
        <CardContent className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Gross Revenue</span>
            <IndianRupee className="h-3.5 w-3.5 text-royal" />
          </div>
          <div className="font-heading font-bold text-xl text-foreground mt-1" data-testid="summary-gross-revenue">
            ₹{totalGrossRev.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            All time, paid by patients (excl. refunded)
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/60 shadow-none">
        <CardContent className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Net Credited to You</span>
            <Wallet className="h-3.5 w-3.5 text-success" />
          </div>
          <div className="font-heading font-bold text-xl text-success mt-1" data-testid="summary-net-credited">
            ₹{totalNetCredited.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            All time, from paid online and counter payments
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/60 shadow-none">
        <CardContent className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{monthCardLabel === "This Month" ? "This Month's Net Earnings" : `${monthCardLabel} Net Earnings`}</span>
            <ArrowDownRight className="h-3.5 w-3.5 text-teal" />
          </div>
          <div className="font-heading font-bold text-xl text-foreground mt-1" data-testid="summary-period-net">
            ₹{periodNetRev.toLocaleString("en-IN")}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            Net earnings ({monthCardLabel})
          </div>
        </CardContent>
      </Card>
    </div>
  </>
);

export default memo(BillingStatCards);
