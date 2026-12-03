export const inr = (n: number) =>
  `₹${Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Dates arrive as YYYY-MM-DD (or ISO); show as DD/MM/YYYY in IST, "—" when missing. */
export function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const dt = new Date(d.length === 10 ? `${d}T00:00:00+05:30` : d);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
}

/** Normalises whatever the data layer throws (Error, Supabase error object, string) for procurementIssue. */
export function asError(e: unknown): Error {
  if (e instanceof Error) return e;
  const m = (e as { message?: string } | null)?.message;
  return new Error(typeof m === "string" ? m : typeof e === "string" ? e : "");
}
