import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatIstDate } from "@/lib/istDate";
import { stockBand, type RxItem, type RxStockEntry } from "@/lib/pharmacy/rxStock";

/** Small text chip: always words ("In stock: 42"), never colour only. Screen-only, never saved or printed. */
export function StockChip({ qty, expiring90 = 0, className }: { qty: number; expiring90?: number; className?: string }) {
  const info = stockBand(qty, expiring90);
  return (
    <Badge
      variant="outline"
      data-stock-band={info.band}
      className={cn(
        "px-2 py-0 text-[11px] font-medium",
        info.band === "out" && "border-destructive/50 text-destructive",
        info.band === "low" && "border-warning/60 text-warning",
        info.band === "in" && "border-success/50 text-success",
        className,
      )}
    >
      {info.label}
    </Badge>
  );
}

const rupees = (n: number) => `\u20B9${n.toFixed(2)}`;

export const SUBSTITUTE_CONFIRM_TEXT = "Same generic, strength and form. You are choosing the substitute.";
export const SEARCH_CONFIRM_TEXT = "You are choosing this item for the prescribed medicine.";

interface SubstitutesPopoverProps {
  /** Loads the candidate list when the popover opens. */
  load: () => Promise<RxItem[]>;
  onPick: (item: RxItem) => void;
  triggerLabel: string;
  /** Accessible label for the trigger, e.g. "Substitutes for Crocin". */
  ariaLabel: string;
  confirmText?: string;
  emptyText?: string;
  title?: string;
}

/** Lists in-stock alternatives; picking one needs an explicit confirm. Never substitutes by itself. */
export function SubstitutesPopover({
  load, onPick, triggerLabel, ariaLabel, confirmText = SUBSTITUTE_CONFIRM_TEXT,
  emptyText = "No in-stock substitute with the same generic, strength and form.", title = "In-stock substitutes",
}: SubstitutesPopoverProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RxItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setPending(null); return; }
    let cancelled = false;
    setItems(null);
    setFailed(false);
    load().then((r) => { if (!cancelled) setItems(r); }).catch(() => { if (!cancelled) { setFailed(true); setItems([]); } });
    return () => { cancelled = true; };
    // load identity changes every render; reload only when the popover opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" aria-label={ariaLabel}>
          {triggerLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3" aria-label={title}>
        <p className="text-xs font-semibold mb-2">{title}</p>
        {items === null && <p className="text-xs text-muted-foreground" role="status">Loading…</p>}
        {items !== null && items.length === 0 && (
          <p className="text-xs text-muted-foreground" role="status">{failed ? "Could not load substitutes." : emptyText}</p>
        )}
        {items !== null && items.length > 0 && (
          <ul className="space-y-2">
            {items.map((s) => (
              <li key={s.itemId} className="rounded-md border p-2 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium">{[s.name, s.strength, s.form].filter(Boolean).join(" ")}</p>
                  <StockChip qty={s.sellableQty} expiring90={s.expiring90Qty} />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {s.nearestExpiry ? `Nearest expiry ${formatIstDate(s.nearestExpiry)}` : "No expiry date"}
                  {s.mrp !== null ? ` · MRP ${rupees(s.mrp)}` : ""}
                </p>
                {pending === s.itemId ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px]">{confirmText}</p>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" className="h-7 text-xs" onClick={() => { onPick(s); setOpen(false); }}>
                        Confirm: use {s.name}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPending(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPending(s.itemId)}>
                    Use this instead
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Chip for one typed medicine row: matched => band chip, plus Substitutes when out/low. Ambiguous or none => nothing. */
export function RxStockLine({
  entry, medicineLabel, loadSubstitutes, onUseSubstitute,
}: {
  entry: RxStockEntry | undefined;
  medicineLabel: string;
  loadSubstitutes: (itemId: string) => Promise<RxItem[]>;
  onUseSubstitute: (item: RxItem) => void;
}) {
  if (!entry || (entry.matchKind !== "exact" && entry.matchKind !== "prefix") || entry.sellableQty === null || !entry.itemId) return null;
  const info = stockBand(entry.sellableQty);
  const itemId = entry.itemId;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="rx-stock-line">
      <StockChip qty={entry.sellableQty} />
      {info.band !== "in" && (
        <SubstitutesPopover
          load={() => loadSubstitutes(itemId)}
          onPick={onUseSubstitute}
          triggerLabel="Substitutes"
          ariaLabel={`Substitutes for ${medicineLabel}`}
        />
      )}
    </span>
  );
}
