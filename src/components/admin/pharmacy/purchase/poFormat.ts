import { istDayKey } from "@/lib/istDate";
import type { PoStatus } from "@/lib/pharmacy/procurement";

export const inr = (n: number) => `\u20B9${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const qty = (n: number) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 3 });
export const dmy = (iso: string | null | undefined) => {
  if (!iso) return "-";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

export const STATUS_TONE: Record<PoStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  sent: "bg-warning/20 text-warning",
  partially_received: "bg-teal/20 text-teal",
  received: "bg-success/20 text-success",
  cancelled: "bg-destructive/20 text-destructive",
  closed_short: "bg-destructive/20 text-destructive",
};

/** First day of the month `monthsBack` months ago, as an IST day key. */
export function monthStartKey(monthsBack: number, now = new Date()): string {
  const [y, m] = istDayKey(now).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 - monthsBack, 1));
  return d.toISOString().slice(0, 10);
}
