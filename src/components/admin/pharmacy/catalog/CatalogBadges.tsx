import { Badge } from "@/components/ui/badge";
import { formatIsoDate, gstLabel, SCHEDULE_LABELS, type CatalogRow } from "@/lib/pharmacy/catalogList";

/** Controlled-drug classes are shown loudly: pharmacists scan for these. */
export function ScheduleBadge({ value }: { value: CatalogRow["schedule_class"] }) {
  if (value === "none") return <span className="text-muted-foreground">-</span>;
  const strong = value === "h1" || value === "x" || value === "ndps";
  return (
    <Badge variant={strong ? "destructive" : "outline"} className="whitespace-nowrap">
      {SCHEDULE_LABELS[value]}
    </Badge>
  );
}

/** A medicine with no GST rate cannot be sold, so "Not set" is a warning, not a blank. */
export function GstBadge({ rate, since }: { rate: number | null; since: string | null }) {
  if (rate === null) {
    return (
      <Badge variant="outline" className="border-warning text-warning whitespace-nowrap">
        Not set
      </Badge>
    );
  }
  return (
    <span title={since ? `Since ${formatIsoDate(since)}` : undefined} className="whitespace-nowrap">
      {gstLabel(rate)}
    </span>
  );
}

export function StockCell({ row }: { row: Pick<CatalogRow, "stock_qty" | "is_low_stock" | "unit_of_measure"> }) {
  const qty = Number(row.stock_qty);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={qty === 0 ? "text-muted-foreground" : undefined}>{qty}</span>
      {row.is_low_stock && (
        <Badge variant="outline" className="border-warning text-warning">
          Low
        </Badge>
      )}
    </div>
  );
}
