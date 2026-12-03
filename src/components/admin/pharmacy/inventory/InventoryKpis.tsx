import { Card, CardContent } from "@/components/ui/card";
import type { InventorySummary } from "@/lib/pharmacy/inventoryList";
import { cn } from "@/lib/utils";
import { fmtMoney, fmtQty } from "./inventoryFormat";

type Tone = "default" | "warning" | "danger";

const Kpi = ({ label, value, hint, tone = "default", onClick }: { label: string; value: string; hint?: string; tone?: Tone; onClick?: () => void }) => {
  const body = (
    <CardContent className="p-3 text-left">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-heading font-bold", tone === "warning" && "text-warning", tone === "danger" && "text-destructive")}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </CardContent>
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`${label}: ${value}. Show them`} className="rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="h-full transition-colors hover:bg-muted/50">{body}</Card>
    </button>
  ) : (
    <Card className="h-full">{body}</Card>
  );
};

/** Header numbers. Cards with a problem count are buttons that jump to the matching list. */
const InventoryKpis = ({
  summary, showCost, onLow, onOut, onExpiring, onExpired,
}: { summary: InventorySummary | null; showCost: boolean; onLow: () => void; onOut: () => void; onExpiring: () => void; onExpired: () => void }) => {
  if (!summary) {
    return <div className="grid grid-cols-2 lg:grid-cols-6 gap-2" aria-hidden>{Array.from({ length: 6 }).map((_, i) => <Card key={i}><CardContent className="p-3 h-[66px] animate-pulse" /></Card>)}</div>;
  }
  const s = summary;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
      <Kpi label="Items in stock" value={s.stockedItems.toLocaleString("en-IN")} />
      <Kpi label="Low stock" value={String(s.lowStockItems)} tone={s.lowStockItems > 0 ? "warning" : "default"} onClick={s.lowStockItems > 0 ? onLow : undefined} />
      <Kpi label="Out of stock" value={String(s.outOfStockItems)} tone={s.outOfStockItems > 0 ? "danger" : "default"} onClick={s.outOfStockItems > 0 ? onOut : undefined} />
      <Kpi label="Expiring in 30 days" value={String(s.expiring30Batches)} hint={s.expiring30Batches > 0 ? `${fmtQty(s.expiring30Qty)} units, ${s.expiring90Batches} within 90 days` : undefined} tone={s.expiring30Batches > 0 ? "warning" : "default"} onClick={s.expiring90Batches > 0 ? onExpiring : undefined} />
      <Kpi label="Expired on shelf" value={String(s.expiredBatches)} hint={s.expiredBatches > 0 ? `${fmtQty(s.expiredQty)} units${showCost ? `, cost ${fmtMoney(s.expiredValueCost)}` : ""}` : undefined} tone={s.expiredBatches > 0 ? "danger" : "default"} onClick={s.expiredBatches > 0 ? onExpired : undefined} />
      <Kpi label="Stock value (MRP)" value={fmtMoney(s.valueMrp)} hint={showCost ? `At cost ${fmtMoney(s.valueCost)}` : undefined} />
    </div>
  );
};

export default InventoryKpis;
