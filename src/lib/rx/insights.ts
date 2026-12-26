// Prescribing insights: the read behind the Insights page. The RPC is cast because the generated
// types lag new functions. The database decides who may read (owner or prescriptions.insights).
import { supabase } from "@/integrations/supabase/client";

export type InsightsErrorCode = "FORBIDDEN" | "FEATURE_OFF" | "PAYLOAD_INVALID" | "FAILED";

export type InsightsMedicine = { name: string; strength: string | null; generic: string | null; uses: number };
export type InsightsMonth = { month: string; prescriptions: number; lines: number };
export type InsightsUnusual = { metric: string; current: number; baseline_avg: number };

export type Insights = {
  range: { from: string; to: string };
  totals: { prescriptions: number; lines: number; patients: number };
  topDiagnoses: { diagnosis: string; count: number }[];
  topMedicines: InsightsMedicine[];
  /** 0..1, or null when there were no lines */
  genericShare: number | null;
  byMonth: InsightsMonth[];
  antibacterial: { lines: number; share: number | null };
  controlled: { lines: number };
  unusual: InsightsUnusual[];
};

export type InsightsAnswer = { ok: true; data: Insights } | { ok: false; error: InsightsErrorCode };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const shareOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);

/** Tolerant parse of the report; null when the answer is not the report at all. */
export function parseInsights(raw: unknown): Insights | null {
  const o = rec(raw);
  if (o.ok !== true) return null;
  const totals = rec(o.totals);
  const range = rec(o.range);
  const anti = rec(o.antibacterial);
  return {
    range: { from: str(range.from), to: str(range.to) },
    totals: { prescriptions: num(totals.prescriptions), lines: num(totals.lines), patients: num(totals.patients) },
    topDiagnoses: list(o.top_diagnoses)
      .map((d) => ({ diagnosis: str(d.diagnosis), count: num(d.count) }))
      .filter((d) => d.diagnosis),
    topMedicines: list(o.top_medicines)
      .map((m) => ({
        name: str(m.name),
        strength: str(m.strength) || null,
        generic: str(m.generic) || null,
        uses: num(m.uses),
      }))
      .filter((m) => m.name),
    genericShare: shareOf(o.generic_share),
    byMonth: list(o.by_month)
      .map((b) => ({ month: str(b.month), prescriptions: num(b.prescriptions), lines: num(b.lines) }))
      .filter((b) => b.month),
    antibacterial: { lines: num(anti.lines), share: shareOf(anti.share) },
    controlled: { lines: num(rec(o.controlled).lines) },
    unusual: list(o.unusual)
      .map((u) => ({ metric: str(u.metric), current: num(u.current), baseline_avg: num(u.baseline_avg) }))
      .filter((u) => u.metric),
  };
}

const KNOWN: InsightsErrorCode[] = ["FORBIDDEN", "FEATURE_OFF", "PAYLOAD_INVALID"];

type Rpc = (fn: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

/**
 * Reads the report for prescriptions dated from..to (yyyy-MM-dd, both included).
 * Never throws: a refusal or a failed read comes back as { ok: false, error } so the page can say why.
 * practitionerId is sent as an explicit null for "every doctor" (PostgREST matches by argument names).
 */
export async function fetchInsights(
  args: { from: string; to: string; practitionerId: string | null },
): Promise<InsightsAnswer> {
  try {
    const { data, error } = await (supabase as unknown as { rpc: Rpc })
      .rpc("get_prescribing_analytics", { _from: args.from, _to: args.to, _practitioner_id: args.practitionerId ?? null });
    if (error) return { ok: false, error: "FAILED" };
    const o = rec(data);
    if (o.ok === false) {
      const code = str(o.error) as InsightsErrorCode;
      return { ok: false, error: KNOWN.includes(code) ? code : "FAILED" };
    }
    const parsed = parseInsights(data);
    return parsed ? { ok: true, data: parsed } : { ok: false, error: "FAILED" };
  } catch {
    return { ok: false, error: "FAILED" };
  }
}

/** The three ranges the page offers. */
export const INSIGHT_RANGES = [30, 90, 365] as const;
export type InsightRangeDays = (typeof INSIGHT_RANGES)[number];

/** from..to for the last `days` days ending on `today` (yyyy-MM-dd): `days` days in all, today included. */
export function insightsRange(today: string, days: number): { from: string; to: string } {
  const [y, m, d] = today.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, d - (days - 1))).toISOString().slice(0, 10);
  return { from, to: today };
}

const METRIC_LABELS: Record<string, string> = {
  antibacterial_lines: "Antibacterial medicines",
  controlled_lines: "Controlled medicines",
};

/** Plain-words name of an `unusual` metric (an unknown one is shown as written). */
export const metricLabel = (metric: string) => METRIC_LABELS[metric] ?? metric.replace(/_/g, " ");

/** "42%" from a 0..1 share; "-" when there is nothing to divide by. */
export const formatShare = (v: number | null) => (v === null ? "-" : `${Math.round(v * 1000) / 10}%`);
