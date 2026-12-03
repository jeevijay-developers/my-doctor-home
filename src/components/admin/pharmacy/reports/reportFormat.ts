const inr = (d: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: d, maximumFractionDigits: d });
const inr0 = inr(0);
const inr2 = inr(2);
/** Rupees with 2 decimals (tables). */
export const fmtRupees = (n: number) => inr2.format(n);
/** Rupees rounded to whole rupees (cards, chart). */
export const fmtRupeesShort = (n: number) => inr0.format(n);
export const fmtInt = (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
export const fmtPercent = (n: number | null) => (n === null ? "-" : `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`);
/** Axis labels: 1.2K, 3.4L. */
export const fmtCompact = (n: number) => `₹${new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;
const D = { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" } as const;
export const fmtDay = (iso: string) => new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-IN", D);
export const fmtMonth = (iso: string) => new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
