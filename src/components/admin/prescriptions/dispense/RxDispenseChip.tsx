// "Dispensed / Partly dispensed" chip for a prescription. Never dispensed prescriptions show nothing.
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { STATE_LABEL, type RxSummaryEntry } from "@/lib/pharmacy/rxDispense";

export default function RxDispenseChip({ entry, className }: { entry: RxSummaryEntry | undefined; className?: string }) {
  if (!entry) return null;
  const label = STATE_LABEL[entry.state];
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)} onClick={(e) => e.stopPropagation()}>
      <Badge
        variant="outline"
        className={cn("text-[10px] font-medium", entry.state === "full" ? "border-success/40 bg-success/10 text-success" : "border-warning/40 bg-warning/10 text-warning")}
      >
        {label}
      </Badge>
      {entry.unpaid && <Badge variant="outline" className="text-[10px] font-medium border-warning/40 text-warning">Payment due</Badge>}
      {entry.sale_id && (
        <Link to="/admin/pharmacy/sales" className="text-[10px] underline text-royal" aria-label="Open pharmacy sales">Bill</Link>
      )}
    </span>
  );
}
