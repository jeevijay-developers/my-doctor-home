// Pure checks for the stock-receiving form. The database re-checks everything; these only
// give the person typing live, worded feedback.
import { daysUntil } from "./inventory";

export const SHORT_DATED_DAYS = 90;
export const VERY_SHORT_DATED_DAYS = 60; // about two months

export interface ReceiveDraft {
  batch: string;
  expiry: string;
  mfg: string;
  qty: string;
  cost: string;
  mrp: string;
}
/** `errors` blocks the receipt. `pending` is the subset that only says a required box is still empty: the form
 *  shows those once the person leaves the line or presses Receive, not on a freshly opened line. */
export interface LineIssues { errors: string[]; pending: string[]; warnings: string[]; info: string[] }

const parse = (v: string) => (v.trim() === "" ? NaN : Number(v));
export const toNum = parse;

/** Margin of MRP over cost as a percentage of MRP, or null when it cannot be worked out. */
export function marginPct(cost: number, mrp: number): number | null {
  if (!(mrp > 0) || !(cost >= 0)) return null;
  return Math.round(((mrp - cost) / mrp) * 1000) / 10;
}

/** `remaining` is what the purchase order still expects (null when there is no order line). */
export function lineIssues(l: ReceiveDraft, today: string, remaining: number | null): LineIssues {
  const out: LineIssues = { errors: [], pending: [], warnings: [], info: [] };
  const empty = (msg: string) => { out.errors.push(msg); out.pending.push(msg); };
  const qty = parse(l.qty), cost = parse(l.cost), mrp = parse(l.mrp);
  if (!l.batch.trim()) empty("Enter a batch number.");
  if (!l.expiry) empty("Enter an expiry date.");
  else {
    const d = daysUntil(l.expiry, today);
    if (d <= 0) out.errors.push("Expiry date has already passed.");
    else if (d < VERY_SHORT_DATED_DAYS) out.warnings.push(`Very short-dated: expires in ${d} days (under 2 months).`);
    else if (d <= SHORT_DATED_DAYS) out.warnings.push(`Short-dated: expires in ${d} days.`);
  }
  if (l.mfg) {
    if (l.mfg > today) out.errors.push("Manufacturing date is in the future.");
    if (l.expiry && l.mfg > l.expiry) out.errors.push("Manufacturing date is after the expiry date.");
  }
  if (l.qty.trim() === "") empty("Enter the quantity received.");
  else if (!(qty > 0)) out.errors.push("Quantity must be above zero.");
  if (!(cost >= 0)) (l.cost.trim() === "" ? empty : (m: string) => out.errors.push(m))("Enter the unit cost.");
  if (l.mrp.trim() === "") empty("Enter the MRP printed on the pack.");
  else if (!(mrp > 0)) out.errors.push("MRP must be above zero.");
  else if (cost >= 0 && mrp < cost) out.errors.push("MRP is below the cost price.");
  if (remaining !== null && qty > remaining) {
    out.info.push(`More than the ${remaining} still due on the order. Over-receipt is allowed.`);
  }
  return out;
}

export const SHELF_MAX = 40;

/** Error text when a shelf / rack location is too long, else null. */
export function shelfIssue(value: string | null | undefined): string | null {
  return (value ?? "").trim().length > SHELF_MAX ? `Shelf / rack can be at most ${SHELF_MAX} characters.` : null;
}

export function invoiceDateIssue(date: string, today: string): string | null {
  return date && date > today ? "The invoice date cannot be in the future." : null;
}
