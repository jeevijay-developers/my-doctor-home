// What one "quantity" means on a sale line. The database counts LOOSE units (a tablet, a ml),
// not packs, so the screen must say so next to every quantity.

const SOLID = /(tablet|tab\b|capsule|cap\b|lozenge|pill|sachet|strip)/i;
const LIQUID = /(syrup|suspension|solution|drop|lotion|emulsion|liquid|elixir|gargle|mouthwash|tonic)/i;

/** Plural-aware unit word for a dosage form: "tablets", "capsules", "ml" or "units". */
export function unitLabel(form: string | null | undefined, qty = 2): string {
  const f = (form ?? "").trim().toLowerCase();
  if (!f) return qty === 1 ? "unit" : "units";
  if (LIQUID.test(f)) return "ml";
  if (SOLID.test(f)) {
    const base = /capsule|cap\b/.test(f) ? "capsule" : /lozenge/.test(f) ? "lozenge" : /sachet/.test(f) ? "sachet" : /strip/.test(f) ? "strip" : /pill/.test(f) ? "pill" : "tablet";
    return qty === 1 ? base : `${base}s`;
  }
  return qty === 1 ? "unit" : "units";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-03-31" -> "Mar 2027" (no timezone maths: expiry is a plain date). */
export function formatExpiry(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso ?? "");
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : "";
}

/** Whole days from today until a plain expiry date (negative = already expired). */
export function daysUntil(iso: string | null | undefined, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return null;
  const end = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end - today) / 86_400_000);
}
